"""Exercise the full reading/lesson workflow with a loopback-only model and a synthetic paper."""
import json
import os
import runpy
from pathlib import Path

import pymupdf
from playwright.sync_api import expect


EXAMPLE = (Path(__file__).parents[1] / 'src/lessons/render-model.html').read_text('utf8')
native = runpy.run_path(str(Path(__file__).with_name('native-lesson-agent.py')))
FIRST = 'For this toy example, each token has D features.'
SECOND = 'The query, key and value projections are all identities.'
CHANGE = '把画面改为一个可以点击的计数器'


class Model(native['LocalAgent']):
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        prompt = '\n'.join(p.get('text', '') for msg in req['messages'] for p in msg['content'] if isinstance(p, dict))
        if not req.get('tools') or '用可调参数演示' not in prompt and CHANGE not in prompt:
            return self.stream(req, 'Self-attention')
        self.server.prompts.append(prompt)
        if CHANGE in prompt:
            html = """<!DOCTYPE html><html><head><title>Another design</title></head><body>
            <button id="counter" onclick="this.textContent=Number(this.textContent)+1">0</button>
            <p>完全不同的交互</p></body></html>"""
        else:
            self.server.release.wait(18)
            html = EXAMPLE.replace('</header>', '<button data-paper-page="2">查看原文 · 第 2 页</button></header>')
        self.stream(req, html)


def example_pdf():
    with pymupdf.open() as pdf:
        for number, text in enumerate([FIRST, SECOND], 1):
            sheet = pdf.new_page(width=490, height=680)
            sheet.insert_text((38, 52), 'WORKED EXAMPLE     /     MACHINE LEARNING', fontsize=9, fontname='hebo',
                              color=(.21, .32, .58))
            sheet.insert_text((38, 105), 'A small self-attention layer', fontsize=25, fontname='tibo')
            sheet.insert_text((38, 131), 'Concept notes    /    Reader demo', fontsize=11, color=(.34, .37, .43))
            sheet.insert_text((38, 187), str(number) + ('    Token embeddings' if number == 1 else '    Attention weights'),
                              fontsize=16, fontname='tibo')
            sheet.insert_text((38, 216), text, fontsize=13, fontname='tiro')
            sheet.insert_textbox((38, 231, 452, 318),
                                 'Let x be a sequence of three token vectors. We compute the scores for each pair of tokens, '
                                 'then apply a row-wise softmax to obtain the attention weights. The result is a weighted sum of the values.',
                                 fontsize=13, fontname='tiro', lineheight=1.35)
            for i, (name, shape) in enumerate([('Input', '3 x 2'), ('Scores', '3 x 3'), ('Output', '3 x 2')]):
                x = 38 + 145*i
                sheet.draw_rect((x, 335, x+119, 414), color=None, fill=(.93, .96, .96))
                sheet.insert_text((x+15, 364), name, fontsize=12, fontname='hebo', color=(.05, .4, .39))
                sheet.insert_text((x+15, 391), shape, fontsize=13, fontname='cour')
            sheet.insert_text((38, 436), 'Figure 1.    Shapes for a single sample.', fontsize=11, fontname='tiit')
            sheet.insert_text((38, 500), 'Which words matter?', fontsize=16, fontname='tibo')
            sheet.insert_textbox((38, 516, 452, 620),
                                 'Each row describes the distribution over the three keys for one query. '
                                 'Consider the second token. How does changing the temperature affect its distribution?',
                                 fontsize=13, fontname='tiro', lineheight=1.35)
            sheet.insert_text((235, 650), str(number), fontsize=11)
        return pdf.tobytes()


