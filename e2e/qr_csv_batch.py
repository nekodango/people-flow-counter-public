"""python3 e2e/qr_csv_batch.py TEST_BUILD EVIDENCE_DIRECTORY"""
import csv
import hashlib
import json
import shutil
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qr_csv import CASES, download
from qr_receive import button, sample_images, scan_images, serve, setup_camera, track_history_access

EXPECTED = {
    'sessions': (2, 711, 'b6230087cc2bb459b3620c4e5fd87936f96adb32298a6aed5a655433698b0fe9'),
    'intervals': (338, 108877, 'afc1b7b2df704ab6e62d7c9688e8a690b90e0fb02b2dba2c2f19639f9227e36d'),
}


def check(data, fmt):
    rows = list(csv.DictReader(data.decode('utf-8-sig').splitlines()))
    assert (len(rows), len(data), hashlib.sha256(data).hexdigest()) == EXPECTED[fmt]
    summary = fmt == 'sessions'
    assert len(rows[0]) == (18 if summary else 24)
    checks = []
    for no, case, source, minutes in [(1, CASES[1], '測定-QR-20261208', 1),
                                      (2, CASES[3], '測定-QR-20261208-24h', 15)]:
        key = 'sid_' + hashlib.sha256(json.dumps(source, ensure_ascii=False).encode()).hexdigest()
        group = [r for r in rows if (r['record_no'], r['session_key']) == (str(no), key)]
        count = case[0] * 60 // minutes + 1
        assert len(group) == (1 if summary else count)
        assert all(int(r['interval_minutes']) == minutes for r in group)
        fields = ('session_in', 'session_out', 'session_total') if summary else ('in_count', 'out_count', 'total_count')
        sums = tuple(sum(int(r[k]) for r in group) for k in (*fields, 'measured_ms', 'observed_ms'))
        assert sums == case[1]
        checks.append((fmt, no, key, count, *sums))
    return checks


def check_page_downloads(page, out, selected):
    # Every copy has the same start and checkpoint as the 4h/1min source.
    # Break ties by the full key derived independently from each original fixture ID.
    keys = sorted(
        'sid_' + hashlib.sha256(json.dumps(f'page-fixture-{n}').encode()).hexdigest()
        for n in selected
    )
    for fmt in EXPECTED:
        data = download(page, fmt, False, out/f'pages-{len(keys)}-{fmt}.png', batch=True)
        assert b'page-fixture-' not in data
        rows = list(csv.DictReader(data.decode('utf-8-sig').splitlines()))
        summary = fmt == 'sessions'
        count = 1 if summary else 241
        assert len(rows) == count * len(keys)
        fields = ('session_in', 'session_out', 'session_total') if summary else ('in_count', 'out_count', 'total_count')
        for no, key in enumerate(keys, 1):
            group = rows[(no - 1) * count:no * count]
            assert all(r['session_key'] == key and r['record_no'] == str(no) for r in group)
            assert all(r['interval_minutes'] == '1' for r in group)
            if summary:
                assert group[0]['interval_count'] == '241'
            else:
                assert [int(r['interval_no']) for r in group] == list(range(1, 242))
            sums = tuple(sum(int(r[k]) for r in group) for k in (*fields, 'measured_ms', 'observed_ms'))
            assert sums == CASES[1][1]
        (out/f'pages-{len(keys)}-{fmt}.csv').write_bytes(data)


