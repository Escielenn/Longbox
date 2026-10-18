#!/usr/bin/env python3
"""End-to-end test: the production build in headless Chromium against a fake Dropbox.

    npm run build && python3 e2e/make_fixtures.py && python3 e2e/run.py

Screenshots land in e2e/screenshots/.
"""
import faulthandler
import json
import os
import re
import sys
import time

from playwright.sync_api import expect, sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from fake_dropbox import FakeDropbox  # noqa: E402
import serve  # noqa: E402

PORT = 4173
BASE = f"http://127.0.0.1:{PORT}/"
SHOTS = os.path.join(HERE, "screenshots")
LIB = os.path.join(HERE, "fixtures", "out", "library")

DROPBOX_API = re.compile(r"https://(api|content)\.dropboxapi\.com/.*")
DROPBOX_AUTH = re.compile(r"https://www\.dropbox\.com/oauth2/authorize.*")

results = []
CURRENT = {}


def step(name):
    def wrap(fn):
        def run(*a, **kw):
            t = time.time()
            try:
                fn(*a, **kw)
            except Exception:
                print(f"  FAIL {name}", flush=True)
                r = CURRENT.get("run")
                for pg in CURRENT.get("pages", []):
                    try:
                        os.makedirs(SHOTS, exist_ok=True)
                        pg.screenshot(path=os.path.join(SHOTS, f"FAIL-{len(results)+1}.png"), full_page=True)
                    except Exception:
                        pass
                if r:
                    for e in (r.errors + r.console)[-30:]:
                        print("    ", e, flush=True)
                raise
            results.append((name, time.time() - t))
            print(f"  ok  {name} ({time.time() - t:.1f}s)", flush=True)

        return run

    return wrap


class Run:
    def __init__(self, p, fake):
        self.fake = fake
        self.browser = p.chromium.launch()
        self.errors = []
        self.console = []

    def context(self, **kw):
        ctx = self.browser.new_context(service_workers="block", **kw)
        ctx.route(DROPBOX_API, self.fake.handle)
        ctx.route(DROPBOX_AUTH, self.fake.authorize)
        return ctx

    def page(self, ctx):
        page = ctx.new_page()
        page.on("pageerror", lambda e: self.errors.append(f"pageerror: {e}"))
        page.on("console", lambda m: m.type in ("error", "warning") and self.console.append(f"{m.type}: {m.text}"))
        page.on("requestfailed", lambda req: self.console.append(f"requestfailed: {req.url[:120]} {req.failure}"))
        return page

    def shot(self, page, name, full=False):
        os.makedirs(SHOTS, exist_ok=True)
        page.screenshot(path=os.path.join(SHOTS, f"{name}.png"), full_page=full)


def wait_covers(page, at_least, timeout=20000):
    # Locators, not wait_for_function: the app's CSP (correctly) forbids eval.
    page.locator(".cover img").nth(at_least - 1).wait_for(state="attached", timeout=timeout)