def exercise(page, server, directory, workspace):
    server.prompts = []
    target = directory / 'HTML 讲解'
    page.set_default_timeout(13000)
    page.set_viewport_size({'width': 1580, 'height': 1000})
    page.get_by_role('button', name='论文阅读', exact=True).click()
    reader = page.frame_locator('iframe[title="论文阅读"]')
    modal = reader.locator('#sheet-modal')
    reader.locator('#import-file').set_input_files({'name': 'Self-attention.pdf', 'mimeType': 'application/pdf',
                                                   'buffer': example_pdf()})
    text = reader.locator('.pr-pdf-text').first
    expect(text).to_contain_text(FIRST)
    reader.locator('#lesson-launch').click()
    reader.locator('#lesson-configure').click()
    reader.locator('#lesson-root').fill(str(target))
    reader.locator('#lesson-workspace-dir').fill(str(workspace))
    reader.locator('#lesson-permission-mode').select_option('read-only')
    reader.locator('#lesson-thinking').select_option('high')
    if shot := os.environ.get('PAPER_LESSON_SETTINGS_SHOT'):
        page.screenshot(path=shot, animations='disabled')
    reader.locator('#lesson-save-settings').click()
    expect(reader.locator('#lesson-question')).to_be_visible()
    prefs = reader.locator('body').evaluate('async el => (await el.ownerDocument.defaultView.paperReader.call("lessonInfo",{docId:(await el.ownerDocument.defaultView.paperReader.call("list"))[0].id})).settings')
    assert prefs['thinking'] == 'high' and prefs['permissionMode'] == 'read-only' and prefs['workspaceDir'] == str(workspace)
    reader.locator('#close-dialog').click()
    text.evaluate("""el=>{
        const n=Array.from(el.querySelectorAll('span')).find(x=>x.textContent.includes('toy example'));
        const r=new Range();r.selectNodeContents(n);
        const s=getSelection();s.removeAllRanges();s.addRange(r);
    }""")
    reader.locator('.pr-selection-row [data-r=lesson]').click()
    expect(modal.locator('.lesson-excerpt')).to_contain_text('toy example')
    reader.locator('#lesson-question').fill('用可调参数演示这里的自注意力计算。')
    reader.locator('#lesson-pages').fill('1-2')
    expect(reader.locator('#lesson-template')).to_have_value('none')
    reader.locator('#lesson-template').select_option('model')
    expect(reader.locator('#lesson-include-html')).to_be_checked()
    reader.locator('#lesson-template-preview').click()
    example = reader.frame_locator('#lesson-example')
    expect(example.locator('#matrix .cell').first).to_be_visible()
    example.locator('#tokens').select_option('4')
    expect(example.locator('#matrix .cell')).to_have_count(8)
    reader.locator('#lesson-template-back').click()
    reader.locator('#lesson-include-html').check()
    reader.locator('#lesson-start').click()
    expect(modal).to_be_hidden()
    reader.locator('#tab-lessons').click()
    expect(reader.locator('.lesson-queue .lesson-spinner')).to_be_visible()
    reader.locator('[data-r=next]').click()
    expect(text).to_contain_text(SECOND)
    reader.locator('[data-r=prev]').click()
    expect(text).to_contain_text(FIRST)
    server.release.set()
    expect(reader.locator('.lesson-open')).to_have_count(1, timeout=18000)
    assert FIRST in server.prompts[0] and SECOND in server.prompts[0] and 'id="matrix"' in server.prompts[0]
    assert len(list(target.rglob('index.html'))) == 1
    reader.locator('.lesson-open').click()
    preview = reader.frame_locator('#lesson-preview')
    expect(preview.locator('#matrix .cell').first).to_be_visible()
    expect(reader.locator('#lesson-preview')).to_have_attribute('sandbox', 'allow-scripts')
    assert reader.locator('#lesson-preview').evaluate('e=>e.clientWidth>450 && e.clientHeight>350')
    preview.locator('#steps button').nth(2).click()
    expect(preview.locator('#matrix .cell')).to_have_count(9)
    shot = os.environ.get('PAPER_LESSON_QA_SHOT')
    if shot:
        page.mouse.move(2, 2)
        expect(reader.locator('#toast')).to_be_hidden(timeout=8500)
        page.screenshot(path=shot, animations='disabled')
    preview.locator('[data-paper-page="2"]').click()
    expect(text).to_contain_text(SECOND)
    reader.locator('#lesson-return').click()
    expect(text).to_contain_text(FIRST)
    reader.locator('#lesson-fullscreen').click()
    assert reader.locator('#lesson-preview').evaluate('e=>e.clientWidth>innerWidth*.9')
    reader.locator('#lesson-fullscreen').click()
    reader.locator('#lesson-back').click()
    reader.locator('.lesson-more').click()
    modal.get_by_role('button', name='收藏为模板', exact=True).click()
    reader.locator('#lesson-template-name').fill('我的注意力示例')
    reader.locator('#lesson-save-template').click()
    expect(modal).to_be_hidden()
    reader.locator('.lesson-more').click()
    modal.get_by_role('button', name='继续修改', exact=True).click()
    expect(reader.locator('#lesson-pages')).to_have_value('1, 2')
    reader.locator('#lesson-template').select_option('none')
    reader.locator('#lesson-question').fill(CHANGE)
    reader.locator('#lesson-start').click()
    expect(reader.locator('.lesson-item .meta')).to_contain_text('v2', timeout=16000)
    assert 'id="matrix"' in server.prompts[1]
    reader.locator('.lesson-open').click()
    preview.locator('#counter').click()
    expect(preview.locator('#counter')).to_have_text('1')
    reader.locator('#lesson-back').click()
    reader.locator('.lesson-more').click()
    modal.get_by_label('历史版本').select_option('1')
    modal.get_by_role('button', name='查看版本', exact=True).click()
    expect(preview.locator('#matrix')).to_be_visible()
    reader.locator('#lesson-back').click()
    reader.locator('.lesson-more').click()
    reader.locator('#lesson-remove').click()
    expect(reader.locator('.lesson-open')).to_have_count(0)
    reader.locator('#lesson-trash').click()
    reader.locator('.lesson-item').get_by_role('button', name='恢复', exact=True).click()
    expect(reader.locator('.lesson-item')).to_have_count(0)
    reader.locator('#lesson-trash').click()
    expect(reader.locator('.lesson-open')).to_have_count(1)
    print('Verified template example, selection, progress while reading, split view, page links, custom HTML, versions and recovery.')


if __name__ == '__main__':
    native['run_with_agent'](exercise, Model)