def exercise_pages(page, ctx, url, out):
    # This context owns only synthetic results. Mutate its DB from a second tab.
    ctx.set_offline(False)
    editor = ctx.new_page()
    editor.goto(url + '/licenses/NOTICES.txt')
    page.bring_to_front()
    ctx.set_offline(True)
    requests = []
    page.on('request', lambda req: requests.append(req.url))
    editor.evaluate("""async () => {
      const opened = indexedDB.open('people-flow-counter');
      const db = await new Promise((ok, fail) => {
        opened.onsuccess = () => ok(opened.result);
        opened.onerror = () => fail(opened.error);
      });
      const names = ['qrImports', 'qrImportDetails'];
      const update = (fn) => new Promise((ok, fail) => {
        const tx = db.transaction(names, 'readwrite');
        fn(...names.map(name => tx.objectStore(name)));
        tx.oncomplete = () => ok();
        tx.onabort = () => fail(tx.error);
      });
      let header, details;
      await update((hs, ds) => {
        const get = hs.get('測定-QR-20261208');
        get.onsuccess = () => {
          header = get.result;
          const child = ds.get(header.sessionId);
          child.onsuccess = () => { details = child.result };
        };
      });
      function put(hs, ds, n) {
        const sessionId = 'page-fixture-' + n;
        const entryId = crypto.randomUUID();
        hs.put({...header, sessionId, entryId, savedAt: 1000 + n});
        ds.put({...details, sessionId, entryId});
      }
      window.populate = count => update((hs, ds) => {
        hs.clear(); ds.clear();
        for (let i = 0; i < count; i++) put(hs, ds, i);
      });
      window.putFixture = n => update((hs, ds) => put(hs, ds, n));
      window.deleteFixture = n => update((hs, ds) => {
        const id = 'page-fixture-' + n;
        hs.delete(id); ds.delete(id);
      });
    }""")
    history = page.locator('.qr-history')
    checks = history.get_by_role('checkbox', name='Select for CSV')
    action = button(history, 'Export selected measurements to CSV')
    for count in (0, 1, 19, 20, 21, 40, 41):
        print('Checking saved history count', count, flush=True)
        editor.evaluate('n => window.populate(n)', count)
        button(history, 'Refresh').click()
        expect(checks).to_have_count(min(20, count))
        # Refresh retains the user's selection. End the preceding run explicitly.
        if button(history, 'Clear selection').is_enabled():
            button(history, 'Clear selection').click()
        expect(action).to_be_disabled()
        selected = 0
        for start in range(0, count, 20):
            if start:
                button(history, 'Next page').click()
            expect(checks).to_have_count(min(20, count - start))
            expect(history).to_contain_text(f'Selected on other pages · {selected}')
            for idx in (1, 20, 21, 41):
                if start < idx <= min(count, start + 20):
                    choice = checks.nth(idx-start-1)
                    choice.focus()
                    choice.press('Space')
                    expect(choice).to_be_checked()
                    selected += 1
            expect(history).to_contain_text(f'Selected measurements · {selected} /')
        if count == 41:
            check_page_downloads(page, out, [40, 21, 20, 0])
            offpage = history.get_by_role('button', name='Deselect', exact=False)
            expect(offpage).to_have_count(3)
            offpage.first.click()
            expect(offpage).to_have_count(2)
            editor.evaluate('window.putFixture(41)')
            button(history, 'Refresh').click()
            expect(history).to_contain_text('Selected measurements · 3 /')
            expect(checks).to_have_count(2)
            check_page_downloads(page, out, [21, 20, 0])
            # Item 41 on the old last page is ID 0, despite the new first row.
            editor.evaluate('window.deleteFixture(0)')
            for fmt in EXPECTED:
                action.click()
                history.locator('.csv select').select_option(fmt)
                button(history, 'Prepare CSV').click()
                expect(history).to_contain_text('Could not match the saved measurement.')
                expect(button(history, 'Save CSV')).to_have_count(0)
                button(history, 'Discard').click()
            editor.evaluate('window.putFixture(0)')
            action.click()
            button(history, 'Prepare CSV').click()
            expect(history).to_contain_text('Could not match the saved measurement.')
            expect(button(history, 'Save CSV')).to_have_count(0)
        if count:
            button(history, 'Clear selection').click()
            if count > 20:
                while button(history, 'Previous page').count():
                    button(history, 'Previous page').click()
                    expect(action).to_be_visible()
    assert not requests
    editor.close()


def delete_selected(page, history, checks, out, ja):
    # The additional 1h/1min fixture was saved last. Prepare the three, but never save that copy.
    downloads = []
    page.on('download', lambda file: downloads.append(file))
    summary = history.locator('.selection-summary')
    for choice in checks.all():
        choice.check()
    expect(summary).to_contain_text('3 / 50')
    expect(summary).to_contain_text('399 / 50,000')
    button(history, '選んだ計測をCSVに出力' if ja else 'Export selected measurements to CSV').click()
    button(history, 'CSVを準備' if ja else 'Prepare CSV').click()
    expect(history.locator('.snapshot')).to_contain_text('対象計測数 3' if ja else 'Measurements 3')
    old_save = history.locator('.save').element_handle()
    button(history, '計測の詳細' if ja else 'Measurement details').first.click()
    button(history, 'QR受信結果を削除' if ja else 'Delete QR result').click()
    dialog = history.get_by_role('dialog')
    expect(dialog).to_contain_text('IN 638 / OUT 543')
    assert all(m == 'open' or (m, d) == ('transaction', 'readonly')
               for m, d in page.evaluate('window.historyCalls'))
    button(dialog, '削除する' if ja else 'Delete').click()
    expect(checks).to_have_count(2)
    expect(history.get_by_role('status').filter(
        has_text='CSV出力の選択から1件外しました' if ja else 'removed from the CSV selection'
    )).to_be_visible()
    expect(summary).to_contain_text('2 / 50')
    expect(summary).to_contain_text('338 / 50,000')
    expect(summary).to_contain_text('他ページ選択数 · 0' if ja else 'Selected on other pages · 0')
    expect(checks.first).to_be_checked()
    expect(checks.last).to_be_checked()
    expect(history.locator('.csv select, .csv .save')).to_have_count(0)
    assert old_save.evaluate('el => !el.isConnected')
    old_save.evaluate('el => el.click()')
    assert not downloads
    calls = page.evaluate('window.historyCalls')
    assert [m for m, d in calls if m == 'transaction' and d != 'readonly'] == ['transaction']
    assert sorted(d for m, d in calls if m == 'delete') == ['qrImportDetails', 'qrImports']
    assert all(m in ('open', 'transaction', 'delete') for m, d in calls)
    for i, fmt in enumerate(EXPECTED, 1):
        data = download(page, fmt, ja, batch=True)
        assert len(downloads) == i
        path = out/f'after-delete-{"ja" if ja else "en"}-{fmt}.csv'
        path.write_bytes(data)
        saved = path.read_bytes()
        assert saved.startswith(b'\xef\xbb\xbf') and saved.endswith(b'\r\n')
        assert saved.count(b'\r\n') == EXPECTED[fmt][0] + 1
        check(saved, fmt)
        print(path.name, *EXPECTED[fmt], 'OK', flush=True)
    button(history, '全解除' if ja else 'Clear selection').click()
    return len(calls)


