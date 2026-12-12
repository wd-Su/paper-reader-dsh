"""Browser regression for native PDF layout, selection anchors, navigation and reflow.

Run with python test/reader-browser.py after installing Playwright, PyMuPDF, Pillow and
Chromium (or set PAPER_READER_BROWSER to a Chromium executable).
"""
import base64
import html
import io
import os
import re
from pathlib import Path

import pymupdf
from PIL import Image
from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
PDFJS = ROOT / "node_modules" / "pdfjs-dist"


def pdf_fixture():
    document = pymupdf.open()
    for title, body in [
        ("Reading with evidence", "Notes survive across reading sessions."),
        ("Method", "A retained observation is evidence."),
    ]:
        page = document.new_page(width=430, height=560)
        page.insert_text((36, 70), title, fontsize=24)
        page.insert_text((36, 112), body, fontsize=13)
        page.insert_text((36, 138), "论文原文与证据", fontname="china-s", fontsize=13)
        if title == "Reading with evidence":
            page.insert_text((36, 168), "multi", fontsize=13)
            next_x = 36 + pymupdf.get_text_length("multi", fontsize=13)
            page.insert_text((next_x, 168), "span", fontname="hebo", fontsize=13)
            page.insert_text((255, 168), "COLUMN", fontsize=13)
            page.insert_text((36, 189), "nextline", fontsize=13)
    scan = document.new_page(width=430, height=560)
    scan.draw_rect(pymupdf.Rect(25, 25, 240, 60), fill=(.77, .77, .85))
    photo = io.BytesIO()
    Image.new("RGB", (40, 30), (35, 101, 196)).save(photo, format="JPEG2000")
    scan.insert_image(pymupdf.Rect(50, 100, 250, 250), stream=photo.getvalue())
    # Render the printed text to pixels first, just as a scanner would, then
    # add matching invisible selectable text. Exercise full-page and tiled OCR.
    with pymupdf.open() as source:
        print_page = source.new_page(width=430, height=560)
        lines = [(80, "Searchable scan text"), (205, "Another line of searchable text")]
        for y, text in lines:
            print_page.insert_text((42, y), text, fontsize=14)
        for tiles in [[print_page.rect], [(24, 20, 406, 160), (24, 160, 406, 540)]]:
            scanned = document.new_page(width=430, height=560)
            for tile in tiles:
                pixels = print_page.get_pixmap(clip=tile)
                scanned.insert_image(tile, stream=pixels.tobytes("png"))
            for y, text in lines:
                scanned.insert_text((42, y), text, fontsize=14, render_mode=3)
            scanned.insert_image((260, 95, 360, 170), stream=photo.getvalue())
            scanned.insert_text((274, 118), "Photo label", fontsize=10)
    document.set_toc([[1, "Introduction", 1], [2, "Method", 2], [3, "Scanned figure", 3],
                      [1, "References", 4], [2, "Tables", 5], [1, "Appendices", -1], [2, "Glossary", 5]])
    raw = document.tobytes()
    document.close()
    return base64.b64encode(raw).decode()


def get_asset(name):
    path = PDFJS / ("build" if "/" not in name else "") / name
    return base64.b64encode(path.read_bytes()).decode()


