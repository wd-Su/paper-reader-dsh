"""Verify nested library folders in two isolated desktop sessions."""
import os
from pathlib import Path
import runpy
import tempfile

import pymupdf
from playwright.sync_api import expect


FIELD = 'Paper/机器学习'
PROJECT = FIELD + '/图表示学习'
DESKTOP = {'width': 1440, 'height': 940}


def open_shelf(page):
    page.set_viewport_size(DESKTOP)
    page.set_default_timeout(12000)
    page.get_by_role('button', name='论文阅读', exact=True).click()
    panel = page.frame_locator('iframe[title="论文阅读"]')
    expect(panel.locator('#folder-tree')).to_be_visible()
    return panel


def shot(page, panel, name):
    dest = os.environ.get('PAPER_READER_QA_FOLDER_SHOTS')
    if dest:
        page.mouse.move(4, 4)
        expect(panel.locator('#toast')).to_be_hidden(timeout=7500)
        page.screenshot(path=str(Path(dest)/(name+'.png')), animations='disabled')


def sample(title, color, large=False):
    """Create a small cover and an optional second page crossing the chunk threshold."""
    with pymupdf.open() as paper:
        cover = paper.new_page(width=400, height=540)
        cover.draw_rect((0, 0, 400, 215), color=None, fill=color)
        cover.insert_text((30, 50), 'RESEARCH NOTES', fontsize=13, color=(1, 1, 1))
        cover.insert_textbox((30, 88, 370, 200), title, fontsize=28, fontname='hebo', color=(1, 1, 1))
        for n in range(2):
            cover.insert_text((30, 255+123*n), ['Abstract', 'Method'][n], fontsize=16, color=color)
            cover.insert_text((30, 277+123*n), 'A study of learning signals and model design.\n'*5, fontsize=11)
        if large:
            pixmap = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 384, 384), 0)
            pixmap.clear_with(128)
            paper.new_page().insert_image((30, 40, 414, 424), pixmap=pixmap)
        data = paper.tobytes(expand=255)
    assert (len(data) > 384 * 1024) == large
    return {'name': title+'.pdf', 'mimeType': 'application/pdf', 'buffer': data}


