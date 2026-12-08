"""Exercise the reader alone and with its sibling wordbook in isolated DSH profiles."""
import hashlib
import json
import re
import runpy
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pymupdf
from playwright.sync_api import expect


PAGES = ["The electrical charge propagates between conductors.",
         "A service charge is included on the invoice."]
TRANSLATIONS = ["电荷", "服务费"]


class TranslationModel(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        prompt = json.dumps(request["messages"], ensure_ascii=False)
        self.server.prompts.append(prompt)
        if self.server.hold_next:
            self.server.hold_next = False
            self.server.started.set()
            assert self.server.resume.wait(15)
        if "conductors" in prompt:
            translation = TRANSLATIONS[0]
        elif "invoice" in prompt:
            translation = TRANSLATIONS[1]
        else:
            translation = "缺少原句"
        background = "再次核对当前句子的语境。" if len(self.server.prompts) == 3 else "依据当前句子的语境翻译。"
        result = json.dumps({"kind":"word", "language":"en", "targetLanguage":"zh-Hans",
                             "translation":"" if self.server.fail_next else translation,
                             "phonetic":"/tʃɑːdʒ/", "background":background}, ensure_ascii=False)
        self.server.fail_next = False
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        events = [
            ("message_start", {"message":{"id":"msg_local", "type":"message", "role":"assistant",
                "model":request["model"], "content":[], "stop_reason":None,
                "usage":{"input_tokens":20,"output_tokens":0}}}),
            ("content_block_start", {"index":0, "content_block":{"type":"text", "text":""}}),
            ("content_block_delta", {"index":0, "delta":{"type":"text_delta", "text":result}}),
            ("content_block_stop", {"index":0}),
            ("message_delta", {"delta":{"stop_reason":"end_turn","stop_sequence":None}, "usage":{"output_tokens":32}}),
            ("message_stop", {}),
        ]
        for kind, data in events:
            self.wfile.write(("event: "+kind+"\ndata: "+json.dumps({"type":kind, **data})+"\n\n").encode())


def select_charge(frame, index):
    span = frame.locator(".pr-pdf-text span").filter(has_text=PAGES[index]).first
    span.wait_for()
    # Locate the word in the transformed PDF.js text run, then use a real mouse selection.
    point = span.evaluate("""el => {
        const range = document.createRange(), start = el.textContent.indexOf('charge');
        range.setStart(el.firstChild, start);
        range.setEnd(el.firstChild, start + 6);
        const box = range.getBoundingClientRect(), span = el.getBoundingClientRect();
        return {x: box.x + box.width / 2 - span.x, y: box.y + box.height / 2 - span.y};
    }""")
    span.dblclick(position=point)
    assert span.evaluate("el => el.ownerDocument.getSelection().toString().trim()") == "charge"
    return span, point


def entries(storage):
    files = sorted(storage.glob("entries/*/*.jsonl"))
    return [json.loads(line) for path in files for line in path.read_text(encoding="utf-8").splitlines()]


def open_paper(page):
    with pymupdf.open() as paper:
        for sentence in PAGES:
            paper.new_page().insert_text((70, 100), sentence, fontsize=13)
        original = paper.tobytes()
    page.get_by_role("button", name="论文阅读", exact=True).click()
    frame = page.frame_locator('iframe[title="论文阅读"]')
    frame.locator("#import-file").set_input_files({"name":"Charge study.pdf","mimeType":"application/pdf","buffer":original})
    return frame, "paper-reader://document/" + hashlib.sha256(original).hexdigest()


def reader_alone(page):
    frame, _ = open_paper(page)
    select_charge(frame, 0)
    frame.locator('[data-r="translate"]').click()
    expect(frame.locator('[data-r="status"]')).to_contain_text("安装并启用「划词翻译词库」")
    frame.get_by_role("button", name="翻译并批注", exact=True).click()
    expect(frame.locator('[data-r="status"]')).to_contain_text("手写翻译批注")
    expect(frame.locator(".asset-card")).to_have_count(0)
    expect(page.locator("[data-wordbook-root]")).to_have_count(0)
    frame.locator('[data-r="translationMark"]').click()
    frame.locator("#edit-note").fill("这段语境中指电荷。")
    frame.locator("#sheet-modal").get_by_role("button", name="保存", exact=True).click()
    expect(frame.locator(".asset-card")).to_contain_text("这段语境中指电荷。")
    frame.locator('[data-r="next"]').click()
    expect(frame.locator(".pr-pdf-text")).to_contain_text(PAGES[1])


def exercise(page, model, storage):
    page.set_default_timeout(18000)
    frame, uri = open_paper(page)
    card = page.locator("[data-wordbook-root]")
    button = frame.locator('[data-r="translate"]')
    fullscreen = frame.locator("#toggle-fullscreen")
    fullscreen.click()
    expect(fullscreen).to_have_attribute("aria-label","退出全屏")
    span, point = select_charge(frame, 0)
    expect(button).to_be_visible()
    page.wait_for_timeout(350)  # Highlighting without choosing an action must not call the model.
    expect(card).to_have_count(0)
    assert not model.prompts and not entries(storage)
    span.click(button="right",position=point)
    menu=frame.get_by_role("menu",name="原文操作")
    expect(menu.get_by_role("menuitem",name="添加批注")).to_be_visible()
    assert not model.prompts
    menu.get_by_role("menuitem",name="翻译",exact=True).click()
    expect(card).to_contain_text(TRANSLATIONS[0])
    source_label = card.locator("[data-wordbook-source]")
    expect(source_label).to_contain_text(re.compile(r"Charge study.*(?:第\s*1\s*页|Page 1)", re.I))
    assert len(entries(storage)) == 1
    close = card.get_by_role("button", name=re.compile("关闭|close", re.I))
    close.click()
    fullscreen.click()
    expect(frame.locator('[data-r="page"]')).to_have_value("1")
    frame.locator('[data-r="next"]').click()
    select_charge(frame, 1)
    button.click()
    expect(card).to_contain_text(TRANSLATIONS[1])
    expect(source_label).to_contain_text(re.compile(r"Charge study.*(?:第\s*2\s*页|Page 2)", re.I))
    card.get_by_role("button", name=re.compile("重新翻译|translate again", re.I)).click()
    # Retranslation should produce a new entry with the same page and context.
    expect(card).to_contain_text("再次核对当前句子的语境。")
    saved = entries(storage)
    assert len(saved) == 3, saved
    for record, index in zip(saved, [0, 1, 1]):
        assert record["schema"] == "dsh.wordbook.entry"
        assert record["origin"]["surface"] == "paper-reader"
        assert record["text"] == "charge" and record["translation"] == TRANSLATIONS[index]
        source = record["context"]
        assert "Charge study" in source["pageTitle"], source
        assert source["pagePath"] == f"{uri}#page={index + 1}", source
        assert PAGES[index] in source["snippet"] and PAGES[1 - index] not in source["snippet"], source
    assert len(model.prompts) == 3
    close.click()
    evidence = frame.locator('[data-r="evidence"]')
    expect(evidence).to_be_visible()
    assert evidence.evaluate("el => el.ownerDocument.getSelection().toString().trim()") == "charge"
    evidence.click()
    frame.locator("#edit-note").fill("charge 在此指收费。")
    frame.locator("#sheet-modal").get_by_role("button", name="保存", exact=True).click()
    expect(frame.locator(".asset-card")).to_contain_text("charge 在此指收费。")
    expect(frame.locator('[data-r="page"]')).to_have_value("2")
    assert len(model.prompts) == 3


def automatic_note(page, model, storage):
    # The same failure can be retried in place. Once requested, the save belongs
    # to the original paper and anchor even when another page is currently open.
    frame, uri = open_paper(page)
    frame.locator("body").evaluate("""async () => paperReader.call('setPrefs', {prefs:{annotationDefaults:{
      translation:{group:'method', tags:['生词'], color:'#337788'}
    }}})""")
    frame.locator("#back-dsh").click()
    page.get_by_role("button", name="论文阅读", exact=True).click()
    frame.locator(".paper-row").filter(has_text="Charge study").click()
    auto = frame.get_by_role("button", name="翻译并批注", exact=True)
    note = frame.locator(".asset-card")
    model.fail_next = True
    before = len(model.prompts)
    select_charge(frame, 0)
    auto.click()
    expect(frame.locator('[data-r="status"]')).to_contain_text("未返回有效译文")
    expect(note).to_have_count(0)
    assert not entries(storage)

    model.hold_next = True
    span, point = select_charge(frame, 0)
    span.click(button="right", position=point)
    frame.get_by_role("menuitem", name="翻译并批注", exact=True).click()
    assert model.started.wait(10)
    auto.click()
    frame.locator('[data-r="next"]').click()
    expect(frame.locator('[data-r="page"]')).to_have_value("2")
    model.resume.set()
    expect(note).to_contain_text("电荷")
    expect(note).to_contain_text("/tʃɑːdʒ/")
    expect(note).to_contain_text("#翻译")
    expect(note).to_contain_text("#生词")
    expect(note).to_have_attribute("data-group", "method")
    expect(note).to_have_css("border-left-color", "rgb(51, 119, 136)")
    expect(note).to_contain_text("波浪线")
    assert len(model.prompts) == before + 2
    saved = entries(storage)
    assert len(saved) == 1 and saved[0]["context"]["pagePath"] == uri + "#page=1"
    assert saved[0]["phonetic"] == "/tʃɑːdʒ/"
    expect(frame.locator(".pr-ink")).to_have_count(0)
    frame.locator('[data-r="prev"]').click()
    expect(frame.locator(".pr-ink")).to_have_count(1)
    note.get_by_role("button", name="编辑", exact=True).click()
    frame.locator("#edit-note").fill("我校订的电荷释义")
    frame.locator("#sheet-modal").get_by_role("button", name="保存", exact=True).click()
    span.click(button="right", position=point)
    frame.get_by_role("menuitem", name="翻译并批注", exact=True).click()
    expect(frame.locator("#toast")).to_have_text("这处选文已有翻译批注。")
    expect(note).to_contain_text("我校订的电荷释义")
    expect(note).to_have_count(1)
    assert len(model.prompts) == before + 2
    # A different occurrence of the same word gets its own note and meaning.
    frame.locator('[data-r="next"]').click()
    select_charge(frame, 1)
    model.started.clear()
    model.resume.clear()
    model.hold_next = True
    auto.click()
    assert model.started.wait(10)
    frame.locator("#back-dsh").click()
    page.get_by_role("button", name="论文阅读", exact=True).click()
    frame.locator(".paper-row").filter(has_text="Charge study").click()
    expect(frame.locator(".pr-pdf-text")).to_contain_text(PAGES[1])
    model.resume.set()
    expect(note.filter(has_text="服务费")).to_contain_text("/tʃɑːdʒ/")
    expect(note).to_have_count(2)
    expect(page.locator("[data-wordbook-root]")).to_have_count(0)


if __name__ == "__main__":
    run = runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    wordbook = Path(__file__).resolve().parents[2]/"dsh-wordbook"
    assert (wordbook/"package.json").is_file(), "Expected plugins/dsh-wordbook next to plugins/paper-reader-dsh."
    with tempfile.TemporaryDirectory(prefix="reader-wordbook-") as tmp, ThreadingHTTPServer(("127.0.0.1", 0), TranslationModel) as model:
        directory = Path(tmp)
        storage = directory/"vocabulary"
        base = f"http://127.0.0.1:{model.server_port}"
        patch = [{"id":"llm-deepseek", "name":"@deepseek-ai/dsh-llm-deepseek-api-key",
                  "config":{"baseURL":base, "thinking":"disabled", "models":[{"id":"reader-wordbook-test","inputModalities":["text"]}]}},
                 {"id":"wordbook", "name":"@local/dsh-wordbook",
                  "config":{"storageDir":str(storage), "provider":"deepseek-official", "model":"reader-wordbook-test"}}]
        model.prompts = []
        model.fail_next = model.hold_next = False
        model.started, model.resume = threading.Event(), threading.Event()
        threading.Thread(target=model.serve_forever, daemon=True).start()
        try:
            run(directory/"standalone", reader_alone, extra_env={"DEEPSEEK_BASE_URL":base})
            assert not model.prompts
            run(directory/"linked", lambda page:exercise(page, model, storage), json.dumps(patch), {"DEEPSEEK_BASE_URL":base},
                extra_bundles={"@local/dsh-wordbook":wordbook})
            note_storage = directory/"annotation-vocabulary"
            patch[1]["config"]["storageDir"] = str(note_storage)
            run(directory/"notes", lambda page:automatic_note(page, model, note_storage), json.dumps(patch),
                {"DEEPSEEK_BASE_URL":base}, extra_bundles={"@local/dsh-wordbook":wordbook})
        finally:
            model.shutdown()
    print("Standalone reader and optional sibling wordbook verified with a loopback model and temporary JSONL records.")
