"""Verify both lesson model routes through an isolated, loopback-only DSH desktop."""
import hashlib
import json
import runpy
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pymupdf
from playwright.sync_api import expect


DSH_MODEL = 'reader-lesson-dsh'
API_MODEL = 'reader-lesson-standalone'
API_KEY = 'reader-fake-lesson-key'
EVIDENCE = 'The projection has 37 input channels and 13 output channels.'
QUESTION = 'Explain projection 41072 as an interactive lesson.'


class LocalLessonModel(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        prompt = json.dumps(req['messages'], ensure_ascii=False)
        model = req['model']
        lesson = QUESTION in prompt
        self.server.calls.append((model, lesson, EVIDENCE in prompt, bool(req.get('tools')),
                                  self.headers.get('Authorization') == 'Bearer ' + API_KEY))
        if lesson:
            self.server.started.set()
            if not self.server.release.wait(15):
                self.send_error(504)
                return
        result = (f'<!DOCTYPE html><html><head><title>{model}</title></head>'
                  f'<body><h1>Projection · {model}</h1><p>{EVIDENCE}</p>'
                  '<button data-paper-page="1">第 1 页</button></body></html>') if lesson else 'OK'
        self.send_response(200)
        if self.path == '/v1/chat/completions' and req.get('stream') is False:
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps({'choices': [{'message': {'role': 'assistant', 'content': result},
                                                       'finish_reason': 'stop'}]}).encode())
            return
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        if self.path.rstrip('/').endswith('/messages'):
            events = [
                ('message_start', {'message': {'id': 'msg_lesson', 'type': 'message', 'role': 'assistant',
                                               'model': model, 'content': [], 'stop_reason': None,
                                               'usage': {'input_tokens': 25, 'output_tokens': 0}}}),
                ('content_block_start', {'index': 0, 'content_block': {'type': 'text', 'text': ''}}),
                ('content_block_delta', {'index': 0, 'delta': {'type': 'text_delta', 'text': result}}),
                ('content_block_stop', {'index': 0}),
                ('message_delta', {'delta': {'stop_reason': 'end_turn', 'stop_sequence': None},
                                   'usage': {'output_tokens': 50}}),
                ('message_stop', {}),
            ]
            for event, data in events:
                payload = json.dumps({'type': event, **data})
                self.wfile.write(f'event: {event}\ndata: {payload}\n\n'.encode())
        else:
            for delta, finish in [({'role': 'assistant'}, None), ({'content': result}, None), ({}, 'stop')]:
                payload = json.dumps({'id': 'chatcmpl-lesson', 'object': 'chat.completion.chunk',
                                      'created': 1, 'model': model,
                                      'choices': [{'index': 0, 'delta': delta, 'finish_reason': finish}]})
                self.wfile.write(f'data: {payload}\n\n'.encode())
            self.wfile.write(b'data: [DONE]\n\n')


def exercise(page, server, root, base):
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

    def rpc(method, params=None):
        return panel.locator('body').evaluate(
            '(el, [method, params]) => el.ownerDocument.defaultView.paperReader.call(method, params)',
            [method, params or {}])

    for mode, model in [('current', DSH_MODEL), ('api', API_MODEL)]:
        settings = {'mode': mode, 'root': str(root), 'maxTokens': 4096, 'concurrency': 1}
        if mode == 'api':
            settings.update(baseURL=base + '/v1', apiModel=model, apiKey=API_KEY)
        saved = rpc('lessonSettings', settings)
        assert API_KEY not in json.dumps(saved)
        server.calls.clear()
        assert rpc('lessonTest')['ok']
        assert (model, False, False, False, mode == 'api') in server.calls, server.calls
        server.started.clear()
        server.release.clear()
        try:
            started = rpc('lessonStart', {'docId': doc_id, 'page': 1, 'question': QUESTION,
                                          'template': 'none', 'includeHtml': False, 'selection': ''})

            def current_job():
                return next(j for j in rpc('lessonJobs') if j['id'] == started['id'])

            # Keep the model pending while verifying that the reader remains usable.
            assert server.started.wait(8), current_job()
            assert current_job()['state'] == 'running'
            assert rpc('list')[0]['id'] == doc_id
        finally:
            server.release.set()
        deadline = time.monotonic() + 18
        while time.monotonic() < deadline:
            job = current_job()
            if job['state'] not in ('queued', 'running'):
                break
            page.wait_for_timeout(100)
        assert job['state'] == 'done', job
        assert (model, True, True, False, mode == 'api') in server.calls, server.calls
        page_data = rpc('lessonRead', {'docId': doc_id, 'id': job['itemId']})
        assert API_KEY not in json.dumps([page_data, job])
        assert all(value in page_data['html'] for value in [model, EVIDENCE, 'Content-Security-Policy'])
        assert any(model in file.read_text('utf8') for file in root.rglob('*.html'))
        print('Verified background HTML generation through', mode, flush=True)


if __name__ == '__main__':
    run = runpy.run_path(str(Path(__file__).with_name('native-startup.py')))['run']
    with tempfile.TemporaryDirectory(prefix='reader-models-') as temp, \
            ThreadingHTTPServer(('127.0.0.1', 0), LocalLessonModel) as server:
        directory = Path(temp)
        server.calls = []
        server.started, server.release = threading.Event(), threading.Event()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f'http://127.0.0.1:{server.server_port}'
        docs = directory / 'documents'
        docs.mkdir()
        patch = [
            {'id': 'workspace-controller', 'name': '@deepseek-ai/dsh-api-workspace-controller',
             'config': {'documentsDirectory': str(docs)}},
            {'id': 'llm-deepseek', 'name': '@deepseek-ai/dsh-llm-deepseek-api-key',
             'config': {'baseURL': base, 'thinking': 'disabled',
                        'models': [{'id': DSH_MODEL, 'inputModalities': ['text']}]}},
            {'id': 'agent-default-model', 'name': '@deepseek-ai/dsh-agent-default-model',
             'config': {'provider': 'deepseek-official', 'model': DSH_MODEL}}
        ]
        try:
            run(directory, lambda page: exercise(page, server, directory / '讲解 Files', base),
                json.dumps(patch), {'DEEPSEEK_BASE_URL': base})
        finally:
            server.shutdown()
