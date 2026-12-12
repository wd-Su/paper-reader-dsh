"""Exercise reader controls and the real fullscreen API in a temporary DSH desktop profile."""
import runpy
import tempfile
from pathlib import Path

import pymupdf
from playwright.sync_api import expect


def exercise(page):
    page.set_default_timeout(15000)
    with pymupdf.open() as paper:
        for i in (1, 2, 3):
            leaf = paper.new_page(width=460, height=950)
            leaf.insert_text((50, 62), f"Reading controls on page {i}.", fontsize=14)
        original = paper.tobytes()
    page.get_by_role("button", name="论文阅读", exact=True).click()
    root = page.locator('iframe[title="论文阅读"]')
    panel = page.frame_locator('iframe[title="论文阅读"]')
    panel.locator("#import-file").set_input_files({"name":"Reader controls.pdf","mimeType":"application/pdf","buffer":original})
    expect(panel.locator(".pr-pdf-text")).to_contain_text("page 1",timeout=15000)
    panel.locator('[data-r="next"]').click()
    expect(panel.locator('[data-r="page"]')).to_have_value("2")
    tools, sidebar, full = [panel.locator("#"+i) for i in ("toggle-tools","toggle-notebook","toggle-fullscreen")]
    options = panel.locator("#reader-options")
    options.click()
    panel.locator('[data-name="dark"]').click()
    expect(panel.locator("html")).to_have_attribute("data-theme", "dark")
    grip = panel.locator("#sidebar-grip")
    before = int(grip.get_attribute("aria-valuenow"))
    grip.press("ArrowLeft")
    expect(grip).to_have_attribute("aria-valuenow", str(before+16))
    panel.locator("#reader-more-tools").click()
    panel.get_by_role("button",name="固定自由画线",exact=True).click()
    page.keyboard.press("Escape")
    expect(panel.locator('.pinned-tools [data-r="ink"]')).to_be_visible()
    panel.locator('[data-r="search"]').click()
    tools.click()
    expect(panel.locator(".pr-toolbar")).to_be_hidden()
    expect(panel.locator(".pr-search")).to_be_hidden()
    expect(panel.locator(".notebook")).to_be_hidden()
    expect(panel.locator("html")).to_have_attribute("data-theme", "warm")
    expect(panel.locator("#compact-page")).to_have_text("2 / 3")
    tools.click()
    expect(panel.locator("html")).to_have_attribute("data-theme", "dark")
    expect(panel.locator(".notebook")).to_be_visible()
    sidebar.click()
    expect(panel.locator(".notebook")).to_be_hidden()
    expect(panel.locator(".pr-toolbar")).to_be_visible()
    panel.locator('[data-r="search"]').click()
    # Enter with one panel open. Both controls must be restored to this exact combination on exit.
    full.click()
    expect(full).to_have_attribute("aria-label","退出全屏")
    assert page.evaluate("document.fullscreenElement === document.documentElement")
    assert root.evaluate("""el=>{const b=el.getBoundingClientRect();return b.x===0 && b.y===0 &&
        Math.abs(b.width-innerWidth)<2 && Math.abs(b.height-innerHeight)<2 &&
        document.elementFromPoint(8,8)===el}""")
    expect(panel.locator(".pr-toolbar")).to_be_hidden()
    expect(panel.locator(".notebook")).to_be_hidden()
    panel.locator("#compact-next").click()
    expect(panel.locator("#compact-page")).to_have_text("3 / 3")
    expect(panel.locator(".pr-pdf-text")).to_contain_text("page 3")
    # Asking from the selection reopens the collapsed AI sidebar.
    panel.locator(".pr-pdf-text span").first.dblclick()
    panel.locator('[data-r="ask"]').click()
    expect(panel.locator("#agent-question")).to_be_focused()
    expect(sidebar).to_have_attribute("aria-expanded","true")
    panel.locator("#tab-notes").click()
    panel.locator("#new-note").click()
    expect(panel.locator("dialog[open]")).to_be_visible()
    page.keyboard.press("Escape")
    expect(panel.locator("dialog[open]")).to_have_count(0)
    expect(full).to_have_attribute("aria-label","退出全屏")
    page.keyboard.press("Escape")
    expect(full).to_have_attribute("aria-label","全屏阅读")
    assert not page.evaluate("Boolean(document.fullscreenElement)")
    expect(panel.locator(".pr-toolbar")).to_be_visible()
    expect(panel.locator(".notebook")).to_be_hidden()
    expect(panel.locator('[data-r="page"]')).to_have_value("3")
    # Native exits (for example, browser controls) also notify the reader.
    full.click()
    expect(full).to_have_attribute("aria-label","退出全屏")
    page.evaluate("document.exitFullscreen()")
    expect(full).to_have_attribute("aria-label","全屏阅读")
    expect(panel.locator(".pr-toolbar")).to_be_visible()
    # Exercise the actual iframe layout in a narrow host.
    for width in [930,850,721,720,690,600,520,440,340,320,340]:
        root.evaluate("(el,w)=>el.style.maxWidth=w+'px'",width)
        page.wait_for_timeout(80)
        assert panel.locator(".paper-head").evaluate("n=>n.scrollWidth<=n.clientWidth && n.offsetHeight<65"), width
        assert panel.locator(".pr-toolbar").evaluate("n=>n.scrollWidth<=n.clientWidth"), width
    expect(sidebar).to_be_in_viewport()
    expect(tools).to_be_in_viewport()
    expect(full).to_be_in_viewport()
    tools.click()
    sidebar.click()
    expect(panel.locator(".notebook")).to_be_visible()
    expect(panel.locator(".pr-toolbar")).to_be_hidden()
    assert panel.locator("body").evaluate("el=>el.scrollWidth<=innerWidth")
    print("Verified focus and fullscreen, themes, pins, sidebar, compact paging, AI, modal Esc, external exit and layouts down to 320px.")


if __name__ == "__main__":
    run = runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="paper-reader-layout-") as tmp:
        run(Path(tmp),exercise)
