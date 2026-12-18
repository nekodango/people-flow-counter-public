"""Run with Playwright and Chromium. For the full offline suite use
python3 e2e/camera_layout.py dist --model-dir PATH
where PATH contains the MoveNet MultiPose Lightning model.json and three weight shards.
"""

import argparse
import shutil
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


START = ".camera-start-button"
SIZES = [(768, 720), (641, 601), (641, 600), (640, 320), (320, 640),
         (375, 667), (390, 844), (720, 768), (959, 720), (960, 720), (1280, 800)]


def resize(page, width, height, font):
    page.set_viewport_size({"width": width, "height": height})
    page.evaluate("n => document.documentElement.style.fontSize = n + 'px'", font)


def check_box(page, selector, margin=0):
    # Document width alone misses overflow clipped by the video stage.
    errors = page.locator(selector).evaluate("""(el, margin) => {
      const b = el.getBoundingClientRect();
      const range = new Range();
      range.selectNodeContents(el);
      const failures = [];
      const inside = (a, box, pad = 0) =>
        a.left >= box.left + pad - .5 && a.right <= box.right - pad + .5 &&
        a.top >= box.top + pad - .5 && a.bottom <= box.bottom - pad + .5;
      if (!b.width || !b.height || b.left < margin || b.right > innerWidth - margin)
        failures.push('outside viewport width');
      if (!inside(range.getBoundingClientRect(), b)) failures.push('text outside control');
      for (let p = el.parentElement; p; p = p.parentElement) {
        const css = getComputedStyle(p);
        if ((css.overflowX !== 'visible' || css.overflowY !== 'visible') &&
            !inside(b, p.getBoundingClientRect(), margin)) failures.push(p.className);
      }
      return failures;
    }""", margin)
    assert not errors, (page.viewport_size, selector, errors)


def check_empty(page):
    check_box(page, ".camera-empty-state p")
    check_box(page, START, 5)
    # Scroll the page only. Focusing the button can scroll a clipped ancestor.
    point = page.locator(START).evaluate("""el => {
      scrollBy(0, el.getBoundingClientRect().top + el.offsetHeight / 2 - innerHeight / 2);
      const b = el.getBoundingClientRect();
      const x = b.left + b.width / 2, y = b.top + b.height / 2;
      return b.height >= 44 && document.elementFromPoint(x, y) === el ? [x, y] : null;
    }""")
    assert point, page.viewport_size
    return point


def mock_camera(page, *, deny_first=True, width=480):
    page.add_init_script(f"window.denyFirst = {str(deny_first).lower()}; window.sourceWidth = {width};")
    page.add_init_script("""
      window.requests = 0;
      navigator.mediaDevices.enumerateDevices = async () => [];
      navigator.mediaDevices.getUserMedia = async () => {
        if (++window.requests === 1 && window.denyFirst) throw new DOMException('Denied', 'NotAllowedError');
        const canvas = document.createElement('canvas');
        canvas.width = window.sourceWidth;
        canvas.height = 360;
        const stream = canvas.captureStream(10);
        window.track = stream.getVideoTracks()[0];
        canvas.getContext('2d').fillRect(0, 0, canvas.width, canvas.height);
        return stream;
      };
    """)


def exercise(page):
    resize(page, 768, 720, 32)
    page.touchscreen.tap(*check_empty(page))
    expect(page.locator(".camera-column .error-message")).to_be_visible()
    assert page.evaluate("window.requests") == 1
    check_empty(page)
    page.locator(".locale-selector select").focus()
    page.keyboard.press("Tab")
    expect(page.locator(START)).to_be_focused()
    assert page.locator(START).evaluate("""el => {
      const b = el.getBoundingClientRect();
      return el.matches(':focus-visible') && b.top >= 5 && b.bottom <= innerHeight - 5;
    }""")
    page.keyboard.press("Enter")
    page.wait_for_function("document.querySelector('.camera-video').videoWidth === 480")
    for lang in ("en", "ja"):
        page.locator(".locale-selector select").select_option(lang)
        for width, height in SIZES:
            for font in (16, 24, 32):
                resize(page, width, height, font)
                for control in (".camera-settings-toggle", ".detection-overlay-toggle",
                                ".camera-stop-button", ".facing-controls button:first-child",
                                ".facing-controls button:last-child"):
                    check_box(page, control)
                assert page.locator(".camera-stage").evaluate("""(stage, font) => {
                  const source = stage.querySelector('video');
                  const video = source.getBoundingClientRect();
                  const overlay = stage.querySelector('.line-interaction-surface').getBoundingClientRect();
                  const grid = stage.closest('.workspace-grid').getBoundingClientRect();
                  const stop = document.querySelector('.camera-stop-button').getBoundingClientRect();
                  const facing = document.querySelector('.facing-controls').getBoundingClientRect();
                  if (stop.left < facing.right && stop.top < facing.bottom) return false;
                  if (innerWidth === 768 && font === 16 && video.width >= grid.width) return false;
                  if ([641, 768].includes(innerWidth) && font === 32 && video.width < grid.width - 1)
                    return false;
                  return video.width > 0 && video.height > 0 && getComputedStyle(source).objectFit === 'contain' &&
                    ['left', 'top', 'right', 'bottom'].every(k => Math.abs(video[k] - overlay[k]) < 1);
                }""", font), (lang, width, height, font)
    assert page.evaluate("window.requests") == 2
    page.locator(".camera-stop-button").tap()
    page.wait_for_function("window.track.readyState === 'ended'")
    for lang in ("ja", "en"):
        page.locator(".locale-selector select").select_option(lang)
        for width, height in SIZES:
            for font in (16, 24, 32):
                resize(page, width, height, font)
                check_empty(page)
    resize(page, 641, 601, 32)
    page.touchscreen.tap(*check_empty(page))
    expect(page.locator(".camera-stop-button")).to_be_visible()
    assert page.evaluate("window.requests") == 3
    page.locator(".camera-stop-button").tap()
    page.wait_for_function("window.track.readyState === 'ended'")


