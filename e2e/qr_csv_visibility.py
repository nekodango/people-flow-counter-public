"""python3 e2e/qr_csv_visibility.py TEST_BUILD EVIDENCE_DIRECTORY [--baseline | --initial-review | --retap | --before-deselect | --deselect]"""
import csv
import hashlib
import json
import shutil
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qr_csv import hold_digest
from qr_csv_retap import check_deselects, check_retaps
from qr_receive import button, sample_images, scan_images, serve, setup_camera, track_history_access


def seed(browser, url, page):
    sender = browser.new_page(locale='en-US')
    sender.goto(url)
    track_history_access(sender)
    sender.get_by_text('Synthetic data for device testing', exact=True).click()
    setup_camera(page)
    page.goto(url)
    button(page, 'Scan QR codes').click()
    page.evaluate('window.cameraDenied = false')
    for hours, minutes, n in [(4, 1, 3), (24, 15, 2)]:
        sender.get_by_label('Measurement duration').select_option(str(hours))
        sender.get_by_label('Aggregation interval').select_option(str(minutes))
        if hours == 24:
            button(page, 'Start over').click()
        scan_images(page, sample_images(sender, n))
        button(page, 'Save result').click()
        if hours == 4:
            button(page, 'Confirm and save').click()
        expect(page.locator('.qr-save')).to_contain_text('Result saved.')
    sender.close()
    button(page, 'Saved QR results').click()
    expect(page.locator('.qr-history li input')).to_have_count(2)


def language(page, lang):
    page.locator('select').filter(has=page.locator('option[value="ja"]')).select_option(lang)


def bounds(element):
    return element.evaluate("""el => {
      const {left, top, bottom, right} = el.getBoundingClientRect();
      return {left, top, bottom, right, scrollY, width:innerWidth, height:innerHeight,
        clipped:top < 0 || bottom > innerHeight || left < 0 || right > innerWidth,
        overflow:el.scrollWidth - el.clientWidth};
    }""")


def prepare_at_center(page, lang, path):
    prepare = button(page, 'CSVを準備' if lang == 'ja' else 'Prepare CSV')
    prepare.evaluate("el => el.scrollIntoView({block:'center'})")
    first = bounds(prepare)
    assert not first['clipped']
    page.screenshot(path=path.with_name(path.stem + '-start.png'))
    x, y = (first['left'] + first['right']) / 2, (first['top'] + first['bottom']) / 2
    page.touchscreen.tap(x, y)
    save = button(page, 'CSVを保存' if lang == 'ja' else 'Save CSV')
    expect(save).to_be_visible()
    # No locator screenshots, clicks, focus or scrolling between tap and measurement.
    last = bounds(save)
    page.screenshot(path=path)
    assert last == bounds(save)
    return first, last, (x, y)


def measure(page, out, baseline, count, *, expanded=False):
    panel = page.locator('.csv')
    language(page, 'en')
    button(panel, 'Export selected measurements to CSV').click()
    panel.locator('select').select_option('intervals')
    guide = panel.locator('.destination-help')
    summary = guide.locator('summary')
    if expanded:
        summary.tap()
        expect(guide).to_have_js_property('open', True)
    prefix = f'{count}-open' if expanded else str(count)
    rows = []
    for width, height, scale in [(390, 844, 100), (375, 667, 100), (1024, 768, 100),
                                 (320, 640, 100), (320, 640, 150)]:
        for lang in ['ja', 'en']:
            page.set_viewport_size({'width': width, 'height': height})
            page.evaluate("n => document.documentElement.style.fontSize = n + '%'", scale)
            language(page, lang)
            stem = f'{prefix}-{lang}-{width}-{scale}'
            if not baseline:
                expect(guide).to_have_js_property('open', expanded)
                expect(summary).to_have_text('保存先の確認方法' if lang == 'ja'
                                             else 'How to check where files are saved')
                if expanded:
                    assert not bounds(guide)['overflow']
                    if width == 375 and count == 2:
                        guide.screenshot(path=out/f'{stem}-help.png')
            first, last, point = prepare_at_center(page, lang, out/f'{stem}.png')
            box = bounds(panel)
            row = dict(case=stem, prepare=first, save=last, csv=box,
                       camera=bounds(page.locator('.reader select').first))
            print(json.dumps(row), flush=True)
            rows.append(row)
            if not baseline:
                assert not box['overflow'] and box['right'] <= width
                expect(panel.locator('details.records')).to_have_js_property('open', False)
                expect(guide).to_have_js_property('open', expanded)
                if scale == 100:
                    assert not last['clipped']
                else:
                    assert 0 <= bounds(panel.locator('.review'))['top'] <= 30
                page.touchscreen.tap(*point)
                expect(panel.locator('button.save')).to_have_count(1)
                expect(guide).to_have_js_property('open', expanded)
                if scale > 100:
                    panel.locator('select').focus()
                    page.keyboard.press('Tab')
                    expect(summary).to_be_focused()
                    page.keyboard.press('Tab')
                    expect(panel.locator('button.save')).to_be_focused()
                    assert not bounds(panel.locator('button.save'))['clipped']
                    page.screenshot(path=out/f'{stem}-tab.png')
            panel.locator('select').select_option('sessions')
            panel.locator('select').select_option('intervals')
    page.evaluate("document.documentElement.style.fontSize = ''")
    language(page, 'en')
    button(panel, 'Discard').click()
    (out/f'positions-{prefix}.json').write_text(json.dumps(rows, indent=2))
    return rows


