"""Exercise a native DSH agent tool call with an isolated desktop profile and a loopback model."""
import json
import hashlib
import re
import runpy
import tempfile
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pymupdf
from playwright.sync_api import expect


QUESTION = "How does equation 2 use the baseline?"
START = "Equation 2 compares against the baseline."
SECRET = "The baseline was 37.625 units."
ANSWER = "The paper states 「"+SECRET+"」 [p.2]."
MATH_START = ANSWER + "\n\n" + r"**Baseline** $x_i^2$ and \(\alpha + \beta\)." + "\n\n$$\n" + r"\fr"
MATH_END = r"""ac{a}{b}
$$

\[
\sqrt{n}
\]

```math
t^3
```

Literal `$x_i$` and a code sample:

```text
$$literal$$
[p.1]
```
"""
PATH_EVIDENCE = "The final ratio was 0.71328."
PATH_ANSWER = "The final ratio was 0.71328 [p.2]."
FOLLOWUP = "Which page gave that number again?"
FOLLOWUP_ANSWER = "The baseline is on [p.2]."
QUICK = "Can I revisit the highlighted finding?"
QUICK_ANSWER = ('「A **unique finding** near the end」[p.1]. “Repeated phrase” [p.1]. '
                '「Only on the other page」[p.1]. Invalid [p.2].')


class LocalAgent(BaseHTTPRequestHandler):
    def handle(self):
        try:
            super().handle()
        except (ConnectionResetError, BrokenPipeError):
            pass  # The isolated desktop closes its idle connections on shutdown.

    def log_message(self, *_):
        pass

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        messages = req.get("messages", [])
        official = self.path.rstrip("/").endswith("/messages")
        user = next((str(m.get("content")) for m in messages if m.get("role") == "user" and QUESTION in str(m.get("content"))), "")
        history = json.dumps(messages, ensure_ascii=False)
        tools = [t.get("function", t).get("name") for t in req.get("tools", [])]
        name = "paper_reader_pages"
        tool = None
        args = {}
        path_start = next((i for i,m in enumerate(messages) if m.get("role")=="user" and self.server.path_question in str(m.get("content"))), None)
        if QUICK in history:
            self.server.quick_prompt=json.dumps(req,ensure_ascii=False)
            reply=QUICK_ANSWER
        elif path_start is not None:
            # Only consider this question's evidence. The previous turn has a different paper and answer.
            sequence = messages[path_start:]
            results = [str(m.get("content")) for m in sequence if m.get("role")=="tool" or
                       (m.get("role")=="user" and "tool_result" in str(m.get("content")))]
            if PATH_EVIDENCE in "".join(results):
                self.server.path_verified = True
                reply = PATH_ANSWER
            elif not results and "paper_reader_open_file" in tools:
                tool,args,reply = "paper_reader_open_file",{"path":self.server.paper_path},""
            elif len(results)==1 and self.server.path_doc_id in results[0]:
                tool,args,reply = name,{"docId":self.server.path_doc_id,"page":2,"limit":1},""
            else:
                self.server.problem = "Workspace document tool chain: " + str(results)[-800:] + "; tools=" + str(tools)
                reply = "The workspace paper could not be read."
        elif any(FOLLOWUP in str(m.get("content")) for m in messages if m.get("role")=="user"):
            reply = FOLLOWUP_ANSWER
        elif not user:
            reply = "Reader test session"
        elif SECRET in history and (any(m.get("role") == "tool" for m in messages) or "tool_result" in history):
            self.server.read_evidence = True
            reply = ANSWER
        else:
            match = re.search(r"paper-reader://document/([0-9a-f]{64})", user)
            if not match or SECRET in user or name not in tools:
                self.server.problem = f"Location={bool(match)}, pastedEvidence={SECRET in user}, tools={tools}"
                reply = "The reader tool or location is missing."
            else:
                has_page_one = START in history
                tool, args, reply = name, {"docId": match[1], "limit": 1}, ""
                if has_page_one:
                    args["query"] = "baseline was"
                    self.server.searched = True
                else:
                    args["page"] = 1
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        # Model events may split a TeX command right between "\fr" and "ac".
        parts = (MATH_START, MATH_END) if reply == ANSWER else (reply,)
        call_id = "call_"+uuid.uuid4().hex
        if official:
            def emit(kind, data):
                self.wfile.write(("event: " + kind + "\ndata: " + json.dumps(dict(type=kind, **data)) + "\n\n").encode())
            emit("message_start", {"message":{"id":"m_reader","type":"message","role":"assistant","model":req["model"],
                "content":[],"stop_reason":None,"usage":{"input_tokens":10,"output_tokens":0}}})
            block = {"type":"tool_use","id":call_id,"name":tool,"input":{}} if tool else {"type":"text","text":""}
            emit("content_block_start", {"index":0,"content_block":block})
            if tool:
                emit("content_block_delta", {"index":0,"delta":{"type":"input_json_delta","partial_json":json.dumps(args)}})
            else:
                for part in parts:
                    emit("content_block_delta", {"index":0,"delta":{"type":"text_delta","text":part}})
            emit("content_block_stop", {"index":0})
            emit("message_delta", {"delta":{"stop_reason":"tool_use" if tool else "end_turn","stop_sequence":None},"usage":{"output_tokens":12}})
            emit("message_stop", {})
        else:
            def chunk(delta, finish=None):
                data = {"id":"chatcmpl-reader","object":"chat.completion.chunk","created":1,"model":req.get("model"),
                        "choices":[{"index":0,"delta":delta,"finish_reason":finish}]}
                self.wfile.write(("data: " + json.dumps(data) + "\n\n").encode())
            chunk({"role":"assistant"})
            if tool:
                chunk({"tool_calls":[{"index":0,"id":call_id,"type":"function","function":{"name":tool,"arguments":json.dumps(args)}}]})
            else:
                for part in parts:
                    chunk({"content":part})
            chunk({}, "tool_calls" if tool else "stop")
            self.wfile.write(b"data: [DONE]\n\n")


