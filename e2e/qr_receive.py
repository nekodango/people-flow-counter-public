"""From the repository root, with npm dependencies, Python Playwright and Chromium installed:

    npm run build-only -- --outDir /tmp/pfc-production
    VITE_MEASUREMENT_AUTOSAVE=true npm run build-only -- --mode autosave-test --outDir /tmp/pfc-test
    python3 e2e/qr_receive.py /tmp/pfc-production /tmp/pfc-test

To check the full build matrix, append the production/flag-on and autosave-test/flag-off
output directories to the Python command. Use fresh output directories. Tested with Playwright 1.62.0 and Chromium 156.
"""
import json
import shutil
import sys
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


@contextmanager
def serve(directory):
    handler = partial(SimpleHTTPRequestHandler, directory=directory)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            thread.join()


def check_bundle(directory, enabled):
    packages = json.loads((directory / "licenses/bundled-packages.json").read_text())
    names = {p["name"] for p in packages}
    assert ("jsqr" in names) == enabled
    assert ("qrcode-generator" in names) == enabled
    scripts = [f.read_text() for f in (directory / "assets").glob("*.js")]
    for marker in (
        "Export selected measurements to CSV", "選んだ計測をCSVに出力",
        "How to check where files are saved", "保存先の確認方法",
        "Prepare CSV", "interval_no,local_date,local_hour", "この計測をCSVに出力", "Export this measurement to CSV",
        "Device storage is unavailable.", "Saved QR results", "QR storage requires v2",
        "Run QR scan diagnostics", "QR diagnostic frame unavailable", "High-resolution test mode",
        "Synthetic data for device testing", "Measurement duration", "測定-QR-20261208",
    ):
        assert any(marker in script for script in scripts) == enabled, marker
    assert bool(list((directory / "assets").glob("*QrReceive*.js"))) == enabled


def button(page, label):
    return page.get_by_role("button", name=label, exact=True)


def track_history_access(page):
    # After app startup, catch even attempted reads/writes against the actual browser IDB.
    # Wait for the existing autosave startup recovery to release its history lock.
    expect(page.locator(".qr-tools")).to_be_visible()
    page.evaluate("navigator.locks.request('people-flow-counter:measurement-history', () => {})")
    page.evaluate("""() => {
      window.historyCalls = [];
      for (const [proto, method] of [[IDBFactory.prototype, 'open'],
          [IDBFactory.prototype, 'deleteDatabase'], [IDBDatabase.prototype, 'transaction'],
          [IDBDatabase.prototype, 'createObjectStore'], [IDBObjectStore.prototype, 'add'],
          [IDBObjectStore.prototype, 'put'], [IDBObjectStore.prototype, 'delete']]) {
        const original = proto[method];
        proto[method] = function(...args) {
          const detail = method === 'transaction' ? (args[1] || 'readonly')
            : method === 'createObjectStore' ? args[0]
            : this instanceof IDBObjectStore ? this.name : args[1];
          window.historyCalls.push([method, detail]);
          return original.apply(this, args);
        };
      }
    }""")


def sample_images(page, count):
    button(page, "Show results as QR codes").click()
    dialog = page.get_by_role("dialog")
    expect(dialog).to_contain_text("Synthetic data")
    expect(dialog.get_by_text(f"Total QR codes: {count}", exact=True)).to_be_visible()
    images = []
    for index in range(count):
        if index:
            button(dialog, "Next").click()
        images.append(dialog.locator("canvas").evaluate("(canvas) => canvas.toDataURL()"))
    if count > 1:
        button(dialog, "Previous").click()
        expect(dialog).to_contain_text(f"{count - 1} / {count}")
    button(dialog, "Close").click()
    assert page.evaluate("window.historyCalls") == [], page.evaluate("window.historyCalls")
    return images


LOCAL_SESSION = {
    "schemaVersion": 1, "sessionId": "v1-fixture", "revision": 3, "sourceKind": "camera",
    "timeZone": "UTC", "startedAt": 0, "endedAt": 60000, "checkpointAt": 60000,
    "status": "completed", "endReason": "user-finish", "totalIn": 2, "totalOut": 1,
    "lastSavedAt": 60001,
}
LOCAL_MINUTE = {
    "sessionId": "v1-fixture", "minuteStart": 0, "in": 2, "out": 1,
    "measuredMs": 60000, "observedMs": 35000,
}