def check_ocr_selection(tab, frame):
    sheet = frame.locator(".pr-sheet")
    dialog = frame.locator(".pr-fig-dialog")
    for n in (4, 5):
        frame.evaluate("n=>v.goTo(n)", n)
        frame.locator('[data-r="figures"]').click()
        dialog.locator(f'button[data-fig^="pdf-{n}-"]').first.wait_for()
        if n == 4:
            dialog.get_by_title("整页图像", exact=True).click()
            dialog.locator(".pr-fg-art .pr-fg-image").wait_for()
        dialog.locator('[data-f="close"]').click()

        def point(x, y):
            box = sheet.bounding_box()
            return box["x"] + x * box["width"] / 430, box["y"] + y * box["height"] / 560

        # Both the OCR text and the gaps on its raster remain in reading mode.
        for y in (110, 220):
            tab.mouse.move(*point(90, y))
            assert "pr-over-figure" not in sheet.get_attribute("class")
            tab.mouse.click(*point(90, y))
            assert not dialog.is_visible()
        span = sheet.get_by_text("Searchable scan text", exact=True)
        span.hover()
        assert span.evaluate("el=>getComputedStyle(el).cursor") == "text"
        span.dblclick(position={"x": 12, "y": 8})
        assert not dialog.is_visible()
        assert frame.evaluate("getSelection().toString().trim()") == "Searchable"
        frame.locator('[data-r="selectionMore"]').click()
        frame.locator('[data-r="evidence"]').click()
        assert frame.evaluate("saved.quote") == "Searchable" and frame.evaluate("saved.page") == n
        box = span.bounding_box()
        middle = box["y"] + box["height"] / 2
        tab.mouse.move(box["x"] + 1, middle)
        tab.mouse.down()
        tab.mouse.move(box["x"] + box["width"] - 1, middle, steps=10)
        tab.mouse.up()
        frame.locator('[data-r="selectionMore"]').click()
        frame.locator('[data-r="evidence"]').click()
        quote = frame.evaluate("saved.quote")
        assert "scan text" in quote, quote
        assert frame.evaluate("saved.anchor.rects") and not dialog.is_visible()
        # Visible words on a separate photograph are selectable. The rest of
        # that photograph still opens directly, even on the page with OCR.
        label = sheet.get_by_text("Photo label", exact=True)
        label.dblclick(position={"x": 8, "y": 6})
        assert frame.evaluate("getSelection().toString().trim()") == "Photo"
        assert not dialog.is_visible()
        frame.locator('[data-r="selectionMore"]').click()
        frame.locator('[data-r="evidence"]').click()
        tab.mouse.move(*point(310, 135))
        assert "pr-over-figure" in sheet.get_attribute("class")
        tab.mouse.click(*point(310, 135))
        dialog.locator(".pr-fg-art .pr-fg-image").wait_for()
        assert dialog.locator('[data-f="caption"]').inner_text() == "页内插图"
        dialog.locator('[data-f="close"]').click()

def check_wheel(page, frame):
    stage = frame.locator(".pr-stage")
    sheet = frame.locator(".pr-sheet")
    fit = frame.locator('[data-r="fit"]')
    stage.evaluate("el=>{el.scrollTop=el.scrollHeight/4}")
    bounds = stage.bounding_box()
    x, y = bounds["x"] + bounds["width"] * .62, bounds["y"] + bounds["height"] * .43
    def position():
        box = sheet.bounding_box()
        return (x - box["x"]) / box["width"], (y - box["y"]) / box["height"]

    session = page.context.new_cdp_session(page)
    def wheel(dy, modifiers=2):
        session.send("Input.dispatchMouseEvent", {
            "type":"mouseWheel", "x":x, "y":y, "deltaX":0, "deltaY":dy, "modifiers":modifiers,
        })
    def settled(percent):
        frame.wait_for_function("""percent => {
          const sheet=document.querySelector('.pr-sheet');
          return document.querySelector('[data-r="fit"] span').textContent === percent &&
            !sheet.style.zoom && sheet.querySelector('.pr-pdf-text span');
        }""",arg=percent)

    before = position()
    width = frame.locator(".pr-canvas").evaluate("el=>el.width")
    wheel(-100)
    wheel(-100)
    settled("132%")
    assert frame.locator(".pr-canvas").evaluate("el=>el.width") > width * 1.30
    assert max(abs(a-b) for a,b in zip(before,position())) < .003
    assert stage.evaluate("el=>el.scrollLeft") > 0
    top = stage.evaluate("el=>el.scrollTop")
    wheel(120, modifiers=0)
    frame.wait_for_function("top=>document.querySelector('.pr-stage').scrollTop>top",arg=top)
    assert fit.inner_text() == "132%"
    wheel(-5000)
    settled("300%")
    wheel(5000)
    settled("50%")
    fit.click()
    settled("100%")
    stage.evaluate("el=>el.scrollTo(0,0)")
    session.detach()


