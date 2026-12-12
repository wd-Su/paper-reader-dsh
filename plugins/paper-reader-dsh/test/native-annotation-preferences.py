"""Annotation presets and explicit defaults across papers and a reloaded desktop panel."""
import runpy
import re
import tempfile
from pathlib import Path

from playwright.sync_api import expect


def exercise(page):
    entry=page.get_by_role("button",name="论文阅读",exact=True)
    entry.click()
    frame=page.frame_locator('iframe[title="论文阅读"]')
    dialog=frame.locator("#sheet-modal")
    content=frame.locator(".pr-prose")
    def open_file(name):
        frame.locator("#import-file").set_input_files({"name":name,"mimeType":"text/plain","buffer":("The neural term in "+name).encode()})
        expect(content).to_contain_text(name)
    def select_word():
        content.evaluate("""el=>{
            const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
            const node=walker.nextNode(), start=node.data.indexOf('neural');
            const range=new Range();range.setStart(node,start);range.setEnd(node,start+6);
            const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
        }""")
    def menu_item(name):
        frame.locator(".pr-stage").focus()
        select_word()
        page.keyboard.press("Shift+F10")
        frame.get_by_role("menuitem",name=name,exact=True).click()
    picker=dialog.get_by_label("批注颜色",exact=True)
    make_default=dialog.get_by_label("设为默认设置",exact=True)
    def save():
        dialog.get_by_role("button",name="保存",exact=True).click()
        expect(dialog).to_be_hidden()
    def manual_translation(from_menu=False):
        if from_menu:
            menu_item("翻译")
        else:
            select_word()
            frame.locator('[data-r="translate"]').click()
        card=page.locator("[data-wordbook-root]")
        card.locator(".wb-more").click()
        card.get_by_role("button",name=re.compile("手写翻译批注|write a translation note",re.I)).click()
    open_file("First.txt")
    manual_translation()
    expect(dialog.get_by_label("译文",exact=True)).to_be_focused()
    dialog.get_by_label("译文",exact=True).fill("神经的")
    dialog.get_by_text("批注设置",exact=True).click()
    swatches=dialog.get_by_role("group",name="基础颜色",exact=True)
    expect(swatches.get_by_role("button")).to_have_count(10)
    red=swatches.get_by_role("button",name="红色",exact=True)
    red.click()
    expect(red).to_have_attribute("aria-pressed","true")
    expect(picker).to_have_value("#d14343")
    picker.fill("#af3159")
    expect(red).to_have_attribute("aria-pressed","false")
    make_default.check()
    save()
    marked=frame.locator(".asset-card").filter(has_text="神经的")
    expect(marked).to_contain_text("#翻译")
    expect(marked).to_contain_text("波浪线")
    assert marked.evaluate("el=>getComputedStyle(el).borderLeftColor")=="rgb(175, 49, 89)"
    select_word()
    frame.locator('[data-r="selectionMore"]').click()
    frame.locator('[data-r="evidence"]').click()
    dialog.get_by_role("radio",name="下划线",exact=True).check()
    dialog.get_by_role("radio",name="方法",exact=True).check()
    dialog.locator("#edit-tags").fill("定义")
    swatches.get_by_role("button",name="绿色",exact=True).click()
    make_default.check()
    save()
    expect(frame.locator('[data-r="markStyle"]')).to_have_value("underline")
    frame.locator("#to-library").click()
    open_file("Second.txt")
    menu_item("添加批注")
    expect(dialog.get_by_role("radio",name="方法",exact=True)).to_be_checked()
    expect(dialog.get_by_role("radio",name="下划线",exact=True)).to_be_checked()
    expect(picker).to_have_value("#42915d")
    expect(swatches.get_by_role("button",name="绿色",exact=True)).to_have_attribute("aria-pressed","true")
    expect(dialog.get_by_role("button",name="移除标签 定义",exact=True)).to_be_visible()
    expect(dialog.locator("#edit-note")).to_be_empty()
    dialog.get_by_role("button",name="取消",exact=True).click()
    # Customize the pinned actions, persist their order, then restore smart sorting.
    select_word()
    first=frame.locator('.pr-selection-row button').first
    expect(first).to_have_attribute('data-r','translate')
    frame.locator('[data-r="selectionMore"]').click()
    frame.locator('[data-r="customize"]').click()
    frame.locator('[data-r="selectionList"] input[value="ask"]').uncheck()
    frame.locator('[data-r="selectionList"] input[value="question"]').check()
    frame.get_by_role("button",name="上移下划线").click()
    frame.locator('[data-r="saveActions"]').click()
    expect(first).to_have_attribute('data-r','markChoice')
    expect(frame.locator('.pr-selection-row [data-r="question"]')).to_be_visible()
    frame.locator("#back-dsh").click()
    entry.click()
    frame.locator(".paper-row").filter(has_text="Second").click()
    expect(content).to_contain_text("Second.txt")
    select_word()
    expect(first).to_have_attribute('data-r','markChoice')
    expect(frame.locator('.pr-selection-row [data-r="ask"]')).to_have_count(0)
    frame.locator('[data-r="selectionMore"]').click()
    frame.locator('[data-r="customize"]').click()
    frame.locator('[data-r="resetActions"]').click()
    expect(first).to_have_attribute('data-r','translate')
    manual_translation(from_menu=True)
    expect(dialog.get_by_label("译文",exact=True)).to_be_empty()
    dialog.get_by_text("批注设置",exact=True).click()
    expect(picker).to_have_value("#af3159")
    expect(dialog.locator(".tag-chip")).to_have_text("#翻译")
    dialog.get_by_label("译文",exact=True).fill("神经系统的")
    picker.fill("#111111")
    save()
    manual_translation()
    expect(dialog.get_by_label("译文",exact=True)).to_have_value("神经系统的")
    dialog.get_by_text("批注设置",exact=True).click()
    expect(picker).to_have_value("#111111")
    dialog.get_by_role("button",name="取消",exact=True).click()
    frame.locator("#to-library").click()
    open_file("Third.txt")
    manual_translation()
    dialog.get_by_text("批注设置",exact=True).click()
    expect(picker).to_have_value("#af3159")


if __name__=="__main__":
    run=runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="reader-annotation-defaults-") as tmp:
        run(Path(tmp),exercise,extra_env={"DEEPSEEK_BASE_URL":"http://127.0.0.1:1"})
    print("Verified translation shortcut, independent defaults, one-off colors and preference persistence.")
