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
        'timelines': {'a': [
                          {'seq': 1, 'kind': 'user', 'detail': 'first'},
                          {'seq': 2, 'kind': 'tool-call', 'title': 'Run', 'detail': 'find'},
                          {'seq': 3, 'kind': 'tool-result', 'detail': 'Failed'},
                          {'seq': 4, 'kind': 'turn-error', 'detail': 'timeout'},
                          {'seq': 5, 'kind': 'tool-result', 'detail': 'no error'},
                      ],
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
        details = page.locator('.row .meta')
        page.select_option('#kind', 'errors')
        assert page.locator('#count').inner_text() == '2 / 5 条'
        assert page.locator('.row .badge').all_text_contents() == ['疑似错误（文本匹配）']
        assert details.all_text_contents() == ['Failed', 'timeout']
        assert page.locator('.row').first.locator('.badge').count() == 1
        page.fill('#query', 'TIME')
        assert page.locator('.row .badge').count() == 0
        assert details.all_text_contents() == ['timeout']
        page.select_option('#kind', 'kind:tool-call')
        assert '没有匹配' in page.locator('#tl').inner_text()
        page.fill('#query', 'run')
        assert details.all_text_contents() == ['find']
        page.locator('.item').click()
        assert page.input_value('#kind') == page.input_value('#query') == ''
        assert page.locator('.hit .meta').inner_text() == 'first'
        page.get_by_text('返回全部').click()
        assert details.count() == 5
        page.select_option('#kind', 'kind:tool-result')
        assert details.all_text_contents() == ['Failed', 'no error']
        page.get_by_text('重置筛选').click()
        assert details.count() == 5
        page.fill('#query', 'first')
        page.select_option('#sess', 'b')
        assert details.all_text_contents() == ['second']
        assert page.input_value('#query') == ''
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
