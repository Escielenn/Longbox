"""A stand-in for Longbox's /api/comicvine proxy and ComicVine's image server, wired in with Playwright routes.

It knows one volume, Saga (2012), with issues 1 to 4 (issue 2 has only
ComicVine's placeholder image, which Longbox should leave out), the details
of those issues, and two storylines: "Saga Chapter One" (Saga 1 to 4) and
"Days of Future Past" (Uncanny X-Men 141 and 142, which the library has but
hasn't matched, plus Excalibur 52, which it doesn't have).
"""
import datetime
import json
import os
import re
from urllib.parse import parse_qs, urlparse

UPLOADS = "https://comicvine.gamespot.com/a/uploads/"
VOLUME_ID = 91234

SAGA_ARC = 66001
DOFP_ARC = 55691
SECRET_WARS_ARC = 77015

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


SAGA_DETAIL = {
    "description": "<p>Space opera about two soldiers from warring worlds who fall in love.</p><h2>Collected Editions</h2><ul><li>Vol. 1</li></ul>",
    "character_credits": [
        {"id": 1, "name": "Alana", "count": "4"},
        {"id": 2, "name": "Marko", "count": "4"},
        {"id": 3, "name": "Hazel", "count": "4"},
        {"id": 4, "name": "The Will", "count": "2"},
        {"id": 5, "name": "Lying Cat", "count": "1"},
    ],
}

CHAPTERS = {
    1: ("Chapter One", "Alana and Marko flee with their newborn daughter Hazel.", ["Alana", "Marko", "Hazel", "The Will"]),
    2: ("Chapter Two", "The Will closes in.", ["Alana", "Marko", "Hazel", "The Will"]),
    3: ("Chapter Three", "A ghost babysitter.", ["Alana", "Marko", "Hazel"]),
    4: ("Chapter Four", "Sextillion.", ["Alana", "Marko", "Hazel", "The Will", "Lying Cat"]),
}
CHARACTER_IDS = {c["name"]: c["id"] for c in SAGA_DETAIL["character_credits"]}


def issue_detail(n):
    name, text, cast = CHAPTERS[n]
    return {
        "id": 700000 + n,
        "issue_number": str(n),
        "name": name,
        "description": f"<p>{text}</p>",
        "cover_date": f"2012-{n + 2:02d}-01",
        "volume": {"id": VOLUME_ID, "name": "Saga"},
        "character_credits": [{"id": CHARACTER_IDS[c], "name": c} for c in cast],
        "team_credits": [],
        "story_arc_credits": [{"id": SAGA_ARC, "name": "Saga Chapter One"}],
        "site_detail_url": f"https://comicvine.gamespot.com/saga-{n}/4000-{700000 + n}/",
    }


# Issues by id, as /issues/?filter=id:... returns them.
LISTED = {
    **{700000 + n: {"id": 700000 + n, "issue_number": str(n), "name": CHAPTERS[n][0], "cover_date": f"2012-{n + 2:02d}-01", "volume": {"id": VOLUME_ID, "name": "Saga"}} for n in CHAPTERS},
    800141: {"id": 800141, "issue_number": "141", "name": "Days of Future Past", "cover_date": "1981-01-01", "volume": {"id": 2133, "name": "Uncanny X-Men"}, "image": {"medium_url": UPLOADS + "scale_medium/6/67663/xmen-141.jpg"}},
    800142: {"id": 800142, "issue_number": "142", "name": "Mind Out of Time!", "cover_date": "1981-02-01", "volume": {"id": 2133, "name": "Uncanny X-Men"}, "image": {"medium_url": UPLOADS + "scale_medium/6/67663/xmen-142.jpg"}},
    900052: {"id": 900052, "issue_number": "52", "name": "The Last Days", "cover_date": "1992-07-01", "volume": {"id": 3001, "name": "Excalibur"}, "image": {"medium_url": UPLOADS + "scale_medium/6/67663/excalibur-52.jpg"}},
}

