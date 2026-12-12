"""Exercise explicit and named PDF destinations, source positions, selections and a web link."""
import base64
import html
import os
import runpy
from pathlib import Path

import pymupdf
from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
asset = runpy.run_path(str(Path(__file__).with_name("reader-browser.py")))["get_asset"]
WEB = "https://publisher.example.test/article?q=links#references"
PRINTED = "https://paper.example.test/paper?fig=2"
DOI = "https://doi.org/10.1234/PAPER(2)"


def fixture():
    with pymupdf.open() as doc:
        for _ in range(3):
            doc.new_page(width=440, height=1000)
        page = doc[0]
        for y, label in [(205, "Results in section 2"), (245, "Named destination"),
                         (285, "https://displayed.example.test/item"), (355, PRINTED+"."), (390, "(doi: 10.1234/PAPER(2)).")]:
            page.insert_text((40, y), label)
        page.insert_link({"kind": pymupdf.LINK_GOTO, "from": pymupdf.Rect(37,190,160,210), "page": 1, "to": pymupdf.Point(40,550)})
        page.insert_link({"kind": pymupdf.LINK_GOTO, "from": pymupdf.Rect(37,230,160,250), "page": 2})
        page.insert_link({"kind": pymupdf.LINK_URI, "from": pymupdf.Rect(37,270,260,290), "uri": WEB})
        page.insert_link({"kind": pymupdf.LINK_URI, "from": pymupdf.Rect(37,310,160,330), "uri":"file:///private/should-not-open"})
        # Replace the second direct page reference with a named destination in the document's name tree.
        page = doc.reload_page(page)
        named = page.get_links()[1]["xref"]
        doc.xref_set_key(named, "A", "<< /S /GoTo /D (result) >>")
        doc.xref_set_key(doc.pdf_catalog(), "Names", f"<</Dests <</Names [(result) [{doc.page_xref(2)} 0 R /XYZ 40 340 null]]>>>>")
        return base64.b64encode(doc.tobytes()).decode()


def main(browser):
    context = browser.new_context(viewport={"width":760,"height":630})
    context.route("https://**/*", lambda route: route.fulfill(body="Publisher fixture",content_type="text/plain"))
    page = context.new_page()
    page.expose_function("loadAsset", asset)
    css = "".join((ROOT/"ui"/name).read_text("utf8") for name in ["reader.css", "selection.css"])
    markup = '<meta charset="utf-8"><style>body{margin:0}#view{height:100vh}' + css + '</style><div id="view"></div>'
    for script in ["page-text.cjs","asset-tags.cjs","mark-geometry.cjs","selection.js","reader.js"]:
        markup += "<script>" + (ROOT/"ui"/script).read_text("utf8") + "</script>"
    markup += "<script>window.viewer=createPaperReader(document.getElementById('view'),{loadPdfAsset:loadAsset});</script>"
    page.set_content('<iframe sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" style="width:100%;height:590px" srcdoc="'+html.escape(markup,quote=True)+'"></iframe>')
    frame = page.frames[-1]
    frame.evaluate("data => viewer.open({data,kind:'pdf'})", fixture())
    links = frame.locator(".pr-pdf-link")
    expect(links).to_have_count(5)
    assert set(links.evaluate_all("nodes=>nodes.filter(n=>n.target==='_blank').map(n=>n.href)")) == {WEB,PRINTED,DOI}
    stage = frame.locator(".pr-stage")
    stage.evaluate("s=>s.scrollTop=175")
    source = stage.evaluate("s=>s.scrollTop")
    links.nth(0).click()
    expect(frame.locator('[data-r="page"]')).to_have_value("2")
    frame.wait_for_function("document.querySelector('.pr-stage').scrollTop>700")
    frame.get_by_role("button",name="返回跳转前的位置").click()
    expect(frame.locator('[data-r="page"]')).to_have_value("1")
    frame.wait_for_function("(y)=>Math.abs(document.querySelector('.pr-stage').scrollTop-y)<2",arg=source)
    # A named target also works from the keyboard. Link history belongs to the open paper.
    links.nth(1).focus()
    links.nth(1).press("Enter")
    expect(frame.locator('[data-r="page"]')).to_have_value("3")
    frame.wait_for_function("document.querySelector('.pr-stage').scrollTop>800")
    frame.get_by_role("button",name="返回跳转前的位置").click()
    expect(links).to_have_count(5)
    # A drag starting on linked text can still be used by the annotation/AI controls.
    start = frame.get_by_text("Results in section 2",exact=True).bounding_box()
    page.mouse.move(start["x"]+1,start["y"]+start["height"]*.5)
    page.mouse.down()
    page.mouse.move(start["x"]+start["width"]*.8,start["y"]+start["height"]*.5,steps=12)
    page.mouse.up()
    expect(frame.locator('[data-r="actions"]')).to_be_visible()
    assert "Results" in frame.evaluate("getSelection().toString()")
    expect(frame.locator('[data-r="page"]')).to_have_value("1")
    frame.evaluate("getSelection().removeAllRanges()")
    for url in [WEB,PRINTED,DOI]:
        with context.expect_page() as opened:
            frame.get_by_role("link",name=url,exact=True).click()
        opened.value.wait_for_url(url)
    expect(frame.locator('[data-r="page"]')).to_have_value("1")
    frame.evaluate("()=>viewer.open({kind:'text',data:'another paper'})")
    expect(frame.get_by_role("button",name="返回跳转前的位置")).not_to_be_visible()
    context.close()


if __name__ == "__main__":
    with sync_playwright() as api:
        executable=os.getenv("PAPER_READER_BROWSER")
        if not executable and os.getenv("LOCALAPPDATA"):
            bins=sorted(Path(os.environ["LOCALAPPDATA"],"ms-playwright").glob("chromium_headless_shell-*/**/chrome-headless-shell.exe"))
            executable=str(bins[-1]) if bins else None
        with api.chromium.launch(executable_path=executable) as browser:
            main(browser)
    print("PDF destinations, return position, linked text selection and external navigation passed.")
