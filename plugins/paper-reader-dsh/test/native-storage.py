"""Exercise storage actions in two isolated Windows desktop sessions."""
from contextlib import closing
from pathlib import Path
import re
import runpy
import sqlite3
import tempfile
import time

from playwright.sync_api import expect


FIRST = '首次保存的阅读笔记'
SECOND = '迁移后补充的结论'


def open_shelf(page, directory):
    page.set_viewport_size({'width': 1380, 'height': 920})
    page.set_default_timeout(15000)
    page.get_by_role('button', name='论文阅读', exact=True).click()
    panel = page.frame_locator('iframe[title="论文阅读"]')
    panel.locator('#library-storage').click()
    # Verify the isolated destination before importing or changing anything.
    expect(panel.locator('#storage-directory')).to_have_text(str(directory))
    return panel


def add_note(panel, text):
    panel.locator('#new-note').click()
    panel.locator('#edit-note').fill(text)
    panel.locator('#sheet-modal').get_by_role('button', name='保存', exact=True).click()
    expect(panel.locator('#asset-list')).to_contain_text(text)


def exported(directory):
    return [f.read_text(encoding='utf-8') for f in (directory / 'exports').glob('*.md')]


def exercise(page, source, target):
    panel = open_shelf(page, source)
    expect(panel.locator('#storage-documents')).to_have_text('0')
    expect(panel.locator('#storage-backup-status')).to_contain_text('尚无备份')
    panel.locator('#close-dialog').click()
    for title in ['Review', 'Evidence']:
        panel.locator('#import-file').set_input_files({
            'name': title + '.txt', 'mimeType': 'text/plain', 'buffer': title.encode()
        })
        expect(panel.locator('#paper-title')).to_have_text(title)
        if title == 'Review':
            panel.locator('#to-library').click()
    add_note(panel, FIRST)
    panel.locator('#reader-options').click()
    panel.locator('#reader-storage').click()
    expect(panel.locator('#storage-documents')).to_have_text('2')
    expect(panel.locator('#storage-assets')).to_have_text('1')
    expect(panel.locator('#storage-turns')).to_have_text('0')
    expect(panel.locator('#storage-bytes')).to_have_text(re.compile(r'[1-9]'))

    message = panel.locator('#storage-message')
    panel.locator('#storage-backup').click()
    expect(message).to_contain_text('整库备份已完成')
    expect(panel.locator('#storage-backup-status')).to_contain_text('1 份')
    snapshot, = (source / 'backups').glob('reader-*.sqlite3')
    with closing(sqlite3.connect(snapshot.as_uri() + '?mode=ro&immutable=1', uri=True)) as db:
        assert db.execute('PRAGMA quick_check').fetchone() == ('ok',)
        assert db.execute('SELECT count(*) FROM docs').fetchone() == (2,)
        assert FIRST in db.execute('SELECT data FROM assets').fetchone()[0]
    panel.locator('#storage-export').click()
    expect(message).to_contain_text('已导出 2 篇')
    originals = sorted(exported(source))
    assert len(originals) == 2 and any(FIRST in text for text in originals)

    panel.locator('#storage-change').click()
    panel.locator('#storage-target').fill('relative-directory')
    panel.locator('#storage-next').click()
    expect(message).to_have_attribute('data-error', 'true')
    expect(panel.locator('#storage-confirm')).to_be_hidden()
    panel.locator('#storage-target').fill(str(target))
    panel.locator('#storage-next').click()
    expect(panel.locator('#storage-confirm')).to_be_visible()
    assert not (target / 'library.sqlite3').exists()
    panel.locator('#storage-confirm').click()
    expect(panel.locator('#storage-directory')).to_have_text(str(target))
    expect(panel.locator('#storage-backup-status')).to_contain_text('尚无备份')
    assert snapshot.is_file() and (source / 'library.sqlite3').is_file()
    panel.locator('#storage-hours').select_option('24')
    panel.locator('#storage-keep').fill('0')
    expect(panel.locator('#storage-save')).to_be_disabled()
    panel.locator('#storage-keep').fill('2')
    panel.locator('#storage-auto-export').check()
    expect(panel.locator('#storage-change')).to_be_disabled()
    panel.locator('#storage-save').click()
    expect(message).to_contain_text('设置已保存')
    panel.locator('#close-dialog').click()
    add_note(panel, SECOND)
    until = time.monotonic() + 15
    while time.monotonic() < until:
        notes = exported(target)
        if len(notes) == 2 and any(FIRST in text and SECOND in text for text in notes):
            break
        page.wait_for_timeout(100)
    else:
        raise AssertionError('Markdown did not refresh in the new location')
    assert sorted(exported(source)) == originals


def reopen(page, target):
    panel = open_shelf(page, target)
    expect(panel.locator('#storage-assets')).to_have_text('2')
    expect(panel.locator('#storage-hours')).to_have_value('24')
    expect(panel.locator('#storage-keep')).to_have_value('2')
    expect(panel.locator('#storage-auto-export')).to_be_checked()
    page.set_viewport_size({'width': 375, 'height': 680})
    panel.locator('#storage-export').scroll_into_view_if_needed()
    for selector in ['html', '#sheet-modal', '.storage-view']:
        assert panel.locator(selector).evaluate('el => el.scrollWidth <= el.clientWidth + 1'), selector
    page.set_viewport_size({'width': 1380, 'height': 920})
    panel.locator('#close-dialog').click()
    panel.locator('.paper-row').filter(has_text='Evidence').click()
    for text in [FIRST, SECOND]:
        expect(panel.locator('#asset-list')).to_contain_text(text)
    print('Verified backup integrity, Markdown sync, migration, settings, narrow layout and restart.')


if __name__ == '__main__':
    run = runpy.run_path(str(Path(__file__).with_name('native-startup.py')))['run']
    with tempfile.TemporaryDirectory(prefix='reader-storage-') as tmp:
        root = Path(tmp)
        local = root / 'local'
        local.mkdir()
        env = {'LOCALAPPDATA': str(local), 'PAPER_READER_HOME': ''}
        target = root / '我的书库 Library'
        run(root / 'start', lambda page: exercise(page, local / 'PaperReaderDSH', target), extra_env=env)
        run(root / 'reopen', lambda page: reopen(page, target), extra_env=env)
