"""Exercise the actual Save/Download path for an annotated PDF in isolated desktop DSH."""
import os
import random
import runpy
import tempfile
from pathlib import Path

import pymupdf
from playwright.sync_api import expect


def exercise(page, directory):
    module = runpy.run_path(str(Path(__file__).with_name("workbench-browser.py")))
    fixture = directory / "paper.pdf"
    module["write_paper"](fixture)
    with pymupdf.open(fixture) as paper:
        pages = len(paper)
        paper[0].insert_link({"kind":pymupdf.LINK_GOTO, "from":pymupdf.Rect(60, 345, 230, 370),
                              "page":1, "to":pymupdf.Point(0, 100)})
        paper[0].insert_link({"kind":pymupdf.LINK_URI, "from":pymupdf.Rect(60, 385, 230, 405),
                              "uri":"https://doi.org/10.1000/182"})
        # Incompressible supplementary data exercises the multi-chunk IPC download.
        paper.embfile_add("dataset.bin", random.Random(42).randbytes(600_000))
        original = paper.tobytes()
    page.get_by_role("button", name="论文阅读", exact=True).click()
    frame=page.frame_locator('iframe[title="论文阅读"]')
    frame.locator("#import-file").set_input_files({"name":"精读练习.pdf","mimeType":"application/pdf","buffer":original})
    span=frame.locator(".pr-pdf-text span").filter(has_text="读实验表时").first
    span.wait_for(state="attached", timeout=30000)
    span.evaluate("""el=>{const range=document.createRange();range.selectNodeContents(el);
      const sel=getSelection();sel.removeAllRanges();sel.addRange(range)}""")
    frame.locator('[data-r="selectionMore"]').click()
    frame.locator('[data-r="evidence"]').click()
    frame.locator('input[name="markStyle"][value="wavy"]').check()
    frame.get_by_role("radio",name="方法",exact=True).check()
    frame.locator("#edit-tags").fill("实验设计，基线")
    frame.locator("#edit-note").fill("指标基线相同，才可以比较。")
    frame.locator("#sheet-modal").get_by_role("button",name="保存",exact=True).click()
    expect(frame.locator(".asset-card")).to_have_count(1)
    frame.locator('[data-r="next"]').click()
    frame.locator("#new-note").click()
    frame.locator("#edit-note").fill("复核第二页的样本量。")
    frame.locator("#sheet-modal").get_by_role("button",name="保存",exact=True).click()
    expect(frame.locator(".asset-card")).to_have_count(2)
    frame.locator("#reader-options").click()
    frame.locator("#export-menu").click()
    expect(frame.get_by_role("button",name="导出含笔记的 PDF",exact=False)).to_contain_text("2 条文字笔记")
    try:
        with page.expect_download(timeout=45000) as saved:
            frame.get_by_role("button",name="导出含笔记的 PDF",exact=False).click()
    except Exception as error:
        raise AssertionError(frame.locator("#sheet-modal").inner_text()) from error
    assert saved.value.suggested_filename == "精读练习（含阅读笔记）.pdf"
    out=Path(os.environ.get("PAPER_READER_QA_ANNOTATED_PDF", str(directory/"annotated.pdf")))
    saved.value.save_as(out)
    with pymupdf.open(out) as combined:
        assert len(combined)>pages
        assert "读实验表时" in combined[0].get_text()
        # The author's own comment is visible in the source page contents even in
        # viewers that do not render interactive PDF annotations.
        for i, note in enumerate(["指标基线相同", "复核第二页的样本量"]):
            source_page=combined[i]
            assert note in "".join(source_page.get_text().split()), source_page.get_text()[-400:]
            assert any(link.get("page",-1)>=pages for link in source_page.get_links())
        first_page=combined[0]
        annotations=list(first_page.annots() or [])
        assert any(a.type[1]=="Squiggly" and "指标基线相同" in a.info.get("content","") for a in annotations)
        assert any(a.info.get("title")=="方法" and "实验设计" in a.info.get("content","") for a in annotations)
        appendix="".join(p.get_text() for p in list(combined)[pages:])
        flattened="".join(appendix.split())
        for text in ["指标基线相同", "复核第二页的样本量", "#实验设计", "#基线"]:
            assert text in flattened, flattened
        # A malformed embedded subset can extract perfect Unicode while painting blank glyphs.
        appendix_page=combined[pages]
        glyphs=[c for block in appendix_page.get_text("rawdict")["blocks"] for line in block.get("lines",[])
                for span in line["spans"] for c in span["chars"] if '\u4e00' <= c['c'] <= '\u9fff']
        painted=0
        for glyph in glyphs:
            rect=pymupdf.Rect(glyph['bbox'])
            rect.x0+=rect.width*.08
            rect.x1-=rect.width*.08
            pixels=appendix_page.get_pixmap(matrix=pymupdf.Matrix(1.5,1.5),clip=rect,colorspace=pymupdf.csGRAY)
            if pixels.samples and min(pixels.samples)<180:
                painted+=1
        assert len(glyphs)>20 and painted >= .9*len(glyphs), (painted,len(glyphs))
        links=combined[0].get_links()
        assert any(l.get("page")==1 for l in links)
        assert any(l.get("uri")=="https://doi.org/10.1000/182" for l in links)
    # Verify the independent original-file action still serves the byte-identical PDF.
    frame.locator("#reader-options").click()
    frame.locator("#export-menu").click()
    with page.expect_download() as plain:
        frame.get_by_role("button",name="另存论文原件",exact=False).click()
    original_copy=directory/"unmodified.pdf"
    plain.value.save_as(original_copy)
    assert original_copy.read_bytes()==original
    print("Verified annotations, notes, links, selectable text, chunked desktop download and unchanged original.")


if __name__=="__main__":
    run=runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="pdf-export-desktop-") as d:
        directory=Path(d)
        run(directory,lambda page: exercise(page,directory))
