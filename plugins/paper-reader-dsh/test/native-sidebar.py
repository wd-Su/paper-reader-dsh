"""Check local wordbook pagination and note filters in an isolated DSH desktop profile."""
import json
import runpy
import tempfile
from pathlib import Path

from playwright.sync_api import expect


fixtures=runpy.run_path(str(Path(__file__).with_name('native-wordbook.py')))


def exercise(page):
    page.set_viewport_size(dict(width=1280,height=800))
    panel,uri=fixtures['open_paper'](page)
    page_text=panel.locator('.pr-pdf-text')
    expect(page_text).to_contain_text('electrical charge')
    # Write only in the test profile, with no provider or model calls.
    folder=directory/'dsh/wordbook/entries/2026-01'
    folder.mkdir(parents=True,exist_ok=True)
    path=folder/'2026-01-01.jsonl'

    def entry(i):
        return json.dumps(dict(schema='dsh.wordbook.entry',schemaVersion=1,
          text='charge '+str(i),translation='电荷' if i%2 else '服务费',phonetic='/tʃɑːdʒ/',
          context=dict(snippet=fixtures['PAGES'][1-i%2],pagePath=uri+'#page='+str(2-i%2))))+'\n'

    path.write_text(''.join(entry(i) for i in range(1,23)),encoding='utf-8')
    panel.locator('#new-bookmark').click()
    expect(panel.locator('.asset-card')).to_have_count(1)
    panel.locator('#asset-page-only').click()
    panel.locator('#tab-words').click()
    words=panel.locator('.word-entry')
    expect(words).to_have_count(20)
    expect(words.first).to_contain_text('charge 22')
    expect(words.first).to_contain_text('/tʃɑːdʒ/')
    words.first.locator('summary').click()
    expect(words.first.locator('blockquote')).to_be_visible()
    words.first.locator('.word-entry-title').click()
    expect(page_text).to_contain_text('invoice')
    panel.locator('#words-next').click()
    expect(words).to_have_count(2)
    panel.locator('#words-prev').click()
    expect(words).to_have_count(20)
    panel.locator('#words-query').fill('服务费')
    expect(words).to_have_count(11)
    panel.locator('#tab-notes').click()
    expect(panel.locator('.asset-card')).to_have_count(0)
    panel.locator('#new-note').click()
    panel.locator('#edit-note').fill('service charge')
    panel.locator('#sheet-modal').get_by_role('button',name='保存',exact=True).click()
    expect(panel.locator('.asset-card')).to_have_count(1)
    panel.locator('#asset-page-only').click()
    expect(panel.locator('.asset-card')).to_have_count(2)
    panel.locator('#asset-query').fill('CHARGE')
    expect(panel.locator('.asset-card')).to_have_count(1)
    expect(panel.locator('.asset-card')).to_contain_text('service charge')
    panel.locator('#tab-words').click()
    with path.open('a',encoding='utf-8') as handle:
        handle.write(entry(24))
    panel.locator('#words-refresh').click()
    expect(words).to_have_count(12)
    panel.locator('body').evaluate("""async () => {
      const [doc]=await paperReader.call('list');
      await paperReader.call('saveAsset',{id:doc.id,asset:{
        type:'qa',page:2,question:'Does charge also mean 电荷?',answer:'See [p.1].'
      }});
    }""")
    panel.locator('#to-library').click()
    panel.locator('.paper-row').filter(has_text='Charge study').click()
    expect(page_text).to_contain_text('invoice')
    panel.locator('.asset-card .answer .cite').click()
    expect(page_text).to_contain_text('electrical charge')
    panel.locator('.answer-back').click()
    expect(page_text).to_contain_text('invoice')
    panel.locator('#to-library').click()
    panel.locator('#import-file').set_input_files(dict(name='other.txt',mimeType='text/plain',buffer=b'Other document.'))
    expect(panel.locator('.pr-prose')).to_contain_text('Other document.')
    panel.locator('#tab-words').click()
    expect(panel.locator('#words-query')).to_have_value('')
    expect(panel.locator('#words-status')).to_contain_text('自动收录')
    expect(words).to_have_count(0)
    print('Verified document isolation, wordbook search, pagination, refresh, note filters and AI citation round-trip.')


if __name__=='__main__':
    run=runpy.run_path(str(Path(__file__).with_name('native-startup.py')))['run']
    with tempfile.TemporaryDirectory(prefix='reader-sidebar-') as temp:
        directory=Path(temp)
        run(directory,exercise)