def setup_camera(page):
    page.add_init_script("""
      window.cameraRequests = 0;
      window.captureConstraints = [];
      window.cameraDenied = true;
      navigator.mediaDevices.getUserMedia = async constraints => {
        window.cameraRequests++;
        if (window.holdCamera) {
          return new Promise((_, reject) => {
            window.releaseRequest = () => reject(new DOMException('denied', 'NotAllowedError'));
          });
        }
        if (window.cameraDenied) throw new DOMException('denied', 'NotAllowedError');
        if (constraints.audio || constraints.video.facingMode.ideal !== 'environment')
          throw new Error('unexpected constraints');
        window.captureConstraints.push(constraints);
        if (window.rejectResolution && constraints.video.width)
          throw new DOMException('size unavailable', 'OverconstrainedError');
        if (window.track?.readyState === 'live') throw new Error('overlapping streams');
        const canvas = document.createElement('canvas');
        canvas.width = window.denseFrame ? 1920 : 630;
        canvas.height = window.denseFrame ? 1080 : 630;
        const context = canvas.getContext('2d');
        context.imageSmoothingEnabled = false;
        context.fillStyle = 'white';
        context.fillRect(0, 0, canvas.width, canvas.height);
        let symbol;
        function draw() {
          context.fillRect(0, 0, canvas.width, canvas.height);
          if (symbol) {
            const size = (window.denseFrame ? 2 : Math.floor(600 / symbol.width)) * symbol.width;
            const x = Math.floor((canvas.width - size) / 2);
            const y = Math.floor((canvas.height - size) / 2);
            context.drawImage(symbol, x, y, size, size);
          }
        }
        window.showFrame = async url => {
          const image = new Image();
          image.src = url;
          await image.decode();
          symbol = image;
          draw();
        };
        const stream = canvas.captureStream(10);
        window.track = stream.getVideoTracks()[0];
        const track = window.track;
        const timer = setInterval(() => {
          if (track.readyState === 'ended') clearInterval(timer);
          else draw();
        }, 100);
        return stream;
      };
    """)


