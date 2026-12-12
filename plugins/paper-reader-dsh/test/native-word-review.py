"""Cross-paper hint, local annotation, undo and mastery in an isolated DSH profile."""
import json
import runpy
import tempfile
from pathlib import Path
from playwright.sync_api import expect

fixtures=runpy.run_path(str(Path(__file__).with_name('native-wordbook.py')))


def exercise(page):
    page.set_default_timeout(15000)
    page.set_viewport_size(dict(width=1280,height=820))
    panel,_=fixtures['open_paper'](page)
    expect(panel.locator('.pr-pdf-text').first).to_contain_text('electrical charge',timeout=20000)
    folder=directory/'dsh/wordbook/entries/2026-10'
    folder.mkdir(parents=True,exist_ok=True)
    path=folder/'2026-10-01.jsonl'
    def previous(title,translation):
        return dict(schema='dsh.wordbook.entry',schemaVersion=1,text='Charge',translation=translation,
                    phonetic='/tʃɑːdʒ/',context=dict(pageTitle=title,
                    pagePath='paper-reader://document/'+'c'*64+'#page=3'))
    records=[previous('Physics','电荷'),previous('Accounting','服务费'),
             dict(schema='dsh.wordbook.entry',schemaVersion=1,text='charge',translation='chat secret',
                  context=dict(pagePath='/chat'),origin=dict(surface='web-ui'))]
    path.write_text(''.join(json.dumps(r)+'\n' for r in records),encoding='utf-8')
    before=path.read_bytes()
    hint=panel.locator('.pr-word-hint')

    def select():
        fixtures['select_charge'](panel,0)
        expect(panel.locator('[data-r="actions"]')).to_be_visible()

    def return_to_paper():
        panel.locator('#shelf-docs').click()
        panel.locator('.paper-row').filter(has_text='Charge study').click()
        expect(panel.locator('.pr-pdf-text').first).to_contain_text('electrical charge',timeout=20000)

    select()
    expect(hint).to_contain_text('服务费')
    expect(hint).to_contain_text('Accounting')
    expect(hint).not_to_contain_text('chat secret')
    hint.get_by_role('button',name='下一条').click()
    expect(hint).to_contain_text('电荷')
    expect(panel.locator('[data-r="translate"]')).to_be_visible()
    hint.get_by_role('button',name='用此释义批注').click()
    note=panel.locator('.asset-card')
    expect(note).to_contain_text('电荷')
    expect(note).to_contain_text('#翻译')
    expect(note).to_contain_text('/tʃɑːdʒ/')
    panel.locator('.pr-stage').press('Control+z')
    expect(note).to_have_count(0)
    select()
    hint.get_by_role('button',name='标为已掌握').click()
    expect(hint).to_be_hidden()
    panel.locator('#to-library').click()
    panel.locator('#shelf-words').click()
    panel.locator('#wordbook-review').select_option('mastered')
    entries=panel.locator('.vocab-entry')
    expect(entries).to_have_count(2)
    return_to_paper()
    select()
    page.wait_for_timeout(400)
    expect(hint).to_be_hidden()
    panel.locator('#to-library').click()
    panel.locator('#shelf-words').click()
    entries.first.get_by_role('button',name='重新复习').click()
    expect(entries).to_have_count(0)
    panel.locator('#wordbook-review').select_option('pending')
    expect(entries).to_have_count(2)
    return_to_paper()
    select()
    hint.get_by_role('button',name='关闭提示').click()
    expect(hint).to_be_hidden()
    panel.locator('#to-library').click()
    panel.locator('#shelf-words').click()
    expect(panel.locator('#wordbook-hints')).not_to_be_checked()
    panel.locator('#wordbook-hints').check()
    expect(panel.locator('#wordbook-hints')).to_be_enabled()
    return_to_paper()
    select()
    expect(hint).to_be_visible()
    assert path.read_bytes()==before
    print('Verified cross-paper local definitions, distinct meanings, annotation, undo, mastery, review and opt-out.')


if __name__=='__main__':
    run=runpy.run_path(str(Path(__file__).with_name('native-startup.py')))['run']
    with tempfile.TemporaryDirectory(prefix='reader-review-') as temp:
        directory=Path(temp)
        run(directory,exercise)