def main():
    if os.environ.get("E2E_DEBUG"):
        faulthandler.dump_traceback_later(int(os.environ["E2E_DEBUG"]), exit=True)
    if not os.path.isdir(LIB):
        sys.exit("Run e2e/fixtures/make_fixtures.py first.")
    server = serve.start(os.path.join(ROOT, "dist"), os.path.join(ROOT, "vercel.json"), PORT)
    fake = FakeDropbox(LIB)
    with sync_playwright() as p:
        r = Run(p, fake)
        ctx = r.context(viewport={"width": 1440, "height": 900})
        page = r.page(ctx)
        CURRENT["run"] = r
        CURRENT["pages"] = [page]

        @step("first run asks for a Dropbox app key")
        def _():
            page.goto(BASE, wait_until="domcontentloaded")
            expect(page.get_by_role("heading", name="Connect Longbox to your Dropbox")).to_be_visible()
            expect(page.get_by_text(BASE)).to_be_visible()
            r.shot(page, "01-setup", full=True)
            page.get_by_placeholder("App key").fill("abcdefghij12345")
            page.get_by_role("button", name="Save key").click()
            expect(page.get_by_role("button", name="Connect Dropbox")).to_be_visible()
            r.shot(page, "02-welcome")

        _()

        @step("signs in with PKCE and lands on the folder picker")
        def _():
            page.get_by_role("button", name="Connect Dropbox").click()
            expect(page.get_by_role("heading", name="Where are your comics?")).to_be_visible(timeout=15000)
            assert ("authorize", "S256") in fake.calls, fake.calls[:5]
            assert "code=" not in page.url, page.url
            expect(page.get_by_role("button", name="Comics", exact=True)).to_be_visible()
            r.shot(page, "03-folders")

        _()

        @step("scans the chosen folder into a library")
        def _():
            page.get_by_role("button", name="Comics", exact=True).click()
            page.get_by_role("button", name="Include this folder").click()
            page.get_by_role("button", name=re.compile(r"^Scan")).click()
            expect(page.locator(".feature")).to_be_visible(timeout=15000)
            wait_covers(page, 4)
            page.wait_for_timeout(1500)
            r.shot(page, "04-home")

        _()

        @step("groups files into series from folders, names and ComicInfo")
        def _():
            page.get_by_role("link", name="Series", exact=True).first.click()
            expect(page.locator(".series-card")).to_have_count(4, timeout=10000)
            titles = sorted(page.locator(".series-card-title").all_inner_texts())
            assert titles == ["Akira", "Hellboy - Seed of Destruction", "Saga", "Uncanny X-Men"], titles
            wait_covers(page, 4)
            page.wait_for_timeout(1000)
            r.shot(page, "05-series")

        _()

        @step("series page slots missing issues into the run")
        def _():
            page.locator(".series-card", has_text="Saga").click()
            expect(page.locator(".series-title")).to_have_text("Saga")
            expect(page.locator(".series-facts")).to_contain_text("Volume 2012")
            expect(page.locator(".series-facts")).to_contain_text("Image")
            expect(page.locator(".credits")).to_contain_text("Brian K. Vaughan", timeout=10000)
            expect(page.locator(".issue.is-missing")).to_have_count(1)
            expect(page.locator(".issue.is-missing")).to_contain_text("#3")
            expect(page.locator(".run-summary")).to_contain_text("3 of 4")
            wait_covers(page, 4)
            page.wait_for_timeout(1000)
            r.shot(page, "06-series-saga", full=True)

        _()

        @step("Uncanny X-Men: folder volume, RAR covers, ComicInfo from a CBR")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Uncanny X-Men").click()
            expect(page.locator(".series-facts")).to_contain_text("Volume 1963")
            expect(page.locator(".issue.is-missing.is-range")).to_contain_text("#1–140")
            expect(page.locator(".issue.is-missing:not(.is-range)")).to_contain_text("#143")
            wait_covers(page, 4, timeout=30000)
            expect(page.locator(".credits")).to_contain_text("Chris Claremont", timeout=15000)
            page.wait_for_timeout(1000)
            r.shot(page, "07-series-xmen", full=True)

        _()

        @step("reads a RAR4 comic, turns pages, finishes and moves to the next issue")
        def _():
            page.get_by_role("button", name="Read Uncanny X-Men #141").click()
            reader = page.get_by_role("dialog", name=re.compile("Reading Uncanny X-Men #141"))
            expect(reader).to_be_visible()
            expect(page.locator(".page-img").first).to_be_visible(timeout=20000)
            expect(page.locator(".reader-count")).to_contain_text("1 / 6")
            r.shot(page, "08-reader-cover")
            page.keyboard.press("ArrowRight")
            expect(page.locator(".reader-count")).to_contain_text("2–3 / 6")
            expect(page.locator(".page-img")).to_have_count(2)
            page.wait_for_timeout(400)
            r.shot(page, "09-reader-spread")
            page.keyboard.press("End")
            expect(page.locator(".reader-count")).to_contain_text("6 / 6")
            page.keyboard.press("ArrowRight")
            expect(page.get_by_role("region", name="End of issue")).to_be_visible()
            r.shot(page, "10-reader-end")
            page.get_by_role("button", name=re.compile(r"Read #142")).click()
            expect(page.get_by_role("dialog", name=re.compile("Reading Uncanny X-Men #142"))).to_be_visible()
            expect(page.locator(".page-img").first).to_be_visible(timeout=20000)
            page.keyboard.press("Escape")
            expect(page.locator(".reader")).to_have_count(0)
            expect(page.locator(".issue.status-read")).to_have_count(1)

        _()

        @step("reading state is saved to Dropbox")
        def _():
            deadline = time.time() + 20
            state = None
            while time.time() < deadline:
                state = fake.json_file("/Apps/Longbox/state.json")
                if state and any(v.get("read") for v in state["reading"].values()):
                    break
                page.wait_for_timeout(500)
            assert state, "state.json was never written"
            read = [v for v in state["reading"].values() if v.get("read")]
            uploads = [c for c in fake.calls if "upload" in c[0]]
            status = page.locator(".sync-indicator").inner_text()
            if not (len(read) == 1 and read[0]["p"].endswith("Uncanny X-Men 141 (1981).cbr")):
                print("\n".join(fake.log[-40:]))
            assert len(read) == 1 and read[0]["p"].endswith("Uncanny X-Men 141 (1981).cbr"), (state["reading"], len(uploads), status, r.console[-10:])
            assert state["settings"]["roots"] == ["/Comics"], state["settings"]
            meta = fake.json_file("/Apps/Longbox/metadata.json")
            deadline = time.time() + 20
            while (not meta or len(meta["comics"]) < 5) and time.time() < deadline:
                page.wait_for_timeout(500)
                meta = fake.json_file("/Apps/Longbox/metadata.json")
            assert meta and len(meta["comics"]) >= 5, meta and list(meta["comics"])

        _()

        @step("gaps view lists missing issues and respects the count-from setting")
        def _():
            page.get_by_role("link", name="Gaps", exact=True).first.click()
            rows = page.locator(".gap-row")
            expect(rows).to_have_count(3)
            expect(page.locator(".gap-row", has_text="Uncanny X-Men")).to_contain_text("#1–140, #143")
            expect(page.locator(".gap-row", has_text="Hellboy")).to_contain_text("#3–4")
            r.shot(page, "11-gaps")
            page.get_by_role("radio", name="My first issue").click()
            expect(page.locator(".gap-row", has_text="Uncanny X-Men")).to_contain_text("Missing #143")
            r.shot(page, "12-gaps-first-owned")
            page.get_by_role("radio", name="Issue #1").click()

        _()

        @step("creators index and creator pages")
        def _():
            page.get_by_role("link", name="Creators", exact=True).first.click()
            for name in ["Brian K. Vaughan", "Fiona Staples", "Chris Claremont", "John Byrne", "Katsuhiro Otomo"]:
                expect(page.locator(".creator-name", has_text=name)).to_be_visible(timeout=15000)
            r.shot(page, "13-creators")
            page.locator(".creator-row", has_text="Chris Claremont").click()
            expect(page.locator(".page-title")).to_have_text("Chris Claremont")
            expect(page.locator(".creator-series")).to_contain_text("Uncanny X-Men")

        _()

        @step("search finds creators, series and issues")
        def _():
            box = page.get_by_role("searchbox", name="Search your collection")
            box.fill("vaughan")
            expect(page.locator(".chip", has_text="Brian K. Vaughan")).to_be_visible()
            expect(page.locator(".series-card", has_text="Saga")).to_be_visible()
            box.fill("hellboy 2")
            expect(page.locator(".issue-num", has_text="#2")).to_be_visible()
            r.shot(page, "14-search")

        _()

        @step("marks issues read from the issue menu and series actions")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Hellboy").click()
            page.get_by_role("button", name="Options for Hellboy - Seed of Destruction #2").click()
            page.get_by_role("menuitem", name="Mark read up to here").click()
            expect(page.locator(".issue.status-read")).to_have_count(2)
            expect(page.get_by_role("button", name="Mark all unread")).to_be_visible()

        _()

        @step("set a custom run for a renumbered series")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Uncanny X-Men").click()
            page.get_by_role("button", name="More series options").click()
            page.get_by_role("menuitem", name="Set the run").click()
            dialog = page.get_by_role("dialog", name="Set the run")
            dialog.get_by_text("These issue numbers").click()
            dialog.get_by_role("textbox").fill("141-145")
            r.shot(page, "15-set-run")
            dialog.get_by_role("button", name="Save run").click()
            expect(page.locator(".run-summary")).to_contain_text("3 of 5")
            expect(page.locator(".issue.is-missing")).to_have_count(2)

        _()

        @step("reads a CBZ with a two-page spread")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            page.get_by_role("button", name="Read Saga #2").click()
            expect(page.locator(".page-img").first).to_be_visible(timeout=20000)
            for _i in range(2):
                page.keyboard.press("ArrowRight")
            expect(page.locator(".page-img.is-wide")).to_be_visible()
            expect(page.locator(".reader-count")).to_contain_text("4 / 6")
            page.wait_for_timeout(300)
            r.shot(page, "16-reader-wide-spread")
            page.get_by_role("button", name="Reading options").click()
            r.shot(page, "17-reader-options")
            page.get_by_role("radio", name="Scroll").click()
            expect(page.locator(".continuous")).to_be_visible()
            page.get_by_role("radio", name="One page").click()
            page.keyboard.press("Escape")
            page.keyboard.press("Escape")
            expect(page.locator(".reader")).to_have_count(0)

        _()

        @step("settings page")
        def _():
            page.goto(BASE + "#/settings")
            expect(page.locator(".root-path")).to_have_text("/Comics")
            r.shot(page, "18-settings", full=True)

        _()

        @step("a second device picks up reading state and shared covers")
        def _():
            deadline = time.time() + 20
            while time.time() < deadline:
                st = fake.json_file("/Apps/Longbox/state.json") or {}
                if any(v.get("ranges") == "141-145" for v in st.get("seriesOverrides", {}).values()):
                    break
                page.wait_for_timeout(300)
            else:
                raise AssertionError("the custom run never reached Dropbox")
            ctx2 = r.context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
            ctx2.add_init_script(
                """
                localStorage.setItem('longbox.dropbox.appKey', 'abcdefghij12345');
                localStorage.setItem('longbox.dropbox.tokens', JSON.stringify({accessToken: 'token-x', expiresAt: 0, refreshToken: 'refresh-fake'}));
                """
            )
            before = fake.count("/2/files/get_thumbnail_batch")
            p2 = r.page(ctx2)
            p2.goto(BASE + "#/series")
            expect(p2.locator(".series-card")).to_have_count(4, timeout=20000)
            wait_covers(p2, 4, timeout=30000)
            assert fake.count("/2/files/get_thumbnail_batch") > before, "covers were not fetched from the shared cache"
            p2.wait_for_timeout(1000)
            r.shot(p2, "19-mobile-series")
            p2.locator(".series-card", has_text="Uncanny X-Men").click()
            expect(p2.locator(".issue.status-read")).to_have_count(1)
            expect(p2.locator(".run-summary")).to_contain_text("3 of 5")
            r.shot(p2, "20-mobile-series-xmen", full=True)
            p2.get_by_role("button", name="Read Uncanny X-Men #144").click()
            expect(p2.locator(".page-img").first).to_be_visible(timeout=20000)
            expect(p2.locator(".reader-count")).to_contain_text("1 / 6")
            vw = p2.viewport_size["width"]
            p2.touchscreen.tap(vw - 30, 420)
            expect(p2.locator(".reader-count")).to_contain_text("2 / 6")
            p2.touchscreen.tap(30, 420)
            expect(p2.locator(".reader-count")).to_contain_text("1 / 6")
            p2.touchscreen.tap(vw - 30, 420)
            p2.wait_for_timeout(400)
            r.shot(p2, "21-mobile-reader")
            p2.goto(BASE + "#/")
            expect(p2.locator(".feature")).to_contain_text("Uncanny X-Men", timeout=10000)
            r.shot(p2, "22-mobile-home")
            ctx2.close()

        _()

        @step("reload shows the cached library before the network answers")
        def _():
            page.goto(BASE + "#/")
            page.reload()
            expect(page.locator(".feature")).to_be_visible(timeout=5000)

        _()

        @step("dark theme")
        def _():
            ctx3 = r.context(viewport={"width": 1440, "height": 900}, color_scheme="dark")
            ctx3.add_init_script(
                """
                localStorage.setItem('longbox.dropbox.appKey', 'abcdefghij12345');
                localStorage.setItem('longbox.dropbox.tokens', JSON.stringify({accessToken: 'token-x', expiresAt: 0, refreshToken: 'refresh-fake'}));
                """
            )
            p3 = r.page(ctx3)
            p3.goto(BASE + "#/series")
            expect(p3.locator(".series-card")).to_have_count(4, timeout=20000)
            wait_covers(p3, 4, timeout=30000)
            p3.wait_for_timeout(1000)
            r.shot(p3, "23-dark-series")
            p3.goto(BASE + "#/gaps")
            expect(p3.locator(".gap-row")).to_have_count(3)
            r.shot(p3, "24-dark-gaps")
            ctx3.close()

        _()

        ranged = fake.count("/2/files/download", with_range=True)
        full = fake.count("/2/files/download", with_range=False)
        print(f"\nDownloads: {ranged} ranged reads, {full} full downloads")
        if r.errors:
            print("\nPage errors:")
            for e in r.errors:
                print("  ", e)
        if r.console:
            print("\nConsole warnings/errors:")
            for e in r.console[:40]:
                print("  ", e)
        r.browser.close()
    server.shutdown()
    print(f"\n{len(results)} steps passed")
    if r.errors:
        sys.exit(1)


if __name__ == "__main__":
    main()
