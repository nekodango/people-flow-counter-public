"""python3 e2e/counting_line.py dist --model-dir PATH (same model as camera_layout.py)"""

import argparse
import shutil
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from camera_layout import check_empty, next_paint, resize


SET = ".line-setting-button"
REVERSE = ".reverse-direction-button"
CONFIRM = ".confirm-line-button"
CANCEL = ".cancel-line-button"
PANEL = ".counting-line-controls"
SURFACE = ".line-interaction-surface"


def start(page, url, model_dir):
    files = {"model.json", "group1-shard1of3.bin", "group1-shard2of3.bin", "group1-shard3of3.bin"}

    def intercept(route):
        request = route.request.url
        name = Path(urlsplit(request).path).name
        if request.startswith(url):
            route.continue_()
        elif name in files:
            route.fulfill(path=model_dir / name, headers={"Access-Control-Allow-Origin": "*"})
        else:
            route.abort()

    page.route("**/*", intercept)
    page.goto(url)
    resize(page, 320, 640, 32)
    page.locator(".locale-selector select").select_option("en")
    # Keep supplying frames through detector warm-up, even for a blank image.
    page.evaluate("""() => {
      navigator.mediaDevices.enumerateDevices = async () => [];
      navigator.mediaDevices.getUserMedia = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 360;
        const stream = canvas.captureStream(10);
        const ctx = canvas.getContext('2d');
        window.framesTimer = setInterval(() => ctx.fillRect(0, 0, 640, 360), 100);
        return stream;
      };
      window.clicks = [];
      document.addEventListener('click', e => clicks.push([e.target.className, e.isTrusted]), true);
    }""")
    page.touchscreen.tap(*check_empty(page))
    expect(page.locator(SET)).to_be_enabled(timeout=90000)
    expect(page.locator(REVERSE)).to_be_enabled()
    page.evaluate("clearInterval(framesTimer)")
    next_paint(page)


def check_layout(page):
    errors = page.locator(PANEL + " button").evaluate_all("""buttons => {
      const failures = [];
      if (!buttons.length) failures.push('missing controls');
      for (const el of buttons) {
        const box = el.getBoundingClientRect();
        const range = new Range();
        range.selectNodeContents(el);
        const lines = [...range.getClientRects()];
        if (box.height < 44 || box.left < 5 || box.right > innerWidth - 5 || !lines.length)
          failures.push([el.className, 'button', box]);
        for (const line of lines) {
          if (line.left < box.left || line.right > box.right ||
              line.top < box.top || line.bottom > box.bottom)
            failures.push([el.className, 'text', line, box]);
        }
        for (let p = el.parentElement; p; p = p.parentElement) {
          const css = getComputedStyle(p), b = p.getBoundingClientRect();
          if ((css.overflowX !== 'visible' && (box.left < b.left + 5 || box.right > b.right - 5)) ||
              (css.overflowY !== 'visible' && (box.top < b.top + 5 || box.bottom > b.bottom - 5)))
            failures.push([el.className, 'clipped', p.className]);
        }
        for (const other of buttons) {
          if (other === el) continue;
          const b = other.getBoundingClientRect();
          if (box.left < b.right + 5 && box.right + 5 > b.left &&
              box.top < b.bottom + 5 && box.bottom + 5 > b.top)
            failures.push([el.className, 'focus ring']);
        }
      }
      return failures;
    }""")
    assert not errors, (page.viewport_size, errors)


def direction(page):
    return page.locator(".direction-summary").inner_text().split(": ")[-1]


def line(page, selector=".counting-line"):
    return page.locator(selector).evaluate("""el =>
      ['x1','y1','x2','y2'].map(key => el.getAttribute(key))""")


def tap(page, selector, edge):
    button = page.locator(selector)
    button.evaluate("el => el.scrollIntoView({block: 'center'})")
    next_paint(page)
    # Use the rendered text, including any part outside the button. A locator
    # tap would silently pick a safe point instead of reproducing the bad hit.
    point = button.evaluate("""(el, edge) => {
      clicks.length = 0;
      const b = el.getBoundingClientRect();
      if (!edge) return [b.x + b.width / 2, b.y + b.height / 2];
      const range = new Range();
      range.selectNodeContents(el);
      const lines = [...range.getClientRects()];
      const first = el.matches('.line-setting-button, .confirm-line-button');
      const other = [...el.parentElement.querySelectorAll('button')].find(b => b !== el);
      const stacked = other && Math.abs(other.getBoundingClientRect().top - b.top) > 1;
      const r = stacked ? lines.at(first ? -1 : 0)
        : lines.sort((a, b) => first ? b.right - a.right : a.left - b.left)[0];
      return [first ? r.right - 3 : r.left + 3, r.y + r.height / 2];
    }""", edge)
    page.touchscreen.tap(*point)
    next_paint(page)
    actual = page.evaluate("clicks")
    assert actual == [[selector[1:], True]], (selector, point, actual, direction(page))


def draw(page, y):
    surface = page.locator(SURFACE)
    surface.scroll_into_view_if_needed()
    box = surface.bounding_box()
    page.mouse.move(box["x"] + box["width"] * .2, box["y"] + box["height"] * .5)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * .7, box["y"] + box["height"] * y)
    check_layout(page)
    page.mouse.up()
    expect(page.locator(CONFIRM)).to_be_enabled()
    check_layout(page)
    return line(page, ".draft-line")


def exercise(page):
    for edge in (True, False):
        original = line(page)
        assert direction(page) == "A → B"
        tap(page, SET, edge)
        expect(page.locator(PANEL)).to_be_focused()
        check_layout(page)
        assert direction(page) == "A → B"
        tap(page, CANCEL, edge)
        expect(page.locator(SET)).to_be_focused()
        check_layout(page)
        for expected in ("B → A", "A → B"):
            tap(page, REVERSE, edge)
            assert direction(page) == expected and line(page) == original
        for action in (CANCEL, CONFIRM):
            tap(page, SET, edge)
            draft = draw(page, .6 if edge else .4)
            assert draft != original
            tap(page, action, edge)
            expect(page.locator(SET)).to_be_focused()
            assert line(page) == (original if action == CANCEL else draft)
            assert direction(page) == "A → B"

    # A document-wide overflow check alone misses the 150% regression and
    # would conflate the autosave build's history width with this panel.
    for lang in ("en", "ja"):
        page.locator(".locale-selector select").select_option(lang)
        for w, h, f in [(320, 640, 24), (320, 640, 32), (375, 667, 32), (390, 844, 32),
                        (394, 844, 24), (395, 844, 24), (745, 844, 24), (746, 844, 24), (1280, 800, 16)]:
            resize(page, w, h, f)
            check_layout(page)
            setting = page.locator(SET).bounding_box()
            reverse = page.locator(REVERSE).bounding_box()
            assert abs(setting["width"] - reverse["width"]) < .1
            # Straddle the phone grid transition and the camera column change.
            assert (setting["y"] == reverse["y"]) == (w in (395, 745, 1280)), (lang, w, f)


def main(build, model_dir):
    handler = partial(SimpleHTTPRequestHandler, directory=str(build))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
            page = browser.new_page(locale="en-US", has_touch=True, service_workers="block")
            start(page, f"http://127.0.0.1:{server.server_port}/", model_dir)
            exercise(page)
            print("Chromium", browser.version, "counting line layout and taps passed")
            browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("build", type=Path)
    parser.add_argument("--model-dir", type=Path, required=True)
    args = parser.parse_args()
    main(args.build, args.model_dir)
