"""Import and annotate a scanned, searchable PDF over 100 MiB in the real desktop."""
import base64
import hashlib
import json
import re
import runpy
import tempfile
from pathlib import Path

import pymupdf
from playwright.sync_api import expect


MIB = 1024 * 1024
PAGES = 16
TARGET = 13
NOTE = "Check the measurement on page thirteen."
IMPORT_TIMEOUT = 240_000


def page_text(number):
    return f"Measurement trial {number:02d} from the scanned paper."


def make_scanned_pdf(path):
    with pymupdf.open() as scan:
        for number in range(1, PAGES + 1):
            with pymupdf.open() as original:
                sheet = original.new_page(width=612, height=792)
                sheet.insert_text((60, 90), page_text(number), fontsize=16)
                image = sheet.get_pixmap(matrix=pymupdf.Matrix(2.5, 2.5), alpha=False)
            page = scan.new_page(width=612, height=792)
            page.insert_image(page.rect, pixmap=image)
            page.insert_text((60, 90), page_text(number), fontsize=16, render_mode=3)
        scan.save(path)
    assert path.stat().st_size > 100 * MIB
    with pymupdf.open(path) as scan:
        assert scan.page_count == PAGES
        assert page_text(TARGET) in scan[TARGET - 1].get_text()


def digest(path):
    with path.open("rb") as stream:
        result = hashlib.sha256()
        for block in iter(lambda: stream.read(MIB), b""):
            result.update(block)
        return result.hexdigest()


def open_reader(page):
    page.set_default_timeout(20_000)
    page.get_by_role("button", name="论文阅读", exact=True).click()
    panel = page.frame_locator('iframe[title="论文阅读"]')
    panel.locator("#shelf-count").wait_for()
    frame = panel.locator("body").element_handle().owner_frame()
    frame.evaluate("""() => {
        const call = paperReader.call;
        window.pdfReads = [];
        paperReader.call = (method, params) => {
            if (method === 'readFile') pdfReads.push([params.offset, params.length]);
            return call(method, params);
        };
    }""")
    return panel, frame


def selectable_line(panel, number, timeout=20_000):
    line = panel.locator(".pr-pdf-text span").filter(has_text=page_text(number)).first
    line.wait_for(timeout=timeout)
    expect(panel.locator('[data-r="page"]')).to_have_value(str(number))
    expect(panel.locator('[data-r="total"]')).to_have_text(str(PAGES))
    return line


def choose_local_file(frame, selector, path):
    # Both the CDP browser and the fixture are on this machine. Playwright's
    # remote file-upload channel otherwise rejects paths larger than 50 MiB.
    cdp = frame.page.context.new_cdp_session(frame)
    try:
        root = cdp.send("DOM.getDocument", {"depth": 1})["root"]["nodeId"]
        file_input = cdp.send("DOM.querySelector", {"nodeId": root, "selector": selector})["nodeId"]
        cdp.send("DOM.setFileInputFiles", {"nodeId": file_input, "files": [str(path.resolve())]})
    finally:
        cdp.detach()


def verify_ranges(frame, size):
    reads = frame.evaluate("pdfReads.slice()")
    assert reads, "Expected PDF data from the stored original"
    assert all(0 <= offset < size and 0 < length <= size - offset for offset, length in reads)
    total = sum(length for _, length in reads)
    assert total < size, f"Reading selected pages requested {total} bytes of a {size}-byte PDF"
    return total


def check_annotation(panel):
    expect(panel.locator(".asset-card").filter(has_text=NOTE)).to_have_count(1)
    expect(panel.locator(".pr-ink")).to_have_count(1)


def export_from_menu(page, panel, label):
    panel.locator("#reader-options").click()
    panel.locator("#export-menu").click()
    with page.expect_download(timeout=IMPORT_TIMEOUT) as saved:
        panel.get_by_role("button", name=re.compile(label)).click()
    return saved.value


def check_small_backup(page, panel):
    panel.locator("#to-library").click()
    source = b"Small file for testing the existing JSON backup."
    panel.locator("#import-file").set_input_files({"name": "Small.txt", "mimeType": "text/plain", "buffer": source})
    expect(panel.locator(".pr-prose")).to_contain_text(source.decode())
    downloaded = export_from_menu(page, panel, "备份本篇论文")
    assert downloaded.suggested_filename == "Small.txt.reader.json"
    data = json.loads(Path(downloaded.path()).read_text(encoding="utf-8"))
    assert data["version"] == 1 and base64.b64decode(data["file"]["base64"]) == source