def check_settings_return(page, downloads):
    # Simulate leaving for Settings without changing browser or device settings.
    panel = page.locator('.csv')
    guide = panel.locator('.destination-help')
    summary = guide.locator('summary')
    action = button(panel, 'Export selected measurements to CSV')
    choices = page.locator('.qr-history ul li input:checked')
    save = button(panel, 'Save CSV')
    for event in ('hidden', 'pagehide'):
        action.tap()
        expect(guide).to_have_js_property('open', False)
        expect(save).to_have_count(0)
        panel.locator('select').select_option('intervals')
        before = page.evaluate('window.historyCalls')
        summary.tap()
        expect(guide).to_have_js_property('open', True)
        expect(panel.locator('select')).to_have_value('intervals')
        assert page.evaluate('window.historyCalls') == before
        button(panel, 'Prepare CSV').tap()
        expect(save).to_be_visible()
        old = save.element_handle()
        before = page.evaluate('window.historyCalls')
        summary.tap()
        expect(guide).to_have_js_property('open', False)
        expect(panel.locator('.review .privacy')).to_contain_text('sync to the cloud')
        expect(panel.locator('select')).to_have_value('intervals')
        assert old.evaluate('el => el.isConnected')
        assert page.evaluate('window.historyCalls') == before
        page.evaluate("""event => {
          if (event === 'hidden') {
            Object.defineProperty(document, 'hidden', {configurable:true, value:true});
            document.dispatchEvent(new Event('visibilitychange'));
            delete document.hidden;
            document.dispatchEvent(new Event('visibilitychange'));
          } else {
            window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}));
            window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}));
          }
        }""", event)
        expect(guide).to_have_count(0)
        expect(save).to_have_count(0)
        assert old.evaluate('el => !el.isConnected')
        old.evaluate('el => el.click()')
        expect(choices).to_have_count(2)
        assert not downloads
    action.tap()
    expect(save).to_have_count(0)
    expect(panel.locator('select')).to_have_value('sessions')
    button(panel, 'Prepare CSV').tap()
    expect(save).to_be_enabled()
    expect(panel.locator('.snapshot')).to_contain_text('Measurements 2')
    button(panel, 'Discard').click()
    expect(choices).to_have_count(2)
    assert not downloads
    print('Settings return: selection retained, fresh preparation required, no downloads')


