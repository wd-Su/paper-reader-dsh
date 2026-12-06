"""Verify figure geometry and actual enlarged pixels using the bundled PDF.js in Chromium."""
import base64
import io
import os
from pathlib import Path

import pymupdf
from PIL import Image
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "node_modules" / "pdfjs-dist"


def make_pdf():
    doc = pymupdf.open()
    buf = io.BytesIO()
    Image.new("RGB",(90,60),(19,157,86)).save(buf,"PNG")
    bitmap = buf.getvalue()
    page = doc.new_page(width=500,height=650)
    page.insert_text((45,65),"Figure 2 shows the following result in the next section.")
    page.insert_image((60,105,300,265),stream=bitmap)
    page.insert_text((60,285),"Figure 1. Reference photograph.",fontsize=12)

    page = doc.new_page(width=500,height=650)
    page.insert_text((76,78),"样本量对两种估计的影响",fontname="china-s",fontsize=12)
    for i in range(6):
        x = 100+i*37
        page.draw_rect((x,205-i*10,x+18,285),fill=(.10,.45,.89),color=None)
    page.draw_line((72,295),(350,295),color=(0,0,0))
    page.draw_line((72,295),(72,100),color=(0,0,0))
    for x,value in [(98,"20"),(188,"40"),(278,"60")]:
        page.insert_text((x,310),value,fontsize=9)
    page.insert_text((175,328),"样本量",fontname="china-s",fontsize=10)
    page.insert_text((65,355),"图 2  测量结果",fontname="china-s",fontsize=12)
    page.insert_text((60,425),"Figure 3 shows how the next dataset was photographed.")

    page = doc.new_page(width=500,height=650)
    page.insert_image(page.rect,stream=bitmap,keep_proportion=False)

    source = pymupdf.open()
    inset = source.new_page(width=500,height=500)
    inset.insert_image((50,120,230,240),stream=bitmap)
    page = doc.new_page(width=500,height=650)
    page.show_pdf_page(pymupdf.Rect(100,120,400,420),source,0)
    page.set_rotation(90)
    page = doc.new_page(width=500,height=650)
    page.insert_text((125,132),"表2 实验数据",fontname="china-s",fontsize=12)
    for x in [80,180,280,380]: page.draw_line((x,145),(x,320))
    for y in [145,195,245,295,320]: page.draw_line((80,y),(380,y))
    payload = doc.tobytes()
    source.close(); doc.close()
    return base64.b64encode(payload).decode()


def check(browser):
    tab = browser.new_page()
    def asset(name):
        location = DIST / ("" if "/" in name else "build") / name
        return base64.b64encode(location.read_bytes()).decode()
    tab.expose_function("asset",asset)
    tab.set_content("<html><body></body></html>")
    tab.add_script_tag(content=(ROOT/"ui/pdf-figures.js").read_text(encoding="utf-8"))
    tab.evaluate("""async data => {
      const bytes=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
      const url=async file=>URL.createObjectURL(new Blob([bytes(await asset(file))],{type:'text/javascript'}));
      window.lib=await import(await url('pdf.min.mjs'));
      lib.GlobalWorkerOptions.workerSrc=await url('pdf.worker.min.mjs');
      const dirs={cMapUrl:'cmaps',standardFontDataUrl:'standard_fonts',wasmUrl:'wasm'};
      class Local {async fetch({kind,filename}) {return bytes(await asset(dirs[kind]+'/'+filename));}}
      window.doc=await lib.getDocument({data:bytes(data),useWorkerFetch:false,BinaryDataFactory:Local,cMapPacked:true}).promise;
      window.inspect=async n=>paperPdfFigures.inspect(await doc.getPage(n),lib);
      window.draw=async(n,box,width)=>paperPdfFigures.draw(await doc.getPage(n),box,{width});
      window.pixel=c=>[...c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data].slice(0,3);
    }""", make_pdf())
    items = tab.evaluate("async()=>Promise.all([1,2,3,4,5].map(inspect))")
    assert len(items[0])==1 and items[0][0]["caption"]=="Figure 1. Reference photograph.",items[0]
    assert items[0][0]["kind"]=="image"
    assert tab.evaluate("async b=>pixel(await draw(1,b,900))",items[0][0]["box"])==[19,157,86]
    fig = items[1][0]
    assert len(items[1])==1 and fig["kind"]=="chart" and "测量结果" in fig["caption"],items[1]
    assert fig["box"]["x"] < 72/500
    assert fig["box"]["y"]*650<67, "Plot heading above grid was clipped: "+str(fig)
    assert 328 < (fig["box"]["y"]+fig["box"]["height"])*650 < 344, "Second-band axis label or caption clipping: "+str(fig)
    assert tab.evaluate("""async b=>{const c=await draw(2,b,1900);const px=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      return c.width>=1899 && px.some((v,i)=>i%4===2 && v>210 && px[i-1]<150);}""",fig["box"])
    assert len(items[2])==1 and items[2][0]["kind"]=="scan",items[2]
    assert len(items[3])==1 and items[3][0]["kind"]=="image",items[3]
    assert items[4]==[],items[4]
    assert tab.evaluate("async b=>pixel(await draw(4,b,600))",items[3][0]["box"])==[19,157,86]
    assert tab.evaluate("async()=>pixel(await draw(1,{x:.16,y:.24,width:.08,height:.09},2100))")==[19,157,86]
    assert tab.evaluate("""async()=>{const c=await draw(2,{x:0,y:0,width:.001,height:1},4000);
      return c.width*c.height<=8100000 && c.height<=8193;}""")
    tab.close()


if __name__=='__main__':
    with sync_playwright() as pw:
        binaries=sorted(Path(os.getenv("LOCALAPPDATA",""),"ms-playwright").glob("chromium_headless_shell-*/**/chrome-headless-shell.exe"))
        executable=os.getenv("PAPER_READER_BROWSER") or (str(binaries[-1]) if binaries else None)
        with pw.chromium.launch(executable_path=executable) as browser:
            check(browser)
    print("PDF figure detection and high-resolution crop rendering passed.")
