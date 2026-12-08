"""Verify a native agent can request a PDF image and the next model call obtains its pixels."""
import base64
import io
import json
import re
import runpy
import tempfile
import threading
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from email import policy
from email.parser import BytesParser

import pymupdf
from PIL import Image
from playwright.sync_api import expect


question = 'What color fills the second page of this PDF?'
answer = 'The second page is blue [p.2].'


class LocalVisionAgent(BaseHTTPRequestHandler):
    def handle(self):
        try:
            super().handle()
        except (ConnectionResetError,BrokenPipeError):
            pass  # Chromium closes idle connections when the isolated test exits.

    def log_message(self, *_):
        pass

    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        if self.path.rstrip('/').endswith('/files'):
            data = b'Content-Type: ' + self.headers['Content-Type'].encode() + b'\r\n\r\n' + raw
            part = next(p for p in BytesParser(policy=policy.default).parsebytes(data).iter_parts() if p.get_filename())
            self.server.image = part.get_payload(decode=True)
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps({'type':'file','id':'file-page','mime_type':part.get_content_type(),
                'size_bytes':len(self.server.image),'created_at':'2026-01-05T10:00:00Z','filename':part.get_filename()}).encode())
            return
        req = json.loads(raw)
        messages = req.get('messages',[])
        history = json.dumps(messages,ensure_ascii=False)
        names = [t.get('name') for t in req.get('tools',[])]
        reply = 'PDF page image test'
        tool = 'paper_reader_page_image'
        args = None
        if question in history and 'tool_result' not in history:
            doc_id = re.search(r'paper-reader://document/([0-9a-f]{64})',history)
            if tool in names and doc_id:
                args = {'docId':doc_id[1],'page':2,'region':{'x':.4,'y':.4,'width':.2,'height':.2}}
            else:
                self.server.problem = f'No locator or image tool available: {bool(doc_id)}, {names}'
        elif question in history:
            def image_source(obj):
                if isinstance(obj,dict):
                    if obj.get('type')=='image':
                        yield obj['source']
                    for val in obj.values():
                        yield from image_source(val)
                elif isinstance(obj,list):
                    for val in obj:
                        yield from image_source(val)
            try:
                source=next(image_source(messages))
                binary=base64.b64decode(source['data']) if source['type']=='base64' else self.server.image
                image=Image.open(io.BytesIO(binary)).convert('RGB')
                r,g,b=image.getpixel((image.width//2,image.height//2))
                assert b>160 and r<65 and g<65,(r,g,b)
                self.server.received=True
                reply=answer
            except Exception as error:
                self.server.problem=(repr(error),history[-1300:])
        self.send_response(200)
        self.send_header('Content-Type','text/event-stream')
        self.end_headers()
        def emit(kind,data):
            self.wfile.write(('event: '+kind+'\ndata: '+json.dumps(dict(type=kind,**data))+'\n\n').encode())
        emit('message_start',{'message':{'id':'m_page','type':'message','role':'assistant','model':req['model'],
              'content':[],'stop_reason':None,'usage':{'input_tokens':10,'output_tokens':0}}})
        block={'type':'tool_use','id':'call_page','name':tool,'input':{}} if args else {'type':'text','text':''}
        emit('content_block_start',{'index':0,'content_block':block})
        delta={'type':'input_json_delta','partial_json':json.dumps(args)} if args else {'type':'text_delta','text':reply}
        emit('content_block_delta',{'index':0,'delta':delta})
        emit('content_block_stop',{'index':0})
        emit('message_delta',{'delta':{'stop_reason':'tool_use' if args else 'end_turn','stop_sequence':None},'usage':{'output_tokens':15}})
        emit('message_stop',{})


def exercise(page, server):
    page.get_by_role('button', name='论文阅读',exact=True).click()
    reader=page.frame_locator('iframe[title="论文阅读"]')
    with pymupdf.open() as pdf:
        pdf.new_page().insert_text((72,72),'See figure on page 2.')
        chart=pdf.new_page()
        chart.draw_rect(chart.rect,fill=(0,0,1),color=None)
        reader.locator('#import-file').set_input_files({'name':'visual.pdf','mimeType':'application/pdf','buffer':pdf.tobytes()})
    expect(reader.locator('#paper-title')).to_contain_text('visual')
    reader.locator('#tab-chat').click()
    reader.locator('#agent-question').fill(question)
    reader.locator('#ask-agent').click()
    try:
        expect(page.get_by_text(answer,exact=False).first).to_be_visible(timeout=35000)
        assert server.received
        page.get_by_role('navigation',name='论文页码').get_by_role('button',name='第 2 页',exact=True).click()
        expect(reader.locator('[data-r="page"]')).to_have_value('2')
    except Exception as error:
        raise AssertionError((server.problem,page.locator('body').inner_text()[-1000:])) from error


if __name__=='__main__':
    run=runpy.run_path(str(Path(__file__).with_name('native-startup.py')))['run']
    with tempfile.TemporaryDirectory(prefix='agent-pdf-image-') as tmp, ThreadingHTTPServer(('127.0.0.1',0),LocalVisionAgent) as server:
        server.received,server.problem,server.image=False,'',None
        threading.Thread(target=server.serve_forever,daemon=True).start()
        base='http://127.0.0.1:'+str(server.server_port)
        patch=[{'id':'llm-deepseek','name':'@deepseek-ai/dsh-llm-deepseek-api-key','config':{'baseURL':base,'thinking':'disabled',
                'models':[{'id':'agent-page-vision','inputModalities':['text','image']}]}},
               {'id':'agent-default-model','name':'@deepseek-ai/dsh-agent-default-model','config':{'provider':'deepseek-official','model':'agent-page-vision'}}]
        try:
            run(Path(tmp),lambda page:exercise(page,server),json.dumps(patch),{'DEEPSEEK_BASE_URL':base})
        finally:
            server.shutdown()
    print('Native agent called paper_reader_page_image and its next model request contained the correct colored PDF crop.')