def receive(ctx, url, images):
    page = ctx.new_page()
    setup_camera(page)
    page.goto(url)
    # A real v1 database and a non-cooperating old tab in this temporary profile.
    old = ctx.new_page()
    old.goto(url)
    old.evaluate("""([session, minute]) => new Promise((resolve, reject) => {
      const r = indexedDB.open('people-flow-counter', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('sessions',{keyPath:'sessionId'}).createIndex('startedAt','startedAt');
        r.result.createObjectStore('minutes',{keyPath:['sessionId','minuteStart']});
      };
      r.onsuccess = () => {
        window.oldConnection = r.result;
        const tx = r.result.transaction(['sessions','minutes'],'readwrite');
        tx.objectStore('sessions').add(session);
        tx.objectStore('minutes').add(minute);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      };
      r.onerror = () => reject(r.error);
    })""", [LOCAL_SESSION, LOCAL_MINUTE])
    track_history_access(page)
    button(page, "QRコードを読み取る").click()
    start = button(page, "カメラで読取開始")
    mode = page.get_by_role("combobox", name="カメラ取得モード")
    expect(mode).to_have_value("normal")
    expect(start).to_be_visible()
    assert page.evaluate("window.cameraRequests") == 0
    page.evaluate("window.holdCamera = true")
    button(page, "Camera開始").click()
    expect(start).to_be_disabled()
    expect(mode).to_be_disabled()
    page.evaluate("window.releaseRequest(); window.holdCamera = false")
    expect(start).to_be_enabled()
    start.click()
    expect(page.locator(".reader").get_by_role("alert")).to_contain_text("許可")
    page.evaluate("window.cameraDenied = false")
    start.click()
    page.wait_for_function("window.track?.readyState === 'live'")
    expect(mode).to_be_disabled()
    expect(button(page, "Camera開始")).to_be_disabled()
    expect(button(page, "計測を開始")).to_be_disabled()
    page.evaluate("track.dispatchEvent(new Event('ended'))")
    expect(page.locator(".reader").get_by_role("alert")).to_contain_text("映像を取得できません")
    assert page.evaluate("track.readyState") == "ended"
    normal = {"audio": False, "video": {"facingMode": {"ideal": "environment"}}}
    high = {
        "audio": False,
        "video": {**normal["video"], "width": {"ideal": 1280}, "height": {"ideal": 720}},
    }
    assert page.evaluate("window.captureConstraints") == [normal]
    mode.select_option("high-resolution")
    page.evaluate("window.rejectResolution = true")
    start.click()
    page.wait_for_function("track.readyState === 'live'")
    expect(page.locator(".reader")).to_contain_text("通常モードの取得条件に切り替えました")
    assert page.evaluate("window.captureConstraints.slice(-2)") == [high, normal]
    button(page, "読取を中断").click()
    assert page.evaluate("track.readyState") == "ended"
    # A browser can also accept ideal constraints and return its smaller native stream.
    page.evaluate("window.rejectResolution = false")
    start.click()
    page.wait_for_function("track.readyState === 'live'")
    assert page.evaluate("window.captureConstraints") == [normal, high, normal, high]
    expect(page.get_by_text("通常モードの取得条件に切り替えました", exact=False)).to_have_count(0)
    ctx.set_offline(True)
    requests = []
    page.on("request", lambda req: requests.append(req.url) if req.url.startswith("http") else None)
    page.evaluate("image => window.showFrame(image)", images[2])
    expect(page.get_by_text("受信済み 1 / 3 枚")).to_be_visible()
    report = page.get_by_role("region", name="QR読取診断の結果")
    expect(report).to_have_count(0)
    button(page, "QR読取診断").click()
    expect(report.get_by_role("listitem")).to_have_count(3)
    for row in report.get_by_role("listitem").all():
        expect(row).to_contain_text("630 × 630")
        expect(row).to_contain_text("PFC1 · 適合")
    expect(report.get_by_text("元映像が小さいため拡大なし", exact=False)).to_have_count(2)
    expect(report.get_by_text("同一サイズの結果・時間を再利用", exact=False)).to_have_count(2)
    page.get_by_text("未受信の番号").click()
    expect(page.get_by_text("1, 2", exact=True)).to_be_visible()
    # Hide the page in the same task as the click, before the first diagnostic decode.
    button(page, "QR読取診断").evaluate("""button => {
      button.click();
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    }""")
    expect(report).to_have_count(0)
    expect(button(page, "QR読取診断")).to_have_count(0)
    assert page.evaluate("track.readyState") == "ended"
    mode.select_option("normal")
    start.click()
    page.wait_for_function("track.readyState === 'live'")
    page.evaluate("image => window.showFrame(image)", images[0])
    expect(page.get_by_text("受信済み 2 / 3 枚")).to_be_visible()
    button(page, "読取を中断").click()
    assert page.evaluate("track.readyState") == "ended"
    start.click()
    page.wait_for_function("track.readyState === 'live'")
    assert page.evaluate("window.historyCalls") == []
    page.evaluate("image => window.showFrame(image)", images[1])
    expect(page.get_by_text("読取・復元完了")).to_be_visible()
    expect(page.locator(".reader")).to_contain_text("Asia/Tokyo")
    expect(page.locator(".reader tbody tr")).to_have_count(60)
    first_label = page.locator(".reader tbody th").first.inner_text()
    page.locator(".reader button").last.click()
    assert page.locator(".reader tbody th").first.inner_text() != first_label
    assert page.evaluate("track.readyState") == "ended"
    page.locator("select").filter(has=page.locator('option[value="en"]')).select_option("en")
    expect(page.get_by_text("Scan and restore complete")).to_be_visible()
    expect(page.locator(".reader")).to_contain_text("Received 3 of 3 QR codes")
    assert all(call in (["open", None], ["transaction", "readonly"])
               for call in page.evaluate("historyCalls"))
    button(page, "Save result").click()
    expect(page.locator(".qr-save")).to_contain_text("v1-only")
    assert not page.evaluate("historyCalls.some(c => c[1] === 2 || c[1] === 'readwrite')")
    button(page, "Confirm and save").click()
    expect(page.locator(".qr-save")).to_contain_text("close old tabs")
    old.close()
    button(page, "Save result").click()
    button(page, "Confirm and save").click()
    expect(page.locator(".qr-save")).to_contain_text("Result saved.")
    assert page.evaluate("historyCalls.some(c => c[1] === 2) && historyCalls.some(c => c[1] === 'readwrite')")
    calls = page.evaluate("historyCalls")
    for store in ("qrImports", "qrImportDetails"):
        assert calls.count(["createObjectStore", store]) == 1
        assert calls.count(["add", store]) == 1
    button(page, "View saved details").click()
    history = page.locator(".qr-history")
    expect(history.locator("tbody tr")).to_have_count(60)
    for _ in range(4):
        button(history, "Next page").click()
    expect(history.locator("tbody tr")).to_have_count(1)
    expect(history).to_contain_text("4373")
    button(page, "Saved QR results").click()
    button(page, "Start over").click()
    receive_duplicate_and_delete(page, images)
    # Re-register explicitly for the later reload and browser restart checks.
    button(page, "Save result").click()
    expect(page.locator(".qr-save")).to_contain_text("Result saved.")
    button(page, "Start over").click()
    expect(page.locator(".reader")).to_contain_text("Received 0")
    button(page, "Start camera scanner").click()
    page.wait_for_function("track.readyState === 'live'")
    page.evaluate("image => window.showFrame(image)", images[1])
    expect(page.locator(".reader")).to_contain_text("Received 1 of 3 QR codes")
    button(page, "Close scanner").click()
    assert page.evaluate("track.readyState") == "ended"
    page.evaluate("historyCalls.length = 0")
    button(page, "Scan QR codes").click()
    expect(page.locator(".reader")).to_contain_text("Received 0")
    page.evaluate("window.denseFrame = true")
    mode = page.get_by_role("combobox", name="Camera capture mode")
    expect(mode).to_have_value("normal")
    mode.select_option("high-resolution")
    button(page, "Start camera scanner").click()
    page.wait_for_function("track.readyState === 'live'")
    expect(mode).to_be_disabled()
    assert page.evaluate("window.captureConstraints.at(-1)") == high
    page.evaluate("image => window.showFrame(image)", images[0])
    # The first full-size transfer frame has only two source pixels per module.
    # Wait for the new image to be presented by the video element.
    page.locator(".reader video").evaluate("""v => new Promise(resolve =>
        v.requestVideoFrameCallback(() => v.requestVideoFrameCallback(resolve)))""")
    button(page, "Run QR scan diagnostics").click()
    report = page.get_by_role("region", name="QR scan diagnostics results")
    rows = report.get_by_role("listitem")
    expect(rows).to_have_count(3)
    expect(report.locator("dd").nth(1)).to_contain_text("1920 × 1080")
    expect(report.locator("dd").nth(2)).to_contain_text("1920 × 1080")
    expect(rows.nth(0)).to_contain_text("800 × 450")
    expect(rows.nth(0)).to_contain_text("jsQR · No QR decoded")
    expect(rows.nth(1)).to_contain_text("1280 × 720")
    expect(rows.nth(2)).to_contain_text("1920 × 1080")
    expect(rows.nth(2)).to_contain_text("PFC1 · Valid")
    expect(page.locator(".reader")).to_contain_text("Received 0")
    button(page, "Pause scanning").click()
    assert page.evaluate("track.readyState") == "ended"
    expect(report).to_be_visible()
    mode.select_option("normal")
    button(page, "Start camera scanner").click()
    page.wait_for_function("track.readyState === 'live'")
    expect(report).to_have_count(0)
    button(page, "Close scanner").click()
    assert page.evaluate("track.readyState") == "ended"
    assert page.evaluate("window.historyCalls") == []
    assert requests == [], requests
    ctx.set_offline(False)
    page.reload()
    verify_saved(page)
    ctx.close()


