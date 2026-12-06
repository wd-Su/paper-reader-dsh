"""Physically click both links in Edge and Chrome on an exported sample PDF.

Usage: python test/external-sticky-links.py [sample.pdf] [msedge|chrome ...]
Requires installed browsers, Playwright, PyMuPDF, NumPy and SciPy.
"""
import io
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
import pymupdf as fitz
from PIL import Image
from playwright.sync_api import sync_playwright
from scipy.signal import correlate


def points_to_click(pdf):
    for page in pdf:
        stickies = [a for a in page.annots() or () if a.type[1] == "Text" and a.info.get("content")]
        for sticky in stickies:
            text = sticky.info["content"].strip()
            note_id = sticky.info["id"].removeprefix("paper-reader-")
            for forward in page.get_links():
                if (forward.get("id") != "paper-reader-sticky-link-" + note_id or
                        forward.get("kind") != fitz.LINK_GOTO or forward["page"] <= page.number):
                    continue
                appendix = pdf[forward["page"]]
                for quote in appendix.search_for(text[:6]):
                    if not any(link.get("page") == page.number and link["from"].contains((quote.tl + quote.br) / 2)
                               for link in appendix.get_links()):
                        continue
                    # Match a short, unique part of the note's own text. Physical
                    # mouse clicks on these glyphs exercise the actual link overlay.
                    nearby = []
                    for block in page.get_text("blocks"):
                        box = fitz.Rect(block[:4])
                        if (len(block[4].strip()) >= 4 and box.y1 < forward["from"].y0
                                and not box.intersects(sticky.rect)):
                            distance = abs(box.y0 - sticky.rect.y0)
                            nearby.append((distance, box))
                    # The return destination is the original pin. The footer
                    # link may be well outside the viewport at that position.
                    anchor = min(nearby, key=lambda pair: pair[0])[1] if nearby else sticky.rect
                    return ((page, forward["from"]), (appendix, quote), (page, anchor))
    raise AssertionError("No link from a source sticky to its full appendix entry and back.")


def template(page, rect):
    # At PDF zoom 100%, both native viewers display 96 CSS pixels per 72 PDF points.
    raster = page.get_pixmap(matrix=fitz.Matrix(4/3, 4/3), clip=rect, colorspace=fitz.csGRAY, annots=False)
    pixels = np.frombuffer(raster.samples, dtype=np.uint8).reshape(raster.height, raster.width)
    ink = (pixels < 185).astype(np.float32)
    assert ink.sum() >= 10, "The original page's printed link has no visible content."
    return ink


def locate(page, image, scroll=False, timeout=8):
    # The two native viewers expose different accessibility trees. Identify the
    # printed glyphs on the screen and feed both engines identical mouse input.
    end = time.monotonic() + timeout
    next_scroll = time.monotonic() + 1
    h, w = image.shape
    while time.monotonic() < end:
        shot = np.array(Image.open(io.BytesIO(page.screenshot())).convert("L"))
        screen = (shot < 185).astype(np.float32)
        dots = correlate(screen, image, mode="valid", method="fft")
        sums = np.pad(screen.cumsum(0).cumsum(1), ((1, 0), (1, 0)))
        counts = sums[h:, w:] + sums[:-h, :-w] - sums[:-h, w:] - sums[h:, :-w]
        scores = dots / np.sqrt(np.maximum(counts, 1) * image.sum())
        scores[:42, :] = 0  # browser toolbar
        y, x = np.unravel_index(np.argmax(scores), scores.shape)
        if scores[y, x] > .64:
            return float(x + w/2), float(y + h/2)
        if scroll and time.monotonic() >= next_scroll:
            page.mouse.move(650, 580)
            page.mouse.wheel(0, 320)
            next_scroll = time.monotonic() + .65
        page.wait_for_timeout(120)
    raise AssertionError(f"The printed entry never appeared on screen, best match {scores[y, x]:.2f}")


def verify(browser, channel, path, source, entry, anchor):
    with tempfile.TemporaryDirectory(prefix="paper-sticky-viewer-") as profile:
        context = browser.launch_persistent_context(profile, channel=channel, headless=True,
                    ignore_default_args=["--disable-extensions"], viewport={"width": 1200, "height": 820})
        try:
            page = context.pages[0]
            page.goto(path.as_uri() + "#zoom=100")
            page.mouse.click(*locate(page, source, scroll=True))
            page.mouse.click(*locate(page, entry))
            locate(page, anchor)
            print(channel, "opened the full sticky from the footer and returned to the corresponding original text.")
        finally:
            context.close()


if __name__ == "__main__":
    path = (Path(sys.argv[1]) if len(sys.argv)>1 else
            Path(__file__).resolve().parents[1]/"output/pdf/便利贴不遮正文示例.pdf").resolve()
    with fitz.open(path) as pdf, sync_playwright() as playwright:
        source, entry, anchor = [template(*item) for item in points_to_click(pdf)]
        for channel in sys.argv[2:] or ["msedge", "chrome"]:
            verify(playwright.chromium, channel, path, source, entry, anchor)
