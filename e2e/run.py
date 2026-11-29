#!/usr/bin/env python3
"""End-to-end test: the production build in headless Chromium against a fake Dropbox.

    npm run build && python3 e2e/make_fixtures.py && python3 e2e/run.py

Screenshots land in e2e/screenshots/.
"""
import datetime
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

from fake_comicvine import FakeComicVine  # noqa: E402
from fake_dropbox import FakeDropbox, content_hash  # noqa: E402
from fake_supabase import FakeSupabase  # noqa: E402
import serve  # noqa: E402

PORT = 4173
BASE = f"http://127.0.0.1:{PORT}/"
SHOTS = os.path.join(HERE, "screenshots")
LIB = os.path.join(HERE, "fixtures", "out", "library")

DROPBOX_API = re.compile(r"https://(api|content)\.dropboxapi\.com/.*")
DROPBOX_AUTH = re.compile(r"https://www\.dropbox\.com/oauth2/authorize.*")
COMICVINE_API = re.compile(rf"http://127\.0\.0\.1:{PORT}/api/comicvine\?.*")
COMICVINE_IMAGES = re.compile(r"https://comicvine\.gamespot\.com/a/uploads/.*")
SUPABASE_API = re.compile(r"https://jlplwgbjsakkemzyhwor\.supabase\.co/.*")
CV_IMAGES = os.path.join(HERE, "fixtures", "out", "comicvine")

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
    def __init__(self, p, fake, cv):
        self.fake = fake
        self.cv = cv
        self.browser = p.chromium.launch()
        self.sb = FakeSupabase()
        self.errors = []
        self.console = []

    def context(self, **kw):
        ctx = self.browser.new_context(service_workers="block", **kw)
        ctx.route(DROPBOX_API, self.fake.handle)
        ctx.route(DROPBOX_AUTH, self.fake.authorize)
        ctx.route(COMICVINE_API, self.cv.handle)
        ctx.route(COMICVINE_IMAGES, self.cv.image)
        ctx.route(SUPABASE_API, self.sb.handle)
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
    cv = FakeComicVine(CV_IMAGES)
    with sync_playwright() as p:
        r = Run(p, fake, cv)
        ctx = r.context(viewport={"width": 1440, "height": 900})
        page = r.page(ctx)
        CURRENT["run"] = r
        CURRENT["pages"] = [page]

        @step("first run offers signing in, and setting up with a Dropbox app key")
        def _():
            page.goto(BASE, wait_until="domcontentloaded")
            # Signing in to an account comes first; setting a Longbox up from scratch waits behind a disclosure.
            expect(page.get_by_role("heading", name="Sign in to Longbox", level=1)).to_be_visible()
            expect(page.get_by_label("Sign-in code")).to_be_visible()
            expect(page.get_by_role("heading", name="Connect Longbox to your Dropbox")).to_be_hidden()
            # It says up front that it's only a reader, and the rights to the comics are yours to have.
            expect(page.locator(".reader-only")).to_contain_text("reader only")
            r.shot(page, "01-setup", full=True)
            page.get_by_text("Setting up a Longbox of your own?").click()
            expect(page.get_by_role("heading", name="Connect Longbox to your Dropbox")).to_be_visible()
            expect(page.get_by_text(BASE)).to_be_visible()
            r.shot(page, "01b-setup-own", full=True)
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

        @step("going back to a list puts you where you were, sorted the way you left it")
        def _():
            # (The page's CSP rules out wait_for_function, which evaluates a string.)
            def wait_scroll(y, timeout=5000):
                at = None
                for _ in range(timeout // 100):
                    at = page.evaluate("window.scrollY")
                    if abs(at - y) <= 2:
                        return
                    page.wait_for_timeout(100)
                room = page.evaluate("document.documentElement.scrollHeight - window.innerHeight")
                raise AssertionError(f"scrolled to {at}, not {y} (room {room})")

            # A phone-sized window, so four series are taller than the screen.
            page.set_viewport_size({"width": 390, "height": 520})
            page.goto(BASE + "#/series")
            expect(page.locator(".series-card")).to_have_count(4, timeout=10000)
            page.get_by_label("Sort by").select_option("added")
            page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)")
            last = page.locator(".series-card").last
            name = last.locator(".series-card-title").inner_text()
            # Hovered first: Playwright scrolls a card clear of the tab bar before pressing it.
            last.hover()
            page.wait_for_timeout(300)
            before = page.evaluate("window.scrollY")
            assert before > 300, before
            last.click()
            expect(page.locator(".series-title")).to_have_text(name)
            wait_scroll(0)
            # The series page's own "All series" link goes back to the same place.
            page.locator(".back-link", has_text="All series").click()
            expect(page.locator(".series-card")).to_have_count(4)
            wait_scroll(before)
            expect(page.get_by_label("Sort by")).to_have_value("added")
            expect(page.locator(".series-card").last).to_be_in_viewport()
            expect(page.locator(".series-card").last).to_be_focused()
            # So does the browser's Back, and Forward goes back to the top of the series page you left from.
            page.locator(".series-card").last.click()
            expect(page.locator(".series-title")).to_have_text(name)
            page.evaluate("window.scrollTo(0, 400)")
            page.wait_for_timeout(300)
            page.go_back()
            expect(page.locator(".series-card")).to_have_count(4)
            wait_scroll(before)
            page.go_forward()
            expect(page.locator(".series-title")).to_have_text(name)
            wait_scroll(400)
            # Somewhere new (the Series tab) starts at the top.
            page.get_by_role("link", name="Series", exact=True).last.click()
            expect(page.locator(".series-card")).to_have_count(4)
            wait_scroll(0)
            # Down the list, a thin bar pins under the masthead with Select in it.
            pinned = page.get_by_role("region", name="Series tools")
            expect(pinned).to_be_hidden()
            page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)")
            expect(pinned).to_be_visible()
            page.wait_for_timeout(250)  # its fade-in
            r.shot(page, "05b-series-pinned-bar")
            at = page.evaluate("window.scrollY")
            pinned.get_by_role("button", name="Select series to merge or archive").click()
            expect(page.get_by_role("region", name="Selected")).to_be_visible()
            expect(page.get_by_role("checkbox").first).to_be_visible()
            # Starting to pick doesn't move the list.
            assert abs(page.evaluate("window.scrollY") - at) <= 2
            pinned.get_by_role("button", name="Done").click()
            expect(page.get_by_role("region", name="Selected")).to_have_count(0)
            pinned.get_by_role("button", name="Back to the top").click()
            wait_scroll(0)
            expect(pinned).to_be_hidden()
            page.get_by_label("Sort by").select_option("name")
            page.set_viewport_size({"width": 1440, "height": 900})
            page.goto(BASE + "#/series")

        _()

        @step("series page slots missing issues into the run")
        def _():
            page.locator(".series-card", has_text="Saga").click()
            expect(page.locator(".series-title")).to_have_text("Saga")
            expect(page.locator(".card-fields")).to_contain_text("Volume 2012")
            expect(page.locator(".card-fields")).to_contain_text("Image")
            expect(page.locator(".card-fields")).to_contain_text("Brian K. Vaughan", timeout=10000)
            expect(page.locator(".filed")).to_have_text("Filed under S")
            expect(page.locator(".issue.is-missing")).to_have_count(1)
            expect(page.locator(".issue.is-missing")).to_contain_text("No. 3")
            expect(page.locator(".issue.is-missing")).to_contain_text("Wanted")
            expect(page.locator(".check-box")).to_have_count(4)
            expect(page.locator(".check-box.is-missing")).to_have_count(1)
            expect(page.locator(".run-summary")).to_contain_text("3 of 4")
            wait_covers(page, 4)
            page.wait_for_timeout(1000)
            r.shot(page, "06-series-saga", full=True)

        _()

        @step("Uncanny X-Men: folder volume, RAR covers, ComicInfo from a CBR")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Uncanny X-Men").click()
            expect(page.locator(".card-fields")).to_contain_text("Volume 1963")
            expect(page.locator(".issue.is-missing.is-range")).to_contain_text("No. 1–140")
            expect(page.locator(".issue.is-missing:not(.is-range)")).to_contain_text("No. 143")
            expect(page.locator(".check-box")).to_have_count(144)
            wait_covers(page, 4, timeout=30000)
            # 142 needs its whole file for a cover; 144 is solid with ComicInfo ahead of the first page.
            expect(page.locator(".issue:not(.is-missing) .cover img")).to_have_count(3, timeout=30000)
            expect(page.locator(".card-fields")).to_contain_text("Chris Claremont", timeout=15000)
            page.wait_for_timeout(1000)
            r.shot(page, "07-series-xmen", full=True)

        _()

        @step("reads a RAR4 comic, turns pages, finishes and moves to the next issue")
        def _():
            page.get_by_role("button", name="Read Uncanny X-Men No. 141").click()
            reader = page.get_by_role("dialog", name=re.compile("Reading Uncanny X-Men No. 141"))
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
            page.get_by_role("button", name=re.compile(r"Read No\. 142")).click()
            expect(page.get_by_role("dialog", name=re.compile("Reading Uncanny X-Men No. 142"))).to_be_visible()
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
            meta = fake.meta_json()
            deadline = time.time() + 20
            while (not meta or len(meta["comics"]) < 5) and time.time() < deadline:
                page.wait_for_timeout(500)
                meta = fake.meta_json()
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
            expect(page.locator(".gap-row", has_text="Uncanny X-Men")).to_contain_text("Wanted #143")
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
            expect(page.locator(".issue-num", has_text="No. 2")).to_be_visible()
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

        @step("rates an issue and notes its print copy from the issue card")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            page.get_by_role("button", name="No. 1: rating, print copy and bookmarks").click()
            sheet = page.get_by_role("dialog", name="Saga No. 1")
            expect(sheet).to_be_visible()
            sheet.get_by_role("radio", name="4 stars").click()
            expect(sheet.get_by_role("radio", name="4 stars")).to_have_attribute("aria-checked", "true")
            sheet.get_by_text("I own the print copy").click()
            expect(sheet.get_by_role("checkbox", name=re.compile("I own the print copy"))).to_be_checked()
            wait_covers(page, 1)
            page.wait_for_timeout(300)
            r.shot(page, "25-issue-card")
            sheet.get_by_role("button", name="Close").click()
            tile = page.locator(".issue-cell").first
            expect(tile.get_by_role("radio", name="4 stars")).to_have_attribute("aria-checked", "true")
            expect(tile.locator(".stamp")).to_have_text("In print")
            expect(page.locator(".card-rating")).to_contain_text("4.0 average, 1 rated")

        _()

        @step("notes a missing issue as read and owned in print")
        def _():
            page.get_by_role("button", name="No. 3 wanted: rate it or note a print copy").click()
            sheet = page.get_by_role("dialog", name="Saga No. 3")
            expect(sheet).to_contain_text("Wanted. Not in your Dropbox.")
            expect(sheet.get_by_role("heading", name="Saga No. 3")).to_be_visible()
            sheet.get_by_role("radio", name="5 stars").click()
            sheet.get_by_text("Read it").click()
            sheet.get_by_text("I own the print copy").click()
            expect(sheet).to_contain_text("Print copy only. Not in your Dropbox.")
            r.shot(page, "26-gap-card")
            page.keyboard.press("Escape")
            gap = page.locator(".issue.is-missing")
            expect(gap).to_have_class(re.compile("is-print"))
            expect(gap).to_contain_text("Print copy only")
            expect(gap).to_contain_text("Read in print")
            expect(page.locator(".check-box.is-print.has-print")).to_have_count(1)
            expect(page.locator(".run-summary")).to_contain_text("1 more in print")
            expect(page.locator(".card-fields")).to_contain_text("2 in print")
            page.wait_for_timeout(300)
            r.shot(page, "27-series-checklist", full=True)

        _()

        @step("notes a run of print copies at once")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Hellboy").click()
            page.get_by_role("button", name="More series options").click()
            page.get_by_role("menuitem", name="Note print copies").click()
            dialog = page.get_by_role("dialog", name="Print copies")
            dialog.get_by_role("textbox").fill("3-4")
            expect(dialog).to_contain_text("2 issues: #3–4")
            dialog.get_by_text("I’ve read them too").click()
            r.shot(page, "28-print-copies")
            dialog.get_by_role("button", name="Save").click()
            expect(page.locator(".toast")).to_contain_text("Noted 2 print copies")
            expect(page.locator(".issue.is-missing.is-print")).to_have_count(2)
            expect(page.locator(".check-box.is-print")).to_have_count(2)

        _()

        @step("gaps view separates print copies from true wants")
        def _():
            page.get_by_role("link", name="Gaps", exact=True).first.click()
            expect(page.locator(".gap-row")).to_have_count(3)
            expect(page.locator(".gap-row", has_text="Saga")).to_contain_text("In print #3")
            expect(page.locator(".lede")).to_contain_text("3 of them on your print shelf")
            page.get_by_text("Leave out issues I own in print").click()
            expect(page.locator(".gap-row")).to_have_count(1)
            expect(page.locator(".gap-row")).to_contain_text("Uncanny X-Men")
            page.get_by_text("Leave out issues I own in print").click()
            expect(page.locator(".gap-row")).to_have_count(3)

        _()

        @step("bookmarks a page while reading and jumps back to it from Home")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            page.get_by_role("button", name="Read Saga No. 1").click()
            expect(page.locator(".page-img").first).to_be_visible(timeout=20000)
            page.keyboard.press("ArrowRight")
            expect(page.locator(".reader-count")).to_contain_text("2–3 / 6")
            page.keyboard.press("b")
            expect(page.locator(".toast")).to_contain_text("Bookmarked page 2")
            expect(page.locator(".reader-mark")).to_have_attribute("aria-pressed", "true")
            page.keyboard.press("g")
            expect(page.locator(".reader-marks")).to_contain_text("Page 2")
            expect(page.locator(".page-thumb.is-marked")).to_have_count(1)
            page.keyboard.press("Escape")
            page.keyboard.press("Escape")
            expect(page.locator(".reader")).to_have_count(0)
            deadline = time.time() + 20
            marks = {}
            while time.time() < deadline:
                col = fake.json_file("/Apps/Longbox/collection.json") or {}
                marks = {k: v for k, v in col.get("bookmarks", {}).items() if not v.get("deleted")}
                notes = col.get("notes", {})
                if marks and len(notes) >= 4:
                    break
                page.wait_for_timeout(300)
            assert len(marks) == 1 and list(marks.values())[0]["page"] == 1, marks
            assert any(n.get("rating") == 4 and n.get("print") for n in notes.values()), notes
            assert sum(1 for n in notes.values() if n.get("print") and n.get("read")) >= 3, notes
            page.goto(BASE + "#/")
            shelf = page.get_by_role("region", name="Bookmarks")
            expect(shelf).to_contain_text("Page 2 of 6")
            wait_covers(page, 4)
            page.wait_for_timeout(500)
            r.shot(page, "29-home-bookmarks")
            shelf.get_by_role("button", name="Open Saga #1 at page 2").click()
            expect(page.locator(".page-img").first).to_be_visible(timeout=20000)
            expect(page.locator(".reader-count")).to_contain_text("2–3 / 6")
            page.keyboard.press("Escape")
            page.goto(BASE + "#/bookmarks")
            note = page.get_by_role("textbox", name="Note for page 2")
            note.fill("Check the map")
            note.press("Enter")
            r.shot(page, "30-bookmarks")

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
            page.get_by_role("button", name="Read Saga No. 2").click()
            expect(page.locator(".page-img").first).to_be_visible(timeout=20000)
            for _i in range(2):
                page.keyboard.press("ArrowRight")
            expect(page.locator(".page-img.is-wide")).to_be_visible()
            expect(page.locator(".reader-count")).to_contain_text("4 / 6")
            page.wait_for_timeout(300)
            r.shot(page, "16-reader-wide-spread")
            page.mouse.move(720, 30)  # turning pages kept the controls hidden; the top edge brings them back
            page.get_by_role("button", name="Reading options").click()
            r.shot(page, "17-reader-options")
            page.get_by_role("radio", name="Scroll").click()
            expect(page.locator(".continuous")).to_be_visible()
            page.get_by_role("radio", name="One page").click()
            page.keyboard.press("Escape")
            page.keyboard.press("Escape")
            expect(page.locator(".reader")).to_have_count(0)

        _()

        @step("reader controls stay hidden while turning pages; Escape and the edges bring them back")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Hellboy").click()
            page.get_by_role("button", name=re.compile(r"^Read Hellboy.*No\. 1$")).click()
            reader = page.locator(".reader")
            on = re.compile(r"\bchrome-on\b")
            count = page.locator(".reader-count")
            expect(page.locator(".page-img").first).to_be_visible(timeout=20000)
            page.mouse.move(720, 450)
            expect(reader).not_to_have_class(on, timeout=6000)
            first = count.inner_text()
            page.keyboard.press("ArrowRight")
            expect(count).not_to_have_text(first)
            page.wait_for_timeout(400)
            expect(reader).not_to_have_class(on)
            second = count.inner_text()
            page.mouse.click(1300, 450)
            expect(count).not_to_have_text(second)
            page.wait_for_timeout(400)
            expect(reader).not_to_have_class(on)
            page.mouse.move(720, 895)
            expect(reader).to_have_class(on)
            r.shot(page, "33-reader-controls-at-edge")
            page.mouse.move(720, 450)
            expect(reader).not_to_have_class(on, timeout=4000)
            page.keyboard.press("Escape")
            expect(reader).to_have_class(on)
            page.keyboard.press("Escape")
            expect(page.locator(".reader")).to_have_count(0)

        _()

        @step("settings page, and finding missing covers")
        def _():
            page.goto(BASE + "#/settings")
            expect(page.locator(".root-path")).to_have_text("/Comics")
            # Another device would ask for the app key: Settings says how to build it in.
            expect(page.locator(".other-devices")).to_contain_text("VITE_DROPBOX_APP_KEY")
            expect(page.locator(".other-devices")).to_contain_text("abcdefghij12345")
            # How big Longbox's own files in Dropbox are.
            expect(page.locator(".synced-sizes")).to_contain_text(re.compile(r"Longbox’s files there come to [\d.]+ (KB|MB); [\d.]+ (KB|MB) of that is what it learned"))
            covers = page.locator(".settings-section", has=page.get_by_role("heading", name="Covers"))
            expect(covers).to_contain_text(re.compile(r"(\d+ of \d+|All \d+) comics have covers on this device"), timeout=15000)
            r.shot(page, "18-settings", full=True)
            covers.get_by_role("button", name="Clear covers").click()
            expect(covers).to_contain_text(re.compile(r"\b0 of \d+ comics have covers"))
            covers.get_by_role("button", name="Find missing covers").click()
            expect(covers).to_contain_text(re.compile(r"Made \d+ covers\."), timeout=60000)
            expect(covers).to_contain_text(re.compile(r"All \d+ comics have covers on this device"))
            expect(covers.locator(".cover-problems")).to_have_count(0)
            r.shot(page, "34-settings-covers")

        _()

        @step("library editing: dated names, titles, ratings, moving, publishers, tidying, custom covers")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Hellboy").click()
            # "1994-04 Hellboy - Seed of Destruction 02 (of 04).cbz" joined its series; the date is its cover date.
            page.get_by_role("button", name="No. 2: rating, print copy and bookmarks").click()
            sheet = page.get_by_role("dialog", name="Hellboy - Seed of Destruction No. 2")
            expect(sheet).to_contain_text("Cover date")
            expect(sheet).to_contain_text("April 1994")
            sheet.get_by_role("button", name="Add a title").click()
            sheet.get_by_role("textbox", name="Story title").fill("Seed of Destruction, Part Two")
            sheet.get_by_role("textbox", name="Story title").press("Enter")
            expect(sheet.get_by_role("heading", name="Seed of Destruction, Part Two")).to_be_visible()
            img = sheet.locator(".sheet-cover .cover img")
            img.wait_for(timeout=15000)
            before = img.get_attribute("src")
            sheet.locator("input[type=file]").set_input_files(os.path.join(ROOT, "e2e/fixtures/out/upload-cover.jpg"))
            expect(sheet.get_by_role("button", name="Use the original cover")).to_be_visible(timeout=10000)
            expect(img).not_to_have_attribute("src", before)
            deadline = time.time() + 10
            while not any(k.startswith("/apps/longbox/covers/custom/") for k in fake.files) and time.time() < deadline:
                page.wait_for_timeout(200)
            assert any(k.startswith("/apps/longbox/covers/custom/") for k in fake.files), "the custom cover never reached Dropbox"
            page.wait_for_timeout(300)
            r.shot(page, "35-custom-cover")
            page.keyboard.press("Escape")  # kept for now: the second device should pick it up
            expect(page.locator(".issue", has_text="Seed of Destruction, Part Two")).to_have_count(1)

            # Rate straight from a tile, filter by rating, and find it on the favorites shelf.
            tile = page.locator(".issue", has=page.get_by_role("button", name="No. 1: rating, print copy and bookmarks"))
            tile.hover()
            tile.get_by_role("radio", name="5 stars").click()
            expect(tile.get_by_role("radio", name="5 stars")).to_have_attribute("aria-checked", "true")
            page.get_by_role("button", name=re.compile(r"^Rated")).click()
            expect(page.locator(".issue-grid .issue:not(.is-missing)")).to_have_count(1)
            page.get_by_role("button", name=re.compile(r"^All")).click()
            page.goto(BASE + "#/")
            expect(page.get_by_role("region", name="Your favorites")).to_contain_text("Hellboy")

            # Move an issue to another series, follow it there, then undo.
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Akira").click()
            page.get_by_role("button", name=re.compile(r"^Options for Akira")).click()
            page.get_by_role("menuitem", name="Move to another series").click()
            move = page.get_by_role("dialog", name=re.compile(r"^Move Akira"))
            move.get_by_role("textbox", name="Find a series").fill("sag")
            r.shot(page, "36-move-to-series")
            move.get_by_role("button", name=re.compile(r"^Saga")).click()
            expect(page.locator(".series-title")).to_have_text("Saga")
            expect(page.locator(".toast")).to_contain_text("Moved Akira")
            page.get_by_role("button", name="Undo").click()
            expect(page.locator(".toast")).to_contain_text("Move undone")
            page.goto(BASE + "#/series")
            expect(page.locator(".series-card")).to_have_count(4)

            # Drag one series onto another, confirm, then undo.
            page.locator(".series-card", has_text="Akira").drag_to(page.locator(".series-card", has_text="Saga"))
            confirm = page.get_by_role("dialog", name="Move these issues?")
            expect(confirm).to_contain_text("Akira")
            confirm.get_by_role("button", name=re.compile(r"^Move 1 issue")).click()
            expect(page.locator(".series-card")).to_have_count(3)
            page.get_by_role("button", name="Undo").click()
            expect(page.locator(".series-card")).to_have_count(4)

            # Pick two series and merge them into one of them, then undo.
            page.get_by_role("button", name="Select series to merge or archive").click()
            page.get_by_role("checkbox", name=re.compile(r"^Akira")).click()
            page.get_by_role("checkbox", name=re.compile(r"^Saga")).click()
            bar = page.get_by_role("region", name="Selected")
            expect(bar).to_contain_text("2 series")
            bar.get_by_role("button", name="Merge into one series").click()
            merge = page.get_by_role("dialog", name=re.compile(r"Merge .* into one series"))
            expect(merge).to_contain_text("The series they’re in now")
            r.shot(page, "36b-merge-selected")
            merge.get_by_role("button", name=re.compile(r"^Saga")).click()
            expect(page.locator(".series-card")).to_have_count(3)
            expect(bar).to_have_count(0)
            page.get_by_role("button", name="Undo").click()
            expect(page.locator(".series-card")).to_have_count(4)

            # On a series page, pick issues and move them to another series, then undo.
            page.locator(".series-card", has_text="Saga").click()
            page.get_by_role("button", name="Select issues to move or archive").click()
            page.locator(".select-cover").first.click()
            bar = page.get_by_role("region", name="Selected")
            expect(bar).to_contain_text("1 issue")
            bar.get_by_role("button", name="Move to one series").click()
            move = page.get_by_role("dialog", name=re.compile(r"^Move Saga"))
            move.get_by_role("textbox", name="Find a series").fill("aki")
            move.get_by_role("button", name=re.compile(r"^Akira")).click()
            expect(page.locator(".toast")).to_contain_text("Moved Saga")
            expect(bar).to_have_count(0)
            page.get_by_role("button", name="Undo").click()
            page.goto(BASE + "#/series")
            expect(page.locator(".series-card")).to_have_count(4)

            # Archive a series from Select: it leaves the list, shows under Archived, and comes back on Restore.
            page.get_by_role("button", name="Select series to merge or archive").click()
            page.get_by_role("checkbox", name=re.compile(r"^Akira")).click()
            bar = page.get_by_role("region", name="Selected")
            bar.get_by_role("button", name="Archive").click()
            expect(page.locator(".toast")).to_contain_text("Archived Akira")
            expect(page.locator(".toast")).to_contain_text("The files stay in Dropbox")
            expect(page.locator(".series-card")).to_have_count(3)
            page.get_by_role("button", name="Tidy up the library").click()
            page.get_by_role("menuitem", name="Archived (1)").click()
            expect(page.get_by_role("heading", name=re.compile(r"^Archived"))).to_be_visible()
            archived_series = page.get_by_role("region", name="Archived series")
            expect(archived_series.locator(".series-card")).to_have_count(1)
            r.shot(page, "36c-archived")
            # Its series page says it's archived; Restore there puts it back.
            archived_series.locator(".series-card").click()
            expect(page.locator(".archived-banner")).to_contain_text("This series is archived")
            page.locator(".archived-banner").get_by_role("button", name="Restore").click()
            expect(page.locator(".archived-banner")).to_have_count(0)
            page.goto(BASE + "#/series")
            expect(page.locator(".series-card")).to_have_count(4)

            # Archive one issue from a series page's Select, then restore it from the Archived page.
            page.locator(".series-card", has_text="Saga").click()
            page.get_by_role("button", name="Select issues to move or archive").click()
            page.locator(".select-cover").first.click()
            bar = page.get_by_role("region", name="Selected")
            bar.get_by_role("button", name="Archive").click()
            expect(page.locator(".toast")).to_contain_text("Archived Saga")
            page.goto(BASE + "#/archived")
            archived_issues = page.get_by_role("region", name="Archived issues")
            expect(archived_issues.locator(".issue")).to_have_count(1)
            archived_issues.get_by_role("button", name=re.compile(r"^Restore Saga")).click()
            expect(page.get_by_role("heading", name="Nothing archived")).to_be_visible()
            page.goto(BASE + "#/series")
            expect(page.locator(".series-card")).to_have_count(4)

            # Publishers: merge two, then undo.
            page.get_by_role("button", name="Tidy up the library").click()
            page.get_by_role("menuitem", name="Merge publishers").click()
            pubs = page.get_by_role("dialog", name="Publishers")
            pubs.get_by_role("checkbox", name=re.compile(r"^Kodansha")).check()
            pubs.get_by_role("checkbox", name=re.compile(r"^Image")).check()
            pubs.locator(".publisher-merge input").fill("Image")
            r.shot(page, "37-publishers")
            pubs.get_by_role("button", name="Merge").click()
            expect(pubs.get_by_role("checkbox", name=re.compile(r"^Kodansha"))).to_have_count(0)
            page.get_by_role("button", name="Undo").click()
            expect(pubs.get_by_role("checkbox", name=re.compile(r"^Kodansha"))).to_have_count(1)
            pubs.get_by_role("button", name="Done").click()

            # The tidy tools report a tidy library.
            page.get_by_role("button", name="Tidy up the library").click()
            page.get_by_role("menuitem", name="Find duplicates").click()
            dups = page.get_by_role("dialog", name="Find duplicates")
            expect(dups).to_contain_text("None found")
            expect(dups).to_contain_text("Every issue is here once")
            page.keyboard.press("Escape")
            page.get_by_role("button", name="Tidy up the library").click()
            page.get_by_role("menuitem", name="Clean up names").click()
            expect(page.get_by_role("dialog", name="Clean up names")).to_contain_text("Every series name looks tidy")
            page.keyboard.press("Escape")

        _()

        @step("ComicVine covers for missing issues and for files that can't give one")
        def _():
            # Saga 4's file stops downloading and its shared cover is gone, so only ComicVine can show it.
            saga4 = "/comics/image/saga (2012)/saga 004 (2012) (digital).cbz"
            fake.unreadable.add(saga4)
            fake.files.pop(f"/apps/longbox/covers/{content_hash(fake.files[saga4]['data'])}.jpg", None)
            page.goto(BASE + "#/settings")
            covers = page.locator(".settings-section", has=page.get_by_role("heading", name="Covers"))
            covers.get_by_role("button", name="Clear covers").click()
            expect(covers).to_contain_text(re.compile(r"\b0 of \d+ comics have covers"))
            section = page.locator(".settings-section", has=page.get_by_role("heading", name="ComicVine"))
            section.get_by_placeholder("ComicVine API key").fill("0123456789abcdef0123456789abcdef01234567")
            section.get_by_role("button", name="Save key").click()
            expect(section).to_contain_text("Key works.")

            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            tile4 = page.locator(".issue", has=page.get_by_role("button", name=re.compile(r"^(Read|Continue) Saga No\. 4$")))
            expect(tile4.locator(".cover-blank")).to_be_visible(timeout=20000)
            expect(page.locator(".issue.is-missing .missing-cover")).to_have_count(0)
            page.get_by_role("button", name="More series options").click()
            page.get_by_role("menuitem", name="Match on ComicVine").click()
            match = page.get_by_role("dialog", name="Match on ComicVine")
            match.get_by_role("button", name=re.compile(r"^Saga")).click()
            expect(page.locator(".toast")).to_contain_text("Matched to Saga (2012): 4 issues")

            # The missing issue shows ComicVine's cover, and so does the comic whose file can't give one.
            gap = page.locator(".issue.is-missing .missing-cover")
            expect(gap).to_have_attribute("src", "https://comicvine.gamespot.com/a/uploads/scale_medium/6/67663/saga-3.jpg", timeout=10000)
            expect(tile4.locator(".cover img")).to_have_attribute("src", re.compile(r"/scale_medium/6/67663/saga-4\.jpg$"))
            expect(page.locator(".cv-credit")).to_contain_text("ComicVine")
            expect(page.locator(".issue:not(.is-missing) .cover img")).to_have_count(3, timeout=20000)
            assert cv.count("issues") == 1, cv.calls
            deadline = time.time() + 10
            while not any(u.endswith("/saga-3.jpg") for u in cv.images) and time.time() < deadline:
                page.wait_for_timeout(200)
            assert any(u.endswith("/saga-3.jpg") for u in cv.images), cv.images
            assert not any("blank" in u for u in cv.images), cv.images
            page.wait_for_timeout(500)
            r.shot(page, "38-comicvine-covers", full=True)

            page.locator(".issue.is-missing .missing-slot").click()
            sheet = page.get_by_role("dialog", name="Saga No. 3")
            expect(sheet.locator(".sheet-cv-cover")).to_have_attribute("src", re.compile(r"saga-3\.jpg$"))
            expect(sheet).to_contain_text("Cover from ComicVine")
            r.shot(page, "39-comicvine-sheet")
            page.keyboard.press("Escape")
            page.get_by_role("button", name="No. 4: rating, print copy and bookmarks").click()
            expect(page.get_by_role("dialog", name="Saga No. 4")).to_contain_text("Cover from ComicVine. The file moved or was deleted")
            page.keyboard.press("Escape")

            # The covers sync, packed, without the placeholder for No. 2.
            deadline = time.time() + 15
            while time.time() < deadline:
                vol = ((fake.meta_json() or {}).get("cv") or {}).get("91234") or {}
                if vol.get("covers"):
                    break
                page.wait_for_timeout(300)
            assert vol.get("covers") == {
                "1": "scale_medium/6/67663/saga-1.jpg",
                "3": "scale_medium/6/67663/saga-3.jpg",
                "4": "scale_medium/6/67663/saga-4.jpg",
            }, vol

            page.get_by_role("button", name="More series options").click()
            page.get_by_role("menuitem", name="Refresh from ComicVine").click()
            expect(page.locator(".toast")).to_contain_text("Updated from ComicVine: 4 issues, 3 covers")
            assert cv.count("volume") == 2 and cv.count("issues") == 2, cv.calls
            refreshed = [q for k, q in cv.calls if k in ("volume", "issues")][-2:]
            assert all("t" in q for q in refreshed), refreshed  # past the day-long cache
            expect(gap).to_have_count(1)
            fake.unreadable.discard(saga4)

            # Official covers: the issues you have show ComicVine's cover instead of their first page.
            tile1 = page.locator(".issue", has=page.get_by_role("button", name=re.compile(r"^(Read|Continue) Saga No\. 1$")))
            expect(tile1.locator(".cover img")).to_have_attribute("src", re.compile(r"^blob:"))
            page.get_by_role("button", name="More series options").click()
            page.get_by_role("menuitem", name="Use official covers").click()
            expect(tile1.locator(".cover img")).to_have_attribute("src", re.compile(r"/scale_medium/6/67663/saga-1\.jpg$"), timeout=10000)
            page.wait_for_timeout(500)
            r.shot(page, "38b-official-covers", full=True)
            # A missing issue links to Midtown Comics for the issue and its collected editions.
            page.locator(".issue.is-missing .missing-slot").click()
            sheet = page.get_by_role("dialog", name="Saga No. 3")
            expect(sheet.get_by_role("link", name="this issue")).to_have_attribute("href", "https://www.midtowncomics.com/search?q=Saga%20%233")
            expect(sheet.get_by_role("link", name="collected editions")).to_have_attribute("href", "https://www.midtowncomics.com/search?q=Saga%20TP")
            r.shot(page, "39b-buy-missing")
            page.keyboard.press("Escape")
            page.get_by_role("button", name="More series options").click()
            page.get_by_role("menuitem", name="Use first pages as covers").click()
            expect(tile1.locator(".cover img")).to_have_attribute("src", re.compile(r"^blob:"), timeout=10000)

        _()

        @step("ComicVine descriptions, characters, and storylines across series")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            # Matched in the last step: ComicVine's description (without its appendix) and cast.
            about = page.get_by_role("region", name="About the series")
            expect(about).to_contain_text("Space opera about two soldiers")
            expect(about).not_to_contain_text("Collected Editions")
            expect(page.locator(".card-fields")).to_contain_text("Alana")

            # An issue card looks the issue up: what it's about, who's in it, its storyline.
            page.get_by_role("button", name="No. 1: rating, print copy and bookmarks").click()
            sheet = page.get_by_role("dialog", name="Saga No. 1")
            about1 = sheet.get_by_role("region", name="About this issue")
            expect(about1).to_contain_text("flee with their newborn daughter", timeout=10000)
            expect(about1.get_by_role("link", name="Hazel")).to_be_visible()
            expect(about1.get_by_role("link", name="Saga Chapter One")).to_be_visible()
            r.shot(page, "40-issue-about")
            page.keyboard.press("Escape")

            # Look up the rest of the series' issues in one go.
            page.get_by_role("button", name="More series options").click()
            page.get_by_role("menuitem", name=re.compile(r"^Look up \d+ issues? on ComicVine")).click()
            expect(page.locator(".toast")).to_contain_text("on ComicVine")
            deadline = time.time() + 15
            while not all(any(k == "issue" and q.get("id") == str(700000 + n) for k, q in cv.calls) for n in (1, 2, 4)) and time.time() < deadline:
                page.wait_for_timeout(300)
            assert all(any(k == "issue" and q.get("id") == str(700000 + n) for k, q in cv.calls) for n in (1, 2, 4)), cv.calls
            expect(page.locator(".issue", has_text="No. 2")).to_contain_text("Chapter Two", timeout=10000)

            # Search by character, from ComicVine's issue details and from file tags.
            box = page.get_by_role("searchbox", name="Search your collection")
            box.fill("lying cat")
            page.locator(".chip", has_text="Lying Cat").click()
            expect(page.locator(".page-title")).to_have_text("Lying Cat")
            expect(page.locator(".issue", has_text="No. 4")).to_have_count(1)
            box.fill("abe sapien")
            page.locator(".chip", has_text="Abe Sapien").click()
            expect(page.locator(".creator-series")).to_contain_text("Hellboy")
            expect(page.get_by_role("region", name="Storylines")).to_contain_text("Seed of Destruction")
            page.wait_for_timeout(400)
            r.shot(page, "46-character", full=True)
            page.goto(BASE + "#/characters")
            expect(page.locator(".creator-row", has_text="B.P.R.D.")).to_contain_text("Team")

            # Storylines: one from tags, one ComicVine found in the issue details.
            page.goto(BASE + "#/storylines")
            expect(page.locator(".storyline-card", has_text="Seed of Destruction")).to_contain_text("From your files’ tags")
            page.locator(".storyline-card", has_text="Saga Chapter One").click()
            # Opening it fetches the whole storyline, including the issue you don't have.
            expect(page.locator(".storyline-order .order-row")).to_have_count(4, timeout=10000)
            expect(page.locator(".order-row.is-missing")).to_contain_text("Saga No. 3")
            expect(page.locator(".storyline-progress")).to_contain_text("3 of 4 issues on hand")

            # Add a crossover by name: it runs through a series that isn't matched and one you don't have.
            page.goto(BASE + "#/storylines")
            page.get_by_role("button", name="Add a storyline").first.click()
            add = page.get_by_role("dialog", name="Add a storyline")
            # Found in ComicVine's list of storylines by name (its search finds nothing for this one).
            add.get_by_role("textbox", name="Storyline to look up").fill("Secret Wars")
            add.get_by_role("button", name="Search").click()
            expect(add.get_by_role("button", name=re.compile(r"^Secret Wars Marvel"))).to_be_visible()
            add.get_by_role("textbox", name="Storyline to look up").fill("Days of Future")
            add.get_by_role("button", name="Search").click()
            add.get_by_role("button", name=re.compile(r"^Days of Future Past")).click()
            expect(page.locator(".series-title")).to_have_text("Days of Future Past")
            rows = page.locator(".storyline-order .order-row")
            expect(rows).to_have_count(3)
            expect(rows.nth(0)).to_contain_text("Uncanny X-Men No. 141")
            expect(rows.nth(1)).to_contain_text("Uncanny X-Men No. 142")
            expect(rows.nth(2)).to_contain_text("Excalibur No. 52")
            expect(rows.nth(2).locator(".order-cv-cover")).to_have_attribute("src", re.compile(r"excalibur-52\.jpg$"))
            expect(page.locator(".storyline-progress")).to_contain_text("2 of 3 issues on hand")
            expect(page.locator(".storyline-head")).not_to_contain_text("Collected Editions")
            page.wait_for_timeout(400)
            r.shot(page, "41-storyline", full=True)

            # Reading from the storyline follows its order.
            rows.nth(0).get_by_role("button", name=re.compile(r"^(Read|Continue|Read again)$")).click()
            expect(page.locator(".page-img").first).to_be_visible(timeout=20000)
            page.keyboard.press("End")
            page.keyboard.press("ArrowRight")
            end = page.get_by_role("region", name="End of issue")
            nxt = end.get_by_role("button", name=re.compile(r"^Next in Days of Future Past: Uncanny X-Men No\. 142"))
            expect(nxt).to_be_visible()
            r.shot(page, "42-reader-next-in-storyline")
            nxt.click()
            expect(page.get_by_role("dialog", name=re.compile("Reading Uncanny X-Men No. 142"))).to_be_visible()
            expect(page.locator(".page-img").first).to_be_visible(timeout=20000)
            page.keyboard.press("End")
            page.keyboard.press("ArrowRight")
            expect(end).to_contain_text("That’s the last issue of Days of Future Past in your collection")
            for _try in range(3):
                if page.locator(".reader").count() == 0:
                    break
                page.keyboard.press("Escape")
                page.wait_for_timeout(300)
            expect(page.locator(".reader")).to_have_count(0)

            # Take it off your storylines, then undo.
            page.get_by_role("button", name="More storyline options").click()
            page.get_by_role("menuitem", name="Take off my storylines").click()
            expect(page.get_by_role("heading", name="Days of Future Past is off your storylines")).to_be_visible()
            page.get_by_role("button", name="Undo").click()
            expect(page.locator(".series-title")).to_have_text("Days of Future Past")
            page.goto(BASE + "#/storylines")
            expect(page.locator(".storyline-card")).to_have_count(3)
            expect(page.locator(".storyline-card", has_text="Days of Future Past")).to_contain_text("2 series")
            # Suggestions: storylines you've started come first.
            expect(page.get_by_role("heading", name="Suggested for you")).to_be_visible()
            page.wait_for_timeout(600)
            r.shot(page, "43-storylines", full=True)
            page.goto(BASE + "#/settings")
            details = page.locator(".settings-section", has=page.get_by_role("heading", name="Issue details"))
            expect(details).to_contain_text(re.compile(r"3 of 3 issues in matched series have their details"))
            r.shot(page, "47-settings-comicvine", full=True)

        _()

        @step("reading lists: import a CBL, change the order, read on, save it, add an issue")
        def _():
            cbl = os.path.join(SHOTS, "x-men-classics.cbl")
            os.makedirs(SHOTS, exist_ok=True)
            with open(cbl, "w", encoding="utf-8") as fh:
                fh.write(
                    '<?xml version="1.0"?><ReadingList><Name>X-Men Classics</Name><Books>'
                    '<Book Series="Uncanny X-Men" Number="142" Volume="1963" Year="1981" />'
                    '<Book Series="Excalibur" Number="52" Volume="1988" Year="1992" />'
                    '<Book Series="Uncanny X-Men" Number="141" Volume="1963" Year="1981" />'
                    "</Books></ReadingList>"
                )
            page.goto(BASE + "#/storylines")
            page.get_by_role("navigation", name="Reading orders").get_by_role("link", name="Reading lists").click()
            expect(page.get_by_role("heading", name="No reading lists yet")).to_be_visible()
            with page.expect_file_chooser() as chooser:
                page.get_by_role("button", name="Import CBL").first.click()
            chooser.value.set_files(cbl)
            expect(page.locator(".series-title")).to_have_text("X-Men Classics", timeout=10000)
            rows = page.locator(".storyline-order .order-row")
            expect(rows).to_have_count(3)
            expect(rows.nth(1)).to_contain_text("Excalibur No. 52")
            expect(rows.nth(1)).to_contain_text("Not in your Dropbox")
            expect(page.locator(".storyline-progress")).to_contain_text("2 of 3 issues on hand")

            # Put #141 first: its up button twice, then the arrow keys on a handle.
            page.get_by_role("button", name="Change order").click()
            page.get_by_role("button", name="Move Uncanny X-Men #141 up").click()
            page.get_by_role("button", name="Move Uncanny X-Men #141 up").click()
            expect(rows.nth(0)).to_contain_text("Uncanny X-Men No. 141")
            # At the top its up button does nothing, but keeps the focus.
            expect(page.get_by_role("button", name="Move Uncanny X-Men #141 up")).to_be_focused()
            expect(page.get_by_role("button", name="Move Uncanny X-Men #141 up")).to_have_attribute("aria-disabled", "true")
            page.get_by_role("button", name=re.compile(r"^Move Excalibur No\. 52: drag")).focus()
            page.keyboard.press("ArrowDown")
            expect(rows.nth(2)).to_contain_text("Excalibur No. 52")
            # Take one out, and Undo.
            page.get_by_role("button", name="Take Excalibur No. 52 out of the list").click()
            expect(rows).to_have_count(2)
            # Focus goes on to the row before it (it was the last).
            expect(page.get_by_role("button", name="Take Uncanny X-Men #142 out of the list")).to_be_focused()
            page.get_by_role("button", name="Undo").click()
            expect(rows).to_have_count(3)
            page.get_by_role("button", name="Done").click()
            r.shot(page, "60-reading-list", full=True)

            # Saved to Dropbox in lists.json.
            deadline = time.time() + 15
            saved = None
            while time.time() < deadline:
                saved = fake.json_file("/Apps/Longbox/lists.json")
                if saved and any(l.get("name") == "X-Men Classics" and l["items"][0]["number"] == "141" for l in saved["lists"].values()):
                    break
                page.wait_for_timeout(400)
            assert saved and any(l.get("name") == "X-Men Classics" for l in saved["lists"].values()), saved

            # Reading from the list goes on to the next issue in it.
            rows.nth(0).get_by_role("button", name=re.compile(r"^(Read|Continue|Read again)$")).click()
            expect(page.locator(".page-img").first).to_be_visible(timeout=20000)
            page.keyboard.press("End")
            page.keyboard.press("ArrowRight")
            end = page.get_by_role("region", name="End of issue")
            expect(end.get_by_role("button", name=re.compile(r"^Next in X-Men Classics: Uncanny X-Men No\. 142"))).to_be_visible()
            r.shot(page, "61-reader-next-in-list")
            for _try in range(3):
                if page.locator(".reader").count() == 0:
                    break
                page.keyboard.press("Escape")
                page.wait_for_timeout(300)

            # Save it back out as CBL.
            page.get_by_role("button", name="More list options").click()
            with page.expect_download() as dl:
                page.get_by_role("menuitem", name="Save as a CBL file").click()
            text = open(dl.value.path(), encoding="utf-8").read()
            assert "<Name>X-Men Classics</Name>" in text and text.index('Number="141"') < text.index('Number="142"'), text

            # Add an issue from its menu.
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            page.get_by_role("button", name="Options for Saga #1").click()
            page.get_by_role("menuitem", name="Add to a reading list").click()
            page.get_by_role("dialog", name="Add Saga #1 to a reading list").get_by_role("button", name=re.compile("X-Men Classics")).click()
            expect(page.locator(".toast")).to_contain_text("Added Saga #1 to X-Men Classics")
            page.goto(BASE + "#/lists")
            expect(page.locator(".storyline-card", has_text="X-Men Classics")).to_contain_text("3 of 4 issues on hand")

        _()

        @step("notes and marginalia: off until turned on, then on series and issues, marked under covers, found and exported")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            expect(page.locator(".series-title")).to_have_text("Saga")
            expect(page.get_by_role("region", name="Notes on the series")).to_have_count(0)
            expect(page.get_by_role("button", name=re.compile("^Has notes"))).to_have_count(0)

            page.goto(BASE + "#/settings")
            section = page.locator(".settings-section", has_text="Notes and marginalia")
            expect(section).to_contain_text("Nothing about notes shows anywhere")
            section.get_by_role("radio", name="On").click()
            expect(section).to_contain_text("Nothing is ever drawn on the cover")
            expect(page.locator(".nav").get_by_role("link", name="Notes")).to_be_visible()

            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            panel = page.get_by_role("region", name="Notes on the series")
            panel.get_by_role("button", name="Add a note", exact=True).click()
            panel.get_by_label("Note", exact=True).fill("Vaughan frames the run as **Hazel's** memoir.\n\n> Narration from the future.")
            panel.get_by_label("Tags, separated by commas").fill("Narration, memoir")
            panel.get_by_role("button", name="Save note").click()
            expect(panel.locator(".note-item")).to_have_count(1)
            expect(panel.locator(".note-text strong")).to_have_text("Hazel's")
            expect(panel.locator(".note-text blockquote")).to_have_text("Narration from the future.")
            expect(panel.locator(".tag-chip")).to_have_text(["#narration", "#memoir"])

            page.get_by_role("button", name="No. 1: rating, print copy and bookmarks").click()
            sheet = page.get_by_role("dialog", name="Saga No. 1")
            sheet.get_by_role("button", name="Add a note").click()
            sheet.get_by_label("Note", exact=True).fill("The opening line is spoken over a birth.")
            sheet.get_by_label("Tags, separated by commas").fill("narr")
            sheet.get_by_role("button", name="#narration").click()
            expect(sheet.get_by_label("Tags, separated by commas")).to_have_value("narration, ")
            sheet.get_by_role("button", name="Save note").click()
            expect(sheet.locator(".note-item")).to_have_count(1)
            page.wait_for_timeout(300)
            r.shot(page, "25b-issue-note")
            sheet.get_by_role("button", name="Close").click()

            # The mark sits in the caption under the cover, never on it.
            tile = page.locator(".issue-cell").first
            expect(tile.locator(".issue-caption .notes-mark")).to_contain_text("1")
            expect(tile.locator(".issue-mat .notes-mark")).to_have_count(0)
            page.get_by_role("button", name=re.compile("^Has notes")).click()
            expect(page.locator(".issue-cell")).to_have_count(1)
            wait_covers(page, 1)
            page.wait_for_timeout(500)
            r.shot(page, "25c-series-notes", full=True)

            page.goto(BASE + "#/series")
            expect(page.locator(".series-card", has_text="Saga").locator(".notes-mark")).to_contain_text("2")

            page.goto(BASE + "#/notes")
            expect(page.locator(".note-item")).to_have_count(2)
            page.get_by_label("Tag").select_option("narration")
            expect(page.locator(".note-item")).to_have_count(2)
            page.get_by_label("Find words in your notes").fill("birth")
            expect(page.locator(".note-item")).to_have_count(1)
            expect(page.locator(".note-about")).to_contain_text("Saga #1")
            page.get_by_label("Find words in your notes").fill("")
            r.shot(page, "25d-notes-page", full=True)
            with page.expect_download() as dl:
                page.get_by_role("button", name="Markdown", exact=True).click()
            md = open(dl.value.path(), encoding="utf-8").read()
            assert "## Saga" in md and "### The series" in md and "### Saga \\#1" in md, md
            assert "*Saga*" in md and "The opening line is spoken over a birth." in md and "#narration" in md, md
            with page.expect_download() as dl2:
                page.get_by_role("button", name="JSON", exact=True).click()
            data = json.load(open(dl2.value.path(), encoding="utf-8"))
            assert data["format"] == "longbox-notes" and len(data["notes"]) == 2, data
            assert all(n["citation"]["mla"] for n in data["notes"]), data

            page.goto(BASE + "#/search?q=birth")
            expect(page.get_by_role("region", name="Notes")).to_contain_text("spoken over a birth")

            # A bookmark's note becomes a note on its page.
            page.goto(BASE + "#/bookmarks")
            page.get_by_role("button", name="Turn into a page note").click()
            expect(page.locator(".toast")).to_contain_text("is now a note")
            expect(page.get_by_role("textbox", name="Note for page 2")).to_have_value("")

            # In the reader: notes on a page and on a box over a panel, hidden until asked for.
            page.get_by_role("button", name="Open page 2").click()
            expect(page.locator(".page-img").first).to_be_visible(timeout=20000)
            expect(page.locator(".reader-count")).to_contain_text(re.compile(r"^2"))
            expect(page.locator(".note-box")).to_have_count(0)
            page.keyboard.press("n")
            notes = page.get_by_role("dialog", name="Notes")
            first = notes.get_by_role("region", name="Page 2", exact=True)
            expect(first.locator(".note-item")).to_contain_text("Check the map")
            first.get_by_role("button", name="Note on this page").click()
            first.get_by_label("Note", exact=True).fill("The map reappears on the last page.")
            first.get_by_role("button", name="Save note").click()
            expect(first.locator(".note-item")).to_have_count(2)
            first.get_by_role("button", name="Mark a region").click()
            expect(notes).to_have_count(0)
            expect(page.locator(".reader-drawing")).to_be_visible()
            frame = page.locator(".page-frame").first.bounding_box()
            page.mouse.move(frame["x"] + frame["width"] * 0.2, frame["y"] + frame["height"] * 0.25)
            page.mouse.down()
            page.mouse.move(frame["x"] + frame["width"] * 0.7, frame["y"] + frame["height"] * 0.6, steps=6)
            page.mouse.up()
            region = notes.get_by_role("region", name="New note on page 2")
            expect(region.locator("img.note-crop")).to_be_visible()
            region.get_by_label("Note", exact=True).fill("The balloon's tail points off panel.")
            region.get_by_label("Tags, separated by commas").fill("balloons")
            region.get_by_role("button", name="Save note").click()
            expect(first.locator(".note-item")).to_have_count(3)
            # The box just written shows; the others stay hidden until O.
            expect(page.locator(".note-box")).to_have_count(1)
            page.keyboard.press("o")
            expect(notes.get_by_label("Show boxes on the page")).to_be_checked()
            expect(page.locator(".note-box .note-box-n")).to_have_text("3")
            # Printed page numbers: page 2 of the file is printed page 1.
            notes.get_by_role("button", name="Set printed page numbers").click()
            notes.get_by_label("The printed page number on page 2").fill("1")
            notes.get_by_role("button", name="Save", exact=True).click()
            expect(notes.get_by_role("region", name="Page 2 (printed p. 1)")).to_be_visible()
            page.wait_for_timeout(400)
            r.shot(page, "25e-reader-notes")
            page.keyboard.press("g")
            expect(page.locator(".page-thumb-notes")).to_have_count(1)
            page.keyboard.press("Escape")
            page.keyboard.press("Escape")
            page.keyboard.press("Escape")
            expect(page.locator(".reader")).to_have_count(0)

            deadline = time.time() + 20
            crops = []
            while time.time() < deadline:
                crops = [rec for low, rec in fake.files.items() if low.startswith("/apps/longbox/annotation-images/")]
                if crops:
                    break
                page.wait_for_timeout(300)
            assert len(crops) == 1 and crops[0]["data"][:3] == b"\xff\xd8\xff", crops

            page.goto(BASE + "#/notes")
            expect(page.locator(".note-item")).to_have_count(5)
            page.get_by_label("Notes on", exact=True).select_option("page")
            expect(page.locator(".note-item")).to_have_count(3)
            box = page.locator(".note-item", has_text="balloon's tail")
            expect(box.locator(".note-where")).to_contain_text("Box on page 2 (printed p. 1)")
            expect(box.locator("img.note-crop")).to_be_visible()
            with page.expect_download() as dl3:
                page.get_by_role("button", name="JSON", exact=True).click()
            data = json.load(open(dl3.value.path(), encoding="utf-8"))
            boxed = [n for n in data["notes"] if n.get("region")]
            assert len(boxed) == 1 and boxed[0]["page"] == {"file": 2, "printed": 1, "cite": "p. 1"}, data
            assert boxed[0]["image"].startswith("/Apps/Longbox/annotation-images/"), boxed
            r.shot(page, "25f-notes-pages", full=True)
            # The full export: Markdown with the box's image in a ZIP, and the citation files.
            import zipfile
            with page.expect_download() as dl4:
                page.get_by_role("button", name="Markdown and images (ZIP)").click()
            with zipfile.ZipFile(dl4.value.path()) as z:
                names = z.namelist()
                box_id = boxed[0]["id"]
                assert f"images/{box_id}.jpg" in names and "notes.md" in names and "references/biblatex.bib" in names, names
                assert z.read(f"images/{box_id}.jpg")[:3] == b"\xff\xd8\xff"
                zmd = z.read("notes.md").decode("utf-8")
                assert f"](images/{box_id}.jpg)" in zmd and "citation_style: MLA 9" in zmd, zmd
            with page.expect_download() as dl5:
                page.get_by_role("button", name="biblatex").click()
            bib = open(dl5.value.path(), encoding="utf-8").read()
            assert bib.startswith("@book{") and "series" in bib and "Saga" in bib, bib
            with page.expect_download() as dl6:
                page.get_by_role("button", name="RIS").click()
            assert open(dl6.value.path(), encoding="utf-8").read().startswith("TY  - BOOK"), "RIS"
            # Chicago 17, chosen in Settings, and the PDF notebook laid out in it.
            page.goto(BASE + "#/settings")
            page.get_by_role("radiogroup", name="Citation style").get_by_role("radio", name="Chicago 17").click()
            expect(page.get_by_role("radiogroup", name="Citation style").get_by_role("radio", name="Chicago 17")).to_have_attribute("aria-checked", "true")
            page.goto(BASE + "#/notes")
            expect(page.locator(".notes-export")).to_contain_text("Citations in Chicago 17")
            # (Ends with a value: Playwright calls a function an expression ends with.)
            page.evaluate("window.__printed = 0; window.print = () => { window.__printed++; }; 0")
            page.get_by_role("button", name="PDF notebook").click()
            notebook = page.locator(".print-notebook")
            expect(notebook).to_be_visible()
            expect(notebook.locator(".notebook-cite").first).to_contain_text("Saga")
            expect(notebook.locator("img.notebook-crop")).to_have_count(1)
            deadline = time.time() + 15
            while page.evaluate("window.__printed") != 1 and time.time() < deadline:
                page.wait_for_timeout(200)
            assert page.evaluate("window.__printed") == 1, "the print dialog wasn't opened exactly once"
            r.shot(page, "25g-notes-notebook", full=False)
            notebook.get_by_role("button", name="Close").click()
            expect(notebook).to_have_count(0)
            page.goto(BASE + "#/settings")
            page.get_by_role("radiogroup", name="Citation style").get_by_role("radio", name="MLA 9").click()
            # The bookmark keeps a short note of its own again, for the second device later.
            page.goto(BASE + "#/bookmarks")
            bm = page.get_by_role("textbox", name="Note for page 2")
            bm.fill("Check the map")
            bm.press("Enter")

            # Who a note is about, and the words quoted: on the issue card, then on the character's page.
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            page.get_by_role("button", name="No. 1: rating, print copy and bookmarks").click()
            sheet = page.get_by_role("dialog", name="Saga No. 1")
            sheet.get_by_role("button", name="Add a note").click()
            sheet.get_by_role("button", name="Add a quotation").click()
            sheet.get_by_label("Quotation: the exact words from a balloon or caption").fill("This is how an idea becomes real.")
            sheet.get_by_label("Note", exact=True).fill("Hazel names the series' theme.")
            sheet.get_by_role("button", name="Say who or what it’s about").click()
            sheet.locator(".note-tag-suggestions").get_by_role("button", name=re.compile("^Hazel")).click()
            expect(sheet.get_by_role("list", name="This note is about")).to_contain_text("Hazel")
            sheet.get_by_label("About (characters, creators, storylines, series)").fill("Vaugh")
            sheet.locator(".note-tag-suggestions").get_by_role("button", name=re.compile("^Brian K. Vaughan")).click()
            sheet.get_by_role("button", name="Save note").click()
            item = sheet.locator(".note-item", has_text="Hazel names")
            expect(item.locator(".note-quote")).to_contain_text("This is how an idea becomes real.")
            expect(item.locator(".note-subjects")).to_contain_text("Brian K. Vaughan")
            r.shot(page, "25h-note-subjects")
            item.locator(".note-subjects").get_by_role("link", name="Hazel").click()
            about_hazel = page.get_by_role("region", name="Notes about Hazel")
            expect(about_hazel.locator(".note-item")).to_have_count(1)
            expect(about_hazel.locator(".note-about")).to_contain_text("Saga #1")
            about_hazel.get_by_role("button", name="Add a note on Hazel").click()
            about_hazel.get_by_label("Note", exact=True).fill("Narrates from adulthood; never seen as an adult on the page.")
            about_hazel.get_by_role("button", name="Save note").click()
            expect(about_hazel.locator(".note-item")).to_have_count(2)
            r.shot(page, "25i-character-notes", full=True)

            page.goto(BASE + "#/notes")
            page.get_by_label("About", exact=True).select_option("character:hazel")
            expect(page.locator(".note-item")).to_have_count(2)
            page.get_by_label("About", exact=True).select_option("")
            page.get_by_label("Notes on", exact=True).select_option("character")
            expect(page.locator(".note-item")).to_have_count(1)
            page.get_by_label("Notes on", exact=True).select_option("quote")
            expect(page.locator(".note-item")).to_have_count(1)
            page.get_by_label("Notes on", exact=True).select_option("all")

            # Import: the JSON export back in, with one note changed in the file. The file
            # carries no history, so that note keeps both versions rather than guessing.
            with page.expect_download() as dl3:
                page.get_by_role("button", name="JSON", exact=True).click()
            data = json.load(open(dl3.value.path(), encoding="utf-8"))
            changed = next(n for n in data["notes"] if n["text"].startswith("Narrates from adulthood"))
            assert changed.get("noteLabel") == "Hazel", changed
            quoted = next(n for n in data["notes"] if n["text"].startswith("Hazel names"))
            assert quoted["quote"] == "This is how an idea becomes real." and [x["name"] for x in quoted["subjects"]] == ["Hazel", "Brian K. Vaughan"], quoted
            changed["text"] = "Narrates from adulthood, looking back."
            changed["updatedAt"] = "2099-01-01T00:00:00.000Z"
            import_path = os.path.join(os.path.dirname(dl3.value.path()), "notes-to-import.json")
            with open(import_path, "w", encoding="utf-8") as f:
                json.dump(data, f)
            page.get_by_label("Notes export to import").set_input_files(import_path)
            dialog = page.get_by_role("dialog", name="Import notes")
            expect(dialog).to_contain_text("1 changed both here and in the file (both versions kept), 6 already here")
            dialog.get_by_role("button", name="Import 1 note").click()
            expect(page.locator(".toast")).to_contain_text("Imported 1 note")
            expect(page.locator(".note-item", has_text="looking back")).to_have_count(1)
            expect(page.locator(".note-item", has_text="never seen as an adult")).to_have_count(1)
            page.get_by_label("Notes export to import").set_input_files(import_path)
            expect(page.get_by_role("dialog", name="Import notes")).to_contain_text("already here")
            expect(page.get_by_role("dialog", name="Import notes").get_by_role("button", name="Nothing to import")).to_be_disabled()

            # [[Links]]: a note on No. 2 links to No. 1, picked while typing, and No. 1 lists it.
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            page.get_by_role("button", name=re.compile(r"^All\b")).click()
            page.get_by_role("button", name="No. 2: rating, print copy and bookmarks").click()
            sheet2 = page.get_by_role("dialog", name="Saga No. 2")
            sheet2.get_by_role("button", name="Add a note", exact=True).click()
            box2 = sheet2.get_by_label("Note", exact=True)
            box2.press_sequentially("Echoes the opening of [[Saga #")
            sheet2.locator(".note-link-suggestions").get_by_role("button", name=re.compile("^Saga #1")).click()
            expect(box2).to_have_value("Echoes the opening of [[Saga #1]]")
            box2.press("End")
            box2.press_sequentially(".")
            sheet2.get_by_role("button", name="Save note").click()
            expect(sheet2.locator(".note-item a.note-link")).to_have_text("Saga #1")
            sheet2.locator(".note-item a.note-link").click()
            sheet1 = page.get_by_role("dialog", name="Saga No. 1")
            linked = sheet1.get_by_role("region", name="Notes that link here")
            expect(linked.locator(".note-item")).to_contain_text("Echoes the opening of")
            expect(linked.locator(".note-about")).to_contain_text("Saga #2")
            r.shot(page, "25j-note-links")
            sheet1.get_by_role("button", name="Close").click()

            # One note on a run of issues: on the series page and on each issue's card.
            panel = page.get_by_role("region", name="Notes on the series")
            panel.get_by_role("button", name="Add a note on several issues").click()
            panel.get_by_label("From").select_option(label="No. 1")
            panel.get_by_label("To").select_option(label="No. 2")
            panel.get_by_label("Note", exact=True).fill("The first arc sets up the narrator.")
            panel.get_by_role("button", name="Save note").click()
            expect(page.locator(".toast")).to_contain_text("Note saved on 2 issues")
            run_item = panel.locator(".note-item", has_text="first arc")
            expect(run_item.locator(".note-run")).to_contain_text("#1–#2")
            page.get_by_role("button", name="No. 2: rating, print copy and bookmarks").click()
            expect(page.get_by_role("dialog", name="Saga No. 2").locator(".note-item", has_text="first arc")).to_have_count(1)
            page.keyboard.press("Escape")

            # A saved view on the Notes page, opened again in one tap.
            page.goto(BASE + "#/notes")
            page.get_by_label("Notes on", exact=True).select_option("run")
            expect(page.locator(".note-item")).to_have_count(1)
            page.get_by_role("button", name="Save this view").click()
            page.get_by_label("Name for this view").fill("Arcs")
            page.get_by_role("button", name="Save view").click()
            expect(page.locator(".view-chip")).to_have_text(["Arcs"])
            page.get_by_label("Notes on", exact=True).select_option("all")
            expect(page.locator(".note-item")).to_have_count(10)
            page.get_by_role("button", name="Arcs", exact=True).click()
            expect(page.locator(".note-item")).to_have_count(1)
            expect(page.get_by_role("button", name="Arcs", exact=True)).to_have_attribute("aria-pressed", "true")
            r.shot(page, "25k-saved-view", full=True)
            page.get_by_label("Notes on", exact=True).select_option("all")

            # The notes about a character, exported as a chapter.
            page.goto(BASE + "#/characters/hazel")
            with page.expect_download() as dl4:
                page.get_by_role("region", name="Notes about Hazel").get_by_role("button", name="Markdown", exact=True).click()
            chapter = open(dl4.value.path(), encoding="utf-8").read()
            assert "# Notes on Hazel" in chapter and "Hazel names the series' theme." in chapter and dl4.value.suggested_filename.startswith("longbox-notes-on-hazel-"), (dl4.value.suggested_filename, chapter[:400])

            # Quick quotation in the reader: Q, a box around the balloon, and the note opens on the
            # quotation, filled in with the words read from the box (here the page's "page 2" lettering).
            page.goto(BASE + "#/bookmarks")
            page.get_by_role("button", name="Open page 2").click()
            expect(page.locator(".page-img").first).to_be_visible(timeout=20000)
            page.keyboard.press("q")
            expect(page.locator(".reader-drawing")).to_contain_text("balloon or caption to quote")
            frame = page.locator(".page-frame").first.bounding_box()
            page.mouse.move(frame["x"] + frame["width"] * 0.06, frame["y"] + frame["height"] * 0.81)
            page.mouse.down()
            page.mouse.move(frame["x"] + frame["width"] * 0.62, frame["y"] + frame["height"] * 0.93, steps=6)
            page.mouse.up()
            rnotes = page.get_by_role("dialog", name="Notes")
            qregion = rnotes.get_by_role("region", name="New note on page 2")
            expect(qregion.get_by_role("heading")).to_contain_text("Quotation from page 2")
            qbox = qregion.get_by_label("Quotation: the exact words from a balloon or caption")
            expect(qbox).to_be_focused()
            expect(qregion.get_by_role("status")).to_contain_text("Reading the balloon")
            expect(qbox).to_have_value(re.compile(r"page\s*2", re.I), timeout=30000)
            expect(qregion.get_by_role("status")).to_contain_text("Check it against the page")
            expect(qbox).to_be_focused()
            qbox.fill("Where are we going?")
            qregion.get_by_role("button", name="Save note").click()
            expect(rnotes.locator(".note-item .note-quote", has_text="Where are we going?")).to_have_count(1)
            page.keyboard.press("Escape")
            page.keyboard.press("Escape")
            page.keyboard.press("Escape")
            expect(page.locator(".reader")).to_have_count(0)

            # Off: everything about notes is hidden, and nothing is lost.
            page.goto(BASE + "#/settings")
            section = page.locator(".settings-section", has_text="Notes and marginalia")
            section.get_by_role("radio", name="Off").click()
            expect(section).to_contain_text("Your 11 notes stay saved")
            page.goto(BASE + "#/series")
            expect(page.locator(".notes-mark")).to_have_count(0)
            page.locator(".series-card", has_text="Saga").click()
            expect(page.get_by_role("region", name="Notes on the series")).to_have_count(0)
            expect(page.locator(".notes-mark")).to_have_count(0)

        _()

        @step("storyline order, offline reading, gaps in storylines and lists, and suggested matches")
        def _():
            # Your own order for a storyline, then back to ComicVine's.
            page.goto(BASE + "#/storylines/cv-55691")
            rows = page.locator(".storyline-order .order-row")
            expect(rows).to_have_count(3, timeout=10000)
            page.get_by_role("button", name="Change order").click()
            page.get_by_role("button", name="Move Excalibur No. 52 up").click()
            expect(rows.nth(1)).to_contain_text("Excalibur No. 52")
            page.get_by_role("button", name="Done").click()
            expect(page.get_by_text("In the order you set.")).to_be_visible()
            page.get_by_role("button", name="Change order").click()
            page.get_by_role("button", name="Use ComicVine’s order").click()
            expect(rows.nth(2)).to_contain_text("Excalibur No. 52")
            page.get_by_role("button", name="Done").click()

            # Gaps names the issues storylines and reading lists are missing.
            page.goto(BASE + "#/gaps")
            orders = page.get_by_role("region", name="Storylines and reading lists")
            expect(orders).to_contain_text("Days of Future Past")
            expect(orders).to_contain_text("X-Men Classics")
            expect(orders).to_contain_text("Excalibur No. 52")
            r.shot(page, "62-gaps-orders", full=True)

            # Home: the next issue in a storyline or list you're partway through.
            page.goto(BASE + "#/")
            shelf = page.get_by_role("region", name="Next in your storylines and lists")
            expect(shelf).to_contain_text("Next in")

            # Offline reading: download a series, see it in Settings, take it off.
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Hellboy").click()
            page.get_by_role("button", name="More series options").click()
            page.get_by_role("menuitem", name="Download for offline reading").click()
            expect(page.locator(".offline-line")).to_have_text(re.compile("on this device for offline reading", re.I), timeout=20000)
            page.goto(BASE + "#/settings")
            offline = page.locator(".settings-section", has=page.get_by_role("heading", name="Offline reading"))
            expect(offline).to_contain_text("Hellboy")
            r.shot(page, "63-settings-offline")
            offline.get_by_role("button", name=re.compile(r"^Remove Hellboy")).click()
            expect(offline).to_contain_text("Nothing downloaded for offline reading yet.")

            # Suggested matches: take Saga's match off, then use the sure match.
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            page.get_by_role("button", name="More series options").click()
            page.get_by_role("menuitem", name="Change ComicVine match").click()
            page.get_by_role("button", name="Remove match").click()
            page.goto(BASE + "#/match")
            expect(page.get_by_role("heading", name="Match series on ComicVine")).to_be_visible()
            page.get_by_role("button", name=re.compile(r"^Find matches for the next")).click()
            saga = page.locator(".match-row", has_text="Saga")
            expect(saga).to_contain_text("Sure", timeout=20000)
            r.shot(page, "64-match", full=True)
            page.get_by_role("button", name=re.compile(r"^Use the 1 sure match")).click()
            expect(page.locator(".match-row", has_text="Saga")).to_have_count(0, timeout=10000)
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            expect(page.locator(".card-fields")).to_contain_text("ComicVine")
            # The match is back in Dropbox before another device looks.
            deadline = time.time() + 20
            while time.time() < deadline:
                st = fake.json_file("/Apps/Longbox/state.json") or {}
                if any(o.get("cvId") == 91234 and not o.get("noAutoMatch") for o in st.get("seriesOverrides", {}).values()):
                    break
                page.wait_for_timeout(400)
            else:
                raise AssertionError("Saga's new match never reached Dropbox")

        _()

        @step("settings: version, what's new and the ComicVine self-test")
        def _():
            page.goto(BASE + "#/settings")
            about = page.locator(".settings-section", has=page.get_by_role("heading", name="About"))
            expect(about).to_contain_text(re.compile(r"Longbox 1\.7"))
            about.get_by_role("button", name="What’s new").click()
            news = page.get_by_role("dialog", name=re.compile(r"What’s new in Longbox"))
            expect(news.locator(".whats-new-list li").first).to_be_visible()
            # A big release's notes come under headings (earlier versions open on request).
            news.get_by_text("Earlier versions").click()
            expect(news.locator(".whats-new-heading").first).to_be_visible()
            news.get_by_role("button", name="Close").click()
            expect(news).to_have_count(0)
            section = page.locator(".settings-section", has=page.get_by_role("heading", name="ComicVine"))
            before = len(r.cv.calls)
            section.get_by_role("button", name="Test ComicVine").click()
            items = section.locator(".self-test-item")
            expect(items).to_have_count(6)
            expect(section.locator(".self-test-item.is-running")).to_have_count(0, timeout=15000)
            # Key, the cast and creators (under character_credits and person_credits), issues by id, and
            # storylines by name (through ComicVine's list of them; its search finds none) all work.
            # And so does finding a series' issues by on-sale date (New issues).
            expect(section.locator(".self-test-item.is-ok")).to_have_count(5)
            expect(items.nth(5)).to_contain_text("2 issues from the last year came back, newest first.")
            expect(items.nth(1)).to_contain_text("5 characters and 2 creators came back")
            expect(items.nth(3)).to_contain_text("ComicVine’s list of storylines has 1 by that name, where Longbox looks first. Its search found none.")
            expect(items.nth(4)).to_contain_text(re.compile(r"Longbox (keeps ComicVine’s order|sorts by cover date)"))
            # Every lookup went past the relay's cache.
            assert all("t" in q for _, q in r.cv.calls[before:]), r.cv.calls[before:]
            r.shot(page, "48-settings-self-test")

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
            deadline = time.time() + 20
            while time.time() < deadline:
                meta = fake.meta_json() or {}
                if any(c.get("customCover") for c in meta.get("comics", {}).values()):
                    break
                page.wait_for_timeout(300)
            else:
                raise AssertionError("the custom cover never reached the synced metadata")
            deadline = time.time() + 20
            while time.time() < deadline:
                meta = fake.meta_json() or {}
                if not (meta.get("arcs") or {}).get("55691", {}).get("hidden", True):
                    break
                page.wait_for_timeout(300)
            else:
                raise AssertionError("the storyline never reached the synced metadata")
            # Uncanny X-Men 141 (read early on) and 142 (read to its end from the storyline).
            deadline = time.time() + 20
            while time.time() < deadline:
                st = fake.json_file("/Apps/Longbox/state.json") or {}
                done = [v.get("p", "") for v in st.get("reading", {}).values() if v.get("read")]
                if sum(1 for p in done if "Uncanny X-Men 14" in p) >= 2:
                    break
                page.wait_for_timeout(300)
            else:
                raise AssertionError("reading Uncanny X-Men 142 never reached Dropbox")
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
            expect(p2.locator(".issue.status-read")).to_have_count(2)
            expect(p2.locator(".run-summary")).to_contain_text("3 of 5")
            r.shot(p2, "20-mobile-series-xmen", full=True)
            p2.get_by_role("button", name="Read Uncanny X-Men No. 144").click()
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
            expect(p2.get_by_role("region", name="Bookmarks")).to_contain_text("Check the map", timeout=10000)
            r.shot(p2, "22-mobile-home")
            p2.goto(BASE + "#/series")
            cv_lookups = cv.count("issues")
            p2.locator(".series-card", has_text="Saga").click()
            expect(p2.locator(".card-rating")).to_contain_text("4.5 average, 2 rated")
            # ComicVine's covers came with the synced metadata; nothing is looked up again.
            expect(p2.locator(".issue.is-missing .missing-cover")).to_have_attribute("src", re.compile(r"saga-3\.jpg$"))
            assert cv.count("issues") == cv_lookups, cv.calls
            p2.get_by_role("button", name="No. 1: rating, print copy and bookmarks").click()
            expect(p2.get_by_role("dialog", name="Saga No. 1").get_by_role("textbox", name="Note for page 2")).to_have_value("Check the map")
            p2.wait_for_timeout(400)
            r.shot(p2, "31-mobile-issue-sheet")
            p2.keyboard.press("Escape")
            # Storylines added on the first device are here too.
            p2.goto(BASE + "#/storylines")
            expect(p2.locator(".storyline-card", has_text="Days of Future Past")).to_contain_text("2 of 3 issues on hand", timeout=20000)
            r.shot(p2, "44-mobile-storylines", full=True)
            # The cover image chosen on the first device shows here too.
            p2.goto(BASE + "#/series")
            p2.locator(".series-card", has_text="Hellboy").click()
            expect(p2.locator(".issue", has_text="Seed of Destruction, Part Two").locator(".cover img")).to_be_attached(timeout=20000)
            deadline = time.time() + 15
            while not any("covers/custom/" in line and "/2/files/download" in line for line in fake.log) and time.time() < deadline:
                p2.wait_for_timeout(300)
            assert any("covers/custom/" in line and "/2/files/download" in line for line in fake.log), "the second device never fetched the custom cover"
            ctx2.close()

        _()

        @step("going back to a comic's own cover")
        def _():
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Hellboy").click()
            page.get_by_role("button", name="No. 2: rating, print copy and bookmarks").click()
            sheet = page.get_by_role("dialog", name=re.compile(r"No\. 2$"))
            sheet.get_by_role("button", name="Use the original cover").click()
            expect(sheet.get_by_role("button", name="Use the original cover")).to_have_count(0)
            expect(sheet.get_by_role("button", name="Change cover")).to_be_visible()
            page.keyboard.press("Escape")

        _()

        @step("reload shows the cached library before the network answers")
        def _():
            page.goto(BASE + "#/")
            page.reload()
            expect(page.locator(".feature")).to_be_visible(timeout=5000)

        _()

        @step("backups: download one and a spreadsheet, restore by merging or replacing, weekly in Dropbox")
        def _():
            import gzip

            page.goto(BASE + "#/settings")
            sec = page.locator(".settings-section", has=page.get_by_role("heading", name="Backups"))
            expect(sec).to_be_visible()
            with page.expect_download() as dl:
                sec.get_by_role("button", name="Download a backup").click()
            assert re.match(r"^longbox-backup-\d{4}-\d{2}-\d{2}\.json\.gz$", dl.value.suggested_filename), dl.value.suggested_filename
            saved = os.path.join(SHOTS, "backup.json.gz")
            dl.value.save_as(saved)
            raw = gzip.decompress(open(saved, "rb").read())
            backup = json.loads(raw)
            assert backup["format"] == "longbox-backup" and backup["version"] == 1, backup.get("format")
            assert b"0123456789abcdef0123456789abcdef01234567" not in raw, "the ComicVine key went into the backup"
            assert any(not lst.get("deleted") for lst in backup["lists"]["lists"].values()), backup["lists"]
            assert backup["state"]["reading"] and backup["collection"]["notes"], "reading and notes are missing"

            with page.expect_download() as dl2:
                sec.get_by_role("button", name="Download a spreadsheet").click()
            text = open(dl2.value.path(), encoding="utf-8").read()
            assert text.startswith("Series,Volume,Publisher,Issue,Title,Cover date,In your folders,Read"), text[:120]
            assert "Saga" in text and "Uncanny X-Men" in text, text[:400]

            # A list made after the backup...
            page.goto(BASE + "#/lists")
            page.get_by_role("button", name="New list").click()
            page.get_by_role("dialog", name="New reading list").get_by_label("List name").fill("After the backup")
            page.get_by_role("button", name="Make the list").click()
            expect(page.locator(".series-title")).to_have_text("After the backup")

            def restore_file():
                page.goto(BASE + "#/settings")
                with page.expect_file_chooser() as fc:
                    sec.get_by_role("button", name="Restore from a file…").click()
                fc.value.set_files(saved)
                dialog = page.get_by_role("dialog", name="Restore a backup")
                expect(dialog).to_contain_text(re.compile(r"\d+ reading lists? \("))
                return dialog

            # ...stays when the backup is merged in,
            dialog = restore_file()
            r.shot(page, "67-restore-preview")
            dialog.get_by_role("button", name="Merge into my library").click()
            expect(page.get_by_text("Backup merged into your library")).to_be_visible()
            page.goto(BASE + "#/lists")
            expect(page.locator(".storyline-card", has_text="After the backup")).to_have_count(1)

            # ...and goes when everything is replaced with it, on every device. Asking first puts focus on Cancel.
            dialog = restore_file()
            dialog.get_by_role("button", name="Replace everything…").click()
            expect(dialog.get_by_role("button", name="Cancel")).to_be_focused()
            r.shot(page, "68-restore-replace")
            dialog.get_by_role("button", name="Replace everything", exact=True).click()
            expect(page.get_by_text("Everything replaced with the backup")).to_be_visible()
            page.goto(BASE + "#/lists")
            expect(page.locator(".storyline-card", has_text="After the backup")).to_have_count(0)

            def gone_in_dropbox():
                lists = (fake.json_file("/Apps/Longbox/lists.json") or {}).get("lists", {})
                return any(lst.get("name") == "After the backup" and lst.get("deleted") for lst in lists.values())

            deadline = time.time() + 15
            while not gone_in_dropbox() and time.time() < deadline:
                page.wait_for_timeout(500)
            assert gone_in_dropbox(), "the replaced list never reached Dropbox as deleted"

            # Backups in Dropbox: a new one joins the last three, the older ones go.
            for day in ["2026-08-01", "2026-08-08", "2026-08-15", "2026-08-22", "2026-08-29"]:
                fake._put(f"/Apps/Longbox/backups/longbox-backup-{day}.json.gz", gzip.compress(json.dumps(backup).encode()))
            page.goto(BASE + "#/settings")
            page.reload()
            rows = sec.locator(".backup-row")
            expect(rows.nth(4)).to_be_visible(timeout=10000)
            sec.get_by_role("button", name="Back up to Dropbox now").click()
            expect(page.get_by_text("Backup saved to Dropbox")).to_be_visible(timeout=10000)
            expect(rows).to_have_count(4)
            names = sorted(k.rsplit("/", 1)[-1] for k in fake.files if k.startswith("/apps/longbox/backups/"))
            assert len(names) == 4 and names[0] == "longbox-backup-2026-08-15.json.gz", names
            r.shot(page, "69-settings-backups")
            # One in Dropbox restores the same way.
            rows.nth(1).get_by_role("button", name=re.compile(r"^Restore the backup from \w+, August 29, 2026$")).click()
            dialog = page.get_by_role("dialog", name="Restore a backup")
            expect(dialog).to_contain_text("Backup from")
            page.keyboard.press("Escape")
            expect(dialog).to_have_count(0)

        _()

        @step("metadata in parts, and Longbox 1.5's metadata.json read once")
        def _():
            # Nothing has written the single file all along: every save went to the parts.
            assert fake.json_file("/Apps/Longbox/metadata.json") is None
            parts = [k for k in fake.files if k.startswith("/apps/longbox/metadata/")]
            assert any(k.endswith("comicvine.json") for k in parts) and len(parts) > 2, parts
            # A device still on 1.5 saves the single file; this one merges it in and saves it as parts.
            legacy = {"version": 1, "comics": {}, "cv": {"777": {"id": 777, "name": "Legacy Volume", "fetchedAt": 1, "issues": []}}}
            fake._put("/Apps/Longbox/metadata.json", json.dumps(legacy).encode())
            page.goto(BASE + "#/")
            page.reload()
            expect(page.locator(".feature")).to_be_visible(timeout=10000)
            deadline = time.time() + 20
            while "777" not in ((fake.meta_json() or {}).get("cv") or {}) and time.time() < deadline:
                page.wait_for_timeout(500)
            assert "777" in (fake.meta_json() or {}).get("cv", {}), "1.5's metadata.json wasn't merged into the parts"
            # Reloading again doesn't download it again: it hasn't changed.
            def legacy_reads():
                return [line for line in fake.log if " start " in line and "/2/files/download" in line and "metadata.json" in line]

            assert len(legacy_reads()) == 1, legacy_reads()
            page.reload()
            expect(page.locator(".feature")).to_be_visible(timeout=10000)
            page.wait_for_timeout(2500)
            assert len(legacy_reads()) == 1, legacy_reads()

        _()

        @step("keyboard: skip link, menus, dialogs, the reader and Undo")
        def _():
            def active(js="document.activeElement"):
                return page.evaluate(f"(() => {{ const el = {js}; return el ? (el.getAttribute('aria-label') || el.textContent || el.id || el.tagName).trim() : null; }})()")

            # The skip link moves focus to the page's content and leaves the address alone.
            page.goto(BASE + "#/series")
            page.locator(".series-card", has_text="Saga").click()
            trigger = page.get_by_role("button", name="More series options")
            expect(trigger).to_be_visible()
            url = page.url
            page.locator(".skip-link").focus()
            page.keyboard.press("Enter")
            assert page.url == url, page.url
            assert page.evaluate("document.activeElement.id") == "main", active()

            # Menus: arrows, Home and End move; Escape goes back to the button; Tab closes and moves on.
            menu = page.get_by_role("menu", name="More series options")
            trigger.focus()
            page.keyboard.press("Enter")
            expect(menu).to_be_visible()
            first = active()
            page.keyboard.press("End")
            last = active()
            assert first != last, (first, last)
            page.keyboard.press("Home")
            assert active() == first, active()
            page.keyboard.press("Escape")
            expect(menu).to_have_count(0)
            assert active() == "More series options", active()
            page.keyboard.press("Enter")
            expect(menu).to_be_visible()
            page.keyboard.press("Tab")
            expect(menu).to_have_count(0)
            assert page.evaluate("!document.activeElement.closest('[role=menu]')")

            # A dialog opens on its field and hands focus back to what opened it.
            trigger.focus()
            page.keyboard.press("Enter")
            expect(menu).to_be_visible()
            for _i in range(12):
                if active() == "Rename series":
                    break
                page.keyboard.press("ArrowDown")
            assert active() == "Rename series", active()
            page.keyboard.press("Enter")
            rename = page.get_by_role("dialog", name="Rename series")
            expect(rename).to_be_visible()
            assert page.evaluate("document.activeElement.tagName") == "INPUT", active()
            page.keyboard.press("Escape")
            expect(rename).to_have_count(0)
            page.wait_for_timeout(100)
            assert active() == "More series options", active()

            # The reader takes focus, the page behind it can't be reached, and its keys
            # leave buttons and options alone.
            tile = page.get_by_role("button", name=re.compile(r"^(Read|Continue) Saga No\. 1$"))
            tile.focus()
            page.keyboard.press("Enter")
            reader = page.get_by_role("dialog", name=re.compile("Reading Saga No. 1"))
            expect(reader).to_be_visible()
            expect(reader.locator(".reader-count")).to_be_visible(timeout=20000)
            assert page.evaluate("!!document.activeElement.closest('.reader')"), active()
            assert page.evaluate("document.querySelector('.app').hasAttribute('inert')")
            for _i in range(14):
                page.keyboard.press("Tab")
                assert page.evaluate("!!document.activeElement.closest('.reader') || document.activeElement === document.body"), active()
            count = reader.locator(".reader-count")
            before = count.inner_text()
            reader.get_by_role("button", name="Reading options").focus()
            page.keyboard.press("Space")
            options = reader.get_by_role("dialog", name="Reading options")
            expect(options).to_be_visible()
            assert count.inner_text() == before, (before, count.inner_text())
            assert page.evaluate("document.activeElement.getAttribute('role')") == "radio", active()
            chosen = active()
            page.keyboard.press("ArrowRight")
            assert active() != chosen, active()
            # The arrow chooses the next layout (one page or two can change what the count shows), but never turns the page.
            first_page = lambda t: t.split("/")[0].strip().split("–")[0]
            assert first_page(count.inner_text()) == first_page(before), (before, count.inner_text())
            page.keyboard.press("ArrowLeft")
            assert active() == chosen, active()
            page.keyboard.press("Escape")
            expect(options).to_have_count(0)
            page.wait_for_timeout(100)
            assert active() == "Reading options", active()

            # ? lists the reader's keys. A typed page number goes there on Enter, even with
            # a button focused (Enter would otherwise press it).
            page.keyboard.press("?")
            keys = reader.get_by_role("dialog", name="Reader keys")
            expect(keys).to_be_visible()
            expect(keys).to_contain_text("Bookmark this page")
            r.shot(page, "65-reader-keys")
            page.keyboard.press("Escape")
            expect(keys).to_have_count(0)
            page.wait_for_timeout(100)
            assert active() == "Reading options", active()
            goto = reader.locator(".reader-goto")
            page.keyboard.press("9")
            page.keyboard.press("9")
            expect(goto).to_contain_text("No page 99: this issue has 6")
            page.keyboard.press("Enter")
            expect(options).to_have_count(0)
            page.keyboard.press("Backspace")
            page.keyboard.press("Backspace")
            expect(goto).to_have_count(0)
            page.keyboard.press("4")
            expect(goto).to_contain_text("Page 4 of 6")
            page.keyboard.press("Enter")
            expect(goto).to_have_count(0)
            expect(count).to_have_text(re.compile(r"^(3–)?4(–5)?\s*/\s*6$"))
            expect(options).to_have_count(0)
            for _i in range(4):
                if not reader.count():
                    break
                page.keyboard.press("Escape")
                page.wait_for_timeout(150)
            expect(reader).to_have_count(0)
            page.wait_for_timeout(150)
            assert re.match(r"^(Read|Continue) Saga No\. 1$", active() or ""), active()

            # ? anywhere else lists every key, the reader's too, and hands focus back.
            page.keyboard.press("?")
            shortcuts = page.get_by_role("dialog", name="Keyboard shortcuts")
            expect(shortcuts).to_be_visible()
            expect(shortcuts).to_contain_text("In the reader")
            expect(shortcuts).to_contain_text("Type a page number")
            r.shot(page, "66-keyboard-shortcuts")
            page.keyboard.press("Escape")
            expect(shortcuts).to_have_count(0)
            page.wait_for_timeout(150)
            assert re.match(r"^(Read|Continue) Saga No\. 1$", active() or ""), active()

            # Ctrl+Z presses a toast's Undo without having to reach it.
            page.goto(BASE + "#/storylines")
            page.locator(".storyline-card", has_text="Days of Future Past").click()
            page.get_by_role("button", name="More storyline options").click()
            page.get_by_role("menuitem", name="Take off my storylines").click()
            expect(page.get_by_text("is off your storylines")).to_be_visible()
            page.keyboard.press("Control+z")
            expect(page.get_by_role("heading", name="Days of Future Past")).to_be_visible()
            assert page.title() == "Days of Future Past · Longbox", page.title()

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
            expect(p3.locator(".gap-list").first.locator(".gap-row")).to_have_count(3)
            r.shot(p3, "24-dark-gaps")
            p3.goto(BASE + "#/series")
            p3.locator(".series-card", has_text="Saga").click()
            expect(p3.locator(".check-box")).to_have_count(4)
            wait_covers(p3, 3, timeout=30000)
            p3.wait_for_timeout(800)
            r.shot(p3, "32-dark-series-page", full=True)
            p3.goto(BASE + "#/storylines/cv-55691")
            expect(p3.locator(".storyline-order .order-row")).to_have_count(3, timeout=20000)
            p3.wait_for_timeout(800)
            r.shot(p3, "45-dark-storyline", full=True)
            ctx3.close()

        _()

        @step("CB7, CBT and PDF comics: listed, covered and read")
        def _():
            formats = os.path.join(HERE, "fixtures", "out", "formats")
            added = []
            for dirpath, _dirs, names in os.walk(formats):
                for name in names:
                    rel = os.path.relpath(os.path.join(dirpath, name), formats).replace(os.sep, "/")
                    with open(os.path.join(dirpath, name), "rb") as fh:
                        fake._put(f"/Comics/Formats/{rel}", fh.read())
                    added.append(f"/comics/formats/{rel}".lower())
            page.goto(BASE + "#/settings")
            page.get_by_role("button", name="Rescan everything").click()
            page.goto(BASE + "#/series")
            card = page.locator(".series-card", has_text="Lumen")
            expect(card).to_be_visible(timeout=20000)
            card.click()
            expect(page.locator(".series-title")).to_have_text("Lumen")
            # The CBT's cover from its start, the CB7's from the whole file, the PDF's drawn by PDF.js.
            expect(page.locator(".issue:not(.is-missing) .cover img")).to_have_count(3, timeout=45000)
            expect(page.locator(".card-fields")).to_contain_text("Ada Inkwell", timeout=15000)
            r.shot(page, "70-formats-series")
            for number, pages, kind in [(1, 4, "CB7"), (2, 4, "CBT"), (3, 3, "PDF")]:
                page.get_by_role("button", name=re.compile(rf"^(Read|Continue) Lumen No\. {number}$")).click()
                reader = page.get_by_role("dialog", name=re.compile(rf"Reading Lumen No\. {number}"))
                expect(reader).to_be_visible()
                expect(page.locator(".page-img").first).to_be_visible(timeout=30000)
                expect(page.locator(".reader-count")).to_contain_text(re.compile(rf"/ {pages}$"))
                width = page.evaluate("document.querySelector('.page-img').naturalWidth")
                assert width >= 600, (kind, width)
                if kind == "PDF":
                    page.keyboard.press("End")
                    expect(page.locator(".reader-count")).to_contain_text(f"{pages} / {pages}")
                    page.wait_for_timeout(500)
                    r.shot(page, "71-reader-pdf")
                for _i in range(3):
                    if not reader.count():
                        break
                    page.keyboard.press("Escape")
                    page.wait_for_timeout(150)
                expect(reader).to_have_count(0)
            # Back as it was, for anything after this.
            for key in added:
                fake.files.pop(key, None)
            fake.rev += 1

        _()

        @step("reading stats: tiles, charts and their tables, a year at a time, the most read")
        def _():
            page.goto(BASE)
            page.get_by_role("link", name="Reading stats").click()
            expect(page.get_by_role("heading", name="Reading stats", level=1)).to_be_visible()
            expect(page.locator(".nav-link[aria-current=page]")).to_have_text("Reading")
            tiles = page.locator(".stat-tile")
            expect(tiles).to_have_count(5)

            def tile(label):
                return int(tiles.filter(has=page.locator("dt", has_text=label)).locator(".stat-tile-value").inner_text().replace(",", ""))

            issues = tile("Issues read")
            assert issues >= 2, issues
            assert tile("Pages read") >= issues, tile("Pages read")
            assert tile("Day streak") >= 1
            # Issues marked read from menus earlier are counted apart.
            expect(page.locator(".stats-lede")).to_contain_text("marked read from a menu aren’t counted")
            months = page.get_by_role("figure", name="Issues by month")
            expect(months.get_by_role("img", name=re.compile(r"^Issues read each month, .+: \d+ issues?"))).to_be_visible()
            days = page.get_by_role("figure", name="Pages, the last 30 days")
            expect(days.get_by_role("img", name=re.compile(r"^Pages read each day for the last 30 days: \d+ pages?"))).to_be_visible()
            expect(days.locator(".bar-chart-axis-label").last).to_have_text("Today")
            # Hovering a column says what it is.
            months.locator(".bar-chart-slot").last.hover()
            expect(months.locator(".bar-chart-tip")).to_contain_text(re.compile(r"^\d+ issues?"))
            expect(page.locator(".stats-top", has_text="Series").locator("li").first).to_contain_text("issue")
            page.mouse.move(0, 0)
            r.shot(page, "72-stats", full=True)
            # Every value, as a table.
            months.get_by_role("button", name="Show as table").click()
            expect(months.get_by_role("table", name="Issues by month")).to_be_visible()
            expect(months.locator("tbody tr")).to_have_count(12)
            months.get_by_role("button", name="Show as chart").click()
            expect(months.get_by_role("img")).to_be_visible()
            # This year on its own.
            year = str(datetime.date.today().year)
            page.get_by_label("Show").select_option(year)
            expect(page.get_by_role("heading", name=f"{year} in review")).to_be_visible()
            expect(months.locator(".bar-chart-axis-label").first).to_have_text(re.compile(r"^Jan"))
            page.get_by_label("Show").select_option("all")
            expect(page.get_by_role("heading", name="Highlights")).to_be_visible()
            page.emulate_media(color_scheme="dark")
            page.wait_for_timeout(300)
            r.shot(page, "73-stats-dark", full=True)
            page.emulate_media(color_scheme="light")
            page.set_viewport_size({"width": 390, "height": 844})
            page.wait_for_timeout(300)
            assert page.evaluate("document.documentElement.scrollWidth") <= 390, "the stats page scrolls sideways on a phone"
            r.shot(page, "74-stats-phone", full=True)
            page.set_viewport_size({"width": 1440, "height": 900})

        _()

        @step("jumps through a long series list by letter: tap, slide, keys")
        def _():
            import io
            import tempfile
            import zipfile

            from PIL import Image

            titles = [
                "100 Bullets", "Alpha Flight", "Astro City", "Batman", "Black Hammer", "Captain Britain", "Daredevil", "Descender", "East of West",
                "Élan Vital", "Fables", "Giant Days", "Hawkeye", "Invincible", "Jonah Hex", "Kill Shakespeare", "Locke and Key", "Monstress",
                "The Maxx", "Nightwing", "Oblivion Song", "Paper Girls", "Rat Queens", "Saga", "Sandman", "Transmetropolitan", "Usagi Yojimbo",
                "Vision", "Wytches", "Yorick Tales",
            ]  # nothing under Q, X or Z
            shelf_dir = tempfile.mkdtemp(prefix="longbox-shelf-")
            for i, t in enumerate(titles):
                buf = io.BytesIO()
                Image.new("RGB", (120, 180), ((i * 53) % 256, (i * 97) % 256, (i * 151) % 256)).save(buf, "JPEG")
                with zipfile.ZipFile(os.path.join(shelf_dir, f"{t} 001 (2020).cbz"), "w") as z:
                    z.writestr("001.jpg", buf.getvalue())
            shelf = FakeDropbox(shelf_dir)
            shelf._put("/Apps/Longbox/state.json", json.dumps({"version": 1, "settings": {"roots": ["/Comics"], "gapStart": "one", "updatedAt": 1}, "reading": {}, "comicOverrides": {}, "seriesOverrides": {}}).encode())
            ctx = r.browser.new_context(service_workers="block", viewport={"width": 1280, "height": 800}, reduced_motion="reduce")
            ctx.route(DROPBOX_API, shelf.handle)
            ctx.route(DROPBOX_AUTH, shelf.authorize)
            ctx.route(COMICVINE_API, r.cv.handle)
            ctx.route(COMICVINE_IMAGES, r.cv.image)
            ctx.route(SUPABASE_API, r.sb.handle)
            ctx.add_init_script(
                """
                localStorage.setItem('longbox.dropbox.appKey', 'abcdefghij12345');
                localStorage.setItem('longbox.dropbox.tokens', JSON.stringify({accessToken: 'token-x', expiresAt: 0, refreshToken: 'refresh-fake'}));
                """
            )
            pg = r.page(ctx)
            CURRENT["pages"].append(pg)
            pg.goto(BASE + "#/series")
            expect(pg.locator(".series-card")).to_have_count(30, timeout=30000)
            rail = pg.get_by_role("navigation", name="Jump to series by letter")
            expect(rail).to_be_visible()
            expect(rail.locator(".letter-rail-slot")).to_have_count(27)
            expect(rail.get_by_role("button")).to_have_count(24)
            # One stop for the keyboard: only the first letter is in the tab order.
            assert rail.locator("button[tabindex='0']").count() == 1

            def landed(name):
                """The card for `name` sits just below the masthead and the pinned bar, or as near as the page scrolls (the last rows can't reach the top)."""
                card = pg.locator(".series-card", has=pg.get_by_role("heading", name=name, exact=True))
                for _try in range(40):
                    box = card.bounding_box()
                    y, most, under = pg.evaluate(
                        "[window.scrollY, document.documentElement.scrollHeight - window.innerHeight,"
                        " document.querySelector('.masthead').getBoundingClientRect().bottom + (document.querySelector('.pinned-bar')?.offsetHeight ?? 0)]"
                    )
                    want = max(0, min(box["y"] + y - under - 12, most)) if box else -1
                    if box and abs(y - want) <= 3:
                        return card
                    time.sleep(0.05)
                raise AssertionError(f"{name} isn't where a jump lands: {card.bounding_box()} under {under}, scrolled {y} of {most}")

            # A tap on a letter: the first series under it (The Maxx files under M), with focus.
            rail.get_by_role("button", name="M", exact=True).click()
            expect(landed("The Maxx")).to_be_focused()
            r.shot(pg, "80-letter-rail")
            # Nothing under Q: the next letter that has something.
            rail.locator(".letter-rail-slot.is-empty").nth(0).click()
            landed("Rat Queens")
            # Élan Vital files under E, numbers under #.
            rail.get_by_role("button", name="E", exact=True).click()
            expect(landed("East of West")).to_be_focused()
            rail.get_by_role("button", name="Numbers and symbols").click()
            landed("100 Bullets")

            # Keys: a letter typed on the page, and the arrows along the rail.
            pg.locator("h1").first.click()
            pg.keyboard.press("t")
            expect(landed("Transmetropolitan")).to_be_focused()
            rail.get_by_role("button", name="A", exact=True).focus()
            pg.keyboard.press("ArrowDown")
            expect(rail.get_by_role("button", name="B", exact=True)).to_be_focused()
            pg.keyboard.press("End")
            expect(rail.get_by_role("button", name="Y", exact=True)).to_be_focused()
            pg.keyboard.press("Enter")
            expect(landed("Yorick Tales")).to_be_focused()
            pg.get_by_label("Filter series by title").press("s")
            expect(pg.get_by_label("Filter series by title")).to_have_value("s")
            pg.get_by_label("Filter series by title").fill("")

            # Sliding along the rail runs through the list, with the letter shown big beside it.
            pg.evaluate("window.scrollTo(0, 0)")
            box = rail.bounding_box()
            x = box["x"] + box["width"] / 2
            pg.mouse.move(x, box["y"] + 2)
            pg.mouse.down()
            for k in range(1, 21):
                pg.mouse.move(x, box["y"] + 2 + (box["height"] * 0.62) * k / 20)
            expect(pg.locator(".letter-rail-bubble")).to_have_text("P")
            r.shot(pg, "81-letter-rail-slide")
            pg.mouse.up()
            landed("Paper Girls")
            expect(pg.locator(".letter-rail-bubble")).to_have_count(0)

            # Only in title order.
            pg.get_by_label("Sort by").select_option("added")
            expect(rail).to_have_count(0)
            pg.get_by_label("Sort by").select_option("name")
            expect(rail).to_be_visible()

            # A phone: the rail fits beside the two columns, and nothing runs off the side.
            pg.set_viewport_size({"width": 390, "height": 844})
            expect(rail).to_be_visible()
            assert pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "the page scrolls sideways"
            rail.get_by_role("button", name="S", exact=True).click()
            landed("Saga")
            r.shot(pg, "82-letter-rail-phone")
            # On its side, the rail is too short for every letter: every other one is a dot, and still there to slide to.
            pg.set_viewport_size({"width": 844, "height": 390})
            expect(rail).to_have_class(re.compile("is-compact"))
            r.shot(pg, "83-letter-rail-landscape")
            ctx.close()
            CURRENT["pages"] = [page]

        _()

        @step("Longbox accounts: an invite, sign-in codes, Dropbox kept with the account, and passkeys once they're on")
        def _():
            sb = r.sb
            local = f"http://localhost:{PORT}/"
            authenticator = {"protocol": "ctap2", "transport": "internal", "hasResidentKey": True, "hasUserVerification": True, "isUserVerified": True, "automaticPresenceSimulation": True}

            def device(**kw):
                ctx = r.context(**kw)
                pg = r.page(ctx)
                CURRENT["pages"].append(pg)
                cdp = ctx.new_cdp_session(pg)
                cdp.send("WebAuthn.enable")
                auth_id = cdp.send("WebAuthn.addVirtualAuthenticator", {"options": authenticator})["authenticatorId"]
                return ctx, pg, cdp, auth_id

            owner_code = "owner-" + "k" * 37
            sb.add_invite(owner_code, role="owner", label="Jason")
            # Passkeys start switched off in Supabase, the way a new Longbox project has them.
            sb.passkeys_on = False

            # The laptop, connected to Dropbox itself the way Longbox has always worked.
            laptop, lp, lcdp, lauth = device(viewport={"width": 1280, "height": 900})
            laptop.add_init_script(
                """
                localStorage.setItem('longbox.dropbox.appKey', 'abcdefghij12345');
                localStorage.setItem('longbox.dropbox.tokens', JSON.stringify({accessToken: 'token-x', expiresAt: 0, refreshToken: 'refresh-fake'}));
                """
            )
            lp.goto(local + "#/series")
            expect(lp.locator(".series-card")).to_have_count(4, timeout=20000)
            lp.goto(local + f"#/join/{owner_code}")
            expect(lp.get_by_role("heading", name="You’re invited to Longbox")).to_be_visible(timeout=15000)
            expect(lp.locator(".join")).to_contain_text("This link is for Jason.")
            lp.get_by_label("Your name").fill("Jason")
            lp.get_by_label("Your email").fill("jason@example.com")
            lp.get_by_role("button", name="Make my account").click()
            # No passkeys to save while they're off: straight on to Dropbox.
            expect(lp.get_by_role("heading", name="Your Dropbox")).to_be_visible(timeout=15000)
            expect(lp.locator(".join")).to_contain_text("This device reads Jason Batt’s Dropbox")
            lp.get_by_role("button", name="Keep it with my account").click()
            expect(lp.get_by_role("heading", name="You’re all set")).to_be_visible()
            kept = next(iter(sb.links.values()))
            assert kept["refresh"] == "refresh-fake" and kept["app_key"] == "abcdefghij12345", kept
            saved = json.loads(lp.evaluate("localStorage.getItem('longbox.dropbox.tokens')"))
            assert saved["viaAccount"] and not saved["refreshToken"], saved
            # A sign-in code for the iPad, made right there.
            lp.get_by_role("button", name="Make a sign-in code").click()
            code = lp.locator(".signin-code-value").inner_text()
            assert re.fullmatch(r"[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}", code), code
            r.shot(lp, "75-account-joined", full=True)
            lp.get_by_role("button", name="Go to Longbox").click()
            expect(lp.locator(".collection-line")).to_be_visible(timeout=15000)

            # The iPad's Home Screen app: nothing on it but Longbox, and it can't open a link. The code is typed.
            ipad, ip, _icdp, _iauth = device(viewport={"width": 820, "height": 1180}, is_mobile=True, has_touch=True)
            ip.goto(local)
            expect(ip.get_by_role("heading", name="Sign in to Longbox", level=1)).to_be_visible(timeout=15000)
            expect(ip.get_by_role("button", name="Sign in with a passkey")).to_have_count(0)
            r.shot(ip, "77-account-new-device", full=True)
            ip.get_by_label("Sign-in code").fill(code.lower().replace("-", " "))
            ip.get_by_role("button", name="Sign in", exact=True).click()
            expect(ip.locator(".collection-line")).to_be_visible(timeout=30000)
            ip.goto(local + "#/series")
            expect(ip.locator(".series-card")).to_have_count(4, timeout=30000)
            assert ip.evaluate("localStorage.getItem('longbox.dropbox.appKey')") is None, "the iPad never needed the app key"
            itokens = json.loads(ip.evaluate("localStorage.getItem('longbox.dropbox.tokens')"))
            assert itokens["viaAccount"] and not itokens["refreshToken"], itokens
            # A code works once.
            again, ap, _acdp, _aauth = device(viewport={"width": 820, "height": 1180})
            ap.goto(local)
            ap.get_by_label("Sign-in code").fill(code)
            ap.get_by_role("button", name="Sign in", exact=True).click()
            expect(ap.get_by_role("alert")).to_contain_text("has been used already")
            again.close()
            # Signing the iPad out leaves the account's Dropbox for the laptop.
            ip.goto(local + "#/settings")
            ip.locator(".settings-section", has=ip.get_by_role("heading", name="Longbox account")).get_by_role("button", name="Sign out on this device").click()
            expect(ip.get_by_role("heading", name="Sign in to Longbox", level=1)).to_be_visible(timeout=15000)
            assert sb.links, "the account kept its Dropbox"
            ipad.close()

            # Settings: the account, why there are no passkeys yet, and an invite for someone else.
            lp.goto(local + "#/settings")
            acct = lp.locator(".settings-section", has=lp.get_by_role("heading", name="Longbox account"))
            expect(acct).to_contain_text("Owner", timeout=15000)
            expect(acct).to_contain_text("through your account")
            expect(acct).to_contain_text("Passkeys aren’t switched on for this Longbox")
            people = acct.locator(".account-block", has=lp.get_by_role("heading", name="People"))
            people.get_by_placeholder("Who it’s for (optional)").fill("Becca")
            people.get_by_role("button", name="Make an invite link").click()
            becca_link = people.get_by_label("Invite link").inner_text()
            assert becca_link.startswith(local + "#/join/"), becca_link
            expect(people.locator(".account-list")).to_contain_text("Invite for Becca")
            r.shot(lp, "76-account-settings", full=True)

            # Passkeys switched on in Supabase: the laptop saves one, and the iPad signs in with it.
            sb.passkeys_on = True
            lp.reload()
            acct = lp.locator(".settings-section", has=lp.get_by_role("heading", name="Longbox account"))
            keys = acct.locator(".account-block", has=lp.get_by_role("heading", name="Passkeys"))
            keys.get_by_role("button", name="Add a passkey on this device").click()
            expect(keys.locator(".account-list")).to_contain_text("Virtual authenticator", timeout=15000)
            creds = lcdp.send("WebAuthn.getCredentials", {"authenticatorId": lauth})["credentials"]
            assert len(creds) == 1, creds
            # The passkey reaches the iPad the way iCloud Keychain brings it.
            ipad, ip, icdp, iauth = device(viewport={"width": 820, "height": 1180}, is_mobile=True, has_touch=True)
            for c in creds:
                icdp.send("WebAuthn.addCredential", {"authenticatorId": iauth, "credential": c})
            ip.goto(local)
            ip.get_by_role("button", name="Sign in with a passkey").click()
            expect(ip.locator(".collection-line")).to_be_visible(timeout=30000)
            ipad.close()

            # Becca opens her invite on her own device, saves a passkey and connects her Dropbox for her account.
            becca, bp, _bcdp, _bauth = device(viewport={"width": 1280, "height": 900})
            bp.goto(becca_link)
            expect(bp.get_by_role("heading", name="You’re invited to Longbox")).to_be_visible(timeout=15000)
            expect(bp.locator(".join")).to_contain_text("This link is for Becca.")
            bp.get_by_label("Your name").fill("Becca")
            bp.get_by_label("Your email").fill("becca@example.com")
            bp.get_by_role("button", name="Make my account").click()
            bp.get_by_role("button", name="Save a passkey").click()
            expect(bp.get_by_role("heading", name="Your Dropbox")).to_be_visible()
            expect(bp.locator(".join")).to_contain_text("Connect your Dropbox once.")
            bp.get_by_role("button", name="Connect Dropbox").click()
            expect(bp.locator(".collection-line")).to_be_visible(timeout=30000)
            becca_id = next(uid for uid, u in sb.users.items() if u["email"] == "becca@example.com")
            assert sb.links[becca_id] == {"refresh": "refresh-fake", "app_key": "abcdefghij12345", "account_id": "dbid:fake"}, sb.links.get(becca_id)
            btokens = json.loads(bp.evaluate("localStorage.getItem('longbox.dropbox.tokens')"))
            assert btokens["viaAccount"] and not btokens["refreshToken"], btokens
            becca.close()

            # A computer outside iCloud Keychain: the link that goes with a sign-in code, opened there, then a passkey of its own.
            lp.goto(local + "#/settings")
            other = lp.locator(".account-block", has=lp.get_by_role("heading", name="Sign in another device"))
            other.get_by_role("button", name="Make a sign-in code").click()
            other.get_by_text("A link instead").click()
            signin_link = other.get_by_label("Sign-in link").inner_text()
            assert re.fullmatch(re.escape(local) + r"#/join/[0-9A-HJKMNP-TV-Z]{8}", signin_link), signin_link
            pc, pcp, _pcdp, _pauth = device(viewport={"width": 1280, "height": 900})
            pcp.goto(signin_link)
            expect(pcp.get_by_role("heading", name="Sign in to Longbox")).to_be_visible(timeout=15000)
            pcp.get_by_role("button", name="Sign me in").click()
            pcp.get_by_role("button", name="Save a passkey").click()
            expect(pcp.get_by_role("heading", name="You’re all set")).to_be_visible(timeout=15000)
            pcp.get_by_role("button", name="Go to Longbox").click()
            expect(pcp.locator(".collection-line")).to_be_visible(timeout=30000)
            owner_id = next(uid for uid, u in sb.users.items() if u["email"] == "jason@example.com")
            assert sum(1 for k in sb.passkeys.values() if k["user"] == owner_id) == 2, sb.passkeys
            pc.close()
            laptop.close()
            CURRENT["pages"] = [page]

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
            # Each message once: a few repeat many times (Dropbox's expected 409s when two devices save).
            for e in list(dict.fromkeys(r.console))[:40]:
                print("  ", e)
        r.browser.close()
    server.shutdown()
    print(f"\n{len(results)} steps passed")
    if r.errors:
        sys.exit(1)


if __name__ == "__main__":
    main()
