"""Right-click actions, overlapping marks and persistent deletion in a temporary DSH library."""
import runpy
import tempfile
from pathlib import Path

import pymupdf
from playwright.sync_api import expect


def select(span):
    span.evaluate("""el=>{const r=document.createRange();r.selectNodeContents(el);
        getSelection().removeAllRanges();getSelection().addRange(r)}""")

def right_click_word(surface,word):
    point=surface.evaluate("""(el,word)=>{
        const nodes=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
        for(let node=nodes.nextNode();node;node=nodes.nextNode()){
            const i=node.data.indexOf(word);if(i<0)continue;
            getSelection().removeAllRanges();
            const r=document.createRange();r.setStart(node,i);r.setEnd(node,i+word.length);
            const b=r.getBoundingClientRect(),view=el.getBoundingClientRect();
            return {x:b.left+b.width/2-view.left,y:b.top+b.height/2-view.top}
        }
        throw Error('Missing word');
    }""",word)
    surface.click(button="right",position=point)


def exercise(page):
    page.set_default_timeout(12000)
    with pymupdf.open() as pdf:
        pdf.new_page(width=510,height=650).insert_text((45,105),"Reading the same passage twice.",fontsize=13)
        pdf.new_page(width=510,height=650).insert_text((45,105),"The next page.",fontsize=13)
        pdf[0].insert_link({"kind":pymupdf.LINK_GOTO,"from":pymupdf.Rect(45,80,102,110),"page":1})
        source=pdf.tobytes()
    page.get_by_role("button",name="论文阅读",exact=True).click()
    f=page.frame_locator('iframe[title="论文阅读"]')
    f.locator("#import-file").set_input_files({"name":"My selections.pdf","mimeType":"application/pdf","buffer":source})
    span=f.locator(".pr-pdf-text span").filter(has_text="same passage").first
    span.wait_for()
    menu=f.get_by_role("menu",name="原文操作")
    dlg=f.locator("#sheet-modal")
    cards=f.locator(".asset-card")
    assert f.locator(".pr-pdf-link").first.evaluate("""a=>{
        const r=a.getBoundingClientRect();
        return a.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,
            clientX:r.x+r.width/2,clientY:r.y+r.height/2}))
    }""")
    expect(menu).to_be_hidden()
    frame=next(child for child in page.frames if child.parent_frame)
    frame.evaluate("""()=>{const call=paperReader.call;paperReader.call=(method,params)=>{
        if(method==='translateSelection'){window.requestedWord=params;return Promise.resolve({accepted:true})}
        return call(method,params)}}""")
    right_click_word(span,"passage")
    menu.get_by_role("menuitem",name="翻译",exact=True).click()
    frame.wait_for_function("window.requestedWord?.text==='passage'")
    assert "same passage twice" in frame.evaluate("requestedWord.context")
    for text in ["first thought","second thought"]:
        select(span)
        span.click(button="right",position={"x":115,"y":5})
        expect(menu.get_by_role("menuitem",name="翻译",exact=True)).to_be_visible()
        expect(menu.get_by_role("menuitem",name="问 AI")).to_be_visible()
        menu.get_by_role("menuitem",name="添加批注").click()
        for name in ["证据","疑问","想法","方法","局限"]:
            expect(dlg.get_by_role("radio",name=name,exact=True)).to_be_visible()
        dlg.get_by_role("radio",name="想法" if text=="first thought" else "局限",exact=True).check()
        dlg.locator("#edit-note").fill(text)
        dlg.get_by_role("button",name="保存",exact=True).click()
        expect(cards.filter(has_text=text)).to_have_count(1)
        expect(cards.filter(has_text=text)).to_have_attribute("data-group","idea" if text=="first thought" else "limitation")
    expect(f.locator(".pr-ink")).to_have_count(2)
    right_click_word(span,"twice")
    expect(menu.get_by_role("menuitem",name="翻译",exact=True)).to_be_visible()
    expect(menu.get_by_role("menuitem",name="问 AI")).to_be_visible()
    expect(menu.get_by_role("menuitem",name="编辑标注")).to_be_visible()
    expect(menu.get_by_role("menuitem",name="删除标注")).to_be_visible()
    menu.get_by_role("menuitem",name="翻译",exact=True).click()
    frame.wait_for_function("window.requestedWord?.text==='twice'")

    # Use the actual body hit, choose between overlapping marks, and cancel a deletion
    # without losing the existing comment or the editor's unsaved changes.
    span.click(position={"x":115,"y":5})
    expect(dlg).to_contain_text("选择要编辑的标注")
    dlg.get_by_role("button",name="first thought",exact=False).click()
    dlg.locator("#edit-note").fill("draft still here")
    dlg.get_by_role("button",name="删除标注",exact=True).click()
    page.keyboard.press("Escape")
    expect(dlg.locator("#edit-note")).to_have_value("draft still here")
    dlg.get_by_role("button",name="清空批注文字",exact=True).click()
    dlg.get_by_role("button",name="保存",exact=True).click()
    expect(cards).to_have_count(2)
    expect(cards.filter(has_text="first thought")).to_have_count(0)
    expect(f.locator(".pr-ink")).to_have_count(2)

    # Right-click where the PDF link overlaps the two marks. Plain left-click will
    # still follow the PDF link after both marks have gone.
    link=f.locator(".pr-pdf-link").first
    link.click(button="right",position={"x":9,"y":link.bounding_box()["height"]-5})
    menu.get_by_role("menuitem",name="删除标注").click()
    dlg.get_by_role("button",name="second thought",exact=False).click()
    dlg.get_by_role("button",name="确认删除").click()
    expect(cards).to_have_count(1)
    expect(cards.filter(has_text="second thought")).to_have_count(0)
    expect(f.locator(".pr-ink")).to_have_count(1)
    f.locator("#to-library").click()
    f.locator(".paper-row").filter(has_text="My selections").click()
    expect(cards).to_have_count(1)
    cards.get_by_role("button",name="删除",exact=True).click()
    dlg.get_by_role("button",name="确认删除").click()
    expect(cards).to_have_count(0)
    expect(f.locator(".pr-ink")).to_have_count(0)
    link.click()
    expect(f.locator('[data-r="page"]')).to_have_value("2")
    f.locator("#to-library").click()
    f.locator(".paper-row").filter(has_text="My selections").click()
    expect(f.locator("#note-count")).to_have_text("0")

    for filename,mime in [("Methods.md","text/markdown"),("Methods.txt","text/plain")]:
        f.locator("#to-library").click()
        sentence="Plain original text for "+filename+" 研究使用算法分析数据。"
        f.locator("#import-file").set_input_files({"name":filename,"mimeType":mime,"buffer":sentence.encode()})
        body=f.locator(".pr-prose")
        expect(body).to_contain_text("Plain original")
        right_click_word(body,"算法")
        menu.get_by_role("menuitem",name="翻译",exact=True).click()
        frame.wait_for_function("window.requestedWord?.text==='算法'")
        assert sentence in frame.evaluate("requestedWord.context")
        f.locator(".pr-stage").focus()
        select(body)
        page.keyboard.press("Shift+F10")
        expect(menu.get_by_role("menuitem",name="添加批注")).to_be_focused()
        page.keyboard.press("Escape")
        expect(menu).to_be_hidden()
        select(body)
        body.click(button="right",position={"x":8,"y":8})
        menu.get_by_role("menuitem",name="问 AI").click()
        expect(f.locator("#agent-question")).to_be_focused()
        expect(f.locator("#selection-text")).to_contain_text(sentence)
        f.locator("#mode-quick").click()
        expect(f.locator("#selection-text")).to_be_visible()
        expect(f.locator("#selection-text")).to_contain_text(sentence)
    print("Verified right-click and keyboard menus, linked and overlapping marks, cancelled deletion, comment clearing, and stored removal.")


if __name__=="__main__":
    run=runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="paper-mark-actions-") as tmp:
        run(Path(tmp),exercise)
