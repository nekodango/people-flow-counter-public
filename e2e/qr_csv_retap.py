"""Extra same-position touch checks for qr_csv_visibility.py."""
import csv
import hashlib
import json

from playwright.sync_api import expect

from qr_receive import button


def observe_taps(page):
    # Observe native clicks before Vue handlers, including label activation and download handoff.
    page.evaluate("""() => {
      const root = document.querySelector('.qr-history');
      const role = el => el?.matches('a[download]') ? 'download'
        : el?.matches('input') ? 'checkbox' : el?.matches('label') ? 'label'
        : el?.matches('button') ? el.textContent.trim() : el?.tagName;
      const events = [];
      let readyAt, saveClick;
      new MutationObserver(() => {
        if (!readyAt && root.querySelector('.csv .save')) readyAt = performance.now();
      }).observe(root, {childList: true, subtree: true});
      for (const type of ['pointerdown', 'click', 'change']) {
        document.addEventListener(type, e => {
          const target = role(e.target);
          if (target === 'Save CSV' && type === 'click') saveClick = e;
          const row = {type, target, ms:performance.now(), x:e.clientX, y:e.clientY,
            detail:e.detail, trusted:e.isTrusted};
          if (target === 'download') row.duringSaveClick = !!saveClick?.eventPhase;
          events.push(row);
        }, true);
      }
      window.resetTaps = () => {
        events.length = 0;
        readyAt = saveClick = undefined;
      };
      window.tapState = ([x,y]) => {
        const target = document.elementFromPoint(x,y);
        const control = target?.closest('button,label,input,summary');
        const save = root.querySelector('.csv .save');
        return {ms:performance.now(), readyAt, scrollY, hit:role(target), tag:target?.tagName, closest:role(control),
          rect:control?.getBoundingClientRect().toJSON(), selected:root.querySelectorAll('ul li input:checked').length,
          summary:[...root.querySelectorAll('.selection-summary span')].map(el => el.textContent),
          offPage:[...root.querySelectorAll(':scope > div > button')].map(el => el.textContent.trim().slice(-16)),
          snapshot:root.querySelector('.snapshot strong')?.textContent,
          copy:root.querySelector('.records + p')?.textContent,
          keys:[...root.querySelectorAll('.records code')].map(el => el.textContent),
          ready:!!save, disabled:save?.disabled, checked:root.querySelector('.csv input')?.checked,
          requests:events.filter(e => e.target === 'download').length, events};
      };
    }""")


def retap(page, out, name, size, point, intervals, *, ja=False):
    page.set_viewport_size(dict(zip(('width', 'height'), size)))
    panel = page.locator('.csv')
    button(panel, '選んだ計測をCSVに出力' if ja else 'Export selected measurements to CSV').click()
    if intervals:
        panel.locator('select').select_option('intervals')
    prepare = 'CSVを準備' if ja else 'Prepare CSV'
    button(panel, prepare).evaluate("""(el, y) => {
        const box = el.getBoundingClientRect();
        scrollBy(0, box.top + box.height/2 - y);
        window.resetTaps();
    }""", point[1])
    first = page.evaluate('tapState', point)
    assert first['closest'] == prepare, first
    page.touchscreen.tap(*point)
    page.wait_for_function("!!document.querySelector('.csv .save')")
    ready = page.evaluate('tapState', point)
    page.touchscreen.tap(*point)
    after = page.evaluate('tapState', point)
    result = dict(name=name, size=size, point=point, first=first, ready=ready, after=after)
    (out/f'{name}.json').write_text(json.dumps(result, indent=2))
    page.screenshot(path=out/f'{name}.png')
    assert ready['scrollY'] != first['scrollY']
    assert ready['ready'] and not ready['requests'] and not after['requests']
    clicks = [e for e in after['events'] if e['type'] == 'click']
    downs = [e for e in after['events'] if e['type'] == 'pointerdown']
    assert len(downs) == 2 and len(clicks) >= 2
    for e in downs + clicks[:2]:
        assert e['trusted'] and (e['x'], e['y']) == point
    assert clicks[0]['target'] == prepare
    assert 0 <= downs[1]['ms'] - ready['readyAt'] < 600
    elapsed = clicks[1]['ms'] - ready['readyAt']
    print(name, point, ready['closest'], clicks[1]['target'], round(elapsed, 1), 'ms', flush=True)
    assert 0 <= elapsed < 600, 'late second click'
    return result