def check_outline(frame):
    directory = frame.locator('[data-r="outline"]')
    panel = frame.locator('[data-r="outlineList"]')
    number = frame.locator('[data-r="page"]')

    def toggle(title):
        return panel.get_by_role("button", name=re.compile(title)).and_(panel.locator("button[aria-expanded]"))

    def chapter(title):
        return panel.get_by_role("button", name=title, exact=True)

    directory.click()
    expect(toggle("Introduction")).to_have_attribute("aria-expanded", "false")
    expect(chapter("Method")).to_be_hidden()
    expect(chapter("References")).to_be_visible()
    expect(chapter("Tables")).to_be_hidden()
    toggle("Introduction").press("Enter")
    expect(toggle("Method")).to_have_attribute("aria-expanded", "false")
    expect(chapter("Scanned figure")).to_be_hidden()
    toggle("Method").click()
    toggle("References").click()
    expect(chapter("Tables")).to_be_visible()
    toggle("Introduction").press("Space")
    expect(chapter("Scanned figure")).to_be_hidden()
    expect(chapter("Tables")).to_be_visible()
    expect(number).to_have_value("1")
    directory.click()
    directory.click()
    expect(toggle("Introduction")).to_have_attribute("aria-expanded", "false")
    expect(chapter("Tables")).to_be_visible()
    toggle("Introduction").click()
    expect(chapter("Scanned figure")).to_be_visible()
    chapter("Method").click()
    expect(number).to_have_value("2")
    expect(panel).to_be_hidden()
    directory.click()
    chapter("Scanned figure").click()
    expect(number).to_have_value("3")
    expect(panel).to_be_hidden()