def next_paint(page):
    page.evaluate("""() => new Promise(done =>
      requestAnimationFrame(() => requestAnimationFrame(() => done(true))))""")


def stop_during_model_failure(browser, url, lang, width, height, font):
    # Hold the first model request locally. Do not fetch model data or use a real camera.
    page = browser.new_page(locale="en-US", has_touch=True, service_workers="block")
    pending = []

    def intercept(route):
        if route.request.url.startswith(url):
            route.continue_()
        elif not pending and "model.json" in route.request.url:
            pending.append(route)
        else:
            route.abort()

    page.route("**/*", intercept)
    mock_camera(page, deny_first=False, width=640)
    page.goto(url)
    resize(page, width, height, font)
    page.locator(".locale-selector select").select_option(lang)
    page.evaluate("""() => {
      window.stops = 0;
      window.clicks = [];
      document.addEventListener("click", e => {
        clicks.push(e.target.closest("button")?.className || e.target.tagName);
      }, true);
      navigator.mediaDevices.enumerateDevices = async () =>
        [{kind: "videoinput", deviceId: "test", label: "Test source"}];
    }""")
    with page.expect_request("**/model.json*"):
        page.touchscreen.tap(*check_empty(page))
    stop = page.locator(".camera-stop-button")
    expect(stop).to_be_enabled()
    page.wait_for_function("document.querySelector('video').videoWidth === 640")
    assert len(pending) == 1
    # Keep the settings and stop buttons visible together, without relying on scroll anchoring.
    stop.evaluate("""el => {
      const settings = document.querySelector('.camera-settings-toggle').getBoundingClientRect();
      const dy = settings.top + settings.height / 2 - innerHeight / 2 + 110;
      scrollBy(0, Math.max(dy, el.getBoundingClientRect().bottom - innerHeight + 26));
      window.original = track;
      const end = original.stop.bind(original);
      original.stop = () => { stops++; end(); };
      clicks.length = 0;
    }""")
    next_paint(page)
    targets = page.locator(
        ".camera-controls button, .camera-controls input, .camera-controls select, "
        ".measurement-session-button, .line-setting-button, .reverse-direction-button, "
        ".debug-details > summary"
    )
    positions = """els => els.map(el => {
      const b = el.getBoundingClientRect();
      return [b.left, b.top, b.width, b.height];
    })"""
    before = targets.evaluate_all(positions)
    x, y = stop.evaluate("""el => {
      const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
      if (document.elementFromPoint(x, y) !== el) throw Error('Stop is not reachable');
      return [x, y];
    }""")
    cdp = page.context.new_cdp_session(page)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
    pending[0].abort()
    alert = page.locator('.error-message[role="alert"]')
    expect(alert).to_contain_text("モデル" if lang == "ja" else "model")
    next_paint(page)
    after = targets.evaluate_all(positions)
    result = stop.evaluate("""(el, [x, y]) => {
      const b = el.getBoundingClientRect();
      return [document.elementFromPoint(x, y) === el,
              Math.abs(b.left + b.width / 2 - x) < .5, Math.abs(b.top + b.height / 2 - y) < .5,
              original.readyState === "live", stops === 0];
    }""", [x, y])
    # Release at the original coordinates even on failure. A locator tap would retarget.
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    next_paint(page)
    actual = page.evaluate("""[clicks, requests, stops, original.readyState,
                               !!document.querySelector("select:open")]""")
    assert actual == [["camera-stop-button"], 1, 1, "ended", False], (lang, width, actual)
    assert all(result), (lang, width, result)
    assert before == after, (lang, width, before, after)
    expect(page.locator(START)).to_be_enabled()
    expect(page.locator(".camera-status")).to_contain_text("停止" if lang == "ja" else "stopped")
    page.wait_for_function("!document.querySelector('video').srcObject")
    page.touchscreen.tap(*check_empty(page))
    expect(stop).to_be_enabled()
    page.wait_for_function("track !== original && document.querySelector('video').videoWidth === 640")
    assert page.evaluate("[requests, original.readyState, track.readyState]") == [2, "ended", "live"]
    stop.tap()
    page.wait_for_function("track.readyState === 'ended'")
    page.close()


