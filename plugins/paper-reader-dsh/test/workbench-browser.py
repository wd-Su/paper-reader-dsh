"""Exercise the plugin through a real DSH web panel with a temporary paper library.

PAPER_READER_QA_DSH_HOME must name an isolated DSH home with this plugin enabled
in the web profile. Optional PAPER_READER_QA_SCREENSHOTS and PAPER_READER_BROWSER.
"""
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import psutil
import pymupdf
from PIL import Image
from playwright.sync_api import expect, sync_playwright


def write_paper(path):
    pdf = pymupdf.open()
    chapters = [
        ("从实验设置读到结论", "一、先记录比较的条件", [
            "判断一项改进是否有效，第一步是明确它与谁比较。",
            "读实验表时，把数据集、基线、指标和重复次数记在一起。",
            "同一方法在不同数据集上的数字，不能直接回答同一个问题。",
            "下面的观察可以作为批注，也可以作为向作者追问的起点。"
        ]),
        ("核对证据的范围", "二、提出能被检验的问题", [
            "一项结论的适用范围，取决于读者能够复核的实验条件。",
            "如果更换数据集或增加一个基线，原来的优势是否仍然成立？"
        ])
    ]
    for i,(title,sub,lines) in enumerate(chapters):
        page = pdf.new_page(width=510, height=645)
        page.insert_text((40,48),"READING PRACTICE  /  0"+str(i+1),fontsize=9,color=(.4,.32,.6))
        page.insert_text((40,98),title,fontname="china-s",fontsize=22,color=(.16,.17,.25))
        page.draw_line((40,120),(465,120),color=(.76,.75,.82))
        page.insert_text((40,160),sub,fontname="china-s",fontsize=15)
        for j,line in enumerate(lines):
            page.insert_text((40,211+37*j),line,fontname="china-s",fontsize=12,color=(.16,.17,.25))
        if i==1:
            # A vector plot with a Chinese caption, such as an exported journal figure.
            ink=(.16,.17,.25)
            page.insert_text((95,300),"样本量对两种估计的影响",fontname="china-s",fontsize=12,color=ink)
            for y,label in [(333,"0.9"),(368,"0.7"),(403,"0.5"),(438,"0.3")]:
                page.draw_line((105,y),(411,y),color=(.82,.83,.86),width=.65)
                page.insert_text((77,y+3),label,fontsize=9,color=ink)
            page.draw_line((105,322),(105,438),color=ink,width=.8)
            for samples,y_values,color,method in [
                ([20,40,60,80,100],[417,393,363,352,329],(.42,.30,.61),"A"),
                ([20,40,60,80,100],[423,411,398,384,375],(.16,.48,.48),"B")
            ]:
                xx=[122,188,254,320,386]
                page.draw_polyline(list(zip(xx,y_values)),color=color,width=2)
                for x,y,n in zip(xx,y_values,samples):
                    page.draw_circle((x,y),2.8,color=color,fill=color)
                    if method=="A": page.insert_text((x-5,454),str(n),fontsize=9,color=ink)
                page.insert_text((399,y_values[-1]+3),method,fontsize=10,color=color)
            page.insert_text((210,472),"样本量",fontname="china-s",fontsize=10,color=ink)
            page.insert_text((95,500),"图 1  两种方法随样本量变化的示例曲线",fontname="china-s",fontsize=11,color=ink)
        page.insert_text((40,596),"阅读器操作示例",fontname="china-s",fontsize=10)
    pdf.set_toc([[1,c[0],i+1] for i,c in enumerate(chapters)])
    pdf.save(path)
    pdf.close()


