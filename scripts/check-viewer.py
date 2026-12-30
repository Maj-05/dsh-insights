"""Optional local smoke test. Requires Python Playwright, Chromium and free port 7790."""
import json
import shutil
import os
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

with tempfile.TemporaryDirectory() as directory, sync_playwright() as playwright:
    snapshot = Path(directory) / 'synthetic.json'
    snapshot.write_text(json.dumps({
        'knowledge': [{'sessionId': 'a', 'seq': 1, 'text': 'first'}],
        'timelines': {'a': [{'seq': 1, 'detail': 'first'}],
                      'b': [{'seq': 1, 'detail': 'second'}]},
    }))
    server = subprocess.Popen(
        ['node', str(Path(__file__).resolve().parents[1] / 'src/web/server.mjs')], cwd=directory,
        env={**os.environ, 'INSIGHTS_DATA_FILE': str(snapshot)}, stdout=subprocess.PIPE, text=True)
    try:
        assert server.stdout.readline().strip() == 'DSH Insights http://127.0.0.1:7790'
        browser = playwright.chromium.launch(executable_path=shutil.which('chromium'))
        page = browser.new_page()
        page.set_default_timeout(3000)
        page.goto('http://127.0.0.1:7790/')
        page.locator('.item').click()
        assert page.locator('.hit .meta').inner_text() == 'first'
        page.select_option('#sess', 'b')
        assert page.locator('.row .meta').inner_text() == 'second'
        assert page.locator('#traceBar').is_hidden()
        assert page.locator('.item.active, .hit').count() == 0
        page.locator('.item').click()
        assert page.locator('.hit .meta').inner_text() == 'first'
        browser.close()
    finally:
        server.terminate()
        server.wait()