def tap_during_model_load(browser, url, model_dir, action):
    """Hold the last local MoveNet shard until a real finger is down."""
    page = browser.new_page(locale="en-US", has_touch=True, service_workers="block")
    downloads, pending = [], []
    page.on("download", lambda d: downloads.append(d.suggested_filename))
    last = "group1-shard3of3.bin"
    headers = {"Access-Control-Allow-Origin": "*"}

    def intercept(route):
        request = route.request.url
        name = Path(urlsplit(request).path).name
        if request.startswith(url):
            route.continue_()
        elif name == last:
            pending.append(route)
        elif name in ("model.json", "group1-shard1of3.bin", "group1-shard2of3.bin"):
            route.fulfill(path=model_dir / name, headers=headers)
        else:
            route.abort()

    page.route("**/*", intercept)
    mock_camera(page, deny_first=False, width=640)
    page.goto(url)
    resize(page, 1073, 800, 32)
    page.locator(".locale-selector select").select_option("en")
    with page.expect_request("**/" + last + "*"):
        page.touchscreen.tap(*check_empty(page))
    page.wait_for_function("document.querySelector('video').videoWidth === 640")
    assert len(pending) == 1
    debug = page.locator(".debug-details")
    target = debug.locator(":scope > summary")
    if action == "close":
        target.tap()
        expect(page.locator("#pose-heading")).to_be_visible()
    elif action == "history":
        target = page.get_by_role("button", name="Saved QR results", exact=True)
        expect(target).to_be_enabled()
    target.evaluate("el => scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + 32)")
    next_paint(page)
    x, y = target.evaluate("""el => {
      const video = document.querySelector('video');
      const request = video.requestVideoFrameCallback.bind(video);
      // The detector schedules its first video frame only after loading successfully.
      window.scheduled = false;
      video.requestVideoFrameCallback = cb => { scheduled = true; return request(cb); };
      const b = el.getBoundingClientRect();
      const x = b.left + b.width / 2, y = b.top + b.height / 2, scroll = scrollY;
      window.onTarget = () => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(x, y)) && scrollY === scroll &&
          Math.abs(box.top - b.top) < .5 && Math.abs(box.left - b.left) < .5;
      };
      window.taps = [];
      for (const type of ['pointerdown', 'pointerup', 'click']) {
        document.addEventListener(type, e => taps.push(
          [type, e.isTrusted && el.contains(e.target), onTarget()]), true);
      }
      window.writes = [];
      for (const name of ['put', 'add', 'delete', 'clear']) {
        const fn = IDBObjectStore.prototype[name];
        IDBObjectStore.prototype[name] = function(...args) {
          writes.push(name);
          return fn.apply(this, args);
        };
      }
      return [x, y];
    }""")
    assert page.evaluate("onTarget() && !scheduled")
    cdp = page.context.new_cdp_session(page)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
    pending[0].fulfill(path=model_dir / last, headers=headers)
    page.wait_for_function("scheduled")
    next_paint(page)
    # No move or second tap. Measure through click capture, before the disclosure changes size.
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    next_paint(page)
    events = page.evaluate("taps")
    assert events == [[k, True, True] for k in ("pointerdown", "pointerup", "click")], (action, events)
    assert debug.evaluate("el => el.open") == (action == "open")
    if action == "history":
        expect(target).to_have_attribute("aria-expanded", "true")
    if page.locator(".qr-tools").count():
        assert not page.locator(".qr-tools > details").evaluate("el => el.open")
    assert not downloads and not page.evaluate("writes")
    assert page.evaluate("[requests, track.readyState]") == [1, "live"]
    expect(page.get_by_role("alert")).to_have_count(0)
    page.locator(".camera-stop-button").tap()
    page.wait_for_function("track.readyState === 'ended'")
    page.close()


def main(build, model_dir):
    handler = partial(SimpleHTTPRequestHandler, directory=str(build))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}/"
        try:
            browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
            page = browser.new_page(locale="en-US", has_touch=True, service_workers="block")
            # This layout check needs no model or external network.
            page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(url) else r.abort())
            mock_camera(page)
            page.goto(url)
            exercise(page)
            page.close()
            for lang in ("en", "ja"):
                stop_during_model_failure(browser, url, lang, 1073, 800, 32)
                stop_during_model_failure(browser, url, lang, 375, 667, 16)
            if model_dir:
                actions = ["open", "close"]
                if any((build / "assets").glob("*QrTools*.js")):
                    actions.append("history")
                for action in actions:
                    tap_during_model_load(browser, url, model_dir, action)
                    print("model load tap passed", action)
            else:
                print("Skipped successful model load taps. Supply --model-dir to run them.")
            print("Chromium", browser.version, "camera layout passed")
            browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("build", type=Path)
    parser.add_argument("--model-dir", type=Path)
    args = parser.parse_args()
    main(args.build, args.model_dir)