def run(directory):
    env = dict(os.environ, DSH_HOME=os.environ["PAPER_READER_QA_DSH_HOME"], PAPER_READER_HOME=str(directory/"data"))
    runner = shutil.which("dsh")
    proc = subprocess.Popen([runner,"web","--no-open","--port","0"],env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,
                            encoding="utf-8",errors="replace",creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
    urls = []
    def output():
        for line in proc.stdout:
            line = re.sub(r"\x1b\[[0-9;]*[a-zA-Z]","",line.strip())
            urls.extend(re.findall(r"https?://(?:\[::1\]|localhost|127\.0\.0\.1):[0-9]+[^\s]*",line))
    threading.Thread(target=output,daemon=True).start()
    try:
        until = time.monotonic()+35
        while not urls and proc.poll() is None and time.monotonic()<until: time.sleep(.1)
        assert urls, "DSH could not start the isolated web profile."
        with sync_playwright() as pw:
            cache = Path(os.environ.get("LOCALAPPDATA",""),"ms-playwright")
            bins = sorted(cache.glob("chromium_headless_shell-*/**/chrome-headless-shell.exe"))
            exe = os.getenv("PAPER_READER_BROWSER") or (str(bins[-1]) if bins else None)
            browser = pw.chromium.launch(executable_path=exe)
            page = browser.new_page(viewport={"width":1380,"height":930})
            page.set_default_timeout(16000)
            page.goto(next((u for u in urls if len(u)>50),urls[-1]))
            entry=page.get_by_role("button",name="论文阅读",exact=True)
            entry.wait_for(timeout=35000)
            page.wait_for_timeout(500)
            welcome=page.get_by_role("button",name="继续",exact=True)
            if welcome.is_visible(): welcome.click()
            entry.click()
            frame=page.frame_locator('iframe[title="论文阅读"]')
            expect(frame.locator("#shelf-count")).to_have_text("0 篇论文")
            shots=os.getenv("PAPER_READER_QA_SCREENSHOTS")
            if shots:
                Path(shots).mkdir(exist_ok=True,parents=True)
                page.screenshot(path=str(Path(shots)/"library.png"))
            frame.get_by_role("button",name="打开阅读示例").click()
            demo_pic=frame.locator(".pr-prose .pr-md-figure img").first
            expect(demo_pic).to_be_visible()
            demo_pic.click()
            expect(frame.locator(".pr-fig-dialog[open] .pr-fg-art .pr-fg-image")).to_be_visible()
            frame.get_by_role("button",name="关闭看图").click()
            frame.locator("#reader-options").click()
            frame.locator("#manage-doc").click()
            frame.get_by_role("button",name="从书库移除论文").click()
            frame.get_by_role("button",name="移除论文和阅读记录").click()
            expect(frame.locator("#hero-title")).to_have_text("从一篇论文开始")
            paper=directory/"精读练习.pdf"
            write_paper(paper)
            frame.locator("#import-file").set_input_files(paper)
            frame.locator(".pr-pdf-text span").first.wait_for(timeout=35000,state="attached")
            target=frame.locator(".pr-pdf-text span").filter(has_text="读实验表时").first
            target.evaluate("""el=>{const r=document.createRange();r.selectNodeContents(el);const s=getSelection();s.removeAllRanges();s.addRange(r);}""")
            frame.locator('[data-r="selectionMore"]').click()
            frame.locator('[data-r="evidence"]').click()
            frame.locator("#edit-note").fill("比较前先核对数据集、基线和指标。")
            frame.locator("#sheet-modal").get_by_role("button",name="保存",exact=True).click()
            expect(frame.locator(".asset-card")).to_have_count(1)
            target=frame.locator(".pr-pdf-text span").filter(has_text="同一方法").first
            target.evaluate("""el=>{const r=document.createRange();r.selectNodeContents(el);const s=getSelection();s.removeAllRanges();s.addRange(r);}""")
            frame.locator('[data-r="selectionMore"]').click()
            frame.locator('[data-r="question"]').click()
            frame.locator('input[name="markStyle"][value="underline"]').check()
            frame.locator("#edit-note").fill("换数据集以后，结论还能复现吗？")
            frame.locator("#sheet-modal").get_by_role("button",name="保存",exact=True).click()
            expect(frame.locator(".asset-card")).to_have_count(2)
            expect(frame.locator(".asset-card").filter(has_text="疑问 · 下划线")).to_have_count(1)
            assert frame.locator(".pr-question").first.evaluate("x=>getComputedStyle(x).borderBottomStyle")=="solid"
            frame.locator("#new-bookmark").click()
            expect(frame.locator(".asset-card")).to_have_count(3)
            if shots:
                expect(frame.locator("#toast")).to_be_hidden(timeout=9000)
                page.screenshot(path=str(Path(shots)/"reading.png"))
            frame.locator("#tab-chat").click()
            expect(frame.locator("#agent-page")).to_have_text("第 1 页")
            frame.locator("#mode-quick").click()
            frame.locator("#ask-text").fill("作者如何比较实验？")
            frame.get_by_text("本次发送内容",exact=True).click()
            frame.locator("#preview").click()
            expect(frame.locator(".preview-text")).to_contain_text("读实验表时")
            frame.get_by_role("button",name="返回编辑",exact=True).click()
            frame.locator("#reader-options").click()
            frame.locator("#export-menu").click()
            with page.expect_download() as original:
                frame.get_by_role("button",name=re.compile("另存论文原件")).click()
            assert Path(original.value.path()).read_bytes()==paper.read_bytes()
            frame.locator("#reader-options").click()
            frame.locator("#export-menu").click()
            with page.expect_download() as md:
                frame.get_by_role("button",name=re.compile("导出全部阅读笔记")).click()
            assert "换数据集" in Path(md.value.path()).read_text(encoding="utf-8")
            frame.locator("#reader-options").click()
            frame.locator("#export-menu").click()
            with page.expect_download() as exported:
                frame.get_by_role("button",name=re.compile("备份本篇论文")).click()
            backup=directory/"backup.json";exported.value.save_as(backup)
            frame.locator("#to-library").click()
            frame.locator("#shelf-assets").click()
            frame.locator("#library-query").fill("换数据集")
            expect(frame.locator(".asset-result")).to_have_count(1)
            frame.locator(".asset-result").click()
            expect(frame.locator(".pr-question").first).to_be_attached()
            frame.locator("#reader-options").click()
            frame.locator("#manage-doc").click()
            frame.locator("#new-title").fill("核对证据的练习")
            frame.get_by_role("button",name="保存名称").click()
            expect(frame.locator("#paper-title")).to_have_text("核对证据的练习")
            frame.locator("#reader-options").click()
            frame.locator("#manage-doc").click()
            frame.get_by_role("button",name="从书库移除论文").click()
            frame.get_by_role("button",name="移除论文和阅读记录").click()
            expect(frame.locator("#hero-title")).to_have_text("从一篇论文开始")
            frame.locator("#restore-file").set_input_files(backup)
            expect(frame.locator(".asset-card")).to_have_count(3)
            expect(frame.locator("#paper-title")).to_have_text("精读练习")
            frame.locator("#reader-more-tools").click()
            frame.get_by_role("button",name="查看论文插图").click()
            dialog=frame.locator("dialog.pr-fig-dialog[open]")
            image=dialog.locator('[data-f="art"] .pr-fg-image')
            expect(image).to_be_visible()
            expect(dialog.locator('[data-f="caption"]')).to_contain_text("示例曲线")
            assert image.evaluate("x=>x.width>300 && x.height>80")
            if os.getenv("PAPER_READER_QA_FIGURE_SCREENSHOT"):
                page.screenshot(path=os.environ["PAPER_READER_QA_FIGURE_SCREENSHOT"])
            dialog.locator('[data-f="plus"]').click()
            expect(dialog.locator('[data-f="fit"]')).to_contain_text("150%")
            dialog.locator('[data-f="locate"]').click()
            expect(frame.locator('[data-r="page"]')).to_have_value("2")
            marker=frame.locator(".pr-figure-location")
            expect(marker).to_be_attached()
            region=marker.bounding_box()
            page.mouse.click(region["x"]+region["width"]*.55,region["y"]+region["height"]*.5)
            expect(image).to_be_visible()
            dialog.locator('[data-f="crop"]').click()
            expect(image).to_be_visible()
            rect=image.bounding_box()
            page.mouse.move(rect["x"]+rect["width"]*.18, rect["y"]+rect["height"]*.48)
            page.mouse.down()
            page.mouse.move(rect["x"]+rect["width"]*.82, rect["y"]+rect["height"]*.75, steps=8)
            page.mouse.up()
            dialog.locator('[data-f="cropApply"]').click()
            expect(image).to_be_visible()
            dialog.locator('[data-f="locate"]').click()
            expect(dialog).to_have_count(0)
            expect(frame.locator('[data-r="page"]')).to_have_value("2")
            if os.getenv("PAPER_READER_QA_FIGURE_PDF"):
                frame.locator("#to-library").click()
                frame.locator("#import-file").set_input_files(os.environ["PAPER_READER_QA_FIGURE_PDF"])
                frame.locator(".pr-pdf-text span").first.wait_for(state="attached",timeout=35000)
                frame.locator("#reader-more-tools").click()
                frame.get_by_role("button",name="查看论文插图").click()
                expect(image).to_be_visible(timeout=35000)
                expect(dialog.locator('[data-f=index] button[data-fig]').nth(1)).to_be_attached(timeout=35000)
                dialog.locator('[data-f=next]').click()
                expect(image).to_be_visible()
                dialog.locator('[data-f=locate]').click()
            # A relative Markdown figure should survive a portable backup, even
            # after the helper image and original library copy are gone.
            frame.locator("#to-library").click()
            article=directory/"图像阅读练习.md"
            article.write_text("# 观察实验图\n\n![颜色样本](images/sample.png)\n\n图 1 配色示例",encoding="utf-8")
            sample=directory/"sample.png"
            Image.new("RGB",(120,70),(50,127,128)).save(sample)
            frame.locator("#import-file").set_input_files(article)
            frame.locator("#reader-more-tools").click()
            frame.get_by_role("button",name="查看论文插图").click()
            choose=dialog.get_by_role("button",name="选择配图")
            with page.expect_file_chooser() as chooser: choose.click()
            chooser.value.set_files(sample)
            expect(image).to_be_visible()
            dialog.locator('[data-f=locate]').click()
            inline=frame.locator('.pr-prose .pr-md-figure img')
            expect(inline).to_be_visible()
            inline.click()
            expect(image).to_be_visible()
            dialog.locator('[data-f=close]').click()
            frame.locator("#reader-options").click()
            frame.locator("#export-menu").click()
            with page.expect_download() as bundled:
                frame.get_by_role("button",name=re.compile("备份本篇论文")).click()
            with_images=directory/"illustrated.reader.json";bundled.value.save_as(with_images)
            frame.locator("#reader-options").click()
            frame.locator("#manage-doc").click()
            frame.get_by_role("button",name="从书库移除论文").click()
            frame.get_by_role("button",name="移除论文和阅读记录").click()
            frame.locator("#library").wait_for()
            sample.unlink()
            frame.locator("#restore-file").set_input_files(with_images)
            expect(inline).to_be_visible()
            assert inline.evaluate("el=>el.naturalWidth")==120
            page.set_viewport_size({"width":800,"height":780})
            assert frame.locator("body").evaluate("n=>n.scrollWidth<=n.clientWidth+1")
            browser.close()
    finally:
        if proc.poll() is None:
            tree=psutil.Process(proc.pid)
            for child in tree.children(recursive=True):
                try: child.kill()
                except psutil.NoSuchProcess: pass
            proc.kill()
        proc.wait(timeout=5)


if __name__=="__main__":
    with tempfile.TemporaryDirectory(prefix="paper-reader-workbench-") as tmp: run(Path(tmp))
    print("Real DSH reading, PDF figure zoom/crop/return, Markdown companion images and portable backup passed.")
