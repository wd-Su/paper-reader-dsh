"""Exercise note-based questions and quote lookup in a local desktop library."""
from pathlib import Path
import runpy
import tempfile

import pymupdf
from playwright.sync_api import expect


def exercise(page):
    page.set_default_timeout(10000)
    page.set_viewport_size({"width":1340,"height":850})
    page.get_by_role("button",name="论文阅读",exact=True).click()
    f=page.frame_locator('iframe[title="论文阅读"]')
    with pymupdf.open() as paper:
        for _ in range(2):
            paper.new_page().insert_text((58,132),"Evidence",fontsize=19)
        f.locator("#import-file").set_input_files(
            {"name":"Links.pdf","mimeType":"application/pdf","buffer":paper.tobytes()})
    f.locator(".pr-pdf-text span").first.wait_for()
    f.locator('#library').evaluate("""async()=>{
        const rpc=paperReader.call, {id}=(await rpc('list'))[0];
        for(const page of [1,2]){
          await rpc('saveAsset',{id,asset:{type:'note',text:'证据 '+page,quote:'Evidence',page}});
          await rpc('saveAsset',{id,asset:{type:'qa',question:'页面 '+page,answer:'回答内容 [p.2]',quote:'Evidence',page}});
        }
    }""")
    f.locator('#to-library').click()
    f.locator('.paper-row').filter(has_text="Links").click()
    card=f.locator('#asset-list .asset-card').filter(has_text="证据 1")
    card.hover()
    dialog=f.locator('#sheet-modal')
    card.get_by_role("button",name="相关问答 1").click()
    expect(dialog).to_contain_text("页面 1")
    expect(dialog).not_to_contain_text("页面 2")
    page.keyboard.press('Escape')
    card.hover()
    card.get_by_role("button",name="追问").click()
    agent=f.locator('#agent-question')
    assert '证据 1' in agent.input_value() and '[p.1]' in agent.input_value()
    agent.fill("这是我的旧草稿")
    f.locator('#tab-notes').click()
    f.locator('#ask-notes').click()
    for number in ['1','2']:
        dialog.locator('input[type=search]').fill('证据 '+number)
        dialog.get_by_role("checkbox").check()
    dialog.get_by_role("button",name='问智能体',exact=True).click()
    expect(dialog).to_contain_text("这是我的旧草稿")
    dialog.get_by_role("button",name="追加到原草稿").click()
    expect(agent).to_be_focused()
    value=agent.input_value()
    assert value.startswith('这是我的旧草稿') and '[p.1]' in value and '[p.2]' in value
    f.locator('#tab-notes').click()
    f.locator('#ask-notes').click()
    dialog.get_by_role("checkbox").first.check()
    dialog.get_by_role("button",name="快速问答").click()
    expect(f.locator('#ask-text')).to_be_focused()
    assert agent.input_value()==value
    f.locator('.pr-pdf-text span').first.dblclick()
    f.locator('[data-r="ask"]').click()
    f.locator('#selection-answers button').click()
    expect(dialog).to_contain_text('页面 1')
    expect(dialog).not_to_contain_text('页面 2')
    dialog.locator('.answer .cite').first.click()
    expect(dialog).to_be_hidden()
    expect(f.locator('[data-r="page"]')).to_have_value("2")
    print("Verified note prompts, selection lookup, page isolation, multiple notes and preserved drafts.")


if __name__=="__main__":
    run=runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="reader-links-") as tmp:
        run(Path(tmp),exercise)