def exercise(page):
    panel = open_shelf(page)
    dialog = panel.locator('#sheet-modal')
    rows = panel.locator('.shelf-item')
    trail = panel.locator('#folder-trail')
    tree = panel.locator('#folder-tree')
    recursive = panel.locator('#folder-recursive')

    def go(path):
        return tree.locator(f'.folder-go[data-path="{path}"]')

    def menu(path, command):
        go(path).hover()
        tree.locator(f'.folder-more[data-path="{path}"]').click()
        dialog.get_by_role('button', name=command, exact=True).click()

    def confirm(label):
        dialog.get_by_role('button', name=label, exact=True).click()
        expect(dialog).to_be_hidden()

    def create(name, parent=None):
        if parent:
            menu(parent, '新建子文件夹')
        else:
            panel.locator('#folder-new').click()
        dialog.locator('#folder-name').fill(name)
        confirm('创建')
        expect(trail).to_contain_text(name)

    def move(target, capture=False):
        dialog.locator(f'.folder-target[data-path="{target}"]').click()
        if capture:
            shot(page, panel, 'move-documents')
        confirm('移动到这里')

    def import_pdf(file, note=False):
        panel.locator('#import-file').set_input_files(file)
        expect(panel.locator('#paper-title')).to_have_text(Path(file['name']).stem)
        panel.locator('.pr-pdf-text span').first.wait_for()
        if note:
            panel.locator('#new-note').click()
            dialog.locator('#edit-note').fill('对比两种采样方式')
            confirm('保存')
        panel.locator('#to-library').click()
        expect(tree).to_be_visible()

    expect(panel.locator('#folder-all')).to_have_attribute('aria-current', 'location')
    expect(go('Book')).to_be_visible()
    expect(go('Paper')).to_be_visible()
    book = sample('Linear Algebra', (.1, .25, .45))
    go('Book').click()
    import_pdf(book)
    expect(trail).to_contain_text('Book')
    expect(rows).to_have_count(1)
    go('Paper').click()
    expect(rows).to_have_count(0)
    expect(panel.locator('#hero-title')).to_have_text('Paper')
    expect(panel.locator('#hero-action')).to_have_text('导入文献')
    create('计算机视觉')
    create('机器学习', 'Paper')
    create('图表示学习')
    expect(go(PROJECT)).to_be_visible()
    expect(trail).to_contain_text('Paper')
    expect(trail).to_contain_text('机器学习')
    create('复现实验')
    go(PROJECT).click()
    panel.locator('#folder-new').click()
    dialog.locator('#folder-name').fill('复现实验')
    dialog.get_by_role('button', name='创建', exact=True).click()
    expect(dialog.get_by_role('alert')).to_contain_text('同名')
    confirm('取消')
    first = sample('Graph Embeddings', (.32, .26, .62), large=True)
    import_pdf(first, note=True)
    expect(trail).to_contain_text('图表示学习')
    expect(rows).to_have_count(1)
    rows.locator('.paper-star').click()
    expect(rows.locator('.paper-star')).to_have_attribute('aria-pressed', 'true')

    # Duplicate import from another folder must preserve both the existing
    # assignment and the original annotations for the identical bytes.
    go('Book').click()
    import_pdf(first)
    expect(trail).to_contain_text('Book')
    expect(rows).to_have_count(1)
    expect(rows).to_contain_text('Linear Algebra')
    expect(panel.locator('#hero-title')).to_have_text('Linear Algebra')
    go('Paper/计算机视觉').evaluate("""node=>{
      const dataTransfer=new DataTransfer();
      dataTransfer.items.add(new File(['Image segmentation.'],'Visual perception.txt'));
      for(const type of ['dragover','drop'])
        node.dispatchEvent(new DragEvent(type,{dataTransfer,bubbles:true,cancelable:true}));
    }""")
    expect(panel.locator('.pr-prose')).to_contain_text('Image segmentation.')
    panel.locator('#to-library').click()
    go('Paper/计算机视觉').click()
    expect(rows).to_contain_text('Visual perception')

    panel.locator('#folder-inbox').click()
    examples = [('Neighborhood Sampling', (.10, .42, .42)),
                ('Spectral Clustering', (.76, .39, .17)),
                ('Message Passing', (.18, .39, .68))]
    for n, (title, color) in enumerate(examples, 1):
        import_pdf(sample(title, color))
        expect(rows).to_have_count(n)
    panel.locator('#folder-batch').click()
    for title in ['Neighborhood Sampling', 'Spectral Clustering']:
        rows.filter(has_text=title).get_by_role('checkbox').check()
    panel.locator('#folder-move-selected').click()
    move(PROJECT, capture=True)
    expect(rows).to_have_count(1)
    expect(rows).to_contain_text('Message Passing')
    rows.drag_to(go(PROJECT))
    expect(rows).to_have_count(0)
    go(FIELD).click()
    expect(recursive).to_have_attribute('aria-pressed', 'false')
    expect(rows).to_have_count(0)
    query = panel.locator('#library-query')
    query.fill('Graph')
    expect(rows).to_have_count(1)
    expect(rows).to_contain_text('Graph Embeddings')
    query.fill('Linear Algebra')
    expect(rows).to_have_count(0)
    query.clear()
    expect(panel.locator(f'.folder-child[data-path="{PROJECT}"]')).to_be_visible()
    recursive.click()
    expect(rows).to_have_count(4)
    recursive.click()
    panel.locator(f'.folder-child[data-path="{PROJECT}"]').click()
    expect(rows).to_have_count(4)
    expect(rows.locator('.shelf-cover canvas')).to_have_count(4, timeout=12000)
    shot(page, panel, 'project')
    panel.locator('#shelf-view-grid').click()
    expect(panel.locator('.shelf-grid .shelf-item')).to_have_count(4)
    shot(page, panel, 'project-grid')
    panel.locator('#shelf-view-list').click()

    # Rename an entire subtree, then move it across parents and back.
    menu(PROJECT, '重命名')
    dialog.locator('#folder-name').fill('图学习')
    confirm('保存')
    updated = FIELD + '/图学习'
    expect(go(updated)).to_be_visible()
    expect(trail).to_contain_text('图学习')
    menu(updated, '移动文件夹')
    for target in [FIELD, updated, updated+'/复现实验']:
        expect(dialog.locator(f'.folder-target[data-path="{target}"]')).to_have_count(0)
    move('Book')
    expect(trail).to_contain_text('Book')
    expect(rows).to_have_count(4)
    go('Book/图学习').drag_to(go(FIELD))
    expect(trail).to_contain_text('机器学习')
    expect(go(updated+'/复现实验')).to_be_visible()
    menu(updated, '删除文件夹')
    confirm('确认删除')
    expect(go(updated)).to_have_count(0)
    expect(trail).not_to_contain_text('图学习')
    expect(trail).to_contain_text('机器学习')
    expect(rows).to_have_count(4)
    expect(panel.locator(f'.folder-child[data-path="{FIELD}/复现实验"]')).to_be_visible()
    starred = rows.filter(has_text='Graph Embeddings')
    expect(starred.locator('.paper-star')).to_have_attribute('aria-pressed', 'true')
    starred.locator('.paper-row').click()
    expect(panel.locator('#asset-list')).to_contain_text('对比两种采样方式')
    panel.locator('#to-library').click()
    expect(trail).to_contain_text('机器学习')
    go('Paper').click()
    toggle = tree.locator('.folder-expand[data-path="Paper"]')
    toggle.click()
    expect(go(FIELD)).to_be_hidden()
    toggle.click()
    go(FIELD).click()
    expect(rows).to_have_count(4)
    print('Verified folder hierarchy, chunked and duplicate imports, batch move, drag, rename and safe dissolution.')


