"""Verify the built-in translation card, JSONL wordbook and selection annotations in DSH."""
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
CHAT_SENTENCE = "Copper wire conducts charge."


class TranslationModel(BaseHTTPRequestHandler):
    def handle(self):
        try:
            super().handle()
        except (ConnectionResetError, BrokenPipeError):
            pass  # The temporary desktop closes keep-alive sockets at shutdown.

    def log_message(self, *_):
        pass

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        prompt = json.dumps(request["messages"], ensure_ascii=False)
        if self.server.hold_next:
            self.server.hold_next = False
            self.server.started.set()
            assert self.server.resume.wait(15)
        if "conductors" in prompt:
            translation = TRANSLATIONS[0]
        elif "invoice" in prompt:
            translation = TRANSLATIONS[1]
        elif "Copper" in prompt:
            translation = "铜"
        else:
            translation = "缺少原句"
        background = f"第 {len(self.server.prompts)+1} 次语境解释。"
        result = json.dumps({"kind":"word", "language":"en", "targetLanguage":"zh-Hans",
                             "translation":"" if self.server.fail_next else translation,
                             "phonetic":"/tʃɑːdʒ/", "background":background}, ensure_ascii=False)
        self.server.fail_next = False
        if request.get("tools"):
            result = CHAT_SENTENCE
        else:
            self.server.prompts.append(prompt)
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
    # Select the exact PDF text offsets even when a saved, clickable mark covers the word.
    point = span.evaluate("""el => {
        const range = document.createRange(), start = el.textContent.indexOf('charge');
        range.setStart(el.firstChild, start);
        range.setEnd(el.firstChild, start + 6);
        const box = range.getBoundingClientRect(), span = el.getBoundingClientRect();
        getSelection().removeAllRanges();getSelection().addRange(range);
        return {x: box.x + box.width / 2 - span.x, y: box.y + box.height / 2 - span.y};
    }""")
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


def open_translation(page, frame, index, context_menu=False, marked=False):
    span, point = select_charge(frame, index)
    bar = frame.locator('[data-r="actions"]')
    expect(bar.get_by_role("button", name="翻译", exact=True)).to_be_visible()
    expect(bar.get_by_role("button", name=re.compile("手写翻译批注|翻译并批注"))).to_have_count(0)
    if context_menu or marked:
        span.click(button="right", position=point)
        menu = frame.get_by_role("menu", name="原文操作")
        expect(menu.get_by_role("menuitem", name=re.compile("翻译"))).to_have_count(1)
        menu.get_by_role("menuitem", name="翻译", exact=True).click()
    else:
        bar.get_by_role("button", name="翻译", exact=True).click()
    card = page.locator("[data-wordbook-root]")
    expect(card).to_be_visible()
    return card


def close_card(card):
    card.get_by_role("button", name=re.compile("关闭|close", re.I)).click()
    expect(card).to_have_count(0)


def translation_button(card):
    return card.get_by_role("button", name=re.compile("翻译并批注|translate and annotate", re.I))


def saved_button(card):
    return card.get_by_role("button", name=re.compile("已加入批注|已添加批注|已批注|annotat.*added|annotat.*saved", re.I))


def check_record(record, uri, page_index):
    assert record["schema"] == "dsh.wordbook.entry"
    assert record["origin"]["surface"] == "paper-reader"
    assert record["text"] == "charge" and record["translation"] == TRANSLATIONS[page_index]
    assert record["phonetic"] == "/tʃɑːdʒ/"
    source = record["context"]
    assert "Charge study" in source["pageTitle"], source
    assert source["pagePath"] == f"{uri}#page={page_index + 1}", source
    assert PAGES[page_index] in source["snippet"] and PAGES[1 - page_index] not in source["snippet"], source


