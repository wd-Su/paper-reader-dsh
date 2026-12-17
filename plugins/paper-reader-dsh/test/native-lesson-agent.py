"""Run the real DSH agent loop, tools and reader without contacting an external model."""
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


MODEL = 'reader-lesson-agent'
QUESTION = 'Check the paper against model.txt and explain the projection.'
START = 'The projection width is reported in the appendix.'
APPENDIX = 'The projection width was 419.'
SOURCE = 'projection_width = 419'
WEB = 'Projection implementation v4.19 was released.'
HTML = ('<!DOCTYPE html><html><head><title>Verified projection</title></head><body>'
        f'<button data-paper-page="2">{APPENDIX}</button><pre>{SOURCE}</pre><p>{WEB}</p></body></html>')


class LocalAgent(BaseHTTPRequestHandler):
    """Script model decisions, leaving all tool execution and authorization to DSH."""

    def handle(self):
        try:
            super().handle()
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            pass  # The disposable desktop closes idle connections on shutdown.

    def log_message(self, *_):
        pass

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        messages = req.get('messages', [])
        history = json.dumps(messages, ensure_ascii=False)
        tools = {t['name'] for t in req.get('tools', [])}
        if self.path == '/search-provider/messages':
            # Only the remote search endpoint is simulated. Harness must route web_search here.
            if 'projection implementation' not in history:
                self.server.problem = 'Missing search query'
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            item = {'type': 'web_search_result', 'url': 'https://example.invalid/release',
                    'title': 'Release notes', 'snippet': WEB}
            result = {'type': 'web_search_tool_result', 'content': [item]}
            self.wfile.write(json.dumps({'content': [result]}).encode())
            return
        if QUESTION not in history or not tools:
            self.stream(req, 'Test session')  # Optional title and other host calls.
            return
        try:
            assert self.path.rstrip('/').endswith('/messages')
            assert req['model'] == MODEL
            assert req.get('output_config', {}).get('effort') == 'high', req.get('output_config')
            assert {'paper_reader_pages', 'read', 'web_search'} <= tools, sorted(tools)
            results = [part for message in messages if message['role'] == 'user'
                       for part in message['content'] if isinstance(part, dict) and part['type'] == 'tool_result']
            if not results:
                assert self.server.doc_id in history, 'No reference to the current paper'
                assert APPENDIX not in history and SOURCE not in history, 'Evidence was pasted into the prompt'
                self.server.started.set()
                assert self.server.release.wait(20), 'The reader was unavailable while the agent ran'
                self.stream(req, 'paper_reader_pages', {'docId': self.server.doc_id, 'page': 2, 'limit': 1})
            elif len(results) == 1:
                assert APPENDIX in str(results[0]), str(results[0])[:400]
                assert SOURCE not in history
                self.stream(req, 'read', {'file_path': 'model.txt'})
            elif len(results) == 2:
                assert SOURCE in str(results[1]), str(results[1])[:400]
                assert WEB not in history
                self.stream(req, 'web_search', {'queries': ['projection implementation']})
            elif len(results) == 3:
                assert WEB in str(results[2]), str(results[2])[:400]
                self.stream(req, 'write', {'file_path': str(self.server.denied_file), 'content': 'test',
                                           'sandbox_permissions': 'workspace-write',
                                           'justification': 'Store a copy in the test workspace.'})
            elif len(results) == 4:
                assert results[3].get('is_error'), str(results[3])[:400]
                question = {'id': 'style', 'question': 'Which view should I show?',
                            'options': [{'label': 'Code'}, {'label': 'Chart'}]}
                self.stream(req, 'ask_user_question', {'questions': [question]})
            else:
                assert len(results) == 5 and 'Code' in str(results[4]), str(results[-1])[:400]
                # Force one native follow-up turn. The repair must retain prior tool results.
                if not self.server.needs_repair:
                    self.server.needs_repair = True
                    self.stream(req, '<html><body>Incomplete first response')
                    return
                assert 'Incomplete first response' in history
                self.server.verified.set()
                self.stream(req, HTML)
        except AssertionError as error:
            self.server.problem = str(error) or 'Unexpected request'
            self.stream(req, '<html><body>Invalid test request</body></html>')

    def stream(self, req, value, args=None):
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()

        def emit(event, **data):
            payload = json.dumps({'type': event, **data})
            self.wfile.write(f'event: {event}\ndata: {payload}\n\n'.encode())

        emit('message_start', message={'id': 'msg_lesson', 'type': 'message', 'role': 'assistant',
                                       'model': req['model'], 'content': [], 'stop_reason': None,
                                       'usage': {'input_tokens': 25, 'output_tokens': 0}})
        if args:
            block = {'type': 'tool_use', 'id': 'call_' + value, 'name': value, 'input': {}}
            delta = {'type': 'input_json_delta', 'partial_json': json.dumps(args)}
        else:
            block = {'type': 'text', 'text': ''}
            delta = {'type': 'text_delta', 'text': value}
        emit('content_block_start', index=0, content_block=block)
        emit('content_block_delta', index=0, delta=delta)
        emit('content_block_stop', index=0)
        emit('message_delta', delta={'stop_reason': 'tool_use' if args else 'end_turn',
                                     'stop_sequence': None}, usage={'output_tokens': 50})
        emit('message_stop')


