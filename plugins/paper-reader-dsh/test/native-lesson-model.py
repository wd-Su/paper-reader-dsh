"""Verify both DSH agent model selections, cancellation and offline configuration checks."""
import hashlib
import json
import runpy
import time
from pathlib import Path

import pymupdf
from playwright.sync_api import expect


native = runpy.run_path(str(Path(__file__).with_name('native-lesson-agent.py')))
CURRENT = 'reader-lesson-current'
PINNED = 'reader-lesson-pinned'
EVIDENCE = 'The projection has 37 input channels and 13 output channels.'
QUESTION = 'Explain projection 41072 as an interactive lesson.'


class LocalLessonModel(native['LocalAgent']):
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        prompt = json.dumps(req['messages'], ensure_ascii=False)
        model = req['model']
        tools = {t['name'] for t in req.get('tools', [])}
        lesson = QUESTION in prompt and bool(tools)
        self.server.calls.append((model, lesson, EVIDENCE in prompt, tools, req.get('thinking', {}).get('type')))
        if not lesson:
            self.stream(req, 'Test session')
            return
        self.server.started.set()
        if not self.server.release.wait(20):
            self.send_error(504)
            return
        result = (f'<!DOCTYPE html><html><head><title>{model}</title></head>'
                  f'<body><h1>Projection · {model}</h1><p>{EVIDENCE}</p>'
                  '<button data-paper-page="1">第 1 页</button></body></html>')
        try:
            self.stream(req, result)
        finally:
            self.server.verified.set()


def exercise(page, server, directory, workspace):
    root = directory / '讲解 Files'
    page.set_default_timeout(16000)
    page.get_by_role('button', name='论文阅读', exact=True).click()
    panel = page.frame_locator('iframe[title="论文阅读"]')
    expect(panel.locator('#shelf-count')).to_have_text('0 篇论文')
    with pymupdf.open() as pdf:
        pdf.new_page().insert_text((54, 72), EVIDENCE)
        original = pdf.tobytes()
    doc_id = hashlib.sha256(original).hexdigest()
    panel.locator('#import-file').set_input_files({'name': 'Projection.pdf', 'mimeType': 'application/pdf',
                                                   'buffer': original})
    expect(panel.locator('.pr-pdf-text').first).to_contain_text(EVIDENCE)
    original_document = panel.locator('body').element_handle()

    def rpc(method, params=None):
        return original_document.evaluate(
            '(el, [method, params]) => el.ownerDocument.defaultView.paperReader.call(method, params)',
            [method, params or {}])

    def wait_for(predicate):
        deadline = time.monotonic() + 24
        while True:
            job = next((j for j in rpc('lessonJobs') if j['id'] == started['id']), None)
            assert job, 'The active job disappeared. Did the host restart during the test?'
            if predicate(job):
                return job
            assert job['state'] in ('queued', 'running') and time.monotonic() < deadline, job
            page.wait_for_timeout(100)

    for mode, model, cancel in [('current', CURRENT, True), ('current', CURRENT, False), ('dsh', PINNED, False)]:
        settings = {'mode': mode, 'root': str(root), 'workspaceDir': str(workspace), 'maxTokens': 4096,
                    'concurrency': 1, 'permissionMode': 'read-only', 'thinking': 'off'}
        if mode == 'dsh':
            settings.update(provider='deepseek-official', model=model)
        saved = rpc('lessonSettings', settings)
        assert saved['mode'] == mode
        server.calls.clear()
        assert rpc('lessonTest')['ok']
        assert not server.calls, 'Checking configuration must not call the model'
        server.started.clear()
        server.release.clear()
        server.verified.clear()
        try:
            started = rpc('lessonStart', {'docId': doc_id, 'page': 1, 'question': QUESTION,
                                          'template': 'none', 'includeHtml': False, 'selection': ''})
            wait_for(lambda job: server.started.is_set() and job['state'] == 'running')
            assert rpc('list')[0]['id'] == doc_id
            assert any(name == model and lesson and evidence and thinking == 'disabled'
                       and {'paper_reader_pages', 'read'} <= tools
                       for name, lesson, evidence, tools, thinking in server.calls), server.calls
            if cancel:
                rpc('lessonCancel', {'id': started['id']})
        finally:
            server.release.set()
        assert server.verified.wait(10)
        job = wait_for(lambda j: j['state'] == ('cancelled' if cancel else 'done'))
        assert original_document.evaluate('node => node.isConnected')
        expect(panel.locator('#paper-title')).to_be_visible()
        if cancel:
            assert not list(root.rglob('*.html'))
            assert not rpc('lessonInfo', {'docId': doc_id})['items']
            continue
        page_data = rpc('lessonRead', {'docId': doc_id, 'id': job['itemId']})
        assert all(value in page_data['html'] for value in [model, EVIDENCE, 'Content-Security-Policy'])
        assert any(model in file.read_text('utf8') for file in root.rglob('*.html'))
        print('Verified background DSH agent through', mode, flush=True)
    assert len(list(root.rglob('index.html'))) == 2, 'Cancelled task published a late result'


if __name__ == '__main__':
    native['run_with_agent'](exercise, LocalLessonModel, (CURRENT, PINNED))