def exercise(directory):
    source = directory / "Large OCR.pdf"
    alias = directory / "Renamed copy.pdf"
    make_scanned_pdf(source)
    size = source.stat().st_size
    checksum = digest(source)
    print(f"Generated searchable {PAGES}-page scan ({size / MIB:.1f} MiB).", flush=True)

    def first_session(page):
        panel, frame = open_reader(page)
        choose_local_file(frame, "#import-file", source)
        selectable_line(panel, 1, timeout=IMPORT_TIMEOUT)
        page_input = panel.locator('[data-r="page"]')
        page_input.fill(str(TARGET))
        page_input.press("Enter")
        line = selectable_line(panel, TARGET)
        fetched = verify_ranges(frame, size)
        print(f"Opened pages 1 and {TARGET} with {fetched / MIB:.1f} MiB of range reads.", flush=True)
        line.evaluate("""el => {
            const range = document.createRange();
            range.selectNodeContents(el);
            getSelection().removeAllRanges();
            getSelection().addRange(range);
        }""")
        line.click(button="right", position={"x":90, "y":5})
        panel.get_by_role("menu", name="原文操作").get_by_role("menuitem", name="添加批注").click()
        modal = panel.locator("#sheet-modal")
        modal.locator("#edit-note").fill(NOTE)
        modal.get_by_role("button", name="保存", exact=True).click()
        check_annotation(panel)
        panel.locator("#to-library").click()
        expect(panel.locator("#shelf-count")).to_have_text("1 篇论文")
        source.rename(alias)
        choose_local_file(frame, "#import-file", alias)
        selectable_line(panel, TARGET, timeout=IMPORT_TIMEOUT)
        check_annotation(panel)
        panel.locator("#to-library").click()
        expect(panel.locator(".paper-row")).to_have_count(1)
        print("Renamed duplicate reopened the same saved annotation.", flush=True)

    def second_session(page):
        panel, frame = open_reader(page)
        expect(panel.locator(".paper-row")).to_have_count(1)
        panel.locator(".paper-row").click()
        selectable_line(panel, TARGET)
        check_annotation(panel)
        verify_ranges(frame, size)
        original = export_from_menu(page, panel, "另存论文原件")
        assert digest(Path(original.path())) == checksum, "Saved original differs from the imported scan"
        print("Verified the saved page, annotation and SHA-256 of the original after a desktop restart.", flush=True)
        annotated = export_from_menu(page, panel, "导出含笔记的 PDF")
        with pymupdf.open(annotated.path()) as marked:
            assert marked.page_count > PAGES
            target = marked[TARGET - 1]
            assert page_text(TARGET) in target.get_text()
            assert any(NOTE in item.info["content"] for item in target.annots())
        print("Verified the saved annotation on page thirteen of the exported PDF.", flush=True)
        exported = export_from_menu(page, panel, "备份本篇论文")
        assert exported.suggested_filename == "Large OCR.pdf.reader.backup"
        backup = directory / exported.suggested_filename
        exported.save_as(backup)
        panel.locator("#reader-options").click()
        panel.locator("#manage-doc").click()
        panel.get_by_role("button", name="从书库移除论文").click()
        panel.get_by_role("button", name="移除论文和阅读记录").click()
        expect(panel.locator("#shelf-count")).to_have_text("0 篇论文")
        choose_local_file(frame, "#restore-file", backup)
        selectable_line(panel, TARGET, timeout=IMPORT_TIMEOUT)
        check_annotation(panel)
        restored = export_from_menu(page, panel, "另存论文原件")
        assert digest(Path(restored.path())) == checksum, "Restored original differs from the scan"
        print("Verified large backup/restore including original bytes, page and annotation.", flush=True)
        check_small_backup(page, panel)

    run = runpy.run_path(str(Path(__file__).with_name("native-startup.py")))["run"]
    env = {"PAPER_READER_HOME": str(directory / "library")}
    run(directory / "first", first_session, extra_env=env)
    alias.unlink()
    run(directory / "second", second_session, extra_env=env)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="paper-reader-large-pdf-") as temp:
        exercise(Path(temp))