def check_retaps(page, out, select_all, initial):
    observe_taps(page)
    panel = page.locator('.csv')
    for name, size, point, target in [
        ('finish', (375, 667), (80, 606), 'Finish batch export'),
        ('save', (375, 480), (80, 350), 'Save CSV'),
        ('label', (390, 600), (80, 412), 'label'),
        ('checkbox', (390, 600), (26, 412), 'checkbox'),
    ]:
        mixed = name in ('label', 'checkbox')
        if name == 'label':
            select_all([None, 0])
        result = retap(page, out, name, size, point, mixed)
        assert result['ready']['selected'] == 2
        if mixed:
            assert result['ready']['disabled'] and result['ready']['checked'] is False
        after = result['after']
        clicks = [e['target'] for e in after['events'] if e['type'] == 'click']
        assert result['ready']['closest'] == clicks[1] == target, 'missed control'
        if name == 'finish':
            if initial:
                assert not after['ready'] and after['selected'] == 0
            else:
                assert after['ready'] and after['selected'] == 2
                button(page, target).press('Enter')
                expect(panel.locator('.save')).to_have_count(0)
            for choice in page.locator('.qr-history ul li input').all():
                expect(choice).not_to_be_checked()
                choice.check()
            continue

        assert after['ready'] and after['selected'] == 2
        if mixed:
            assert after['checked'] == initial and after['disabled'] != initial
            assert clicks[2:] == (['checkbox'] if initial and name == 'label' else [])
            if initial:
                # Undo the unintended change before testing deliberate consent.
                panel.get_by_role('checkbox').press('Space')

        # A new gesture at exactly the same point after the guard expires is intentional.
        page.wait_for_function('ms => performance.now() > ms + 650', arg=after['readyAt'])
        if mixed:
            expect(button(panel, 'Save CSV')).to_be_disabled()
            page.touchscreen.tap(*point)
            expect(panel.get_by_role('checkbox')).to_be_checked()
            expect(button(panel, 'Save CSV')).to_be_enabled()
        with page.expect_download() as event:
            if mixed:
                button(panel, 'Save CSV').tap()
            else:
                page.touchscreen.tap(*point)
        final = page.evaluate('tapState', point)
        (out/f'{name}-explicit.json').write_text(json.dumps(final, indent=2))
        assert final['requests'] == 1 and not final['ready'] and final['selected'] == 2
        assert next(e for e in final['events'] if e['target'] == 'download')['duringSaveClick']
        data = event.value.path().read_bytes()
        (out/f'{name}.csv').write_bytes(data)
        rows = list(csv.DictReader(data.decode('utf-8-sig').splitlines()))
        if mixed:
            assert len(rows) == 241
            assert all(r['record_no'] == '2' and r['in_count'] == r['out_count'] == r['total_count'] == '0'
                       for r in rows)
        else:
            assert len(rows) == 2
        print(name, 'explicit: one synchronous download request, rows', len(rows), flush=True)


def check_selection(state, keys, visible, ready):
    # The checked boxes cover only the current page. Verify both summary counts,
    # each off-page action and the prepared identities independently.
    other = len(keys) - visible
    assert state['selected'] == visible and state['requests'] == 0
    assert state['summary'][0].endswith(f' · {len(keys)} / 50')
    assert state['summary'][2].endswith(f' · {other}')
    assert state['offPage'] == [key[:16] for key in keys[:other]]
    assert state['ready'] == ready
    if ready:
        assert state['snapshot'].endswith(f' {len(keys)}') and not state['disabled']
        assert state['keys'] == sorted(keys) and state['copy']
    else:
        assert not state['keys'] and not state.get('snapshot') and not state.get('copy')


def check_deselects(page, out, select_all, language, before):
    observe_taps(page)
    panel = page.locator('.csv')
    for ja, size, point, visible in [(False, (375, 667), (80, 640), 1),
                                     (True, (1024, 768), (112, 650), 10)]:
        # fixture_selector orders the cloned measurements by descending savedAt.
        indices = range(49, -1, -1) if ja else [20, 0]
        keys = ['sid_' + hashlib.sha256(json.dumps(f'visibility-{i}').encode()).hexdigest()
                for i in indices]
        for action in (['retap'] if before else ['retap', 'keyboard']):
            language(page, 'en')
            select_all(['copy'] * (50 if ja else 21), first_per_page=not ja)
            if ja:
                language(page, 'ja')
            name = f'deselect-{len(keys)}-{action}'
            result = retap(page, out, name, size, point, intervals=ja, ja=ja)
            ready, after = result['ready'], result['after']
            check_selection(result['first'], keys, visible, False)
            check_selection(ready, keys, visible, True)
            clicks = [e for e in after['events'] if e['type'] == 'click']
            target = clicks[1]['target']
            assert target == ready['closest'] == ready['hit']
            assert target.startswith('選択を解除 ·' if ja else 'Deselect ·')
            short = target[-16:]
            assert short in ready['offPage']
            remaining = [key for key in keys if key[:16] != short]
            assert len(remaining) == len(keys) - 1
            if before:
                check_selection(after, remaining, visible, False)
                print(name, 'reproduced: lost', short, 'and the prepared copy', flush=True)
                continue
            check_selection(after, keys, visible, True)
            assert after['copy'] == ready['copy']
            if action == 'retap':
                page.wait_for_function('ms => performance.now() >= ms + 650', arg=ready['readyAt'])
                page.touchscreen.tap(*point)
            else:
                page.get_by_role('button', name=short).press('Enter')
            removed = page.evaluate('tapState', point)
            check_selection(removed, remaining, visible, False)
            event = removed['events'][-1]
            assert event['trusted'] and event['type'] == 'click' and event['target'] == target
            if action == 'retap':
                assert event['ms'] - ready['readyAt'] >= 650 and (event['x'], event['y']) == point
            else:
                assert event['detail'] == 0
            button(panel, '選んだ計測をCSVに出力' if ja else 'Export selected measurements to CSV').click()
            expect(panel.locator('.save')).to_have_count(0)
            if ja:
                panel.locator('select').select_option('intervals')
            page.evaluate('window.resetTaps()')
            button(panel, 'CSVを準備' if ja else 'Prepare CSV').click()
            expect(panel.locator('.save')).to_be_visible()
            renewed = page.evaluate('tapState', point)
            check_selection(renewed, remaining, visible, True)
            assert renewed['copy'] != ready['copy']
            (out/f'{name}-explicit.json').write_text(json.dumps(dict(removed=removed, renewed=renewed), indent=2))
            print(name, 'retained', len(keys), 'then removed only', short, 'and prepared', len(remaining), flush=True)
