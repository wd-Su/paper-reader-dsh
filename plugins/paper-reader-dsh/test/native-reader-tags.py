"""Exercise tag entry, reuse, removal and intersecting filters in a temporary desktop profile."""
import runpy
import tempfile
from pathlib import Path

from playwright.sync_api import expect


def exercise(page):
    page.set_default_timeout(15000)
    page.get_by_role("button", name="论文阅读", exact=True).click()
    frame = page.frame_locator('iframe[title="论文阅读"]')
    frame.locator("#import-file").set_input_files({
        "name":"术语.txt", "mimeType":"text/plain", "buffer":"Evaluate the neural method.".encode(),
    })
    original = frame.locator(".pr-prose").first
    expect(original).to_contain_text("neural")
    original.evaluate("""el=>{const r=document.createRange();r.selectNodeContents(el);
        getSelection().removeAllRanges();getSelection().addRange(r)}""")
    frame.locator('[data-r="selectionMore"]').click()
    frame.locator('[data-r="evidence"]').click()
    text, tags = frame.locator("#edit-note"), frame.locator("#edit-tags")
    save = frame.locator("#sheet-modal").get_by_role("button", name="保存", exact=True)
    cards = frame.locator(".asset-card")
    text.fill("比较实验设计")
    tags.fill("＃方法，Neural Method; ＃ＮＥＵＲＡＬ   ＭＥＴＨＯＤ")
    save.click()  # Pending text must be applied even without a separate Add action.
    expect(cards.first.locator(".tag-chip")).to_have_count(2)
    frame.locator("#new-note").click()
    text.fill("补全局限性")
    frame.get_by_role("button",name="添加标签 方法",exact=True).click()
    tags.fill("局限")
    tags.evaluate("""input=>{
        input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
        input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));
    }""")
    expect(frame.get_by_role("button",name="移除标签 局限",exact=True)).to_have_count(0)
    tags.evaluate("input=>input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))")
    tags.press("Enter")
    expect(frame.locator("#sheet-modal")).to_be_visible()
    expect(frame.get_by_role("button",name="移除标签 局限",exact=True)).to_be_visible()
    save.click()
    expect(cards).to_have_count(2)
    tag_filter = frame.locator("#asset-tag-filter")
    frame.get_by_role("button", name="筛选标签 Neural Method",exact=True).click()
    expect(tag_filter).to_have_value("neural method")
    expect(cards).to_have_count(1)
    frame.locator("#asset-filter").select_option("note")
    expect(cards).to_have_count(0)
    tag_filter.select_option("方法")
    expect(cards).to_have_count(1)
    expect(cards.first).to_contain_text("补全局限性")
    cards.first.get_by_role("button", name="编辑",exact=True).click()
    frame.get_by_role("button",name="移除标签 局限",exact=True).click()
    tags.fill("字"*33)
    frame.locator("#add-tag").click()
    assert tags.evaluate("e=>e.validationMessage.includes('32')")
    tags.fill("复查")
    save.click()
    expect(cards.first).to_contain_text("复查")
    expect(cards.first).not_to_contain_text("#局限")
    tag_filter.select_option("")
    frame.locator("#to-library").click()
    frame.locator("#shelf-assets").click()
    frame.locator("#library-query").fill("#ＮＥＵＲＡＬ ＭＥＴＨＯＤ")
    hit=frame.locator(".asset-result")
    expect(hit).to_have_count(1)
    expect(hit.first).to_contain_text("#Neural Method")
    hit.first.click()
    expect(frame.locator("#asset-tag-filter")).to_have_value("")
    expect(frame.locator(".asset-card").filter(has_text="补全局限性")).to_contain_text("#复查")


if __name__ == "__main__":
    run=runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="reader-tags-") as temp:
        run(Path(temp),exercise)
    print("Verified native editing, normalized multi-tags, reuse and removal, local filters, cross-library search and reopen.")
