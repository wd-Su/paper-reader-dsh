"""Check the printed page margin, the original text beneath the old link, and the round trip in DSH."""
import gzip
import os
import runpy
import tempfile
import unicodedata
from pathlib import Path

import pymupdf
from playwright.sync_api import expect


ROOT = Path(__file__).resolve().parents[1]
WIDTH, HEIGHT = 460, 568
EDGE_TEXT = "样本越少，估计量的不确定性越大。"
NOTES = [
    {"id": "small-box", "noteKind": "textbox", "text": "先核对各组的样本量。", "fontSize": 12,
     "placement": {"x": .58, "y": .23, "width": .34, "height": .11}},
    {"id": "large-box", "noteKind": "textbox", "text": "差异有多大？", "fontSize": 20,
     "placement": {"x": .58, "y": .49, "width": .34, "height": .11}},
    {"id": "sticky-note", "noteKind": "sticky",
     "text": "下次阅读时，把每组的样本量、差值和区间记在一起。这样回顾结论时，也能看到支持结论的证据。",
     "placement": {"x": .58, "y": .78}},
]


def source_pdf():
    with pymupdf.open() as doc:
        p = doc.new_page(width=WIDTH, height=HEIGHT)
        p.insert_font(fontname="noto", fontbuffer=gzip.decompress((ROOT/"src/fonts/NotoSansSC-Regular.ttf.gz").read_bytes()))
        ink, violet, teal = (.16, .17, .25), (.40, .31, .61), (.20, .49, .50)
        def write(x, y, text, size, color=ink):
            p.insert_text((x, y), text, fontsize=size, fontname="noto", color=color)
        write(32, 33, "论文阅读  /  导出示例", 10, violet)
        write(32, 70, "同一页上的阅读批注", 24)
        write(32, 95, "本页演示两种文本框字号，以及一条收起的便利贴。", 10)
        for y, title, lines in [
            (143, "样本与分组", ["比较结果前，先确认每组有多少个样本，", "并核对分组标准是否一致。"]),
            (290, "结果与区间", ["阅读结果表时，同时记录差值和区间，", "再判断差异是否值得进一步讨论。"]),
            (447, "读后小结", ["点页底的「看全文」阅读这条便利贴。", "在文末点「定位原文」可回到本段。"]),
        ]:
            p.draw_line((32, y-20), (428, y-20), color=(.81, .81, .86), width=.6)
            write(32, y, title, 15, teal)
            for i, line in enumerate(lines):
                write(32, y+25+i*18, line, 10.3)
        # This sentence runs through the spot where the old in-page label covered the first few glyphs.
        write(288, 455, EDGE_TEXT, 10.4)
        doc.subset_fonts()
        return doc.tobytes(garbage=4, deflate=True)


