"""Send a real drag selection through packaged Windows DSH to a loopback Messages endpoint.

No external model or user library is involved. The local provider decodes the image,
checks the two colors in the example chart, and replies only if both are present.
"""
import base64
import io
import json
import os
import re
import runpy
import tempfile
import threading
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from PIL import Image, ImageDraw
from playwright.sync_api import expect


ANSWER = r"""截图中包含**紫色和青色**两组数据。[p.1]
令 $x_1$ 与 \(x_2\) 为两组观测。比值为
\[
\frac{x_1}{x_2}
\]
分别求和。
$$
\sum_{i=1}^{n} x_i
$$
仍然保留这句话。

费用为 \$8。行内代码 `$x$ [p.1]`。

```math
\sqrt{x_1}
```

```text
\[literal\] [p.1]
```

原始标签 <em data-example>示例</em>。"""


def check_rendered_answer(answer):
    expect(answer.locator("strong")).to_have_text("紫色和青色")
    expect(answer.locator("math")).to_have_count(5)
    expect(answer.locator("math[display='block']")).to_have_count(3)
    fraction = answer.locator("mfrac")
    expect(fraction).to_be_visible()
    assert fraction.evaluate("""f => {
        const [top, bottom] = [...f.children].map(c => c.getBoundingClientRect());
        return top.width > 0 && top.bottom <= bottom.top;
    }"""), "The fraction should visibly place its numerator above its denominator"
    expect(answer.locator("msqrt")).to_be_visible()
    expect(answer.locator("code").first).to_have_text("$x$ [p.1]")
    expect(answer.locator("pre code")).to_have_text(r"\[literal\] [p.1]")
    expect(answer.locator(".cite")).to_have_text("第 1 页")
    expect(answer).to_contain_text("仍然保留这句话。")
    expect(answer).to_contain_text("费用为 $8")
    expect(answer.locator("[data-example]")).to_have_count(0)
    expect(answer).to_contain_text("<em data-example>示例</em>")


def check_rendered_question(question):
    expect(question.locator("strong")).to_have_text("两组颜色")
    expect(question.locator("math msub")).to_be_visible()


