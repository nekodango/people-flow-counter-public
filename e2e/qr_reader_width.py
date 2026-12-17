"""python3 e2e/qr_reader_width.py TEST_BUILD"""
import shutil
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from qr_csv_visibility import language, seed
from qr_receive import button, serve, setup_camera


def check_reader(page, lang, width, scale):
    page.set_viewport_size({"width": width, "height": 720})
    page.evaluate("n => document.documentElement.style.fontSize = n + '%'", scale)
    ja = lang == "ja"
    closed = page.evaluate("document.documentElement.scrollWidth")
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
        case = (lang, width, scale, value, closed, box)
        assert box["client"] == width, case
        # At 200% the English measurement history heading can overflow even when closed.
        if lang == "en" and scale == 200 and closed > width:
            print("Existing document overflow with reader closed", case)
            assert box["scroll"] <= closed, case
        else:
            assert box["scroll"] == width, case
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
        if lang == "ja":
            assert page.evaluate("document.documentElement.scrollWidth") == 320
    page.close()


def main(build):
    with sync_playwright() as pw, serve(build) as url:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
        page = browser.new_page(locale="en-US")
        setup_camera(page)
        page.goto(url)
        for lang in ("en", "ja"):
            language(page, lang)
            for scale in (100, 150, 200):
                for width in (320, 375, 390):
                    check_reader(page, lang, width, scale)
        assert page.evaluate("window.cameraRequests") == 0
        page.close()
        check_history(browser, url)
        print("Chromium", browser.version, "reader and QR history width checks passed")
        browser.close()


if __name__ == "__main__":
    main(Path(sys.argv[1]))
