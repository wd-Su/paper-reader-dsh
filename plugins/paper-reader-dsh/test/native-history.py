"""Verify inverse changes and shortcut ownership inside an isolated DSH profile."""
from pathlib import Path
import runpy
import tempfile

import pymupdf
from playwright.sync_api import expect


def exercise(page):
    page.set_default_timeout(9500)
    page.set_viewport_size({"width": 1320, "height": 840})
    page.get_by_role("button", name="论文阅读", exact=True).click()
    frame = page.frame_locator('iframe[title="论文阅读"]')
    with pymupdf.open() as pdf:
        pdf.new_page(width=510, height=680).insert_text((35, 48), "Compare these results.")
        frame.locator("#import-file").set_input_files(
            {"name": "Changes.pdf", "mimeType": "application/pdf", "buffer": pdf.tobytes()})
    frame.locator(".pr-pdf-text span").first.wait_for()
    stage = frame.locator(".pr-stage")
    dialog = frame.locator("#sheet-modal")
    cards = frame.locator(".asset-card")
    undo, redo = frame.locator("#history-undo"), frame.locator("#history-redo")

    def key(shortcut):
        expect(redo if shortcut != 'Control+z' else undo).to_be_enabled()
        stage.press(shortcut)

    def submit():
        dialog.get_by_role("button", name="保存", exact=True).click()
        expect(dialog).to_be_hidden()

    expect(undo).to_be_disabled()
    frame.locator("#new-note").click()
    dialog.locator("#edit-note").fill("第一次记录")
    dialog.locator("#edit-tags").fill("证据")
    submit()
    expect(cards).to_contain_text("#证据")
    cards.get_by_role("button", name="编辑", exact=True).click()
    field = dialog.locator("#edit-note")
    field.press("End")
    field.press_sequentially("xyz")
    field.press("Control+z")
    expect(field).to_have_value("第一次记录")
    expect(cards).to_have_count(1)
    field.fill("校订后的想法")
    dialog.locator('input[type="color"]').fill("#c12258")
    dialog.locator('#edit-tags').fill("待查")
    submit()
    expect(cards).to_contain_text("#待查")
    expect(cards).to_have_css("border-left-color", "rgb(193, 34, 88)")
    key("Control+z")
    expect(cards).to_contain_text("第一次记录")
    expect(cards).not_to_contain_text("#待查")
    key("Control+y")
    expect(cards).to_contain_text("校订后的想法")
    cards.get_by_role("button", name="删除", exact=True).click()
    dialog.get_by_role("button", name="确认删除").click()
    expect(cards).to_have_count(0)
    frame.locator("#toast button[data-history]").click()
    expect(cards).to_have_css("border-left-color", "rgb(193, 34, 88)")
    frame.locator("#reader-options").click()
    redo.click()
    expect(cards).to_have_count(0)
    frame.locator("#reader-options").click()
    undo.click()
    expect(cards).to_contain_text("校订后的想法")
    key("Control+z")
    expect(cards).to_contain_text("第一次记录")
    key("Control+z")
    expect(cards).to_have_count(0)
    key("Control+Shift+z")
    expect(cards).to_have_count(1)

    # Creating a new record after undo discards the replay branch.
    frame.locator("#reader-more-tools").click()
    frame.locator('[data-r="sticky"]').click()
    frame.locator(".pr-placement-target").click(position={"x": 90, "y": 110})
    dialog.locator("#edit-note").fill("便利贴位置")
    submit()
    expect(redo).to_be_disabled()
    sticky = frame.locator('.pr-placed-note[data-note-kind="sticky"]')
    initial = sticky.evaluate("el=>el.style.left")
    sticky.locator("button").press("ArrowRight")
    expect(undo).to_have_attribute("title", "撤销移动或缩放 · 第 1 页（Ctrl+Z）")
    moved = sticky.evaluate("el=>el.style.left")
    assert initial != moved
    key("Control+z")
    expect(redo).to_be_enabled()
    assert sticky.evaluate("el=>el.style.left") == initial
    key("Control+y")
    expect(undo).to_be_enabled()
    assert sticky.evaluate("el=>el.style.left") == moved

    # While drawing, Ctrl+Z removes one stroke, never the previously saved note.
    frame.locator("#reader-more-tools").click()
    frame.locator('[data-r="ink"]').click()
    pad = frame.locator(".pr-ink-pad")
    pad.click(position={"x": 105, "y": 95})
    expect(pad.locator("polyline")).to_have_count(1)
    pad.press("Control+z")
    expect(pad.locator("polyline")).to_have_count(0)
    expect(cards).to_have_count(2)
    pad.click(position={"x": 155, "y": 104})
    frame.locator(".pr-ink-controls").get_by_role("button", name="保存", exact=True).click()
    expect(cards).to_have_count(3)
    key("Control+z")
    expect(cards).to_have_count(2)
    key("Control+y")
    expect(cards).to_have_count(3)

    # Concurrent change to the same note must survive a stale undo.
    frame.locator("#library").evaluate("""async()=>{
      const rpc=paperReader.call, {id}= (await rpc('list'))[0];
      const current=(await rpc('get',{id})).assets.find(a=>a.noteKind==='ink');
      await rpc('saveAsset',{id,asset:{id:current.id,text:'另一窗口的修改'}});
    }""")
    key("Control+z")
    expect(frame.locator("#toast")).to_contain_text("已在别处更改")
    expect(cards.filter(has_text="另一窗口的修改")).to_have_count(1)
    frame.locator("#to-library").click()
    frame.locator("#import-file").set_input_files(
        {"name": "Other.txt", "mimeType": "text/plain", "buffer": b"Different paper."})
    expect(frame.locator(".pr-prose")).to_contain_text("Different paper")
    expect(undo).to_be_disabled()
    expect(redo).to_be_disabled()
    frame.locator("#to-library").click()
    frame.locator(".paper-row").filter(has_text="Changes").click()
    expect(cards).to_have_count(3)
    expect(undo).to_be_disabled()
    print("Verified saved note undo/redo, ink and input shortcuts, placement, conflict and document isolation.")


if __name__ == '__main__':
    run = runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="reader-history-") as tmp:
        run(Path(tmp), exercise)
