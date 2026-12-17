"""python3 e2e/qr_csv.py TEST_BUILD EMPTY_EVIDENCE_DIRECTORY"""
import csv
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qr_receive import button, sample_images, scan_images, serve, setup_camera, track_history_access

# Independent D-6 totals and D-7-2 byte fingerprints.
CASES = [
    (1, (638, 543, 1181, 3600000, 2060352), [1, 1, 1, 1]),
    (4, (2405, 1968, 4373, 14400000, 7514550), [3, 1, 1, 1]),
    (8, (4919, 3908, 8827, 28800000, 14881838), [5, 2, 1, 1]),
    (24, (14359, 11531, 25890, 86400000, 43283687), [14, 4, 2, 1]),
]
DIGEST = 'ba2bbdc2189f0f29e3fde4f30af435ff4982bc4f7d9d7d00d77e7d2a5655ef69'


def download(page, fmt, ja, capture=None, batch=False):
    panel = page.locator('.csv')
    action = 'この計測をCSVに出力' if ja else 'Export this measurement to CSV'
    if batch:
        action = '選んだ計測をCSVに出力' if ja else 'Export selected measurements to CSV'
    button(panel, action).click()
    select = panel.get_by_role('combobox')
    expect(select).to_have_value('sessions')
    select.select_option(fmt)
    guide = panel.locator('.destination-help')
    expect(guide.locator('summary')).to_have_text(
        '保存先の確認方法' if ja else 'How to check where files are saved')
    expect(guide).to_have_js_property('open', False)
    button(panel, 'CSVを準備' if ja else 'Prepare CSV').click()
    save = button(panel, 'CSVを保存' if ja else 'Save CSV')
    expect(save).to_be_visible()
    if capture:
        panel.screenshot(path=capture)
    with page.expect_download() as event:
        save.click()
    file = event.value
    assert re.fullmatch(r'pfc-qr-' + fmt + r'-\d{8}T\d{9}Z\.csv', file.suggested_filename)
    expect(panel).to_contain_text('ダウンロードを要求しました' if ja else 'Download requested')
    return file.path().read_bytes()


def readback(data, fmt, hours, minutes, sums):
    assert data.startswith(b'\xef\xbb\xbf') and data.endswith(b'\r\n')
    text = data.decode('utf-8-sig')
    assert not re.search('[\ufeff\r\n]', text.replace('\r\n', ''))
    records = list(csv.DictReader(text.splitlines()))
    summary = fmt == 'sessions'
    assert len(records[0]) == (18 if summary else 24)
    # Start is 23:37:12.345 local; integer-hour fixtures span both partial bins.
    intervals = hours * 60 // minutes + 1
    assert len(records) == (1 if summary else intervals)
    if summary:
        assert int(records[0]['interval_count']) == intervals
    fields = ['session_in', 'session_out', 'session_total'] if summary else ['in_count', 'out_count', 'total_count']
    actual = tuple(sum(int(row[field]) for row in records) for field in fields + ['measured_ms', 'observed_ms'])
    assert actual == sums
    source_id = '測定-QR-20261208' + ('' if hours == 4 else f'-{hours}h')
    key = 'sid_' + hashlib.sha256(json.dumps(source_id, ensure_ascii=False).encode()).hexdigest()
    assert source_id not in text
    for row in records:
        assert row['record_no'] == '1' and row['session_key'] == key
        assert int(row['interval_minutes']) == minutes
    return len(records), actual


def hold_digest(page):
    page.evaluate("""() => {
      const digest = crypto.subtle.digest.bind(crypto.subtle);
      crypto.subtle.digest = async (...args) => {
        crypto.subtle.digest = digest;
        await new Promise(resolve => { window.resumeDigest = resolve; });
        return digest(...args);
      };
    }""")


def check_conflicts(page, history, panel, alternate):
    # Explicit reset of a completed scan. The saved detail remains selected.
    button(page, 'Start over').click()
    action = button(panel, 'Export this measurement to CSV')
    button(page, 'Start camera scanner').click()
    page.wait_for_function("window.track?.readyState === 'live'")
    expect(action).to_be_disabled()
    hold_digest(page)
    page.evaluate('image => window.showFrame(image)', alternate)
    expect(page.get_by_text('Restoring…')).to_be_visible()
    expect(action).to_be_disabled()
    assert page.evaluate("window.track.readyState") == "ended"
    page.evaluate('window.resumeDigest()')
    expect(page.get_by_text('Scan and restore complete')).to_be_visible()
    button(page, 'Save result').click()
    expect(page.locator('.qr-save')).to_contain_text('saved at another interval')
    button(page, 'View saved details').click()
    expect(history).to_contain_text('Aggregation interval · 1 minute')
    expect(page.locator('.reader')).to_contain_text('Aggregation interval · 5 minutes')
    expect(action).to_be_enabled()
    action.click()
    hold_digest(page)
    button(panel, 'Prepare CSV').click()
    expect(button(page, 'Start camera')).to_be_disabled()
    expect(button(page, 'Save result')).to_be_disabled()
    expect(button(history, 'Delete QR result')).to_be_disabled()
    expect(page.locator('.measurement-history h2 button')).to_be_disabled()
    button(panel, 'Discard').click()
    page.evaluate('window.resumeDigest()')
    expect(button(panel, 'Save CSV')).to_have_count(0)
    expect(page.locator('.reader')).to_contain_text('Aggregation interval · 5 minutes')