def check_math(answer):
    expect(answer.locator("strong")).to_have_text("Baseline")
    expect(answer.locator("math annotation")).to_have_text([
        "x_i^2", r"\alpha + \beta", r"\frac{a}{b}", r"\sqrt{n}", "t^3",
    ])
    expect(answer.locator('math[display="block"]')).to_have_count(3)
    expect(answer.locator(".katex-html .mfrac")).to_be_visible()
    expect(answer.locator("p code")).to_have_text("$x_i$")
    expect(answer.get_by_text("$$literal$$", exact=False).last).to_be_visible()


def exercise(page, server):
    page.set_default_timeout(16000)
    entry = page.get_by_role("button", name="论文阅读", exact=True)
    entry.click()
    reader = page.frame_locator('iframe[title="论文阅读"]')
    expect(reader.locator("#shelf-count")).to_have_text("0 篇论文")
    with pymupdf.open() as pdf:
        for paragraph in [START, SECRET]:
            pdf.new_page(width=580,height=1300).insert_text((54, 72 if paragraph==START else 1160), paragraph)
        reader.locator("#import-file").set_input_files({"name":"experiment.pdf","mimeType":"application/pdf","buffer":pdf.tobytes()})
    expect(reader.locator("#paper-title")).to_contain_text("experiment")
    reader.locator("#reader-options").click()
    reader.locator("#mode-scroll").click()
    expect(reader.locator('.pr-sheet[data-page="2"] .pr-pdf-text')).to_contain_text(SECRET)
    reader.locator("#tab-chat").click()
    reader.locator("#agent-question").fill(QUESTION)
    reader.locator("#agent-anchor").fill("Equation 2")
    reader.locator("#ask-agent").click()
    answer = page.locator('[data-text-interaction-source]').filter(has_text=ANSWER).last
    try:
        expect(answer).to_be_visible(timeout=40000)
        check_math(answer)
        assert server.searched and server.read_evidence
    except Exception as error:
        raise AssertionError((server.problem, page.locator("body").inner_text()[-1400:])) from error
    entry.click()
    expect(reader.locator("#paper-title")).to_contain_text("experiment")
    expect(reader.locator('[data-r="page"]')).to_have_value('1')
    reader.locator('#back-dsh').click()
    first_nav = page.get_by_role('navigation',name='论文页码').first
    first_nav.get_by_role('button',name='收藏到笔记',exact=True).click()
    expect(first_nav.get_by_role('button',name='已收藏到笔记')).to_be_visible()
    expect(page.get_by_role('button',name='返回原阅读页 · 第 1 页')).to_have_count(2)
    expect(first_nav.get_by_role('button',name='第 1 页',exact=True)).to_have_count(0)
    first_nav.get_by_role('button',name='第 2 页',exact=True).click()
    expect(reader.locator('[data-r="page"]')).to_have_value('2')
    marker=reader.locator('.pr-sheet[data-page="2"] .pr-citation')
    expect(marker).to_be_in_viewport()
    expect(reader.locator('.pr-ink')).to_have_count(0)
    reader.get_by_role('button',name='返回跳转前的位置').click()
    expect(reader.locator('[data-r="page"]')).to_have_value('1')
    expect(marker).to_have_count(0)
    reader.locator('#back-dsh').click()
    first_nav.get_by_role('button',name='返回原阅读页 · 第 1 页').click()
    expect(reader.locator("#paper-title")).to_contain_text("experiment")
    reader.locator('#tab-notes').click()
    kept=reader.locator('.asset-card').filter(has_text=QUESTION)
    expect(kept).to_have_count(1)
    expect(kept).to_contain_text(SECRET)
    kept.locator('.answer .cite').click()
    expect(marker).to_be_in_viewport()
    kept.locator('.answer-back').click()
    expect(reader.locator('[data-r="page"]')).to_have_value('1')
    expect(kept).not_to_contain_text('paper-reader://document/')
    expect(kept).to_contain_text('#智能体')
    reader.locator("#tab-chat").click()
    expect(reader.locator("#agent-page")).to_contain_text("1")
    reader.locator("#back-dsh").click()
    check_math(answer)
    composer = page.locator('[contenteditable="true"][role="textbox"]:visible').first
    composer.fill(FOLLOWUP)
    composer.press("Enter")
    followup=page.get_by_role('navigation',name='论文页码').nth(1)
    followup.get_by_role('button',name='第 2 页',exact=True).click()
    expect(reader.locator('#paper-title')).to_contain_text('experiment')
    expect(reader.locator('[data-r="page"]')).to_have_value('2')
    reader.locator('#back-dsh').click()
    composer.fill(server.path_question)
    composer.press("Enter")
    try:
        expect(page.get_by_text(PATH_ANSWER, exact=False).first).to_be_visible(timeout=45000)
        assert server.path_verified
    except Exception as error:
        raise AssertionError((server.problem,page.locator("body").inner_text()[-1800:])) from error
    page.reload()
    expect(page.get_by_text(PATH_ANSWER, exact=False).first).to_be_visible(timeout=25000)
    check_math(answer)
    # Each persisted turn resolves its own source even after another paper was read.
    navs=page.get_by_role('navigation',name='论文页码')
    expect(navs).to_have_count(3)
    navs.last.get_by_role('button',name='第 2 页',exact=True).click()
    expect(reader.locator('#paper-title')).to_contain_text('path-test')
    expect(reader.locator('[data-r="page"]')).to_have_value('2')
    reader.locator('#back-dsh').click()
    navs.first.get_by_role('button',name='第 2 页',exact=True).click()
    expect(reader.locator('#paper-title')).to_contain_text('experiment')
    expect(reader.locator('[data-r="page"]')).to_have_value('2')
    expect(marker).to_be_in_viewport()
    reader.locator('#back-dsh').click()
    # The source button on the original user message is available before a reply.
    page.get_by_role('button',name='返回原阅读页 · 第 1 页').first.click()
    expect(reader.locator('[data-r="page"]')).to_have_value('1')
    exercise_quick(reader,server)


