"""Browse and export a disposable mixed DSH wordbook without calling an LLM."""
import csv
import json
import runpy
import tempfile
from pathlib import Path

from playwright.sync_api import expect

fixtures=runpy.run_path(str(Path(__file__).with_name('native-wordbook.py')))


def exercise(page):
    page.set_default_timeout(15000)
    page.set_viewport_size(dict(width=1280,height=840))
    panel,uri=fixtures['open_paper'](page)
    expect(panel.locator('.pr-pdf-text').first).to_contain_text('electrical charge',timeout=20000)
    panel.locator('#to-library').click()
    folder=directory/'dsh/wordbook/entries/2026-10'
    folder.mkdir(parents=True,exist_ok=True)
    path=folder/'2026-10-01.jsonl'
    def item(i):
        return dict(schema='dsh.wordbook.entry',schemaVersion=1,
          text='charge '+str(i),translation='电荷' if i%2 else '服务费',phonetic='/tʃɑːdʒ/',
          context=dict(snippet=fixtures['PAGES'][1-i%2],pageTitle='Charge study',pagePath=uri+'#page='+str(2-i%2)))

    records=[item(i) for i in range(1,23)]
    records.append(dict(schema='dsh.wordbook.entry',schemaVersion=1,
        text='=1+1',translation='任意 "文本", 也可以',origin={'surface':'web-ui'},
        context=dict(snippet='private excerpt',pageTitle='private title',pagePath='/private-url')))
    path.write_text(''.join(json.dumps(r)+'\n' for r in records),encoding='utf-8')
    original=path.read_bytes()
    panel.locator('#shelf-words').click()
    listing=panel.locator('.vocab-entry')
    expect(listing).to_have_count(20)
    expect(listing.first).to_contain_text('charge 22')
    expect(panel.locator('#wordbook-view')).not_to_contain_text('private')
    listing.first.locator('summary').click()
    expect(listing.first.locator('blockquote')).to_contain_text('invoice')
    panel.locator('#wordbook-next').click()
    expect(listing).to_have_count(2)
    panel.locator('#wordbook-prev').click()
    expect(listing).to_have_count(20)
    panel.locator('#wordbook-query').fill('invoice')
    expect(listing).to_have_count(11)
    listing.first.locator('.vocab-jump').click()
    expect(panel.locator('.pr-pdf-text').filter(has_text='invoice').first).to_be_visible(timeout=20000)
    panel.locator('#to-library').click()
    expect(listing).to_have_count(11)
    panel.locator('#wordbook-query').fill('')
    panel.locator('[data-scope=chat]').click()
    expect(listing).to_have_count(1)
    expect(listing.first).to_contain_text('=1+1')
    expect(listing.first).not_to_contain_text('private title')
    panel.locator('[data-scope=all]').click()
    expect(listing).to_have_count(20)
    panel.locator('#wordbook-export').click()
    dialog=panel.locator('#sheet-modal')
    expect(dialog.locator('input[type=checkbox]')).not_to_be_checked()
    dialog.locator('select').select_option('all')
    with page.expect_download(timeout=25000) as saved:
        dialog.get_by_role('button',name='保存 CSV').click()
    target=directory/'wordbook.csv'
    saved.value.save_as(target)
    assert 'private' not in target.read_text(encoding='utf-8-sig')
    with target.open(encoding='utf-8-sig',newline='') as f:
        exported=list(csv.DictReader(f))
    assert len(exported)==23 and exported[0]['词句']=="'=1+1"
    assert exported[0]['释义']==records[-1]['translation'] and exported[0]['论文题名']==''
    assert exported[1]['页码']=='2' and exported[-1]['来源']=='论文'
    panel.locator('#shelf-docs').click()
    panel.locator('#shelf-words').click()
    expect(panel.locator('[data-scope=paper]')).to_have_attribute('aria-pressed','true')
    expect(listing.first).to_contain_text('charge 22')
    panel.locator('#wordbook-query').fill('invoice')
    expect(listing).to_have_count(11)
    panel.locator('#wordbook-export').click()
    dialog.locator('input[type=checkbox]').check()
    with page.expect_download(timeout=25000) as saved:
        dialog.get_by_role('button',name='保存 CSV').click()
    target=directory/'filtered.csv'
    saved.value.save_as(target)
    with target.open(encoding='utf-8-sig',newline='') as f:
        exported=list(csv.DictReader(f))
    assert len(exported)==11 and all(row['原文']==fixtures['PAGES'][1] for row in exported)
    assert path.read_bytes()==original
    print('Verified paper and chat filters, context search, citation navigation, paging and safe CSV export.')


if __name__=='__main__':
    run=runpy.run_path(str(Path(__file__).with_name('native-startup.py')))['run']
    with tempfile.TemporaryDirectory(prefix='reader-global-words-') as temp:
        directory=Path(temp)
        run(directory,exercise)