def exercise(page, server, directory, workspace):
    page.set_default_timeout(16000)
    page.get_by_role('button', name='论文阅读', exact=True).click()
    reader = page.frame_locator('iframe[title="论文阅读"]')
    expect(reader.locator('#shelf-count')).to_have_text('0 篇论文')
    with pymupdf.open() as pdf:
        for text in [START, APPENDIX]:
            pdf.new_page().insert_text((54, 72), text)
        original = pdf.tobytes()
    server.doc_id = hashlib.sha256(original).hexdigest()
    server.needs_repair = False
    reader.locator('#import-file').set_input_files({'name': 'Experiment.pdf', 'mimeType': 'application/pdf',
                                                    'buffer': original})
    expect(reader.locator('.pr-pdf-text').first).to_contain_text(START)
    # A navigation to chat and back would replace this document, even if the URL looked the same.
    original_document = reader.locator('body').element_handle()

    def rpc(method, params=None):
        return original_document.evaluate(
            '(node, [method, params]) => node.ownerDocument.defaultView.paperReader.call(method,params)',
            [method, params or {}])

    settings = {'mode': 'dsh', 'provider': 'deepseek-official', 'model': MODEL, 'thinking': 'high',
                'permissionMode': 'read-only', 'workspaceDir': str(workspace), 'root': str(directory / 'lessons')}
    saved = rpc('lessonSettings', settings)
    for key, value in settings.items():
        assert saved[key] == value, (key, saved[key])
    reader.locator('#lesson-launch').click()
    reader.locator('#lesson-question').fill(QUESTION)
    reader.locator('#lesson-pages').fill('1')
    reader.locator('#lesson-start').click()
    expect(reader.locator('#sheet-modal')).to_be_hidden()

    def wait_for(condition):
        deadline = time.monotonic() + 24
        while True:
            assert not server.problem, server.problem
            jobs = rpc('lessonJobs')
            assert jobs, 'The active job disappeared. Did the host restart during the test?'
            job = jobs[0]
            if condition(job):
                return job
            assert job['state'] in ('running', 'queued') and time.monotonic() < deadline, job
            page.wait_for_timeout(100)

    try:
        wait_for(lambda job: server.started.is_set() and job['state'] == 'running')
        reader.locator('[data-r=next]').click()
        expect(reader.locator('[data-r=page]')).to_have_value('2')
        reader.locator('[data-r=prev]').click()
        expect(reader.locator('[data-r=page]')).to_have_value('1')
    finally:
        server.release.set()
    pending = wait_for(lambda job: bool(job['requests']))
    assert 'write' in pending['requests'][0]['questions'][0]['question']
    assert 'declined.txt' in pending['requests'][0]['detail']
    assert not server.denied_file.exists()
    reader.locator('#reader-lesson-jobs').click()
    modal = reader.locator('#sheet-modal')
    for choice in ('拒绝', 'Code'):
        modal.locator('.lesson-review').click()
        expect(modal.locator('.lesson-question-set input:checked')).to_have_count(0)
        modal.get_by_role('radio', name=choice, exact=True).check()
        modal.locator('#lesson-answer').click()
        expect(modal.locator('#lesson-answer')).to_have_count(0)
    modal.locator('#close-dialog').click()
    completed = wait_for(lambda job: job['state'] == 'done')
    assert not server.denied_file.exists() and not completed['requests']
    assert server.verified.is_set()
    assert original_document.evaluate('node=>node.isConnected')
    expect(reader.locator('[data-r=page]')).to_have_value('1')
    reader.locator('#tab-lessons').click()
    reader.locator('.lesson-open').click()
    lesson = reader.frame_locator('#lesson-preview')
    expect(lesson.locator('pre')).to_have_text(SOURCE)
    expect(lesson.locator('p')).to_have_text(WEB)
    lesson.locator('[data-paper-page="2"]').click()
    expect(reader.locator('[data-r=page]')).to_have_value('2')
    print('Verified DSH agent, reasoning effort, PDF, workspace, web search, denial, questions and HTML repair.')


def run_with_agent(check, handler=LocalAgent, models=(MODEL,), *, bundle=None):
    run = runpy.run_path(str(Path(__file__).with_name('native-startup.py')))['run']
    with tempfile.TemporaryDirectory(prefix='reader-lesson-agent-') as tmp, \
            ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        directory = Path(tmp)
        workspace = directory / 'model workspace'
        workspace.mkdir()
        (workspace / 'model.txt').write_text(SOURCE, encoding='utf8')
        server.denied_file = workspace / 'declined.txt'
        docs = directory / 'documents'
        docs.mkdir()
        server.started, server.release, server.verified = threading.Event(), threading.Event(), threading.Event()
        server.calls = []
        server.problem = ''
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f'http://127.0.0.1:{server.server_port}'
        patch = [
            {'id': 'workspace-controller', 'name': '@deepseek-ai/dsh-api-workspace-controller',
             'config': {'documentsDirectory': str(docs)}},
            {'id': 'web', 'name': '@deepseek-ai/dsh-web',
             'config': {'searchProvider': 'deepseek-official'}},
            {'id': 'web-search-deepseek', 'name': '@deepseek-ai/dsh-web-search-deepseek',
             'config': {'baseURL': base + '/search-provider'}},
            {'id': 'llm-deepseek', 'name': '@deepseek-ai/dsh-llm-deepseek-api-key',
             'config': {'baseURL': base, 'thinking': 'enabled', 'reasoningEffort': 'low',
                        'models': [{'id': name, 'inputModalities': ['text']} for name in models]}},
            {'id': 'agent-default-model', 'name': '@deepseek-ai/dsh-agent-default-model',
             'config': {'provider': 'deepseek-official', 'model': models[0]}}
        ]
        try:
            run(directory, lambda page: check(page, server, directory, workspace),
                json.dumps(patch), {'DEEPSEEK_BASE_URL': base},
                extra_bundles={'paper-reader-dsh': bundle} if bundle else None)
        finally:
            server.shutdown()


if __name__ == '__main__':
    run_with_agent(exercise)