def exercise_quick(reader,server):
    reader.locator('#to-library').click()
    data=("Repeated phrase in a paragraph.\n\n"*48+
          "A **unique finding** near the end.\fOnly on the other page.").encode()
    reader.locator("#import-file").set_input_files({"name":"quick.md","mimeType":"text/markdown","buffer":data})
    expect(reader.locator("#paper-title")).to_contain_text("quick")
    expect(reader.locator('.pr-sheet[data-page="2"]')).to_contain_text("Only on the other page.")
    reader.locator("#tab-chat").click()
    reader.locator("#mode-quick").click()
    reader.locator("#ask-text").fill(QUICK)
    reader.locator("#send-question").click()
    answer=reader.locator("#turns .answer")
    expect(answer).to_contain_text("该页未核对",timeout=24000)
    assert "「原文短句」[p.N]" in server.quick_prompt
    links=answer.locator('.cite:not(.answer-back)')
    expect(links).to_have_count(3)
    stage=reader.locator('.pr-stage')
    initial=stage.evaluate('el=>el.scrollTop')
    links.nth(0).click()
    marker=reader.locator('.pr-sheet[data-page="1"] .pr-citation')
    expect(marker.first).to_be_in_viewport()
    assert stage.evaluate('el=>el.scrollTop')>initial+350
    answer.locator('.answer-back').click()
    expect(marker).to_have_count(0)
    assert abs(stage.evaluate('el=>el.scrollTop')-initial)<3
    for index,reason in [(1,'出现多次'),(2,'未找到相同的原文')]:
        links.nth(index).click()
        expect(reader.locator('#toast')).to_contain_text(reason)
        expect(reader.locator('[data-r="page"]')).to_have_value('1')
        expect(reader.locator('.pr-citation')).to_have_count(0)
    reader.locator('#to-library').click()
    reader.locator('.paper-row').filter(has_text='quick').click()
    reader.locator('#tab-chat').click()
    links.nth(0).click()
    expect(marker.first).to_be_in_viewport()
    expect(marker).to_have_count(0,timeout=8000)