def regressions(page, out, pair, downloads, editor):
    page.set_viewport_size({'width': 375, 'height': 667})
    panel = page.locator('.csv')
    action = button(panel, 'Export selected measurements to CSV')
    prepare = button(panel, 'Prepare CSV')
    save = button(panel, 'Save CSV')
    discard = button(panel, 'Discard')
    expect(action).to_be_focused()
    action.press('Space')
    panel.locator('select').focus()
    page.keyboard.press('Tab')
    summary = panel.locator('.destination-help summary')
    expect(summary).to_be_focused()
    page.keyboard.press('Space')
    expect(panel.locator('.destination-help')).to_have_js_property('open', True)
    expect(summary).to_be_focused()
    page.keyboard.press('Enter')
    expect(panel.locator('.destination-help')).to_have_js_property('open', False)
    expect(summary).to_be_focused()
    page.keyboard.press('Tab')
    expect(prepare).to_be_focused()
    page.keyboard.down('Enter')
    expect(save).to_be_visible()
    page.keyboard.down('Enter')
    page.keyboard.up('Enter')
    expect(panel.locator('[role=status]')).to_have_text('CSV ready')
    expect(panel.locator('.review')).to_be_focused()
    page.keyboard.press('Tab')
    expect(save).to_be_focused()
    assert not downloads
    page.keyboard.press('Tab')
    expect(discard).to_be_focused()
    page.keyboard.press('Space')
    expect(action).to_be_focused()

    # Chromium may anchor the page to the focused control while content grows.
    # Scroll to a different control without moving focus. It should stay in view.
    for expanded in (False, True):
        action.click()
        if expanded:
            summary.tap()
        page.evaluate('delete window.resumeDigest')
        hold_digest(page)
        prepare.click()
        page.wait_for_function('!!window.resumeDigest')
        target = button(page, 'Saved QR results')
        target.evaluate("el => el.scrollIntoView({block:'center'})")
        position = bounds(target)
        page.evaluate('window.resumeDigest()')
        expect(save).to_be_visible()
        assert bounds(target) == position
        expect(panel.locator('.destination-help')).to_have_js_property('open', expanded)
        discard.click()

    # Input focus can move without any scroll while the digest is pending.
    action.click()
    page.evaluate('delete window.resumeDigest')
    hold_digest(page)
    prepare.press('Enter')
    page.wait_for_function('!!window.resumeDigest')
    discard.focus()
    page.evaluate('window.resumeDigest()')
    expect(save).to_be_visible()
    expect(discard).to_be_focused()
    discard.click()

    # Start with Prepare near the bottom. The app should reveal the whole review.
    action.click()
    prepare.evaluate("el => el.scrollIntoView({block:'end'})")
    first = bounds(prepare)
    page.touchscreen.tap(first['left'] + 30, first['top'] + 20)
    expect(save).to_be_visible()
    assert not bounds(panel.locator('.review'))['clipped']
    assert bounds(save)['scrollY'] > first['scrollY']
    page.screenshot(path=out/'bottom-edge.png')
    discard.click()

    action.click()
    prepare.click()
    expect(save).to_be_visible()
    language(page, 'ja')
    expect(panel).to_contain_text('通信復旧後')
    expect(panel).not_to_contain_text('詳細を再読み込み')
    expect(panel.locator('.snapshot')).to_contain_text('対象計測数 2')
    records = panel.locator('.records')
    records.locator(':scope > summary').click()
    expect(records).to_contain_text('保存順や選択順')
    for index, source in enumerate(['測定-QR-20261208', '測定-QR-20261208-24h']):
        item = records.locator('li').nth(index)
        key = 'sid_' + hashlib.sha256(json.dumps(source, ensure_ascii=False).encode()).hexdigest()
        expect(item.locator('strong')).to_have_text(f'計測番号 {index+1}')
        expect(item.locator('summary')).to_contain_text(key[:16])
        item.locator('summary').click()
        expect(item.locator('code')).to_be_visible()
        expect(item.locator('code')).to_have_text(key)
        expect(item).to_contain_text('Asia/Tokyo')
        expect(item).to_contain_text('版 3')
        expect(item).not_to_contain_text(source)
    records.screenshot(path=out/'order.png')
    language(page, 'en')
    with page.expect_download():
        save.press('Space')
    expect(panel).to_contain_text('Download requested')
    expect(action).to_be_enabled()
    action.click()
    expect(save).to_have_count(0)
    discard.click()
    print('Keyboard, focus, movement, language, CSV order and full keys OK', flush=True)

    select_all = fixture_selector(page, editor)
    select_all(['copy'] * 50)
    many = measure(page, out, False, 50)
    for a, b in zip(pair, many, strict=True):
        assert abs(a['save']['top'] - b['save']['top']) <= 2, (a, b)
    assert len(downloads) == 1

    page.set_viewport_size({'width': 390, 'height': 844})
    for label, values in [('single', [10**15]), ('sum', [5*10**14]*2), ('mixed', [None, 0])]:
        select_all(values)
        action.click()
        panel.locator('select').select_option('intervals')
        prepare.click()
        expect(save).to_be_visible()
        if label == 'mixed':
            expect(save).to_be_disabled()
            expect(panel).to_contain_text('Measurements without intervals (1) · Record no. 1')
            expect(panel.locator('.warning')).to_have_count(0)
            panel.screenshot(path=out/'consent.png')
            panel.get_by_role('checkbox').press('Space')
            expect(save).to_be_enabled()
        else:
            expect(panel.locator('.warning')).to_contain_text('16 or more digits')
            language(page, 'ja')
            expect(panel.locator('.warning')).to_contain_text('整数演算')
            panel.screenshot(path=out/f'long-{label}.png')
            language(page, 'en')
        with page.expect_download() as event:
            save.tap()
        data = event.value.path().read_bytes()
        rows = list(csv.DictReader(data.decode('utf-8-sig').splitlines()))
        if label == 'mixed':
            assert len(rows) == 241 and all(r['record_no'] == '2' and r['total_count'] == '0' for r in rows)
        else:
            assert sum(int(r['total_count']) for r in rows) == 10**15
            assert max(int(r['in_count']) for r in rows) == values[0]
        print(label, len(rows), 'interval rows OK')
    assert len(downloads) == 4


