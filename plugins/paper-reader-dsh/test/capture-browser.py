"""Verify that drawing on the normal reader produces real paper pixels in an opaque DSH frame."""
import base64
import html
import io
import os
import runpy
from pathlib import Path

from PIL import Image
from playwright.sync_api import expect, sync_playwright


ROOT=Path(__file__).resolve().parents[1]
fixtures=runpy.run_path(str(ROOT/'test'/'reader-browser.py'))


def pixels(frame, target):
    frame.wait_for_function('n=>shots.length===n', arg=target)
    shot=frame.evaluate('shots.at(-1)')
    raw=base64.b64decode(shot['data'], validate=True)
    image=Image.open(io.BytesIO(raw)).convert('RGB')
    assert 0<len(raw)<=1024*1024 and image.size==(shot['width'],shot['height']) and max(image.size)<=1600
    return shot,image


def drag(page, box):
    x,y,w,h=box
    page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+w,y+h,steps=6);page.mouse.up()


def exercise(browser):
    page=browser.new_page(viewport={'width':890,'height':750},has_touch=True)
    page.expose_function('asset',fixtures['get_asset'])
    sources=['vendor/notes/markdown-it.js','vendor/notes/katex.js','vendor/notes/texmath.js','prose.js',
             'pdf-figures.js','page-text.cjs','asset-tags.cjs','mark-geometry.cjs','markdown-figures.js','figure-viewer.js','capture.js','selection.js','reader.js']
    scripts=''.join('<script>'+(ROOT/'ui'/name).read_text('utf-8').replace('</script','<\\/script')+'</script>' for name in sources)
    source=('<html><meta charset="utf-8"><style>body{margin:0}#reader{height:100vh}'+
            (ROOT/'ui/reader.css').read_text('utf-8')+(ROOT/'ui/selection.css').read_text('utf-8')+'</style><main id="reader"></main>'+scripts+
            '<script>window.shots=[];window.v=createPaperReader(document.querySelector("main"),{loadPdfAsset:window.asset,onCapture:x=>shots.push(x)});</script></html>')
    page.set_content('<iframe sandbox="allow-scripts" style="border:0;width:840px;height:680px" srcdoc="'+html.escape(source,quote=True)+'"></iframe>')
    frame=page.frames[-1]
    toolbar=frame.get_by_role('button',name='框选到对话',exact=True)
    frame.evaluate("x=>v.open({kind:'pdf',data:x,page:3,zoom:1.75})",fixtures['pdf_fixture']())
    frame.locator('.pr-stage').evaluate("el=>el.scrollTo(120,260)")
    toolbar.click()
    overlay=frame.locator('.pr-capture-layer')
    expect(overlay).to_be_visible()
    b=overlay.bounding_box()
    drag(page,(b['x']+b['width']*.24,b['y']+b['height']*.26,b['width']*.22,b['height']*.10))
    shot,img=pixels(frame,1);assert shot['page']==3
    assert img.getpixel((img.width//2,img.height//2))==(35,101,196)
    assert not frame.locator('.pr-fig-dialog[open]').count()
    toolbar.click();overlay.press('Escape');expect(overlay).to_have_count(0)
    assert frame.evaluate('shots.length')==1

    frame.get_by_role('button',name='查看论文插图').click()
    gal=frame.locator('.pr-fig-dialog[open]')
    gal.locator('[data-f=attach]').click()
    shot,img=pixels(frame,2);assert shot['page']==3 and img.getpixel((img.width//2,img.height//2))==(35,101,196)
    expect(gal).to_have_count(0)

    source=io.BytesIO();Image.new('RGB',(140,70),(20,144,90)).save(source,'PNG')
    md='# 阅读公式\n\n这里有一个公式 $\\sum_{i=1}^{n} x_i^2$。\n\n![绿色](data:image/png;base64,'+base64.b64encode(source.getvalue()).decode()+')'
    frame.evaluate("x=>v.open({kind:'markdown',data:x})",md)
    inline=frame.locator('.pr-md-figure img');expect(inline).to_be_visible()
    toolbar.click();b=inline.bounding_box()
    drag(page,(b['x']+5,b['y']+5,b['width']-10,b['height']-10))
    shot,img=pixels(frame,3);assert shot['page']==1 and img.getpixel((img.width//2,img.height//2))==(20,144,90)
    math=frame.locator('.pr-prose math');toolbar.click();b=math.bounding_box()
    drag(page,(b['x']-2,b['y']-2,b['width']+4,b['height']+4))
    _,img=pixels(frame,4)
    assert sum(n for n,c in img.getcolors(img.width*img.height) if max(c)<165)>45

    frame.evaluate("v.open({kind:'text',data:'页内原文：比较两种推理方法。'})")
    toolbar.click();overlay.press('ArrowRight');overlay.press('Shift+ArrowUp');overlay.press('Enter')
    shot,img=pixels(frame,5);assert shot['page']==1
    toolbar.click();text=frame.locator('.pr-plain')
    # The typeset row starts at the same sheet position even with the capture toolbar visible.
    b=text.bounding_box()
    drag(page,(b['x'],b['y'],min(340,b['width']),b['height']))
    _,img=pixels(frame,6);assert sum(n for n,c in img.getcolors(img.width*img.height) if max(c)<165)>100
    cdp=page.context.new_cdp_session(page)
    cdp.send('Emulation.setTouchEmulationEnabled',{'enabled':True,'maxTouchPoints':1})
    toolbar.tap();b=text.bounding_box()
    x,y=b['x']+1,b['y']+1
    cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
    cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x+135,'y':y+b['height']-1}]})
    cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
    _,img=pixels(frame,7);assert img.width>100
    page.close()


if __name__=='__main__':
    with sync_playwright() as pw:
        cache=Path(os.getenv('LOCALAPPDATA',''),'ms-playwright')
        bins=sorted(cache.glob('chromium_headless_shell-*/**/chrome-headless-shell.exe'))
        exe=os.getenv('PAPER_READER_BROWSER') or (str(bins[-1]) if bins else None)
        with pw.chromium.launch(executable_path=exe) as browser:
            exercise(browser)
    print('Direct PDF, Markdown image/math, text, gallery, touch, keyboard selection and cancellation passed.')