def exercise(page, model, storage):
    page.set_default_timeout(15000)
    frame, uri = open_paper(page)
    frame.locator("body").evaluate("""() => paperReader.call('setPrefs',{prefs:{annotationDefaults:{
        translation:{group:'method',tags:['生词'],color:'#337788'}
    }}})""")
    frame.locator("#back-dsh").click()
    page.get_by_role("button", name="论文阅读", exact=True).click()
    frame.locator(".paper-row").filter(has_text="Charge study").click()
    fullscreen = frame.locator("#toggle-fullscreen")
    fullscreen.click()
    expect(fullscreen).to_have_attribute("aria-label","退出全屏")

    # Select first, without performing either a lookup or a write.
    select_charge(frame, 0)
    expect(page.locator("[data-wordbook-root]")).to_have_count(0)
    assert not model.prompts and not entries(storage)
    model.fail_next = True
    card = open_translation(page, frame, 0, context_menu=True)
    expect(card).to_contain_text("未返回有效译文")
    expect(frame.locator(".asset-card")).to_have_count(0)
    assert not entries(storage)
    retry = card.get_by_role("button", name=re.compile(r"^重试$|^retry$", re.I))
    retry.click()
    expect(card).to_contain_text(TRANSLATIONS[0])
    expect(frame.locator('[data-r="actions"]')).to_be_hidden()
    expect(card.locator('.wb-more')).to_have_attribute('aria-expanded','false')
    # The card is in DSH's overlay while the selection is inside the sandbox.
    panel=page.locator('iframe[title="论文阅读"]').bounding_box()
    anchor=frame.locator('.pr-stage').evaluate('()=>getSelection().getRangeAt(0).getBoundingClientRect().toJSON()')
    rect=card.bounding_box()
    assert abs(rect['y']-panel['y']-anchor['bottom']-8)<3, (rect,anchor)
    assert abs(rect['x']+rect['width']/2-panel['x']-anchor['x']-anchor['width']/2)<3
    expect(card.locator("[data-wordbook-source]")).to_contain_text(re.compile(r"Charge study.*(?:第\s*1\s*页|Page 1)", re.I))
    assert len(model.prompts) == 2 and len(entries(storage)) == 1
    check_record(entries(storage)[0], uri, 0)
    close_card(card)
    assert frame.locator('[data-r="translate"]').evaluate("el=>el.ownerDocument.getSelection().toString().trim()") == "charge"

    # A new selection on the paper replaces the old floating card with the toolbar.
    card = open_translation(page, frame, 0)
    expect(card).to_contain_text(TRANSLATIONS[0])
    frame.locator(".pr-pdf-text span").filter(has_text=PAGES[0]).first.dblclick(position={"x":6,"y":6})
    expect(card).to_have_count(0)
    expect(frame.locator('[data-r="actions"]')).to_be_visible()

    # An open result is bound to the original selection, even after changing pages.
    card = open_translation(page, frame, 0)
    expect(card).to_contain_text(TRANSLATIONS[0])
    expect(frame.locator(".asset-card")).to_have_count(0)
    frame.locator(".pr-stage").press("ArrowRight")
    expect(frame.locator(".pr-pdf-text")).to_contain_text(PAGES[1])
    translation_button(card).click()
    expect(saved_button(card)).to_be_disabled()
    note = frame.locator(".asset-card")
    expect(note).to_contain_text(TRANSLATIONS[0])
    expect(note).to_contain_text("/tʃɑːdʒ/")
    expect(note).to_contain_text("#翻译")
    expect(note).to_contain_text("#生词")
    expect(note).to_contain_text("波浪线")
    expect(note).to_have_attribute("data-group","method")
    expect(note).to_have_css("border-left-color","rgb(51, 119, 136)")
    expect(frame.locator(".pr-ink")).to_have_count(0)
    assert len(model.prompts) == 2 and len(entries(storage)) == 1
    close_card(card)
    frame.locator(".pr-stage").press("Control+z")
    expect(note).to_have_count(0)
    expect(frame.locator("#history-redo")).to_be_enabled()
    frame.locator(".pr-stage").press("Control+y")
    expect(note).to_contain_text(TRANSLATIONS[0])
    assert len(model.prompts) == 2 and len(entries(storage)) == 1
    fullscreen.click()
    frame.locator('[data-r="prev"]').click()
    expect(frame.locator(".pr-ink")).to_have_count(1)
    note.get_by_role("button", name="编辑", exact=True).click()
    frame.locator("#edit-note").fill("我校订的电荷释义")
    frame.locator("#sheet-modal").get_by_role("button", name="保存", exact=True).click()
    expect(frame.locator("#sheet-modal")).to_be_hidden()
    expect(note).to_contain_text("我校订的电荷释义")
    card = open_translation(page, frame, 0,marked=True)
    expect(saved_button(card)).to_be_disabled()
    expect(note).to_contain_text("我校订的电荷释义")
    assert len(model.prompts) == 2 and len(entries(storage)) == 1
    close_card(card)

    # Changing papers while translating must never attach the result to the new paper.
    frame.locator('[data-r="next"]').click()
    model.hold_next = True
    card = open_translation(page, frame, 1)
    assert model.started.wait(10)
    frame.locator("#to-library").click()
    frame.locator("#import-file").set_input_files({"name":"Other.txt","mimeType":"text/plain","buffer":b"Another document."})
    expect(frame.locator(".pr-prose")).to_contain_text("Another document.")
    model.resume.set()
    expect(card).to_contain_text(TRANSLATIONS[1])
    translation_button(card).click()
    expect(saved_button(card)).to_be_disabled()
    expect(frame.locator(".asset-card")).to_have_count(0)
    close_card(card)
    frame.locator("#to-library").click()
    frame.locator(".paper-row").filter(has_text="Charge study").click()
    expect(frame.locator(".asset-card")).to_have_count(2)
    expect(frame.locator(".asset-card").filter(has_text=TRANSLATIONS[1])).to_contain_text("/tʃɑːdʒ/")
    records=entries(storage)
    assert len(model.prompts) == 3 and len(records) == 2
    check_record(records[1], uri, 1)
    card = open_translation(page, frame, 1,marked=True)
    expect(saved_button(card)).to_be_disabled()
    card.locator(".wb-more").click()
    card.get_by_role("button", name=re.compile("重新翻译|translate again", re.I)).click()
    expect(card).to_contain_text("第 4 次语境解释。")
    assert len(model.prompts) == 4 and len(entries(storage)) == 3
    check_record(entries(storage)[2],uri,1)
    close_card(card)