def fixture_selector(page, editor):
    action = button(page, 'Export selected measurements to CSV')
    # Only the editor in this isolated context writes fixtures. Clone the saved 4h sample.
    editor.evaluate("""async () => {
      const opened = indexedDB.open('people-flow-counter');
      const db = await new Promise((ok, fail) => {
        opened.onsuccess = () => ok(opened.result);
        opened.onerror = () => fail(opened.error);
      });
      const names = ['qrImports', 'qrImportDetails'];
      const update = fn => new Promise((ok, fail) => {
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
      window.populate = values => update((hs, ds) => {
        hs.clear(); ds.clear();
        values.forEach((value, i) => {
          const sessionId = 'visibility-' + i;
          const entryId = crypto.randomUUID();
          const h = {...header, sessionId, entryId, savedAt: 1000+i};
          let intervals = details.intervals;
          if (value !== 'copy') {
            h.totalIn = value ?? 0;
            h.totalOut = 0;
            intervals = intervals.map((row, n) => ({...row, in:n ? 0 : h.totalIn, out:0}));
            if (value === null) {
              h.intervalCount = 0;
              h.checkpointAt = h.endedAt = h.startedAt;
              intervals = [];
            }
          }
          hs.put(h);
          ds.put({...details, sessionId, entryId, intervals});
        });
      });
    }""")
    history = page.locator('.qr-history')

    def select_all(values, *, first_per_page=False):
        button(history, 'Clear selection').click()
        while button(history, 'Previous page').count():
            button(history, 'Previous page').click()
            expect(action).to_be_visible()
        editor.evaluate('values => window.populate(values)', values)
        button(history, 'Refresh').click()
        choices = history.locator('ul li input')
        for i in range(0, len(values), 20):
            if i:
                button(history, 'Next page').click()
            expect(choices).to_have_count(min(20, len(values)-i))
            for choice in choices.all()[:1] if first_per_page else choices.all():
                choice.check()
        selected = (len(values) + 19) // 20 if first_per_page else len(values)
        expect(history).to_contain_text(f'Selected measurements · {selected} /')

    return select_all


def main(build, out, mode):
    baseline = mode == '--baseline'
    out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw, serve(build) as url:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
        ctx = browser.new_context(locale='en-US', timezone_id='Asia/Tokyo', has_touch=True)
        page = ctx.new_page()
        seed(browser, url, page)
        if not baseline:
            editor = ctx.new_page()
            editor.goto(url + '/licenses/NOTICES.txt')
            page.bring_to_front()
        track_history_access(page)
        ctx.set_offline(True)
        requests, downloads = [], []
        ctx.on('request', lambda req: requests.append(req.url))
        page.on('download', lambda file: downloads.append(file))
        for choice in page.locator('.qr-history li input').all():
            choice.check()
        if mode in ('--initial-review', '--retap'):
            check_retaps(page, out, fixture_selector(page, editor), mode == '--initial-review')
            assert len(downloads) == 3
        elif mode in ('--before-deselect', '--deselect'):
            check_deselects(page, out, fixture_selector(page, editor), language, mode == '--before-deselect')
            assert not downloads
        else:
            pair = measure(page, out, baseline, 2)
            assert not downloads
            if not baseline:
                opened = measure(page, out, False, 2, expanded=True)
                for a, b in zip(pair, opened, strict=True):
                    assert abs(a['save']['top'] - b['save']['top']) <= 2, (a, b)
                    assert a['save']['clipped'] == b['save']['clipped']
                check_settings_return(page, downloads)
                regressions(page, out, pair, downloads, editor)
        assert not requests
        calls = page.evaluate('window.historyCalls')
        assert calls and all(m == 'open' or (m, d) == ('transaction', 'readonly') for m, d in calls)
        print('Chromium', browser.version, 'offline, readonly', len(calls), 'DB calls')
        ctx.close()


if __name__ == '__main__':
    main(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3] if len(sys.argv) > 3 else None)
