"""Exercise Markdown images through the opaque reader frame and the real SQLite store.

Uses Playwright, Chromium and Pillow. PAPER_READER_BROWSER may name the browser.
"""
import base64
import html
import io
import json
import os
import subprocess
import tempfile
from pathlib import Path
from PIL import Image
from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
SERVICE = """
import readline from 'node:readline';
import {storeCall} from './src/store.mjs';
for await(const line of readline.createInterface({input:process.stdin})) {
  try {const [name,args]=JSON.parse(line); console.log(JSON.stringify({ok:await storeCall(name,args)}));}
  catch(error){console.log(JSON.stringify({error:error.message}));}
}
"""


def exercise(browser, tmp):
    db = subprocess.Popen(["node","--input-type=module","-e",SERVICE],cwd=ROOT,
                          env=dict(os.environ,PAPER_READER_HOME=str(tmp/"db")),encoding="utf-8",
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    def rpc(method,args):
        db.stdin.write(json.dumps([method,args])+"\n")
        db.stdin.flush()
        data=json.loads(db.stdout.readline())
        if "error" in data: raise ValueError(data["error"])
        return data["ok"]
    try:
        page=browser.new_page()
        page.expose_function("rpc",rpc)
        scripts=["vendor/notes/markdown-it.js","prose.js","page-text.cjs","markdown-figures.js"]
        basic='<meta charset="utf-8"><main></main>'+"".join("<script>"+(ROOT/"ui"/s).read_text("utf-8").replace("</script","<\\/script")+"</script>" for s in scripts)
        page.set_content('<iframe style="width:99%;height:94vh" sandbox="allow-scripts" srcdoc="'+html.escape(basic,quote=True)+'"></iframe>')
        f=page.frames[-1]
        buf=io.BytesIO()
        Image.effect_noise((260,220),80).convert("RGB").save(buf,"PNG")
        img=buf.getvalue(); b64=base64.b64encode(img).decode()
        assert len(b64)>6500
        remote="https://reader-fixture.test/images/figure.png"
        requests=[]
        def fixture(route):
            requests.append(route.request.resource_type)
            if route.request.resource_type=="fetch": route.abort()
            else: route.fulfill(status=200,body=img,content_type="image/png")
        page.route(remote,fixture)
        source=("# Test\n\n![](data:image/png;base64,"+b64+")\n\nFigure 1. Experimental response\n\n"
                "![Local][panel]\n\n![Remote]("+remote+")\n\n<img src='media/other.png' alt='HTML' onerror='window.pwned=true'>"
                "\f[panel]: <media/图 2.png>")
        doc=rpc("importFile",{"filename":"paper.md","base64":base64.b64encode(source.encode()).decode()})
        f.evaluate("""({raw,doc})=>{
          window.start=(images=[])=>{window.ctrl?.destroy();
            window.ctrl=paperMarkdownFigures.create(raw,{id:doc.id,images,call:rpc,open:(f)=>{window.opened=f.id}});
            const parts=ctrl.source.split('\\f');ctrl.setPages(parts);ctrl.mount(document.querySelector('main'),parts[0],1);
          }; start();
        }""",{"raw":source,"doc":doc})
        expect(f.locator(".pr-md-figure img")).to_have_count(1)
        assert len(f.evaluate("ctrl.source"))<1000
        assert f.evaluate("ctrl.list(1)[0].caption")=="Figure 1. Experimental response"
        assert f.evaluate("""encoded=>{
          const s='首行\\r\\n![长图](data:image/png;base64,'+encoded+' "图注")\\r\\n\\r\\n尾部原文位置校验';
          const split=v=>{v=v.replace(/\\r\\n?/g,'\\n');const p=[];while(v.length>6500){p.push(v.slice(0,5800));v=v.slice(5800);}p.push(v);return p;};
          const old=split(s), c=paperMarkdownFigures.create(s), result=c.paginate(split,old.length);
          c.setPages(result);
          const good=old.length>2 && result.length===old.length && c.paginate(split,0).length===1 &&
            old.findIndex(p=>p.includes('尾部原文'))===result.findIndex(p=>p.includes('尾部原文')) &&
            result[1].includes('旧版图片续页') && c.list(1).length===1 && c.list(2).length===0 &&
            !result.join('').includes(encoded.slice(0,100));
          c.destroy();return good;
        }""",b64)
        assert f.evaluate("ctrl.list(1)[1].ref")=="media/图 2.png",f.evaluate("ctrl.list(1)")
        assert f.evaluate("paperProse.render('![hidden](https://reader-fixture.test/images/figure.png)')").count("<img")==0
        assert not requests
        f.locator(".pr-md-figure img").click()
        assert f.evaluate("opened")=="md-1-1"
        images=tmp/"paper"/"media";images.mkdir(parents=True)
        (images/"图 2.png").write_bytes(img);(images/"other.png").write_bytes(img)
        local=f.locator('[data-md-id="md-1-2"]')
        with page.expect_file_chooser() as chooser:
            local.get_by_role("button",name="关联图片目录").click()
        chooser.value.set_files(str(tmp/"paper"))
        expect(f.locator(".pr-md-figure img")).to_have_count(3)
        assert rpc("get",{"id":doc["id"]})["images"][0]["size"]==len(img)
        slots=f.locator('[data-md-id="md-1-3"]')
        slots.get_by_role("button",name="加载外链图片").click()
        expect(slots.locator("img")).to_have_count(1)
        assert "fetch" in requests and "image" in requests
        assert not f.evaluate("Boolean(window.pwned)")
        f.evaluate("""async id=>{
          window.backup=await rpc('backup',{id,includeImages:false});
          await paperMarkdownFigures.completeBackup(backup,rpc);
          await rpc('deleteDoc',{id});
          await paperMarkdownFigures.stageBackup(backup,rpc);
          const restored=await rpc('restore',{backup});
          start(restored.images);
        }""",doc["id"])
        expect(f.locator(".pr-md-figure img")).to_have_count(3)
        expect(slots.get_by_role("button",name="加载外链图片")).to_be_visible()
        assert f.evaluate("document.querySelector('main').textContent").count("Figure 1.")==1

        rpc("saveAsset",{"id":doc["id"],"asset":{"type":"note","noteKind":"ink","page":1,
            "inkPageSize":{"width":300,"height":100},"color":"#284A9B","lineWidth":3,
            "strokes":[[[.1,.2],[.4,.2],[.4,.8]],[[.8,.8]]]}})
        export=rpc("exportMarkdown",{"id":doc["id"]})
        imported=rpc("importFile",{"filename":export["filename"],"base64":base64.b64encode(export["text"].encode()).decode()})
        raw=base64.b64decode(rpc("readFile",{"id":imported["id"]})["base64"]).decode()
        f.evaluate("""raw=>{
          ctrl.destroy();window.ctrl=paperMarkdownFigures.create(raw);
          const parts=ctrl.paginate(paperPageText.textPages,0);ctrl.setPages(parts);
          ctrl.mount(document.querySelector('main'),parts[0],1);
        }""",raw)
        handwriting=f.locator('.pr-md-figure img[alt="第 1 页自由画线"]')
        expect(handwriting).to_be_visible()
        report=handwriting.evaluate("""async im=>{
          await im.decode();
          const cv=document.createElement('canvas');cv.width=im.naturalWidth;cv.height=im.naturalHeight;
          const ctx=cv.getContext('2d');ctx.drawImage(im,0,0);
          const rgb=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data).slice(0,3);
          return {bounds:[cv.width,cv.height],line:rgb(67,7),dot:rgb(cv.width-7,cv.height-7),gap:rgb(307,cv.height-7)};
        }""")
        # A long, narrow writing surface must preserve its aspect and separate the tapped dot from the line.
        assert all(abs(n-w)<=1 for n,w in zip(report["bounds"],[434,134])),report
        assert report["line"]==report["dot"]==[40,74,155] and report["gap"]==[255,255,255],report
        page.close()
    finally:
        db.stdin.close()
        db.wait(timeout=5)


if __name__=="__main__":
    with tempfile.TemporaryDirectory(prefix="paper-reader-md-figures-") as temp, sync_playwright() as pw:
        cache=Path(os.getenv("LOCALAPPDATA",""),"ms-playwright")
        bins=sorted(cache.glob("chromium_headless_shell-*/**/chrome-headless-shell.exe"))
        exe=os.getenv("PAPER_READER_BROWSER") or (str(bins[-1]) if bins else None)
        with pw.chromium.launch(executable_path=exe) as b:
            exercise(b,Path(temp))
    print("Markdown embedded, local, HTTPS, caption and portable figure tests passed.")
