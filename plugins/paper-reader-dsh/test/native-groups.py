"""Add and rename reader categories in an isolated packaged desktop profile."""
import runpy
import tempfile
from pathlib import Path

from playwright.sync_api import expect


def exercise(page):
    entry = page.get_by_role("button", name="论文阅读", exact=True)
    entry.click()
    reader = page.frame_locator('iframe[title="论文阅读"]')
    dialog = reader.locator("#sheet-modal")
    reader.locator("#import-file").set_input_files({
        "name": "Groups.txt", "mimeType": "text/plain", "buffer": b"An observed result."})
    content = reader.locator(".pr-prose")
    expect(content).to_contain_text("observed")

    def select_word():
        content.evaluate("""el=>{
          const n=document.createTreeWalker(el,NodeFilter.SHOW_TEXT).nextNode();
          getSelection().setBaseAndExtent(n,3,n,11);
        }""")

    def save_note():
        dialog.get_by_role("button", name="保存", exact=True).click()
        expect(dialog).to_be_hidden()

    select_word()
    reader.locator('[data-r="selectionMore"]').click()
    reader.locator('[data-r="evidence"]').click()
    dialog.locator("#edit-note").fill("Existing observation")
    dialog.get_by_role("radio", name="下划线", exact=True).check()
    save_note()
    reader.locator("#note-groups").click()
    manager = dialog.locator(".group-manager")
    manager.locator("select").select_option("evidence")
    manager.get_by_label("分类名称").fill("依据")
    manager.get_by_role("button", name="蓝色", exact=True).click()
    manager.get_by_role("button", name="保存分类", exact=True).click()
    expect(manager.locator("[role=status]")).to_contain_text("依据")
    reader.locator("#close-dialog").click()
    expect(reader.locator(".asset-card")).to_contain_text("依据 · 下划线")
    ink = reader.locator(".pr-underline.pr-evidence").first
    expect(ink).to_have_css("border-bottom-color", "rgb(64, 117, 188)")
    expect(ink).to_have_css("border-bottom-style", "solid")

    select_word()
    reader.locator('[data-r="selectionMore"]').click()
    shortcut = reader.get_by_role("button", name="将选文标记为依据")
    assert shortcut.evaluate("el=>getComputedStyle(el).borderBottom===getComputedStyle(el).borderTop")
    shortcut.click()
    dialog.locator("#edit-note").fill("Custom observation")
    dialog.locator(".group-management summary").click()
    manager.get_by_label("分类名称").fill("反例")
    manager.get_by_role("button", name="绿色", exact=True).click()
    manager.get_by_role("button", name="添加分类", exact=True).click()
    expect(dialog.get_by_role("radio", name="反例", exact=True)).to_be_checked()
    expect(dialog.locator("#edit-note")).to_have_value("Custom observation")
    group_id = manager.locator("select").input_value()
    save_note()

    select_word()
    reader.locator('[data-r="selectionMore"]').click()
    reader.get_by_label("其他批注分类").select_option(group_id)
    expect(dialog.get_by_role("radio", name="反例", exact=True)).to_be_checked()
    dialog.get_by_role("button", name="取消", exact=True).click()
    reader.locator("#new-note").click()
    dialog.get_by_role("radio", name="反例", exact=True).check()
    dialog.locator("#edit-note").fill("Page note")
    save_note()
    frame = next(f for f in page.frames if f.parent_frame)
    frame.evaluate("""async group=>{
      const [doc]=await paperReader.call('list');
      for (const [kind,extra] of [
        ['sticky',{placement:{x:.2,y:.2}}], ['textbox',{placement:{x:.4,y:.3,width:.25,height:.14}}],
        ['ink',{strokes:[[[.2,.4],[.3,.45]]]}]
      ]) await paperReader.call('saveAsset',{id:doc.id,asset:{type:'note',noteKind:kind,group,page:1,text:kind,...extra}});
    }""",group_id)
    reader.locator("#back-dsh").click()
    entry.click()
    reader.locator(".paper-row").filter(has_text="Groups").click()
    reader.locator("#asset-filter").select_option(group_id)
    cards = reader.locator(".asset-card")
    expect(cards).to_have_count(5)
    reader.locator("#note-groups").click()
    manager.locator("select").select_option(group_id)
    manager.get_by_label("分类名称").fill("例外")
    manager.get_by_role("button", name="橙色", exact=True).click()
    manager.get_by_role("button", name="保存分类", exact=True).click()
    expect(manager.locator("[role=status]")).to_contain_text("例外")
    reader.locator("#close-dialog").click()
    expect(reader.locator("#asset-filter")).to_have_value(group_id)
    expect(cards.filter(has_text="例外")).to_have_count(5)
    expect(reader.locator(".pr-placed-note").first).to_have_css("--pr-note-color", "#E27B32")
    expect(reader.locator(".pr-ink-note").first).to_have_css("--pr-ink-color", "#E27B32")
    reader.locator("#to-library").click()
    reader.locator("#shelf-assets").click()
    expect(reader.locator(".asset-result").filter(has_text="例外")).to_have_count(5)


if __name__ == "__main__":
    run = runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="reader-groups-") as tmp:
        run(Path(tmp), exercise)
    print("Verified desktop category creation, renames, filters, shortcuts, note types and colors.")