def check_chat(page, frame, model, storage, legacy_storage):
    # Exercise DSH's real selection interactions in a chat, with either installation.
    frame.locator("#tab-chat").click()
    frame.locator("#agent-question").fill("Give the short example for the translator.")
    frame.locator("#ask-agent").click()
    source = page.locator("[data-text-interaction-source]").filter(has_text=CHAT_SENTENCE).last
    expect(source).to_be_visible(timeout=35000)
    text = source.get_by_text(CHAT_SENTENCE,exact=True).last
    text.dblclick(position={"x":10,"y":8})
    assert text.evaluate("el=>el.ownerDocument.getSelection().toString().trim()") == "Copper"
    text.click(button="right",position={"x":10,"y":8})
    action=page.locator("[data-wordbook-action]")
    expect(action).to_have_count(1)
    before=len(model.prompts)
    action.click()
    card=page.locator("[data-wordbook-root]")
    expect(card).to_have_count(1)
    expect(card).to_contain_text("铜")
    expect(translation_button(card)).to_have_count(0)
    records=entries(storage)+entries(legacy_storage)
    written=[record for record in records if record["text"]=="Copper"]
    assert len(model.prompts)==before+1 and len(written)==1, written
    assert written[0]["origin"]["surface"]=="web-ui"


if __name__ == "__main__":
    run = runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    wordbook = Path(__file__).resolve().parents[2]/"dsh-wordbook"
    with tempfile.TemporaryDirectory(prefix="reader-wordbook-") as tmp, ThreadingHTTPServer(("127.0.0.1",0),TranslationModel) as model:
        directory=Path(tmp)
        base=f"http://127.0.0.1:{model.server_port}"
        route={"provider":"deepseek-official","model":"reader-wordbook-test"}
        patch=[{"id":"llm-deepseek","name":"@deepseek-ai/dsh-llm-deepseek-api-key",
                "config":{"baseURL":base,"thinking":"disabled","models":[{"id":route["model"],"inputModalities":["text"]}]}},
               {"id":"agent-default-model","name":"@deepseek-ai/dsh-agent-default-model","config":route},
               {"id":"workspace-controller","name":"@deepseek-ai/dsh-api-workspace-controller",
                "config":{"documentsDirectory":str(directory/"documents")}}]
        (directory/"documents").mkdir()
        threading.Thread(target=model.serve_forever,daemon=True).start()
        try:
            for mode in ("reader", "with-wordbook"):
                instance=directory/mode
                legacy=instance/"legacy-vocabulary"
                storage=instance/"dsh"/"wordbook" if mode=="reader" else instance/"custom-vocabulary"
                config_file=instance/"dsh"/"paper-reader"/"wordbook.json"
                bundles={}
                additions=[]
                if mode=="with-wordbook":
                    config_file.parent.mkdir(parents=True)
                    config_file.write_text(json.dumps({"storageDir":str(storage),**route}),encoding="utf-8")
                    bundles={"@local/dsh-wordbook":wordbook}
                    additions=[{"id":"wordbook","name":"@local/dsh-wordbook","config":{"storageDir":str(legacy),**route}}]
                model.prompts=[]
                model.fail_next=model.hold_next=False
                model.started,model.resume=threading.Event(),threading.Event()

                def check(page):
                    exercise(page,model,storage)
                    assert not entries(legacy)
                    assert json.loads(config_file.read_text(encoding="utf-8"))["storageDir"]==("" if mode=="reader" else str(storage))
                    check_chat(page,page.frame_locator('iframe[title="论文阅读"]'),model,storage,legacy)

                run(instance,check,json.dumps(patch+additions),{"DEEPSEEK_BASE_URL":base},extra_bundles=bundles)
                print(f"{mode}: verified translation, vocabulary, original selection and chat.",flush=True)
        finally:
            model.shutdown()