ARCS = {
    SAGA_ARC: {
        "id": SAGA_ARC,
        "name": "Saga Chapter One",
        "publisher": {"name": "Image"},
        "deck": "The first arc of Saga.",
        "description": "<p>A family on the run.</p>",
        "count_of_issue_appearances": 4,
        "site_detail_url": f"https://comicvine.gamespot.com/saga-chapter-one/4045-{SAGA_ARC}/",
        "issues": [{"id": 700000 + n, "name": CHAPTERS[n][0]} for n in CHAPTERS],
    },
    DOFP_ARC: {
        "id": DOFP_ARC,
        "name": "Days of Future Past",
        "publisher": {"name": "Marvel"},
        "deck": "Kitty Pryde's mind travels back from a future where Sentinels rule.",
        "description": "<p>In a dark future, mutants are hunted by Sentinels.</p><h2>Collected Editions</h2><p>X-Men: Days of Future Past</p>",
        "count_of_issue_appearances": 3,
        "image": {"small_url": UPLOADS + "scale_small/6/67663/dofp.jpg", "medium_url": UPLOADS + "scale_medium/6/67663/dofp.jpg"},
        "first_appeared_in_issue": {"id": 800141, "name": "Days of Future Past"},
        "site_detail_url": f"https://comicvine.gamespot.com/days-of-future-past/4045-{DOFP_ARC}/",
        # Not in date order: Longbox sorts by cover date then.
        "issues": [{"id": 900052, "name": "The Last Days"}, {"id": 800141, "name": "Days of Future Past"}, {"id": 800142, "name": "Mind Out of Time!"}],
    },
}


# Found only through ComicVine's list of storylines by name, as with a real key in October 2026.
SECRET_WARS = {
    "id": SECRET_WARS_ARC,
    "name": "Secret Wars",
    "publisher": {"name": "Marvel"},
    "deck": "The multiverse ends, and Battleworld is all that's left.",
    "count_of_issue_appearances": 2,
    "site_detail_url": f"https://comicvine.gamespot.com/secret-wars/4045-{SECRET_WARS_ARC}/",
    "issues": [{"id": 800141, "name": "Days of Future Past"}, {"id": 800142, "name": "Mind Out of Time!"}],
}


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
        if kind == "arcs":
            text = q.get("query", "").lower()
            # Like ComicVine's search lately: nothing for "Secret Wars", though it has storylines by that name.
            hits = [] if "secret wars" in text else [{k: v for k, v in arc.items() if k not in ("issues", "description")} for arc in ARCS.values() if any(w in arc["name"].lower() for w in text.split())]
            return self._json(route, 200, {"status_code": 1, "number_of_total_results": len(hits), "results": hits})
        if kind == "arcsByName":
            text = q.get("query", "").lower()
            named = {**ARCS, SECRET_WARS_ARC: SECRET_WARS}
            hits = [{k: v for k, v in arc.items() if k not in ("issues", "description")} for arc in named.values() if text and text in arc["name"].lower()]
            return self._json(route, 200, {"status_code": 1, "number_of_total_results": len(hits), "results": hits})
        if kind == "arc" and q.get("id") == str(SECRET_WARS_ARC):
            return self._json(route, 200, {"status_code": 1, "results": SECRET_WARS})
        if kind == "arc" and q.get("id", "").isdigit() and int(q["id"]) in ARCS:
            return self._json(route, 200, {"status_code": 1, "results": ARCS[int(q["id"])]})
        if kind == "volume" and q.get("id") == str(VOLUME_ID):
            body = {**SAGA, **SAGA_DETAIL, "issues": [{"id": i["id"], "issue_number": i["issue_number"]} for i in ISSUES], "person_credits": [{"name": "Brian K. Vaughan", "count": "4"}, {"name": "Fiona Staples", "count": "4"}]}
            return self._json(route, 200, {"status_code": 1, "results": body})
        if kind == "issue" and q.get("id", "").isdigit() and int(q["id"]) - 700000 in CHAPTERS:
            return self._json(route, 200, {"status_code": 1, "results": issue_detail(int(q["id"]) - 700000)})
        if kind == "issues" and "ids" in q:
            found = [LISTED[int(i)] for i in q["ids"].split("|") if i.isdigit() and int(i) in LISTED]
            return self._json(route, 200, {"status_code": 1, "number_of_total_results": len(found), "results": found})
        if kind == "issues" and q.get("volume") == str(VOLUME_ID):
            offset = int(q.get("offset", "0"))
            return self._json(route, 200, {"status_code": 1, "number_of_total_results": len(ISSUES), "offset": offset, "results": ISSUES[offset : offset + 100]})
        if kind == "released":
            # Saga #5 on sale a week into the dates asked for, #6 the day they end.
            volumes = q.get("volumes", "").split("|")
            start = datetime.date.fromisoformat(q.get("from", "2026-01-01"))
            end = datetime.date.fromisoformat(q.get("to", "2026-01-31"))
            hits = []
            if str(VOLUME_ID) in volumes:
                for n, day in ((6, end), (5, start + datetime.timedelta(days=7))):
                    hits.append({**issue(n, "{size}/6/67663/saga-%d.jpg" % n), "name": None, "store_date": day.isoformat(), "cover_date": None, "volume": {"id": VOLUME_ID, "name": "Saga"}})
            return self._json(route, 200, {"status_code": 1, "number_of_total_results": len(hits), "results": hits})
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