def exercise(browser, url, frames, out, ja):
    ctx = browser.new_context(locale='en-US', timezone_id='Asia/Tokyo' if ja else 'UTC',
                              viewport={'width': 375, 'height': 812}, has_touch=True)
    try:
        page = ctx.new_page()
        setup_camera(page)
        page.goto(url)
        button(page, 'Scan QR codes').click()
        page.evaluate('window.cameraDenied = false')
        for i, images in enumerate(frames):
            if i:
                button(page, 'Start over').click()
            scan_images(page, images)
            button(page, 'Save result').click()
            if i == 0:
                button(page, 'Confirm and save').click()
            expect(page.locator('.qr-save')).to_contain_text('Result saved.')
            expect(button(page, 'View saved details')).to_be_visible()
        button(page, 'Saved QR results').click()
        history = page.locator('.qr-history')
        checks = history.get_by_role('checkbox', name='Select for CSV')
        expect(checks).to_have_count(3)
        if ja:
            page.locator('select').filter(has=page.locator('option[value="ja"]')).select_option('ja')
            checks = history.get_by_role('checkbox', name='CSV用に選択')
        track_history_access(page)
        ctx.set_offline(True)
        requests = []
        ctx.on('request', lambda req: requests.append(req.url))
        after_delete = delete_selected(page, history, checks, out, ja)
        # Of the remaining two results, the 24h result was saved last and appears first.
        checks.nth(0).check()
        button(history, '計測の詳細' if ja else 'Measurement details').last.click()
        singles = {}
        for fmt in EXPECTED:
            if fmt == 'intervals':
                for _ in range(4):
                    button(history, '次のページ' if ja else 'Next page').click()
            singles[fmt] = download(page, fmt, ja)
        button(history, '一覧へ戻る' if ja else 'Back to list').click()
        expect(checks.first).to_be_checked()
        checks.first.uncheck()
        checks.last.check()
        for fmt, expected in singles.items():
            assert download(page, fmt, ja, batch=True) == expected
        if not ja:
            checks.last.uncheck()
            checks.first.check()
            checks.last.check()
        else:
            checks.first.check()
        totals = []
        for fmt in EXPECTED:
            data = download(page, fmt, ja, out/f'batch-{fmt}-{"ja" if ja else "en"}.png', batch=True)
            totals.extend(check(data, fmt))
            path = out/f'mixed-{fmt}.csv'
            if ja:
                assert data == path.read_bytes()
            else:
                path.write_bytes(data)
        assert not requests
        assert all(m == 'open' or (m, d) == ('transaction', 'readonly')
                   for m, d in page.evaluate('window.historyCalls')[after_delete:])
        if not ja:
            exercise_pages(page, ctx, url, out)
        return totals
    finally:
        ctx.close()


def main(build, out):
    out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw, serve(build) as url:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
        sender = browser.new_page(locale='en-US')
        sender.goto(url)
        track_history_access(sender)
        sender.get_by_text('Synthetic data for device testing', exact=True).click()
        frames = []
        for hours, minutes, n in [(4, 1, 3), (24, 15, 2), (1, 1, 1)]:
            sender.get_by_label('Measurement duration').select_option(str(hours))
            sender.get_by_label('Aggregation interval').select_option(str(minutes))
            frames.append(sample_images(sender, n))
        rows = exercise(browser, url, frames, out, False)
        assert exercise(browser, url, frames, out, True) == rows
        with (out/'mixed-validation.csv').open('w', newline='') as f:
            writer = csv.writer(f)
            writer.writerow('format record_no session_key intervals in out total measured_ms observed_ms'.split())
            writer.writerows(rows)
        print('Chromium', browser.version, 'both selections and both offline formats matched')


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:]))
