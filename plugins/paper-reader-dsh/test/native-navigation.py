"""Exercise thumbnail ranges, section destinations and overlay hit-testing in DSH."""
import runpy
from pathlib import Path
import tempfile

import pymupdf
from playwright.sync_api import expect


def exercise(page):
    page.set_default_timeout(10000)
    page.set_viewport_size({"width":1280, "height":820})
    page.get_by_role("button",name="论文阅读",exact=True).click()
    f=page.frame_locator('iframe[title="论文阅读"]')
    with pymupdf.open() as paper:
        for i in range(1,10):
            paper.new_page().insert_text((52,128),f"Reference on page {i}.", fontsize=16)
        paper.set_toc([[1,"Introduction",1],[1,"Results",4],[2,"Analysis",6],[1,"Discussion",9]])
        pdf=paper.tobytes()
    f.locator("#import-file").set_input_files({"name":"Navigation.pdf","mimeType":"application/pdf","buffer":pdf})
    f.locator(".pr-pdf-text span").first.wait_for()
    outline=f.locator('[data-r="outline"]')
    outline.click()
    expect(f.locator('.pr-outline-title[aria-current="location"]')).to_have_text("Introduction")
    f.locator('.pr-outline-toggle').click()
    f.locator('.pr-outline-title').filter(has_text="Analysis").click()
    expect(f.locator('[data-r="page"]')).to_have_value("6")
    outline.click()
    expect(f.locator('.pr-outline-title[aria-current="location"]')).to_have_text("Analysis")
    f.get_by_role("button",name="缩略图",exact=True).click()
    expect(f.locator(".pr-thumb")).to_have_count(6)
    expect(f.locator(".pr-thumb canvas")).to_have_count(6)
    f.get_by_role("button",name="下一组缩略图").click()
    expect(f.locator(".pr-thumb canvas")).to_have_count(3)
    f.locator('.pr-thumb[data-page="9"]').click()
    expect(f.locator(".pr-pdf-text")).to_contain_text("Reference on page 9.")
    expect(f.locator(".pr-thumb canvas")).to_have_count(0)
    f.locator(".pr-pdf-text span").first.dblclick()
    f.locator('[data-r="markChoice"]').click()
    f.locator("#edit-note").fill("核对原文 <em>不是标记</em>")
    f.locator("#sheet-modal").get_by_role("button",name="保存",exact=True).click()
    mark=f.locator(".pr-ink").first
    mark.wait_for()
    b=mark.bounding_box()
    page.mouse.move(b["x"]+b["width"]/2,b["y"]+b["height"]/2)
    popup=f.locator(".pr-mark-preview")
    expect(popup).to_contain_text("核对原文 <em>不是标记</em>")
    expect(popup.locator("em")).to_have_count(0)
    f.locator("#to-library").hover()
    expect(popup).to_be_hidden()
    f.locator("#to-library").click()
    f.locator("#import-file").set_input_files({"name":"Notes.txt","mimeType":"text/plain","buffer":b"Page one\fPage two"})
    expect(f.locator(".pr-prose")).to_contain_text("Page one")
    outline.click()
    f.get_by_role("button",name="缩略图",exact=True).click()
    expect(f.locator(".pr-thumb-art").last).to_contain_text("Page two")
    print("Verified outline, thumbnail ranges, PDF/text previews, navigation and annotation hover.")


if __name__=="__main__":
    run=runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="reader-navigation-") as tmp:
        run(Path(tmp),exercise)
