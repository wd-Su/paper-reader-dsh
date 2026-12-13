"""Click all three directory buttons in DSH and check actual Explorer visibility.

Windows only. Requires pywin32 in addition to the native desktop test tools.
"""
from pathlib import Path
import runpy
import tempfile
import time

import pywintypes
import win32com.client
import win32gui
from playwright.sync_api import expect


def matching_windows(shell, folder):
    for window in shell.Windows():
        try:
            if Path(window.Document.Folder.Self.Path) == folder:
                yield window
        except (AttributeError, pywintypes.com_error):
            # Explorer may still be navigating or closing a previous window.
            continue


def exercise(page, directory):
    page.get_by_role('button', name='论文阅读', exact=True).click()
    panel = page.frame_locator('iframe[title="论文阅读"]')
    panel.locator('#library-storage').click()
    expect(panel.locator('#storage-directory')).to_have_text(str(directory))
    shell = win32com.client.Dispatch('Shell.Application')
    for kind in ('library', 'backups', 'exports'):
        folder = directory if kind == 'library' else directory / kind
        assert not list(matching_windows(shell, folder))
        try:
            panel.locator(f'button[data-open="{kind}"]').click()
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                matches = list(matching_windows(shell, folder))
                if any(w.Visible and win32gui.IsWindowVisible(w.HWND) for w in matches):
                    print('Verified visible Explorer window for', kind)
                    break
                page.wait_for_timeout(100)
            else:
                feedback = panel.locator('#storage-message').text_content()
                raise AssertionError(f'{kind} did not appear. Matching windows: {len(matches)}. {feedback}')
        finally:
            # Only close windows pointing to our unique temporary directory.
            for window in list(matching_windows(shell, folder)):
                window.Quit()
            for _ in range(50):
                if not list(matching_windows(shell, folder)):
                    break
                page.wait_for_timeout(100)


if __name__ == '__main__':
    run = runpy.run_path(str(Path(__file__).with_name('native-startup.py')))['run']
    with tempfile.TemporaryDirectory(prefix='reader-explorer-') as temp:
        root = Path(temp)
        directory = root / '测试书库 Library, A=1 #3'
        run(root, lambda page: exercise(page, directory), extra_env={'PAPER_READER_HOME': str(directory)})