def receive_duplicate_and_delete(page, images):
    scan_images(page, images)
    button(page, "Save result").click()
    expect(page.locator(".qr-save")).to_contain_text("same result is already saved")
    button(page, "View saved details").click()
    history = page.locator(".qr-history")
    button(history, "Delete QR result").click()
    dialog = history.get_by_role("dialog")
    expect(button(dialog, "Cancel")).to_be_focused()
    button(dialog, "Cancel").click()
    button(history, "Delete QR result").click()
    button(dialog, "Delete").click()
    expect(history).to_contain_text("No QR results have been saved.")


def scan_images(page, images):
    button(page, "Start camera scanner").click()
    page.wait_for_function("window.track?.readyState === 'live'")
    for idx, image in enumerate(images):
        page.evaluate("image => window.showFrame(image)", image)
        expect(page.locator(".reader")).to_contain_text(f"Received {idx + 1} of {len(images)} QR")
    expect(page.get_by_text("Scan and restore complete")).to_be_visible()


def check_fixture_selections(browser, sender, url):
    sender.goto(url)
    track_history_access(sender)
    sender.get_by_text("Synthetic data for device testing", exact=True).click()
    duration = sender.get_by_label("Measurement duration")
    interval = sender.get_by_label("Aggregation interval")
    expect(duration).to_have_value("4")
    expect(interval).to_have_value("1")
    default_images = sample_images(sender, 3)

    page = browser.new_page(locale="en-US")
    setup_camera(page)
    page.goto(url)
    button(page, "Scan QR codes").click()
    page.evaluate("window.cameraDenied = false")
    for hours, total, counts in [
        (1, 1181, [1, 1, 1, 1]), (4, 4373, [3, 1, 1, 1]),
        (8, 8827, [5, 2, 1, 1]), (24, 25890, [14, 4, 2, 1]),
    ]:
        duration.select_option(str(hours))
        for minutes, count in zip((1, 5, 15, 60), counts, strict=True):
            interval.select_option(str(minutes))
            images = sample_images(sender, count)
            scan_images(page, images)
            reader = page.locator(".reader")
            expect(reader.get_by_text(str(total), exact=True)).to_be_visible()
            unit = "minute" if minutes == 1 else "minutes"
            expect(reader).to_contain_text(f"Aggregation interval · {minutes} {unit}")
            button(page, "Save result").click()
            if (hours, minutes) == (1, 1):
                button(page, "Confirm and save").click()
            if minutes == 1:
                expect(page.locator(".qr-save")).to_contain_text("Result saved.")
            else:
                expect(page.locator(".qr-save")).to_contain_text("saved at another interval")
            button(page, "Start over").click()

    page.reload()
    button(page, "Saved QR results").click()
    history = page.locator(".qr-history")
    entries = history.get_by_role("listitem")
    expect(entries).to_have_count(4)
    button(entries.filter(has_text="25890"), "Measurement details").click()
    expect(history).to_contain_text("1 / 25")
    button(page, "Scan QR codes").click()
    page.evaluate("window.cameraDenied = false")
    interval.select_option("1")
    scan_images(page, sample_images(sender, 14))
    button(page, "Save result").click()
    expect(page.locator(".qr-save")).to_contain_text("same result is already saved")
    button(history, "Delete QR result").click()
    button(history.get_by_role("dialog"), "Delete").click()
    expect(entries).to_have_count(3)
    expect(entries.filter(has_text="25890")).to_have_count(0)
    page.close()
    return default_images


