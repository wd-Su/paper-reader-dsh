"""Exercise shelf organization and covers with an isolated desktop and library."""
import os
from pathlib import Path
import runpy
import tempfile

import pymupdf
from playwright.sync_api import expect


def exercise(page):
    dest = os.environ.get('PAPER_READER_QA_LIBRARY_SHOTS')

    def shot(name):
        if dest:
            page.screenshot(path=str(Path(dest) / (name + '.png')))

    page.set_viewport_size({"width": 1280, "height": 820})
    page.set_default_timeout(10000)
    entry = page.get_by_role('button', name='论文阅读', exact=True)
    entry.click()
    panel = page.frame_locator('iframe[title="论文阅读"]')
    expect(panel.locator('#shelf-count')).to_have_text('0 篇论文')
    shot('empty')
    panel.locator('#hero-extra').click()
    panel.locator('.pr-md-figure img').first.wait_for()
    panel.locator('#to-library').click()
    panel.locator('.shelf-excerpt').first.wait_for()
    # Exercise a real drop in the sandbox, including local file bytes.
    panel.locator('#library').evaluate("""library=>{
      const dataTransfer=new DataTransfer();
      dataTransfer.items.add(new File(['Retrieval practice and learning.'],'Reading list.txt'));
      for(const type of ['dragover','drop'])
        library.dispatchEvent(new DragEvent(type,{dataTransfer,bubbles:true,cancelable:true}));
    }""")
    expect(panel.locator('#paper-title')).to_have_text('Reading list')
    panel.locator('#to-library').click()
    with pymupdf.open() as paper:
        first = paper.new_page()
        first.insert_text((54, 85), 'Spacing and Memory', fontsize=31)
        first.insert_text((54, 120), 'The role of retrieval practice', fontsize=18)
        first.insert_text((54, 180), 'Memory is often measured using a delayed test.\n' * 29)
        paper.new_page()
        pdf = paper.tobytes()
    panel.locator('#import-file').set_input_files({'name':'Spacing and Memory.pdf', 'mimeType':'application/pdf','buffer':pdf})
    panel.locator('.pr-pdf-text span').first.wait_for()
    panel.locator('#to-library').click()
    expect(panel.locator('#shelf-count')).to_have_text('3 篇论文')
    panel.locator('#resume-cover canvas').wait_for()
    panel.locator('.paper-star').last.click()
    expect(panel.locator('.paper-star').last).to_have_attribute('aria-pressed', 'true')
    panel.locator('.paper-organize').first.click()
    modal = panel.locator('#sheet-modal')
    modal.get_by_label('书库文件夹').fill('认知科学')
    modal.get_by_label('阅读状态').select_option('read')
    modal.locator('#shelf-edit-tags').fill('记忆, 学习')
    modal.get_by_role('button', name='保存', exact=True).click()
    expect(panel.locator('.paper-row').first).to_contain_text('#学习')
    shot('list')
    panel.locator('#shelf-favorites').click()
    expect(panel.locator('.paper-row')).to_have_count(1)
    expect(panel.locator('.paper-row')).to_contain_text('论文精读操作示例')
    panel.locator('#shelf-favorites').click()
    panel.locator('#folder-tree .folder-go[data-path="认知科学"]').click()
    panel.locator('#shelf-filter-toggle').click()
    panel.locator('#shelf-tag').select_option(label='#学习')
    panel.locator('#shelf-status').select_option('read')
    expect(panel.locator('.paper-row')).to_have_count(1)
    expect(panel.locator('.paper-row')).to_contain_text('Spacing and Memory')
    panel.locator('#shelf-reset').click()
    expect(panel.locator('.paper-row')).to_have_count(1)
    panel.locator('#folder-all').click()
    panel.locator('#shelf-view-grid').click()
    expect(panel.locator('.shelf-grid .paper-row')).to_have_count(3)
    shot('grid')
    panel.locator('#library-query').fill('#记忆')
    expect(panel.locator('.paper-row')).to_have_count(1)
    panel.locator('#shelf-assets').click()
    expect(panel.locator('#shelf-options')).to_be_hidden()
    panel.locator('#shelf-docs').click()
    expect(panel.locator('.paper-row')).to_have_count(3)
    panel.locator('#back-dsh').click()
    entry.click()
    expect(panel.locator('.shelf-grid .paper-row')).to_have_count(3)
    expect(panel.locator('.paper-row').first).to_contain_text('认知科学')
    expect(panel.locator('.paper-star').last).to_have_attribute('aria-pressed','true')
    panel.locator('#resume-cover canvas').wait_for()
    panel.locator('#shelf-filter-toggle').click()
    for width in [1024, 768, 640, 375, 320]:
        page.set_viewport_size({"width": width, "height": 900})
        panel.locator('#library-theme').click()
        page.wait_for_timeout(200)
        shot('narrow-' + str(width))
        assert panel.locator('html').evaluate('el=>el.scrollWidth<=el.clientWidth')
    print('Verified paper cover previews, drag import, grid, favorites, folders, labels, status and desktop persistence.')


if __name__ == '__main__':
    run = runpy.run_path(str(Path(__file__).with_name('native-startup.py')))['run']
    with tempfile.TemporaryDirectory(prefix='reader-shelf-') as tmp:
        run(Path(tmp), exercise)
