"""Exercise placed notes on an actual DSH paper with an isolated local library."""
import runpy
import tempfile
from pathlib import Path

import pymupdf
from playwright.sync_api import expect


def drag(page,handle,dx,dy):
    handle.scroll_into_view_if_needed()
    r=handle.bounding_box()
    x,y=r["x"]+r["width"]/2,r["y"]+r["height"]/2
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x+dx,y+dy,steps=8)
    page.mouse.up()


def exercise(page):
    with pymupdf.open() as paper:
        paper.new_page(width=510,height=680).insert_text((50,60),"Notes beside a paragraph.")
        blank=paper.new_page(width=510,height=680)  # also works on a page with no text layer
        paper.xref_set_key(blank.xref,"UserUnit","2")
        pdf=paper.tobytes()
    page.get_by_role("button",name="论文阅读",exact=True).click()
    f=page.frame_locator('iframe[title="论文阅读"]')
    f.locator("#import-file").set_input_files({"name":"Placed notes.pdf","mimeType":"application/pdf","buffer":pdf})
    f.locator(".pr-pdf-text span").first.wait_for()
    dlg=f.locator("#sheet-modal")
    sheet=f.locator(".pr-sheet")
    sticky=f.locator('.pr-placed-note[data-note-kind="sticky"]')
    textbox=f.locator('.pr-placed-note[data-note-kind="textbox"]')
    def save(text):
        dlg.locator("#edit-note").fill(text)
        dlg.get_by_role("button",name="保存",exact=True).click()
        expect(dlg).not_to_be_visible()
    editor=f.get_by_role("textbox",name="文本框内容",exact=True)
    controls=f.get_by_role("form",name="编辑页内文本框")
    size=controls.get_by_role("spinbutton",name="字号（pt）")
    color=controls.locator('input[type="color"]')
    def save_box(text,keyboard=False):
        editor.fill(text)
        if keyboard: editor.press("Control+Enter")
        else: controls.get_by_role("button",name="保存",exact=True).click()
        expect(editor).not_to_be_visible()
    def set_color(picker,value):
        picker.fill(value)
    stickytext="今天核对了实验方法。"+"\n这个假设还需要重复验证。"*220
    f.locator('[data-r="sticky"]').click()
    f.locator(".pr-placement-target").click(position={"x":70,"y":105})
    set_color(dlg.locator('input[type="color"]'),"#215bb4")
    save(stickytext)
    expect(sticky).to_be_visible()
    assert sticky.inner_text()==""
    expect(sticky.locator("button")).to_have_css("border-left-color","rgb(33, 91, 180)")
    sticky.locator('[data-note-action="open"]').click()
    expect(dlg.locator("#edit-note")).to_have_value(stickytext)
    dlg.get_by_role("button",name="取消",exact=True).click()
    drag(page,sticky.locator('[data-note-action="open"]'),45,20)
    expect(dlg).not_to_be_visible()
    first_position=sticky.evaluate("node=>[node.style.left,node.style.top]")
    sheet.click(button="right",position={"x":110,"y":160})
    f.get_by_role("menuitem",name="在此写文本框").click()
    expect(editor).to_be_focused()
    expect(dlg).not_to_be_visible()
    expect(size).to_have_value("10")
    size.fill("18.5")
    controls.get_by_role("button",name="蓝色",exact=True).click()
    expect(color).to_have_value("#4075bc")
    set_color(color,"#008060")
    controls.get_by_role("checkbox",name="设为默认设置").check()
    save_box("比较受试者的分组",keyboard=True)
    expect(textbox).to_contain_text("比较受试者的分组")
    expect(textbox).to_have_css("border-left-color","rgb(0, 128, 96)")
    content=textbox.locator('[data-note-action="open"]')
    def check_font_size(points,page_points=510):
        actual=content.evaluate("el=>parseFloat(getComputedStyle(el).fontSize)")
        page_width=sheet.evaluate("el=>parseFloat(el.style.width)")
        assert abs(actual-points*page_width/page_points)<.02,(actual,points,page_width)
    check_font_size(18.5)
    content.click()
    expect(size).to_have_value("18.5")
    expect(color).to_have_value("#008060")
    # Keyboard editing of Chinese multiline prose must not move to the next page.
    editor.press("ArrowRight")
    expect(f.locator('[data-r="page"]')).to_have_value("1")
    editor.fill("取消的修改")
    size.fill("7")
    editor.press("Escape")
    expect(content).to_have_text("比较受试者的分组")
    check_font_size(18.5)
    content.focus()
    content.press("Enter")
    size.fill("24")
    save_box("按样本量核对分组")
    check_font_size(24)
    original_width=textbox.evaluate("node=>parseFloat(node.style.width)")
    drag(page,textbox.locator('[data-note-action="resize"]'),45,20)
    assert textbox.evaluate("node=>parseFloat(node.style.width)")>original_width
    drag(page,textbox.locator('[data-note-action="move"]'),-25,-15)
    expect(dlg).not_to_be_visible()
    remaining=textbox.evaluate("node=>[node.style.left,node.style.top,node.style.width,node.style.height]")
    f.locator('[data-r="more"]').click()
    expect(textbox).to_contain_text("按样本量核对分组")
    check_font_size(24)
    assert textbox.evaluate("node=>[node.style.left,node.style.top,node.style.width,node.style.height]")==remaining
    f.locator('[data-r="next"]').click()
    expect(f.locator('[data-r="page"]')).to_have_value("2")
    expect(textbox).to_have_count(0)
    f.locator('[data-r="sticky"]').click()
    f.locator(".pr-placement-target").press("ArrowRight")
    f.locator(".pr-placement-target").press("Enter")
    save("扫描页也有位置")
    expect(sticky).to_have_count(1)
    f.locator('[data-r="textbox"]').click()
    f.locator(".pr-placement-target").click(position={"x":50,"y":60})
    expect(size).to_have_value("18.5")
    expect(color).to_have_value("#008060")
    size.fill("18")
    controls.get_by_role("button",name="跟随分类").click()
    save_box("非标准 PDF 页面单位")
    check_font_size(18,1020)
    expect(textbox).to_have_css("border-left-color","rgb(135, 84, 139)")
    f.locator("#to-library").click()
    f.locator(".paper-row").filter(has_text="Placed notes").click()
    expect(f.locator('[data-r="page"]')).to_have_value("2")
    f.locator('[data-r="prev"]').click()
    expect(textbox).to_be_visible()
    check_font_size(24)
    assert textbox.evaluate("node=>[node.style.left,node.style.top,node.style.width,node.style.height]")==remaining
    assert sticky.evaluate("node=>[node.style.left,node.style.top]")==first_position
    f.locator("#export-menu").click()
    with page.expect_download(timeout=45000) as saved:
        dlg.get_by_role("button",name="导出含笔记的 PDF",exact=False).click()
    exported=Path(saved.value.path()).read_bytes()
    with pymupdf.open(stream=exported,filetype="pdf") as check:
        colors={a.type[1]:a.colors["stroke"] for a in check[0].annots() if a.type[1] in ("Text","FreeText")}
        for kind, rgb in (("Text",(33,91,180)),("FreeText",(0,128,96))):
            assert [round(c*255) for c in colors[kind]]==list(rgb), colors
    f.locator("#to-library").click()
    f.locator("#import-file").set_input_files({"name":"Exported copy.pdf","mimeType":"application/pdf","buffer":exported})
    pin=f.get_by_role("button",name="打开 PDF 中的便利贴")
    pin.click()
    body=dlg.locator(".embedded-note-text")
    assert body.text_content()==stickytext
    assert body.evaluate("node=>{node.scrollTop=node.scrollHeight;return node.scrollTop>0 && node.scrollTop+node.clientHeight>=node.scrollHeight-2}")
    go=dlg.get_by_role("button",name="跳到文末全文")
    expect(go).to_be_in_viewport()
    go.click()
    expect(dlg).not_to_be_visible()
    assert int(f.locator('[data-r="page"]').input_value())>2
    f.get_by_role("button",name="返回跳转前的位置").click()
    expect(f.locator('[data-r="page"]')).to_have_value("1")
    f.get_by_role("button",name="阅读 PDF 文本框全文").click()
    expect(dlg.locator(".embedded-note-text")).to_have_text("按样本量核对分组")
    f.locator("#close-dialog").click()
    f.locator("#to-library").click()
    f.locator(".paper-row").filter(has_text="Placed notes").click()
    expect(textbox).to_be_visible()
    content.click(button="right")
    f.get_by_role("menuitem",name="删除标注").click()
    dlg.get_by_role("button",name="确认删除").click()
    expect(textbox).to_have_count(0)
    expect(sticky).to_have_count(1)
    for name,mime in [("Layout.md","text/markdown"),("Layout.txt","text/plain")]:
        f.locator("#to-library").click()
        f.locator("#import-file").set_input_files({"name":name,"mimeType":mime,"buffer":(name+" 位置与段落。").encode()})
        expect(f.locator(".pr-prose")).to_contain_text("位置与段落")
        sheet.click(button="right",position={"x":12,"y":32})
        f.get_by_role("menuitem",name="在此贴便利贴").click()
        save("页边")
        expect(sticky).to_have_count(1)
        f.locator('[data-r="textbox"]').click()
        f.locator(".pr-placement-target").click(position={"x":80,"y":150})
        expect(size).to_have_value("18.5")
        expect(color).to_have_value("#008060")
        size.fill("15")
        save_box("段落旁")
        assert abs(content.evaluate("el=>parseFloat(getComputedStyle(el).fontSize)")-20)<.02
        f.locator('[data-r="more"]').click()
        expect(content).to_have_text("段落旁")
        assert abs(content.evaluate("el=>parseFloat(getComputedStyle(el).fontSize)")-25)<.02
    cdp=page.context.new_cdp_session(page)
    cdp.send("Emulation.setTouchEmulationEnabled",{"enabled":True,"maxTouchPoints":1})
    icon=sticky.locator('[data-note-action="open"]')
    icon.scroll_into_view_if_needed()
    r=icon.bounding_box()
    x,y=r["x"]+r["width"]/2,r["y"]+r["height"]/2
    before=sticky.evaluate("node=>node.style.left")
    cdp.send("Input.dispatchTouchEvent",{"type":"touchStart","touchPoints":[{"x":x,"y":y}]})
    cdp.send("Input.dispatchTouchEvent",{"type":"touchMove","touchPoints":[{"x":x+40,"y":y+5}]})
    cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
    assert sticky.evaluate("node=>node.style.left")!=before
    expect(dlg).not_to_be_visible()
    cdp.detach()
    print("Verified placed sticky notes and text boxes, editing, dragging, resizing, zoom, reopen and deletion on desktop.")


if __name__=="__main__":
    run=runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="dsh-position-notes-") as tmp:
        run(Path(tmp),exercise)
