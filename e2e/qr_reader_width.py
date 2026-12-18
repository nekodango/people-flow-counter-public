"""python3 e2e/qr_reader_width.py TEST_BUILD"""
import shutil
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qr_csv_visibility import language, seed
from qr_receive import button, serve, setup_camera


def check_document(page, width, case):
    dimensions = page.evaluate("""() => {
      const root = document.documentElement;
      return [root.clientWidth, root.scrollWidth];
    }""")
    assert dimensions == [width, width], (case, dimensions)


def check_reader(page, lang, width, scale):
    ja = lang == "ja"
    check_document(page, width, (lang, scale, "before opening"))
    button(page, "QRコードを読み取る" if ja else "Scan QR codes").click()
    name = "カメラ取得モード" if ja else "Camera capture mode"
    mode = page.get_by_role("combobox", name=name, exact=True)
    expect(mode).to_have_value("normal")
    for value in ("normal", "high-resolution"):
        mode.select_option(value)
        expect(mode).to_have_value(value)
        box = mode.evaluate("""select => {
          const root = document.documentElement;
          const reader = select.closest('.reader');
          const {left, right, height} = select.getBoundingClientRect();
          const label = select.labels[0].getBoundingClientRect();
          return {client: root.clientWidth, scroll: root.scrollWidth, left, right, height,
                  labelLeft: label.left, labelRight: label.right,
                  overflow: reader.scrollWidth - reader.clientWidth};
        }""")
        case = (lang, width, scale, value, box)
        assert box["client"] == box["scroll"] == width, case
        assert not box["overflow"] and box["height"] >= 44, case
        assert 0 <= box["labelLeft"] <= box["left"] < box["right"] <= box["labelRight"] <= width, case
        if value == "high-resolution":
            # The narrow native control may truncate its single line.
            copy = page.locator(".reader .mode-description")
            expect(copy).to_be_visible()
            expect(copy).to_have_text(mode.locator("option:checked").inner_text())
            expect(copy).to_contain_text("1280 × 720")
            expect(copy).to_have_attribute("aria-hidden", "true")
            expect(mode).to_have_accessible_name(name)
    button(page, "読取画面を閉じる" if ja else "Close scanner").click()
    check_document(page, width, (lang, scale, "after closing"))


def check_local_heading(page, lang, width, scale):
    toggle = page.locator("#history-heading button")
    symbol = toggle.locator('[aria-hidden="true"]')
    content = page.locator("#history-content")
    expect(toggle).to_have_accessible_name("計測履歴" if lang == "ja" else "Measurement history")
    expect(toggle).to_have_attribute("aria-controls", "history-content")
    toggle.focus()
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Tab")

    def check_state(expanded, keyboard):
        case = (lang, width, scale, expanded, keyboard)
        expect(toggle).to_have_attribute("aria-expanded", "true" if expanded else "false")
        expect(symbol).to_have_text("−" if expanded else "+")
        if expanded:
            expect(content).to_be_visible()
            expect(content).to_contain_text(
                "保存済みの計測履歴はありません。" if lang == "ja" else "No measurements have been saved."
            )
        else:
            expect(content).to_be_hidden()
        check_document(page, width, case)
        points = toggle.evaluate("""el => {
          const b = el.getBoundingClientRect();
          const icon = el.querySelector('[aria-hidden="true"]');
          const sign = icon.getBoundingClientRect();
          const range = new Range();
          range.selectNodeContents(el);
          range.setEndBefore(icon);
          const lines = [...range.getClientRects()];
          const css = getComputedStyle(el);
          const ring = parseFloat(css.outlineWidth) + parseFloat(css.outlineOffset);
          // Tap the furthest text edge, even if a regression puts it outside the button.
          const edge = lines.sort((a, b) => b.right - a.right)[0];
          return {
            fits: b.height >= 44 && b.left >= ring && b.right + ring <= innerWidth &&
                  b.top >= ring && b.bottom + ring <= innerHeight &&
                  sign.width > 0 && sign.height > 0 && sign.right <= b.right &&
                  sign.top >= b.top && sign.bottom <= b.bottom &&
                  lines.every(r => r.left >= b.left && r.right <= sign.left &&
                                   r.top >= b.top && r.bottom <= b.bottom),
            ring, buttonRight: b.right, signRight: sign.right,
            text: [edge.right - 2, edge.top + edge.height / 2],
            symbol: [sign.left + sign.width / 2, sign.top + sign.height / 2]
          };
        }""")
        assert points["fits"], (case, points)
        if keyboard:
            expect(toggle).to_be_focused()
            assert points["ring"] > 0, case
        return points

    check_state(False, keyboard=True)
    page.keyboard.press("Enter")
    check_state(True, keyboard=True)
    page.keyboard.press("Space")
    closed = check_state(False, keyboard=True)
    page.touchscreen.tap(*closed["text"])
    opened = check_state(True, keyboard=False)
    page.touchscreen.tap(*opened["symbol"])
    check_state(False, keyboard=False)


def check_history(browser, url):
    page = browser.new_page(locale="en-US")
    seed(browser, url, page)
    page.set_viewport_size({"width": 320, "height": 720})
    page.evaluate("document.documentElement.style.fontSize = '200%'")
    for lang in ("ja", "en"):
        language(page, lang)
        details = button(page.locator(".qr-history"), "計測の詳細" if lang == "ja" else "Measurement details")
        expect(details).to_have_count(2)
        for item in details.all():
            assert item.evaluate("""el => {
              const {left, right} = el.getBoundingClientRect();
              return left >= 0 && right <= document.documentElement.clientWidth &&
                     el.scrollWidth <= el.clientWidth;
            }"""), lang
        check_document(page, 320, (lang, "QR history"))
    page.close()


def main(build):
    with sync_playwright() as pw, serve(build) as url:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
        page = browser.new_page(locale="en-US", has_touch=True)
        setup_camera(page)
        page.goto(url)
        for lang in ("en", "ja"):
            language(page, lang)
            for scale in (100, 150, 200):
                page.evaluate("n => document.documentElement.style.fontSize = n + '%'", scale)
                for width in (320, 375, 390, 768, 1280):
                    page.set_viewport_size({"width": width, "height": 720})
                    # The reader deliberately hides its duplicate description on wide screens.
                    if width <= 390:
                        check_reader(page, lang, width, scale)
                    check_local_heading(page, lang, width, scale)
        assert page.evaluate("window.cameraRequests") == 0
        page.close()
        check_history(browser, url)
        print("Chromium", browser.version, "reader, local and QR history width checks passed")
        browser.close()


if __name__ == "__main__":
    main(Path(sys.argv[1]))