def exercise(browser, url, images, hours, minutes, sums, out, ja=False, alternate=None):
    ctx = browser.new_context(locale='en-US', timezone_id='Asia/Tokyo' if ja else 'UTC',
                              viewport={'width': 390, 'height': 844})
    try:
        page = ctx.new_page()
        setup_camera(page)
        page.goto(url)
        button(page, 'Scan QR codes').click()
        page.evaluate('window.cameraDenied = false')
        scan_images(page, images)
        button(page, 'Save result').click()
        button(page, 'Confirm and save').click()
        button(page, 'View saved details').click()
        history = page.locator('.qr-history')
        panel = history.locator('.csv')
        expect(panel).to_be_visible()
        if alternate:
            check_conflicts(page, history, panel, alternate)
        if ja:
            page.locator('select').filter(has=page.locator('option[value="ja"]')).select_option('ja')
        track_history_access(page)
        ctx.set_offline(True)
        requests = []
        ctx.on('request', lambda req: requests.append(req.url))
        rows = []
        for fmt in ('sessions', 'intervals'):
            special = (hours, minutes) == (4, 1)
            if special and fmt == 'intervals':
                for idx in range(4):
                    button(history, '次のページ' if ja else 'Next page').click()
                    if idx == 1 and not ja:
                        middle = download(page, fmt, ja)
                expect(history.locator('tbody tr')).to_have_count(1)
                if not ja:
                    history.locator('table').screenshot(path=out/'last-page.png')
            capture = out/f'prepared-{fmt}-{"ja" if ja else "en"}.png' if special else None
            data = download(page, fmt, ja, capture)
            count, actual = readback(data, fmt, hours, minutes, sums)
            if special:
                path = out/f'4h-1min-{fmt}.csv'
                if ja:
                    assert data == path.read_bytes()
                else:
                    path.write_bytes(data)
                    if fmt == 'intervals':
                        assert data == middle
            rows.append([hours, minutes, fmt, count, len(data), hashlib.sha256(data).hexdigest(), *actual])
        calls = page.evaluate("window.historyCalls")
        assert calls and all(method == 'open' or (method, detail) == ('transaction', 'readonly')
                             for method, detail in calls), calls
        assert requests == [], requests
        if (hours, minutes) == (4, 1) and not ja:
            # A fresh document has never mounted the receiver. Go offline as soon as
            # Tools has loaded, then open an existing record using only that code.
            ctx.set_offline(False)
            fresh = ctx.new_page()
            fresh.goto(url)
            track_history_access(fresh)
            ctx.set_offline(True)
            requests.clear()
            button(fresh, 'Saved QR results').click()
            button(fresh.locator('.qr-history'), 'Measurement details').click()
            action = button(fresh.locator('.csv'), 'Export this measurement to CSV')
            expect(action).to_be_enabled()
            action.focus()
            action.press('Enter')
            select = fresh.locator('.csv select')
            select.focus()
            select.press('Tab')
            guide = fresh.locator('.csv .destination-help')
            summary = guide.locator('summary')
            expect(summary).to_be_focused()
            before = fresh.evaluate('window.historyCalls')
            fresh.keyboard.press('Enter')
            expect(guide).to_have_js_property('open', True)
            expect(guide.get_by_text('On My iPhone', exact=False)).to_be_visible()
            expect(fresh.locator('.csv .matching-key')).to_have_js_property('open', False)
            expect(summary).to_be_focused()
            fresh.keyboard.press('Space')
            expect(guide).to_have_js_property('open', False)
            assert fresh.evaluate('window.historyCalls') == before
            fresh.keyboard.press('Tab')
            prepare = button(fresh, 'Prepare CSV')
            expect(prepare).to_be_focused()
            prepare.press('Enter')
            expect(button(fresh, 'Save CSV')).to_be_visible()
            button(fresh, 'Discard').click()
            assert download(fresh, 'sessions', False) == (out/'4h-1min-sessions.csv').read_bytes()
            assert not requests
        return rows
    finally:
        ctx.close()


def main(build, out):
    out.mkdir(parents=True, exist_ok=True)
    rows = []
    with sync_playwright() as pw, serve(build) as url:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
        sender = browser.new_page(locale='en-US')
        sender.goto(url)
        track_history_access(sender)
        sender.get_by_text('Synthetic data for device testing', exact=True).click()
        for hours, sums, frames in CASES:
            sender.get_by_label('Measurement duration').select_option(str(hours))
            for minutes, n in zip([1, 5, 15, 60], frames, strict=True):
                sender.get_by_label('Aggregation interval').select_option(str(minutes))
                images = sample_images(sender, n)
                alternate = None
                if (hours, minutes) == (4, 1):
                    sender.get_by_label('Aggregation interval').select_option('5')
                    alternate, = sample_images(sender, 1)
                rows.extend(exercise(browser, url, images, hours, minutes, sums, out, alternate=alternate))
                if (hours, minutes) == (4, 1):
                    exercise(browser, url, images, hours, minutes, sums, out, ja=True)
        print('Chromium', browser.version)
    listing = ''.join(f'{h}h {m}min {fmt} {size} {sha}\n' for h, m, fmt, _, size, sha, *_ in rows)
    assert hashlib.sha256(listing.encode('ascii')).hexdigest() == DIGEST
    with (out/'validation-32.csv').open('w', newline='') as f:
        writer = csv.writer(f)
        writer.writerow('hours minutes format rows bytes sha256 in out total measured_ms observed_ms'.split())
        writer.writerows(rows)
    print('32 download fingerprints matched', DIGEST)


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:]))