if __name__ == "__main__":
    run = runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="reader-agent-e2e-") as tmp, ThreadingHTTPServer(("127.0.0.1", 0), LocalAgent) as server:
        server.problem, server.read_evidence, server.searched = "", False, False
        server.path_verified = False
        docs = Path(tmp)/"documents"
        docs.mkdir()
        paper = Path(tmp)/"outside-workspace"/"path-test.pdf"
        paper.parent.mkdir(parents=True)
        with pymupdf.open() as pdf:
            for paragraph in ["Workspace source document.",PATH_EVIDENCE]:
                pdf.new_page().insert_text((54,72),paragraph)
            pdf.save(paper)
        server.path_doc_id = hashlib.sha256(paper.read_bytes()).hexdigest()
        server.paper_path = paper.as_posix()
        server.path_question = f"Read {server.paper_path}. Which ratio is reported on page 2?"
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = "http://127.0.0.1:" + str(server.server_port)
        patch = [
            {"id":"workspace-controller","name":"@deepseek-ai/dsh-api-workspace-controller",
             "config":{"documentsDirectory":str(docs)}},
            {"id":"llm-deepseek","name":"@deepseek-ai/dsh-llm-deepseek-api-key","config":{
                "baseURL":base,"thinking":"disabled","models":[{"id":"reader-test-agent","inputModalities":["text"]}]}},
            {"id":"agent-default-model","name":"@deepseek-ai/dsh-agent-default-model","config":{"provider":"deepseek-official","model":"reader-test-agent"}},
        ]
        try:
            run(Path(tmp), lambda page: exercise(page, server), json.dumps(patch), {"DEEPSEEK_BASE_URL":base})
        finally:
            server.shutdown()
    print("Native agent and quick answers verified quote navigation, page fallback, workspace tools, streamed math and reloaded history.")
