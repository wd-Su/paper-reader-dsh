"""Draw with mouse and pen, reopen the drawing, and inspect its native PDF Ink annotation."""
import base64
import io
import re
import runpy
import tempfile
from pathlib import Path

import pymupdf
from PIL import Image
from playwright.sync_api import expect


def exercise(page):
    page.get_by_role("button",name="论文阅读",exact=True).click()
    f=page.frame_locator('iframe[title="论文阅读"]')
    with pymupdf.open() as pdf:
        pdf.new_page(width=510,height=680).insert_text((40,45),"First page")
        pdf.new_page(width=510,height=680)
        f.locator("#import-file").set_input_files({"name":"Ink.pdf","mimeType":"application/pdf","buffer":pdf.tobytes()})
    f.locator(".pr-pdf-text span").first.wait_for()
    pen=f.locator('[data-r="ink"]')
    controls=f.get_by_role("form",name="自由画线",exact=True)
    pad=f.get_by_role("group",name="页内画布")
    sheet=f.locator(".pr-sheet")
    notes=f.get_by_role("button",name="编辑自由画线")
    width=controls.get_by_role("spinbutton",name="线宽（pt）")
    picker=controls.locator('input[type="color"]')
    dlg=f.locator("#sheet-modal")
    cdp=page.context.new_cdp_session(page)

    def stroke(coords,kind="mouse"):
        bounds=pad.bounding_box()
        points=[(bounds["x"]+x,bounds["y"]+y) for x,y in coords]
        x,y=points[0]
        if kind=="mouse":
            page.mouse.move(x,y)
            page.mouse.down()
            for x,y in points[1:]: page.mouse.move(x,y,steps=4)
            page.mouse.up()
        else:
            for event,(x,y) in zip(["mousePressed"]+["mouseMoved"]*(len(points)-1)+["mouseReleased"],points+[points[-1]]):
                cdp.send("Input.dispatchMouseEvent",{"type":event,"x":x,"y":y,"button":"left",
                    "buttons":0 if event=="mouseReleased" else 1,"pointerType":"pen"})

    f.locator("#reader-more-tools").click()
    pen.click()
    expect(width).to_have_value("2")
    save=controls.get_by_role("button",name="保存",exact=True)
    expect(save).to_be_disabled()
    width.fill("3.5")
    controls.get_by_role("button",name="橙色",exact=True).click()
    expect(picker).to_have_value("#e27b32")
    picker.fill("#1166cc")
    controls.get_by_role("checkbox",name="设为默认设置").check()
    stroke([(70,100),(90,130),(145,105)])
    stroke([(55,150),(90,160)],"pen")
    expect(pad.locator("polyline")).to_have_count(2)
    controls.get_by_role("button",name="撤销上一笔").click()
    expect(pad.locator("polyline")).to_have_count(1)
    stroke([(65,155),(70,165),(105,150)],"pen")
    # Switching tools should resume the draft when the pen is reselected.
    f.locator("#reader-more-tools").click()
    f.locator('[data-r="textbox"]').click()
    expect(pad).to_have_count(0)
    f.locator("#reader-more-tools").click()
    pen.click()
    expect(pad.locator("polyline")).to_have_count(2)
    f.locator('[data-r="next"]').click()
    expect(pad).to_have_count(0)
    f.locator('[data-r="prev"]').click()
    f.locator("#reader-more-tools").click()
    pen.click()
    expect(pad.locator("polyline")).to_have_count(2)
    save.click()
    expect(notes).to_have_count(1)
    expect(pad).to_have_count(0)
    paths=notes.locator("polyline:not(.pr-ink-hit)")
    expect(paths).to_have_count(2)
    expect(paths.first).to_have_css("stroke","rgb(17, 102, 204)")
    coords=paths.first.get_attribute("points")
    x,y=map(float,coords.split()[0].split(","))

    def stroke_width():
        return paths.first.evaluate("node=>parseFloat(getComputedStyle(node).strokeWidth)")
    def css_pt():
        return sheet.evaluate("node=>parseFloat(node.style.width)/510")
    assert abs(stroke_width()-3.5*css_pt())<.02
    f.locator('[data-r="more"]').click()
    expect(notes).to_have_count(1)
    assert paths.first.get_attribute("points")==coords
    assert abs(stroke_width()-3.5*css_pt())<.02
    f.locator('[data-r="next"]').click()
    expect(notes).to_have_count(0)
    f.locator("#reader-more-tools").click()
    pen.click()
    expect(width).to_have_value("3.5")
    expect(picker).to_have_value("#1166cc")
    stroke([(56,135)])
    controls.get_by_role("button",name="取消").click()
    expect(notes).to_have_count(0)
    f.locator('[data-r="prev"]').click()
    expect(notes).to_have_count(1)
    f.locator("#to-library").click()
    f.locator(".paper-row").filter(has_text="Ink").click()
    expect(notes).to_have_count(1)
    def click_ink(right=False):
        bounds=sheet.bounding_box()
        page.mouse.click(bounds["x"]+x*bounds["width"],bounds["y"]+y*bounds["height"],button="right" if right else "left")
    click_ink()
    expect(dlg).to_be_visible()
    dlg.locator('input[type="color"]').fill("#008060")
    dlg.get_by_role("button",name="保存",exact=True).click()
    expect(paths.first).to_have_css("stroke","rgb(0, 128, 96)")
    f.locator("#reader-options").click()
    f.locator("#export-menu").click()
    with page.expect_download(timeout=45000) as saved:
        dlg.get_by_role("button",name="导出含笔记的 PDF",exact=False).click()
    with pymupdf.open(saved.value.path()) as result:
        first=result[0]
        ink=next(a for a in first.annots() if a.type[1]=="Ink")
        assert len(ink.vertices)==2 and abs(ink.border["width"]-3.5)<.01
        assert [round(c*255) for c in ink.colors["stroke"]]==[0,128,96]
        px,py=ink.vertices[0][0]
        assert abs(px-x*510)<.02 and abs(py-y*680)<.02
    f.locator("#reader-options").click()
    f.locator("#export-menu").click()
    with page.expect_download(timeout=45000) as markdown:
        dlg.get_by_role("button",name="导出全部阅读笔记",exact=False).click()
    md=Path(markdown.value.path()).read_text(encoding="utf-8")
    image=re.search(r"!\[第 1 页自由画线\]\(data:image/png;base64,([\w+/=]+)\)",md)
    assert image
    with Image.open(io.BytesIO(base64.b64decode(image[1]))) as png:
        assert png.format=="PNG"
        colors=png.convert("RGB").getcolors(png.width*png.height)
        assert any(rgb==(0,128,96) for count,rgb in colors)
    click_ink(right=True)
    f.get_by_role("menuitem",name="删除标注").click()
    dlg.get_by_role("button",name="确认删除").click()
    expect(notes).to_have_count(0)
    cdp.detach()
    print("Verified mouse and pen strokes, undo, tool switching, defaults, page and zoom geometry, note editing, PDF Ink and Markdown PNG exports, and deletion.")


if __name__=="__main__":
    run=runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="dsh-ink-notes-") as tmp:
        run(Path(tmp),exercise)
