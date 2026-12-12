"""Inspect a local reading summary, offline export and unsent AI draft."""
import json
import os
from pathlib import Path
import runpy
import tempfile
from playwright.sync_api import expect


fixtures = runpy.run_path(str(Path(__file__).with_name('native-wordbook.py')))


def exercise(page):
    page.set_default_timeout(12000)
    page.set_viewport_size({'width': 1280, 'height': 820})
    panel, uri = fixtures['open_paper'](page)
    expect(panel.locator('.pr-pdf-text').first).to_contain_text('electrical charge', timeout=20000)
    panel.locator('#to-library').click()
    panel.locator('.paper-row').first.wait_for()
    data = directory / 'dsh/wordbook/entries/2026-11'
    data.mkdir(parents=True)
    words = [
        dict(schema='dsh.wordbook.entry', schemaVersion=1, text='charge', translation='电荷',
             phonetic='/tʃɑːdʒ/', context=dict(pagePath=uri + '#page=1')),
        dict(schema='dsh.wordbook.entry', schemaVersion=1, text='private', translation='保密词条',
             context=dict(pagePath='/chat/private')),
    ]
    words.extend(dict(schema='dsh.wordbook.entry', schemaVersion=1, text='charge', translation='服务费',
                      context=dict(pagePath=uri + '#page=2')) for _ in range(22))
    (data / '2026-11-08.jsonl').write_text(''.join(json.dumps(w)+'\n' for w in words), encoding='utf-8')
    panel.locator('#library').evaluate("""async()=>{
      const rpc=paperReader.call,{id}=(await rpc('list'))[0];
      for(const asset of [
        {type:'note',page:1,group:'idea',text:'语境决定 charge 在句中的含义。',tags:['观点']},
        {type:'annotation',page:1,group:'evidence',quote:'The electrical charge propagates between conductors.',
          text:'这里指电荷，注意相邻的形容词。',tags:['精读']},
        {type:'note',page:2,group:'question',text:'第二句中的 charge 为什么不能译为电荷？'},
        {type:'note',page:2,group:'idea',text:'整理同一词在不同学科中的例句。'},
        {type:'qa',page:1,question:'两句的表达有什么区别？',answer:'前者是物理量 $q$，后者是费用。「invoice」[p.2]'}
      ])await rpc('saveAsset',{id,asset});
      const old=await rpc('get',{id});
      old.threads=[{id:'thread',title:'未收藏的问答',turns:[
        {id:'turn',page:1,question:'私人问题',answer:'私人回答'}
      ]}];
      await rpc('restore',{backup:{format:'paper-reader-backup',version:1,document:old,pages:[],file:{}}});
      // Exercise clipboard handling without changing the system clipboard.
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:s=>{window.copiedSummary=s;}}});
      window.summaryCalls=[];
      paperReader.call=(method,args)=>{window.summaryCalls.push(method);return rpc(method,args);};
    }""")
    panel.locator('.paper-row').first.click()
    panel.locator('.pr-pdf-text span').first.wait_for()
    sheet = panel.locator('#sheet-modal')
    paper = sheet.locator('.summary-preview')
    source = sheet.locator('.summary-source')

    def open_summary():
        panel.locator('#reader-options').click()
        panel.locator('#reading-summary').click()
        expect(sheet.get_by_role('button', name='下载 Markdown')).to_be_enabled()

    open_summary()
    expect(paper).to_contain_text('核心观点')
    expect(paper).to_contain_text('服务费')
    expect(paper).to_contain_text('/tʃɑːdʒ/')
    expect(paper).not_to_contain_text('私人回答')
    expect(paper.locator('math').first).to_be_visible()
    dest = os.environ.get('PAPER_READER_QA_SUMMARY_SHOTS')
    if dest:
        page.screenshot(path=str(Path(dest) / 'summary.png'))
    sheet.get_by_role('button', name='复制 Markdown').click()
    expect(sheet.locator('.summary-feedback')).to_contain_text('已复制')
    copied = sheet.evaluate('()=>window.copiedSummary')
    assert copied.count('服务费') == 1 and '私人回答' not in copied and '保密词条' not in copied
    assert '[第 2 页](Charge%20study.pdf#page=2)' in copied
    with page.expect_download() as expected:
        sheet.get_by_role('button', name='下载 Markdown').click()
    assert expected.value.suggested_filename == 'Charge study-阅读总结.md'
    target = directory / 'report.md'
    expected.value.save_as(target)
    assert target.read_text(encoding='utf8') == copied
    sheet.get_by_role('button', name='查看 Markdown').click()
    expect(source).to_have_value(copied)
    sheet.locator('[name=allTurns]').check()
    assert '私人回答' in source.input_value()
    sheet.locator('[name=includeWords]').uncheck()
    assert '服务费' not in source.input_value()
    sheet.get_by_role('button', name='返回预览').click()
    paper.locator('.summary-row.meta').get_by_role('button', name='第 2 页').click()
    expect(sheet).to_be_hidden()
    expect(panel.locator('.pr-pdf-text').first).to_contain_text('invoice')
    open_summary()
    page.set_viewport_size({'width': 375, 'height': 800})
    page.wait_for_timeout(220)
    assert sheet.evaluate('e=>e.scrollWidth<=e.clientWidth')
    if dest:
        page.screenshot(path=str(Path(dest) / 'summary-narrow.png'))
    page.set_viewport_size({'width': 1280, 'height': 820})
    sheet.get_by_role('button', name='生成提问草稿').click()
    expect(sheet).to_be_hidden()
    field = panel.locator('#agent-question')
    expect(field).to_be_visible()
    assert '语境决定' in field.input_value() and len(field.input_value()) <= 3000
    assert not {'ask', 'askAgent', 'translateSelection'} & set(field.evaluate('()=>window.summaryCalls'))
    print('Verified grouped local summaries, multi-batch words, private turns, Markdown, source jump and unsent draft.')


if __name__ == '__main__':
    run = runpy.run_path(str(Path(__file__).with_name('native-startup.py')))['run']
    with tempfile.TemporaryDirectory(prefix='reader-summary-') as temp:
        directory=Path(temp)
        run(directory,exercise)