def exercise(page, directory):
    page.get_by_role("button", name="论文阅读", exact=True).click()
    frame = page.frame_locator('iframe[title="论文阅读"]')
    original = source_pdf()
    frame.locator("#import-file").set_input_files({"name": "阅读批注示例.pdf", "mimeType": "application/pdf", "buffer": original})
    expect(frame.locator(".pr-pdf-text")).to_contain_text("同一页上的阅读批注")
    panel = next(f for f in page.frames if f.parent_frame)
    panel.evaluate("""async notes=>{
      const api=window.paperReader, [doc]=await api.call('list');
      for(const note of notes) await api.call('saveAsset',{id:doc.id,asset:{type:'note',page:1,group:'idea',...note}});
    }""", NOTES)
    frame.locator("#to-library").click()
    frame.locator(".paper-row").first.click()
    expect(frame.locator(".pr-placed-note")).to_have_count(3)
    sticky = NOTES[-1]
    frame.locator('.pr-placed-note[data-note-kind="sticky"] button[data-note-action="open"]').click()
    expect(frame.locator("#edit-note")).to_have_value(sticky["text"])
    frame.get_by_role("button", name="取消", exact=True).click()
    frame.locator("#reader-options").click()
    frame.locator("#export-menu").click()
    with page.expect_download(timeout=45000) as download:
        frame.get_by_role("button", name="导出含笔记的 PDF", exact=False).click()
    dest = Path(os.environ.get("PAPER_READER_QA_NOTE_LINKS_PDF", str(directory/"exported.pdf")))
    download.value.save_as(dest)
    with pymupdf.open(stream=original, filetype="pdf") as source, pymupdf.open(dest) as pdf:
        assert len(pdf) == 2
        original_page, exported_page = source[0], pdf[0]
        source_rect, export_rect = original_page.rect, exported_page.rect
        assert source_rect.width == export_rect.width and source_rect.height < export_rect.height
        def edge_bounds(p):
            # The embedded CJK subset maps a few glyphs to Unicode compatibility ideographs.
            return next(pymupdf.Rect(span["bbox"]) for block in p.get_text("dict")["blocks"]
                        for line in block.get("lines", []) for span in line["spans"]
                        if unicodedata.normalize("NFKC", span["text"]) == unicodedata.normalize("NFKC", EDGE_TEXT))
        before, after = edge_bounds(original_page), edge_bounds(exported_page)
        assert all(abs(a-b)<.02 for a,b in zip(before,after)), (before,after)
        for show_annotations in (False, True):
            options = {"matrix": pymupdf.Matrix(2,2), "clip": before, "annots": show_annotations}
            reference = original_page.get_pixmap(**options).samples
            assert min(reference)<128 and reference == exported_page.get_pixmap(**options).samples, "The note covered original glyphs."
        assert NOTES[0]["text"] in "".join(pdf[0].get_text().split())
        assert all(note["text"] in "".join(pdf[1].get_text().split()) for note in NOTES)
        target, = [link for link in pdf[0].get_links() if link.get("page") == 1]
        assert target["from"].y0 >= source_rect.y1 and export_rect.contains(target["from"]), target["from"]
        label, = [rect for rect in pdf[0].search_for("看全文") if rect.y0 >= source_rect.y1]
        assert (label.tl + label.br) / 2 in target["from"]
        first_line, = pdf[1].search_for(sticky["text"][:6])
        assert 0 <= first_line.y0-target["to"].y < 50, (target["to"], first_line)
        assert len([link for link in pdf[1].get_links() if link.get("page") == 0]) >= len(NOTES)
    frame.locator("#to-library").click()
    frame.locator("#import-file").set_input_files({"name": "重开的导出件.pdf", "mimeType": "application/pdf", "buffer": dest.read_bytes()})
    expect(frame.locator(".pr-pdf-note")).to_have_count(3)
    for _ in range(3):
        frame.locator('[data-r="more"]').click()
    pin = frame.get_by_role("button", name="打开 PDF 中的便利贴")
    pin.click()
    expect(frame.locator(".embedded-note-text")).to_have_text(sticky["text"])
    frame.locator("#close-dialog").click()
    frame.get_by_role("link", name="查看便利贴全文").click()
    expect(frame.locator('[data-r="page"]')).to_have_value("2")
    first_line = frame.locator(".pr-pdf-text span").filter(has_text=sticky["text"][:6]).first
    expect(first_line).to_be_in_viewport()
    for note in NOTES:
        span = frame.locator(".pr-pdf-text span").filter(has_text=note["text"][:6]).first
        span.scroll_into_view_if_needed()
        # Click the body of each entry, through the PDF's real link overlay.
        rect = span.bounding_box()
        page.mouse.click(rect["x"]+min(12, rect["width"]/2), rect["y"]+rect["height"]/2)
        expect(frame.locator('[data-r="page"]')).to_have_value("1")
        marker = frame.locator(".pr-note-arrival")
        expect(marker).to_be_visible()
        x, y, visible = marker.evaluate("""node=>{
          const sheet=node.parentElement, s=sheet.getBoundingClientRect(), v=sheet.parentElement.getBoundingClientRect();
          const x=parseFloat(node.style.left), y=parseFloat(node.style.top);
          return [x/s.width,y/s.height,s.left+x>=v.left && s.left+x<v.right && s.top+y>=v.top && s.top+y<v.bottom];
        }""")
        expected_x = note["placement"]["x"] * source_rect.width / export_rect.width
        expected_y = note["placement"]["y"] * source_rect.height / export_rect.height
        assert visible and abs(x-expected_x) < .003 and abs(y-expected_y) < .003, (note["id"], x, y, visible)
        if note["noteKind"] == "sticky":
            pin.click()
            expect(frame.locator(".embedded-note-text")).to_have_text(sticky["text"])
            frame.locator("#close-dialog").click()
        frame.get_by_role("button", name="返回跳转前的位置").click()
        expect(frame.locator('[data-r="page"]')).to_have_value("2")
    # Earlier exports only carried the appendix-to-source link. The original
    # Text annotation and the old reverse link are all the reader can rely on.
    with pymupdf.open(dest) as old_export:
        source = old_export[0]
        for link in source.get_links():
            source.delete_link(link)
        old_bytes = old_export.tobytes(garbage=4, deflate=True)
    frame.locator("#to-library").click()
    frame.locator("#import-file").set_input_files({"name": "旧版单向链接.pdf", "mimeType": "application/pdf", "buffer": old_bytes})
    pin.click()
    expect(frame.locator(".embedded-note-text")).to_have_text(sticky["text"])
    frame.get_by_role("button", name="跳到文末全文").click()
    expect(frame.locator('[data-r="page"]')).to_have_value("2")
    expect(first_line).to_be_in_viewport()
    print("Verified original edge text pixels, footer link and exact bidirectional sticky navigation in desktop DSH.")


if __name__ == "__main__":
    run = runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    with tempfile.TemporaryDirectory(prefix="reader-exported-note-links-") as tmp:
        run(Path(tmp), lambda page: exercise(page, Path(tmp)))