class LocalVision(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def reply(self,status,data):
        self.send_response(status)
        self.send_header("Content-Type","application/json")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def do_POST(self):
        raw=self.rfile.read(int(self.headers.get("Content-Length",0)))
        if self.path.rstrip("/").endswith("/files"):
            mime=b"Content-Type: "+self.headers["Content-Type"].encode()+b"\r\n\r\n"+raw
            for part in BytesParser(policy=policy.default).parsebytes(mime).iter_parts():
                if part.get_filename():
                    data=part.get_payload(decode=True)
                    self.server.upload=data
                    self.reply(200,{"id":"file-local-crop","type":"file","mime_type":part.get_content_type(),
                        "size_bytes":len(data),"created_at":"2026-01-05T10:00:00Z","filename":part.get_filename()})
                    return
            self.reply(400,{"error":{"message":"missing image file"}})
            return
        if not self.path.rstrip("/").endswith("/messages"):
            self.reply(404,{})
            return
        try:
            request=json.loads(raw)
            assert request["model"]=="reader-test-vision"
            parts=request["messages"][-1]["content"]
            source=next(p["source"] for p in parts if p["type"]=="image")
            binary=base64.b64decode(source["data"]) if source["type"]=="base64" else self.server.upload
            image=Image.open(io.BytesIO(binary)).convert("RGB")
            preview=image.resize((140,40))
            pixels=list(preview.getdata()) if not hasattr(preview,"get_flattened_data") else preview.get_flattened_data()
            assert all(any(sum(abs(channel-expected) for channel,expected in zip(pixel,rgb))<55 for pixel in pixels)
                       for rgb in [(103,80,157),(50,127,128)]),"chart colors missing from crop"
            self.server.last_prompt="\n".join(p["text"] for p in parts if p["type"]=="text")
            self.server.calls+=1
        except Exception as exc:
            self.server.failure=repr(exc)
            self.reply(400,{"error":{"type":"invalid_request_error","message":"loopback figure validation failed"}})
            return
        events=[
            ("message_start",{"message":{"id":"msg_local","type":"message","role":"assistant","model":request["model"],
                "content":[],"stop_reason":None,"usage":{"input_tokens":14,"output_tokens":0}}}),
            ("content_block_start",{"index":0,"content_block":{"type":"text","text":""}}),
            *(("content_block_delta",{"index":0,"delta":{"type":"text_delta","text":ANSWER[i:i+7]}})
              for i in range(0,len(ANSWER),7)),
            ("content_block_stop",{"index":0}),
            ("message_delta",{"delta":{"stop_reason":"end_turn","stop_sequence":None},"usage":{"output_tokens":12}}),
            ("message_stop",{})
        ]
        self.send_response(200)
        self.send_header("Content-Type","text/event-stream")
        self.end_headers()
        for kind,body in events:
            self.wfile.write(("event: "+kind+"\ndata: "+json.dumps(dict(type=kind,**body))+"\n\n").encode())


def exercise(page,server):
    page.set_default_timeout(20000)
    page.get_by_role("button",name="论文阅读",exact=True).click()
    frame=page.frame_locator('iframe[title="论文阅读"]')
    expect(frame.locator("#shelf-count")).to_have_text("0 篇论文")
    frame.get_by_role("button",name="打开阅读示例").click()
    chart=frame.locator(".pr-md-figure img").first
    expect(chart).to_be_visible()
    chart.evaluate("im=>im.scrollIntoView({block:'center'})")
    frame.get_by_role("button",name="框选到对话",exact=True).click()
    bounds=chart.bounding_box()
    x,y=bounds["x"],bounds["y"]
    page.mouse.move(x+1,y+1)
    page.mouse.down()
    page.mouse.move(x+bounds["width"]-1,y+bounds["height"]-1,steps=12)
    page.mouse.up()
    expect(frame.locator("#capture-list .shot img")).to_be_visible()
    expect(frame.locator("#agent-form")).to_be_visible()
    frame.locator("#agent-question").fill("请检查截图所示的实验。")
    frame.locator("#ask-agent").click()
    expect(frame.locator("#agent-status")).to_contain_text("不支持图片")
    expect(frame.locator("#capture-list .shot img")).to_be_visible()
    frame.locator("#mode-quick").click()
    frame.locator("#ask-text").fill("图中的 $x_1$ 对应哪**两组颜色**？")
    frame.locator("#mode-agent").click()
    expect(frame.locator("#agent-question")).to_have_value("请检查截图所示的实验。")
    expect(frame.locator("#capture-list .shot img")).to_be_visible()
    frame.locator("#mode-quick").click()
    expect(frame.locator("#ask-text")).to_have_value("图中的 $x_1$ 对应哪**两组颜色**？")
    if os.getenv("PAPER_READER_QA_CONTEXT_SCREENSHOT"):
        page.screenshot(path=os.environ["PAPER_READER_QA_CONTEXT_SCREENSHOT"])
    frame.locator("#send-question").click()
    expect(frame.locator("#ask-status")).to_contain_text("未声明支持图片")
    assert server.calls==0
    expect(frame.locator("#capture-list .shot img")).to_be_visible()
    frame.get_by_role("button",name="图片模型",exact=True).click()
    frame.locator("#sheet-modal").get_by_role("button",name=re.compile("reader-test-vision")).click()
    frame.get_by_text("本次发送内容",exact=True).click()
    frame.locator("#preview").click()
    expect(frame.locator("#sheet-modal .capture-preview")).to_be_visible()
    expect(frame.locator("#sheet-modal .preview-text")).to_contain_text("截图 1 [p.1]")
    assert server.calls==0
    frame.get_by_role("button",name="按此内容发送").click()
    try:
        expect(frame.locator("#turns .answer")).to_contain_text("紫色和青色",timeout=30000)
    except AssertionError as exc:
        raise AssertionError((server.failure,frame.locator("#ask-status").inner_text())) from exc
    assert server.calls==1
    expect(frame.locator("#captures-box")).to_be_hidden()
    check_rendered_answer(frame.locator("#turns .answer"))
    check_rendered_question(frame.locator("#turns .utterance"))
    frame.get_by_role("button",name="收藏到笔记").click()
    expect(frame.get_by_role("button",name="已收藏")).to_be_disabled()
    frame.locator("#tab-notes").click()
    check_rendered_answer(frame.locator("#asset-list .answer"))
    check_rendered_question(frame.locator("#asset-list .utterance"))
    frame.locator("#to-library").click()
    frame.locator("#hero-action").click()
    frame.locator("#tab-chat").click()
    check_rendered_answer(frame.locator("#turns .answer"))
    check_rendered_question(frame.locator("#turns .utterance"))
    frame.locator("#turns .capture-history").click()
    expect(frame.locator("#sheet-modal img")).to_be_visible()
    frame.get_by_role("button",name="用于本次提问").click()
    expect(frame.locator("#capture-list .shot img")).to_be_visible()
    frame.locator("#ask-text").fill("请解释框选区域中的比较条件。")
    frame.get_by_role("button",name="移除截图 1",exact=True).click()
    expect(frame.locator("#captures-box")).to_be_hidden()


def exercise_agent(page,server):
    plot=Image.new("RGB",(200,80),(103,80,157))
    ImageDraw.Draw(plot).rectangle((100,0,199,79),fill=(50,127,128))
    buf=io.BytesIO()
    plot.save(buf,format="PNG")
    quote="A comparison of baselines and controls. "*105+"FINAL REFERENCE."
    data=("![Plot](data:image/png;base64,"+base64.b64encode(buf.getvalue()).decode()+")\n\n"+
          quote+"\fThis is a different page.").encode()
    page.get_by_role("button",name="论文阅读",exact=True).click()
    frame=page.frame_locator('iframe[title="论文阅读"]')
    frame.locator("#import-file").set_input_files({"name":"Agent capture.md","mimeType":"text/markdown","buffer":data})
    chart=frame.locator(".pr-md-figure img").first
    expect(chart).to_be_visible()
    chart.evaluate("im=>im.scrollIntoView({block:'center'})")
    frame.get_by_role("button",name="框选到对话",exact=True).click()
    bounds=chart.bounding_box()
    x,y=bounds["x"],bounds["y"]
    page.mouse.move(x+1,y+1)
    page.mouse.down()
    page.mouse.move(x+bounds["width"]-1,y+bounds["height"]-1,steps=8)
    page.mouse.up()
    expect(frame.locator("#capture-list .shot img")).to_be_visible()
    frame.locator("#mode-quick").click()
    passage=frame.locator(".pr-prose p").filter(has_text="FINAL REFERENCE")
    passage.evaluate("""el=>{const r=document.createRange();r.selectNodeContents(el);
        const s=getSelection();s.removeAllRanges();s.addRange(r)}""")
    frame.locator('[data-r="ask"]').click()
    frame.locator("#ask-text").fill("Summarize the excerpt.")
    frame.get_by_text("本次发送内容",exact=True).click()
    frame.locator("#preview").click()
    expect(frame.locator("#sheet-modal .preview-text")).to_contain_text("选文 [p.1]\n"+quote)
    frame.get_by_role("button",name="返回编辑").click()
    frame.locator("#mode-agent").click()
    frame.locator('[data-r="next"]').click()
    expect(frame.locator("#agent-page")).to_have_text("第 1 页")
    expect(frame.locator("#selection-text")).to_contain_text(quote)
    frame.locator("#agent-question").fill("Interpret the attached plot.")
    frame.locator("#ask-agent").click()
    page.get_by_text("截图中包含",exact=False).last.wait_for(timeout=30000)
    assert "提问位置：阅读器第 1 页" in server.last_prompt
    assert quote in server.last_prompt and "截图 1 [p.1]" in server.last_prompt
    navigation=page.get_by_role("navigation",name="论文页码")
    navigation.get_by_role("button",name="第 1 页",exact=True).click()
    expect(frame.locator('[data-r="page"]')).to_have_value("1")
    frame.locator("#back-dsh").click()
    navigation.get_by_role("button",name="返回原阅读页 · 第 2 页",exact=True).click()
    expect(frame.locator('[data-r="page"]')).to_have_value("2")


if __name__=="__main__":
    run=runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="reader-vision-e2e-") as tmp, ThreadingHTTPServer(("127.0.0.1",0),LocalVision) as server:
        server.calls,server.failure,server.upload=0,None,None
        threading.Thread(target=server.serve_forever,daemon=True).start()
        base="http://127.0.0.1:"+str(server.server_port)
        patch=[
            {"id":"llm-deepseek","name":"@deepseek-ai/dsh-llm-deepseek-api-key","config":{
                "baseURL":base,"thinking":"disabled","models":[{"id":"reader-test-text","inputModalities":["text"]},
                    {"id":"reader-test-vision","inputModalities":["text","image"]}]}},
            {"id":"agent-default-model","name":"@deepseek-ai/dsh-agent-default-model","config":{"provider":"deepseek-official","model":"reader-test-text"}}
        ]
        try:
            run(Path(tmp),lambda page:exercise(page,server),json.dumps(patch),{"DEEPSEEK_BASE_URL":base})
            patch[1]["config"]["model"]="reader-test-vision"
            run(Path(tmp)/"agent",lambda page:exercise_agent(page,server),json.dumps(patch),{"DEEPSEEK_BASE_URL":base})
        finally:
            server.shutdown()
    print("Verified shared excerpts, original page numbers and image delivery in both modes, model switching and math in live and reopened answers.")
