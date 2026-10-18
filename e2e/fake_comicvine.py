"""A stand-in for Longbox's /api/comicvine proxy and ComicVine's image server, wired in with Playwright routes.

It knows one volume, Saga (2012), with issues 1 to 4. Issue 2 has only
ComicVine's placeholder image, which Longbox should leave out.
"""
import json
import os
import re
from urllib.parse import parse_qs, urlparse

UPLOADS = "https://comicvine.gamespot.com/a/uploads/"
VOLUME_ID = 91234

SAGA = {
    "id": VOLUME_ID,
    "name": "Saga",
    "start_year": "2012",
    "publisher": {"name": "Image"},
    "count_of_issues": 4,
    "image": {"small_url": UPLOADS + "scale_small/6/67663/saga-volume.jpg", "thumb_url": UPLOADS + "scale_avatar/6/67663/saga-volume.jpg"},
    "site_detail_url": f"https://comicvine.gamespot.com/saga/4050-{VOLUME_ID}/",
    "deck": "Space opera by Brian K. Vaughan and Fiona Staples.",
}


def issue(n, file):
    return {
        "id": 700000 + n,
        "issue_number": str(n),
        "image": {
            "medium_url": UPLOADS + file.replace("{size}", "scale_medium"),
            "small_url": UPLOADS + file.replace("{size}", "scale_small"),
            "original_url": UPLOADS + file.replace("{size}", "original"),
        },
    }


ISSUES = [
    issue(1, "{size}/6/67663/saga-1.jpg"),
    issue(2, "{size}/11122/111222211/6373148-blank.png"),
    issue(3, "{size}/6/67663/saga-3.jpg"),
    issue(4, "{size}/6/67663/saga-4.jpg"),
]


class FakeComicVine:
    def __init__(self, image_dir):
        self.image_dir = image_dir
        self.calls = []  # (kind, query)
        self.images = []  # image URLs the browser asked for

    def count(self, kind):
        return sum(1 for k, _ in self.calls if k == kind)

    def _json(self, route, status, body):
        route.fulfill(status=status, headers={"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"}, body=json.dumps(body))

    def handle(self, route):
        req = route.request
        q = {k: v[0] for k, v in parse_qs(urlparse(req.url).query).items()}
        kind = q.get("kind")
        self.calls.append((kind, q))
        if not re.fullmatch(r"[0-9a-f]{40}", (req.headers.get("x-comicvine-key") or "").strip(), re.I):
            return self._json(route, 400, {"error": "Add a valid ComicVine API key in Longbox settings."})
        if kind == "search":
            hits = [SAGA] if "saga" in q.get("query", "").lower() else []
            return self._json(route, 200, {"status_code": 1, "number_of_total_results": len(hits), "results": hits})
        if kind == "volume" and q.get("id") == str(VOLUME_ID):
            body = {**SAGA, "issues": [{"id": i["id"], "issue_number": i["issue_number"]} for i in ISSUES], "people": [{"name": "Brian K. Vaughan", "count": "4"}, {"name": "Fiona Staples", "count": "4"}]}
            return self._json(route, 200, {"status_code": 1, "results": body})
        if kind == "issues" and q.get("volume") == str(VOLUME_ID):
            offset = int(q.get("offset", "0"))
            return self._json(route, 200, {"status_code": 1, "number_of_total_results": len(ISSUES), "offset": offset, "results": ISSUES[offset : offset + 100]})
        return self._json(route, 502, {"error": "ComicVine reported an error."})

    def image(self, route):
        url = route.request.url
        self.images.append(url)
        path = os.path.join(self.image_dir, url.rsplit("/", 1)[-1])
        if os.path.exists(path):
            with open(path, "rb") as fh:
                route.fulfill(status=200, headers={"Content-Type": "image/jpeg", "Cache-Control": "max-age=86400"}, body=fh.read())
        else:
            route.fulfill(status=404, body=b"")