def verify_original(page):
    original = page.evaluate("""() => new Promise((resolve, reject) => {
      const r = indexedDB.open('people-flow-counter');
      r.onerror = () => reject(r.error);
      r.onsuccess = () => {
        const db = r.result;
        const tx = db.transaction(['sessions','minutes']);
        const sessions = tx.objectStore('sessions').getAll();
        const minutes = tx.objectStore('minutes').getAll();
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => {
          db.close();
          resolve([sessions.result,minutes.result]);
        };
      };
    })""")
    assert original == [[LOCAL_SESSION], [LOCAL_MINUTE]]


def verify_saved(page):
    verify_original(page)
    page.locator("select").filter(has=page.locator('option[value="en"]')).select_option("en")
    button(page, "Saved QR results").click()
    history = page.locator(".qr-history")
    expect(history.locator("li")).to_have_count(1)
    button(history, "Measurement details").click()
    expect(history).to_contain_text("4373")
    expect(history.locator("tbody tr")).to_have_count(60)


def main():
    production, staging, *disabled = map(Path, sys.argv[1:])
    check_bundle(production, False)
    check_bundle(staging, True)
    with sync_playwright() as pw, serve(production) as prod, serve(staging) as stage:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
        sender = browser.new_page(locale="en-US")
        sender.goto(prod)
        expect(sender.get_by_role("main")).to_be_visible()
        expect(button(sender, "Scan QR codes")).to_have_count(0)
        expect(sender.get_by_role("combobox", name="Camera capture mode")).to_have_count(0)
        expect(sender.get_by_text("Synthetic data for device testing")).to_have_count(0)
        for directory in disabled:
            check_bundle(directory, False)
        for directory in [production, *disabled]:
            with serve(directory) as url:
                probe = browser.new_page(locale="en-US")
                probe.add_init_script("""window.opens = 0;
                  const open = IDBFactory.prototype.open;
                  IDBFactory.prototype.open = function(...args) {
                    window.opens++; return open.apply(this,args);
                  };""")
                probe.goto(url)
                expect(probe.get_by_role("main")).to_be_visible()
                expect(button(probe, "Saved QR results")).to_have_count(0)
                expect(probe.get_by_text("Synthetic data for device testing")).to_have_count(0)
                expect(probe.get_by_label("Measurement duration")).to_have_count(0)
                assert probe.evaluate("window.opens") == 0
                probe.close()
        images = check_fixture_selections(browser, sender, stage)
        with TemporaryDirectory() as profile:
            options = dict(executable_path=shutil.which("chromium"), locale="ja-JP")
            receive(pw.chromium.launch_persistent_context(profile, **options), stage, images)
            reopened = pw.chromium.launch_persistent_context(profile, **options)
            page = reopened.new_page()
            setup_camera(page)
            page.goto(stage)
            verify_saved(page)
            button(page, "Saved QR results").click()
            button(page, "Scan QR codes").click()
            page.evaluate("window.cameraDenied = false")
            receive_duplicate_and_delete(page, images)
            verify_original(page)
            reopened.close()
        print(f"Chromium {browser.version}: 16 fixture transfers, production isolation and offline QR round-trip passed")
        browser.close()


if __name__ == "__main__":
    main()