def restart(page):
    panel = open_shelf(page)
    expect(panel.locator('#folder-trail')).to_contain_text('机器学习')
    expect(panel.locator('.shelf-item')).to_have_count(4)
    expect(panel.locator(f'.folder-child[data-path="{FIELD}/复现实验"]')).to_be_visible()
    panel.locator('#folder-all').click()
    expect(panel.locator('.shelf-item')).to_have_count(6)
    page.set_viewport_size({'width':375, 'height':860})
    expect(panel.locator('#folder-tree')).to_be_hidden()
    panel.locator('#folder-toggle').click()
    expect(panel.locator('#folder-tree')).to_be_visible()
    assert panel.locator('html').evaluate('el=>el.scrollWidth<=el.clientWidth')
    shot(page, panel, 'folders-narrow')
    panel.locator('#folder-tree .folder-go[data-path="Book"]').click()
    expect(panel.locator('.shelf-item')).to_have_count(1)
    expect(panel.locator('.shelf-item')).to_contain_text('Linear Algebra')
    assert panel.locator('html').evaluate('el=>el.scrollWidth<=el.clientWidth')
    shot(page, panel, 'book-narrow')
    panel.locator('#hero-action').click()
    expect(panel.locator('#paper-title')).to_have_text('Linear Algebra')
    print('Verified cold restart, empty folder persistence and narrow-screen navigation.')


if __name__ == '__main__':
    run = runpy.run_path(str(Path(__file__).with_name('native-startup.py')))['run']
    with tempfile.TemporaryDirectory(prefix='reader-folders-') as tmp:
        root = Path(tmp)
        run(root, exercise)
        run(root/'reopen', restart, extra_env={'PAPER_READER_HOME':str(root/'library')})