def check(browser):
    p = browser.new_page(viewport={"width": 880, "height": 730})
    requested = []
    def asset(name):
        requested.append(name)
        return get_asset(name)
    p.expose_function("asset", asset)
    inner = """<html><head><meta charset="utf-8"><style>
    body { margin:0 } #viewer { height:100vh } CSS</style></head>
    <body><main id="viewer"></main>VENDOR<script>JS</script>
    <script>window.translations=[];window.v=createPaperReader(document.querySelector('main'),{
    loadPdfAsset:window.asset,onAnnotate:(x,kind)=>{window.saved=x;window.annotationKind=kind;},onAsk:x=>window.asked=x,
    onTranslate:(passage,selection)=>{window.translations.push(passage);window.translationSelection=selection;},
    onBookmark:x=>window.bookmark=x,onMarkClick:id=>window.picked=id});</script></body></html>"""
    inner = inner.replace("JS", (ROOT / "ui/reader.js").read_text("utf-8"))
    scripts = ["vendor/notes/markdown-it.js", "vendor/notes/katex.js",
               "vendor/notes/texmath.js", "prose.js", "pdf-figures.js", "page-text.cjs","asset-tags.cjs","mark-geometry.cjs","markdown-figures.js", "figure-viewer.js","selection.js"]
    inner = inner.replace("VENDOR", "".join("<script>" + (ROOT / "ui" / name)
                        .read_text("utf-8").replace("</script", "<\\/script") + "</script>" for name in scripts))
    inner = inner.replace("CSS", "".join((ROOT / "ui" / name).read_text("utf-8") for name in ["reader.css","selection.css"]), 1)
    p.set_content('<iframe style="border:0;width:100%;height:100%" sandbox="allow-scripts" srcdoc="' +
                  html.escape(inner, quote=True) + '"></iframe>')
    frame = p.frames[-1]
    data = pdf_fixture()
    frame.evaluate("data=>v.open({kind:'pdf',data})", data)
    assert frame.evaluate("v.pageCount") == 5
    assert "evidence" in frame.evaluate("v.context().text")
    assert "论文原文与证据" in frame.evaluate("v.context().text")
    assert "observation" in frame.evaluate("v.pageText(2)")
    check_wheel(p,frame)
    frame.evaluate("""() => {
      const word = text => [...document.querySelectorAll('.pr-pdf-text span')].find(s=>s.textContent===text).firstChild;
      getSelection().setBaseAndExtent(word('multi'),0,word('nextline'),8);
    }""")
    frame.locator('[data-r="selectionMore"]').click()
    frame.locator('[data-r="evidence"]').click()
    saved_rects = frame.evaluate("saved.anchor.rects")
    assert len(saved_rects) == 3, saved_rects
    left, right, next_line = saved_rects
    assert left["x"] + left["width"] < right["x"] and abs(left["y"] - right["y"]) < .004
    assert next_line["y"] > left["y"] + left["height"] and abs(left["x"] - next_line["x"]) < .004
    # Older backups may include each span, slightly offset duplicates, and the
    # containing paragraph's whole bounding rectangle across both columns.
    frame.evaluate("""() => {
      const [left,right,next] = saved.anchor.rects;
      const bounds = {x:left.x-.001,y:Math.min(left.y,right.y)-.001,
        width:right.x+right.width-left.x+.002,height:next.y+next.height-left.y+.002};
      const half={...left,width:left.width/2};
      v.setMarks([{id:'old-pdf',type:'annotation',style:'underline',page:1,
        anchor:{rects:[bounds,half,{...half,x:half.x+half.width},right,next,{...next,y:next.y+.0001}]}}]);
    }""")
    assert frame.locator('[data-mark="old-pdf"]').count() == 3
    frame.evaluate("v.setMarks([])")
    assert frame.locator(".pr-canvas").evaluate("(c)=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((x,i)=>i%4!==3 && x<100)")
    assert frame.locator(".pr-canvas").evaluate("c=>[...c.getContext('2d').getImageData(0,0,1,1).data]") == [255, 255, 255, 255]
    translate = frame.get_by_role("button", name="翻译", exact=True)
    assert not translate.is_visible()
    frame.evaluate("""() => {
      const runs=[...document.querySelectorAll('.pr-pdf-text span')];
      const title=runs.find(s=>s.textContent.startsWith('Reading')).firstChild;
      const body=runs.find(s=>s.textContent.startsWith('Notes')).firstChild;
      getSelection().setBaseAndExtent(title,title.data.indexOf('evidence'),body,5);
    }""")
    translate.wait_for()
    assert frame.evaluate("translations.length") == 0
    original_selection = frame.evaluate("getSelection().toString()")
    translate.click()
    passage = frame.evaluate("translations[0]")
    assert passage["text"] == "evidence\nNotes", passage
    assert "Reading with evidence\nNotes survive" in passage["context"] and passage["page"] == 1
    assert frame.evaluate("getSelection().toString()") == original_selection
    expect(frame.get_by_role("button",name="手写翻译批注",exact=True)).to_have_count(0)
    expect(frame.get_by_role("button",name="翻译并批注",exact=True)).to_have_count(0)
    translation = frame.evaluate("translationSelection")
    assert translation["quote"] == original_selection.strip() and translation["anchor"]["rects"]
    assert frame.evaluate("translations.length") == 1
    frame.evaluate("""() => {
      const span=[...document.querySelectorAll('.pr-pdf-text span')].find(s=>s.textContent.includes('Reading'));
      const range=document.createRange();range.selectNodeContents(span);
      const s=window.getSelection();s.removeAllRanges();s.addRange(range);
    }""")
    frame.locator('[data-r="selectionMore"]').click()
    picker = frame.get_by_role("combobox", name="标记样式")
    assert picker.input_value() == "highlight"
    frame.evaluate("v.setDefaultMarkStyle('underline')")
    assert picker.input_value() == "underline"
    picker.select_option("wavy")
    frame.locator('[data-r="question"]').click()
    saved = frame.evaluate("saved")
    assert saved["page"] == 1 and saved["quote"] == "Reading with evidence"
    assert saved["rects"][0]["width"] > .1 and saved["group"] == "question" and saved["style"] == "wavy"
    frame.evaluate("v.setMarks([{...saved,id:'q1',type:'annotation'}])")
    wave = frame.locator(".pr-question.pr-wavy").first
    assert wave.evaluate("x=>getComputedStyle(x,'::after').maskImage") != "none"
    # Check that the isolated iframe actually paints a repeating wave.
    painted = Image.open(io.BytesIO(wave.screenshot())).convert("RGB")
    wave.evaluate("el=>el.style.opacity='0'")
    clear = Image.open(io.BytesIO(wave.screenshot())).convert("RGB")
    wave.evaluate("el=>el.style.opacity=''")
    wave_rows = set()
    for x in range(3, painted.width-3):
        changed = [y for y in range(max(0, painted.height-5), painted.height)
                   if painted.getpixel((x,y)) != clear.getpixel((x,y))]
        if changed:
            wave_rows.add(tuple(changed))
    assert len(wave_rows) >= 3, wave_rows
    for style, probe in [
        ("highlight", "x=>getComputedStyle(x).backgroundColor!=='rgba(0, 0, 0, 0)'"),
        ("underline", "x=>getComputedStyle(x).borderBottomStyle==='solid'"),
        ("strikeout", "x=>getComputedStyle(x,'::after').borderTopStyle==='solid'"),
    ]:
        frame.evaluate("style=>v.setMarks([{...saved,style,id:'q1',type:'annotation'}])", style)
        assert frame.locator(".pr-question.pr-"+style).first.evaluate(probe)
    for style, pseudo, property_name in [
        ("highlight", None, "backgroundColor"), ("underline", None, "borderBottomColor"),
        ("wavy", "::after", "backgroundColor"), ("strikeout", "::after", "borderTopColor"),
    ]:
        frame.evaluate("style=>v.setMarks([{...saved,style,color:'#e73a19',id:'q1',type:'annotation'}])", style)
        ink = frame.locator(".pr-question.pr-"+style).first
        expected = "rgba(231, 58, 25, 0.22)" if style == "highlight" else "rgb(231, 58, 25)"
        assert ink.evaluate("(el,[pseudo,key])=>getComputedStyle(el,pseudo)[key]",[pseudo,property_name]) == expected
    frame.evaluate("v.setMarks([{...saved,style:undefined,id:'q1',type:'annotation'}])")
    mark = frame.locator(".pr-question.pr-legacy").first
    assert mark.evaluate("x=>getComputedStyle(x).borderBottomStyle") == "none"
    b = mark.bounding_box()
    p.mouse.click(b["x"] + b["width"]/2, b["y"] + b["height"]/2)
    assert frame.evaluate("window.picked") == "q1"
    frame.locator('[data-r="more"]').click()
    frame.wait_for_selector(".pr-question")
    assert frame.evaluate("v.focusMark('q1')")
    frame.locator('[data-r="bookmark"]').click()
    assert frame.evaluate("bookmark.page") == 1
    check_outline(frame)
    frame.get_by_text("此页没有可选文字", exact=False).wait_for()
    frame.wait_for_function("""() => {const c=document.querySelector('.pr-canvas');
      const rgba=c.getContext('2d').getImageData(c.width*.3,c.height*.3,1,1).data;
      return rgba[0]===35 && rgba[1]===101 && rgba[2]===196;}""")
    assert "wasm/openjpeg.wasm" in requested
    assert any(name.startswith("cmaps/") for name in requested)
    # This parent is a bookmark folder with no target page of its own.
    frame.locator('[data-r="outline"]').click()
    panel = frame.locator('[data-r="outlineList"]')
    panel.get_by_text("Appendices", exact=True).click()
    expect(panel.get_by_role("button", name="Glossary", exact=True)).to_be_visible()
    expect(frame.locator('[data-r="page"]')).to_have_value("3")
    frame.locator('[data-r="search"]').click()
    frame.locator('[data-r="query"]').fill("observation")
    frame.locator('[data-r="query"]').press("Enter")
    frame.wait_for_selector(".pr-hit")
    assert frame.evaluate("v.context().page") == 2
    frame.evaluate("x=>v.open({kind:'pdf',data:x,marks:[{...saved,id:'q1'}]})", data)
    assert frame.evaluate("v.focusMark('q1')")
    check_ocr_selection(p, frame)
    # Underlined headings, skipped levels and page breaks still form one outline.
    frame.evaluate("data=>v.open({kind:'markdown',data})",
                   "Introduction\n============\f### Method\f##### Scanned figure\f# References\f## Tables")
    check_outline(frame)
    frame.evaluate("v.open({kind:'markdown',data:'# 论文题目\\n\\n正文证据和疑问。\\n\\n## 实验\\n方法细节 $x^2$。'})")
    assert frame.locator(".pr-prose h1").inner_text() == "论文题目"
    assert frame.locator(".pr-prose math").count() == 1
    frame.evaluate("""() => {
      const n=document.querySelector('.pr-prose p').firstChild;
      const r=document.createRange();r.setStart(n,2);r.setEnd(n,4);
      const s=window.getSelection();s.removeAllRanges();s.addRange(r);
    }""")
    frame.locator('[data-r="selectionMore"]').click()
    frame.locator('[data-r="evidence"]').click()
    frame.evaluate("v.setMarks([{...saved,id:'e1',type:'annotation'}])")
    assert frame.locator(".pr-evidence").count()
    p.set_viewport_size({"width": 350,"height": 670})
    frame.wait_for_timeout(220)
    assert frame.evaluate("v.focusMark('e1')")
    assert frame.locator(".pr-stage").evaluate("x=>x.scrollWidth<=x.clientWidth+1")
    md = "Different meaning of the **bank**.\n\n" + ("Earlier material. " * 56) + "\n\nThe river **bank** floods in spring."
    frame.evaluate("data=>v.open({kind:'markdown',data})", md)
    height=frame.locator('.pr-stage').evaluate('stage=>stage.clientHeight')
    frame.evaluate("""() => {
      const text=document.querySelectorAll('.pr-prose strong')[1].firstChild;
      text.parentElement.scrollIntoView({block:'center'});
      getSelection().setBaseAndExtent(text,0,text,4);
    }""")
    bar=frame.locator('[data-r="actions"]')
    first=bar.locator('.pr-selection-row button').first
    expect(first).to_have_attribute('data-r','translate')
    assert frame.locator('.pr-stage').evaluate('stage=>stage.clientHeight')==height
    assert bar.evaluate("""el=>{
      const menu=el.getBoundingClientRect(),range=getSelection().getRangeAt(0).getBoundingClientRect();
      return menu.left>=0 && menu.right<=innerWidth && menu.top>=0 && menu.bottom<=innerHeight &&
        (menu.top>=range.bottom || menu.bottom<=range.top);
    }""")
    frame.locator('.pr-stage').evaluate('stage=>stage.scrollTop=0')
    expect(bar).to_be_hidden()
    frame.locator('.pr-prose strong').last.evaluate("el=>el.scrollIntoView({block:'center'})")
    expect(bar).to_be_visible()
    translate.click()
    repeated = frame.evaluate("translations[1]")
    assert repeated["text"] == "bank" and len(repeated["context"]) <= 600
    assert "The river bank floods" in repeated["context"] and "Different meaning" not in repeated["context"]
    frame.locator('[data-r="selectionMore"]').click()
    frame.locator('[data-r="evidence"]').click()
    assert frame.evaluate("saved.quote") == "bank"
    assert not translate.is_visible() and frame.evaluate("translations.length") == 2
    frame.evaluate("v.open({kind:'markdown',data:'Mixed **inline** words.\\n\\nNext line.'})")
    ancestor_width = frame.evaluate("""() => {
      const r=document.createRange();r.selectNodeContents(document.querySelector('.pr-prose'));
      getSelection().removeAllRanges();getSelection().addRange(r);
      const sheet=document.querySelector('.pr-sheet').getBoundingClientRect();
      window.oldRangeRects=[...r.getClientRects()].filter(b=>b.width&&b.height).map(b=>({
        x:(b.left-sheet.left)/sheet.width,y:(b.top-sheet.top)/sheet.height,width:b.width/sheet.width,height:b.height/sheet.height
      }));
      return Math.max(...oldRangeRects.map(b=>b.width));
    }""")
    expect(first).to_have_attribute('data-r','markChoice')
    frame.locator('[data-r="selectionMore"]').click()
    frame.locator('[data-r="evidence"]').click()
    lines = frame.evaluate("saved.anchor.rects")
    assert len(lines) == 2 and max(line["width"] for line in lines) < ancestor_width * .75, lines
    frame.evaluate("v.setMarks([{id:'old-mark',type:'annotation',style:'underline',page:1,anchor:{rects:oldRangeRects}}])")
    old_marks = frame.locator('[data-mark="old-mark"]')
    assert old_marks.count() == 2
    assert old_marks.evaluate_all("(nodes,limit)=>nodes.every(el=>parseFloat(el.style.width)<limit)",ancestor_width*75)
    p.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        executable = os.getenv("PAPER_READER_BROWSER")
        if not executable and os.getenv("LOCALAPPDATA"):
            cache = Path(os.environ["LOCALAPPDATA"], "ms-playwright")
            headless = sorted(cache.glob("chromium_headless_shell-*/**/chrome-headless-shell.exe"))
            executable = str(headless[-1]) if headless else None
        with playwright.chromium.launch(executable_path=executable) as browser:
            check(browser)
    print("Paper reader browser regression passed.")
