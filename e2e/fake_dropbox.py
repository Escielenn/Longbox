"""A stand-in for the Dropbox API, wired into Playwright with route interception.

It serves a folder on disk as /Comics, supports the calls Longbox makes
(OAuth token exchange, list_folder, ranged downloads, uploads with revision
checks, thumbnail batches) and records every call so tests can assert on them.
"""
import base64
import hashlib
import json
import os
import time
from urllib.parse import parse_qs, urlparse, urlencode

BLOCK = 4 * 1024 * 1024


def content_hash(data: bytes) -> str:
    blocks = [hashlib.sha256(data[i : i + BLOCK]).digest() for i in range(0, max(len(data), 1), BLOCK)]
    return hashlib.sha256(b"".join(blocks)).hexdigest()


CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Dropbox-API-Arg, Range",
    "Access-Control-Expose-Headers": "Dropbox-API-Result, Content-Length, Content-Range",
}


class FakeDropbox:
    def __init__(self, library_dir: str, root: str = "/Comics"):
        self.files = {}  # path_lower -> record
        self.calls = []
        self.log = []
        self.rev = 1
        self.tokens_issued = 0
        self.unreadable = set()  # path_lower of files whose downloads fail as if just deleted
        for dirpath, _dirs, names in os.walk(library_dir):
            for name in names:
                full = os.path.join(dirpath, name)
                rel = os.path.relpath(full, library_dir).replace(os.sep, "/")
                with open(full, "rb") as fh:
                    self._put(f"{root}/{rel}", fh.read())

    # -- storage -----------------------------------------------------------
    def _put(self, path: str, data: bytes):
        self.rev += 1
        key = path.lower()
        old = self.files.get(key)
        self.files[key] = {
            "path": path,
            "data": data,
            "id": old["id"] if old else "id:" + hashlib.sha1(key.encode()).hexdigest()[:22],
            "rev": f"{self.rev:015x}",
            "modified": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        return self.files[key]

    def _find(self, path: str):
        if path.startswith("id:"):
            for rec in self.files.values():
                if rec["id"] == path:
                    return rec
            return None
        return self.files.get(path.lower())

    def meta(self, rec):
        return {
            ".tag": "file",
            "id": rec["id"],
            "name": rec["path"].rsplit("/", 1)[-1],
            "path_display": rec["path"],
            "path_lower": rec["path"].lower(),
            "size": len(rec["data"]),
            "rev": rec["rev"],
            "content_hash": content_hash(rec["data"]),
            "server_modified": rec["modified"],
            "client_modified": rec["modified"],
            "is_downloadable": True,
        }

    def folders(self):
        out = {}
        for rec in self.files.values():
            parts = rec["path"].split("/")[1:-1]
            for i in range(1, len(parts) + 1):
                p = "/" + "/".join(parts[:i])
                out[p.lower()] = p
        return out

    def list_entries(self, path: str, recursive: bool):
        base = path.lower().rstrip("/")
        entries = []
        for low, disp in sorted(self.folders().items()):
            if not low.startswith(base + "/"):
                continue
            rest = low[len(base) + 1 :]
            if not recursive and "/" in rest:
                continue
            entries.append({".tag": "folder", "name": disp.rsplit("/", 1)[-1], "path_display": disp, "path_lower": low, "id": "id:f" + hashlib.sha1(low.encode()).hexdigest()[:20]})
        for low, rec in sorted(self.files.items()):
            if not low.startswith(base + "/"):
                continue
            rest = low[len(base) + 1 :]
            if not recursive and "/" in rest:
                continue
            entries.append(self.meta(rec))
        return entries

    # -- HTTP --------------------------------------------------------------
    def _json(self, route, status, body, extra=None):
        headers = {**CORS, "Content-Type": "application/json"}
        if extra:
            headers.update(extra)
        route.fulfill(status=status, headers=headers, body=json.dumps(body))

    def _err(self, route, summary, status=409):
        self._json(route, status, {"error_summary": summary, "error": {".tag": summary.split("/")[0]}})

    def authorize(self, route):
        q = parse_qs(urlparse(route.request.url).query)
        redirect = q["redirect_uri"][0]
        state = q["state"][0]
        self.calls.append(("authorize", q.get("code_challenge_method", [""])[0]))
        route.fulfill(status=302, headers={"Location": f"{redirect}?{urlencode({'code': 'test-code', 'state': state})}"})

    def handle(self, route):
        req = route.request
        url = urlparse(req.url)
        if req.method == "OPTIONS":
            route.fulfill(status=204, headers={**CORS, "Access-Control-Max-Age": "600"})
            return
        endpoint = url.path
        # Playwright runs handlers on one thread, interleaved at fulfill(); no locking needed.
        self.calls.append((endpoint, req.headers.get("range", "")))
        arg = req.headers.get("dropbox-api-arg", "")
        self.log.append(f"{time.strftime('%H:%M:%S')} start {req.method} {endpoint} {arg[:90]}")
        try:
            self._dispatch(route, req, endpoint)
            self.log.append(f"{time.strftime('%H:%M:%S')} done  {endpoint}")
        except Exception as exc:  # pragma: no cover - surfaced in the test log
            self.log.append(f"{time.strftime('%H:%M:%S')} ERROR {endpoint}: {exc!r}")
            try:
                self._json(route, 500, {"error_summary": f"fake/{exc}"})
            except Exception as exc2:
                self.log.append(f"   could not answer: {exc2!r}")

    def _auth_ok(self, req):
        return req.headers.get("authorization", "").startswith("Bearer token-")

    def _dispatch(self, route, req, endpoint):
        if endpoint == "/oauth2/token":
            form = parse_qs(req.post_data or "")
            grant = form.get("grant_type", [""])[0]
            self.tokens_issued += 1
            body = {"access_token": f"token-{self.tokens_issued}", "token_type": "bearer", "expires_in": 14400, "account_id": "dbid:fake"}
            if grant == "authorization_code":
                if form.get("code", [""])[0] != "test-code" or not form.get("code_verifier"):
                    return self._json(route, 400, {"error": "invalid_grant"})
                body["refresh_token"] = "refresh-fake"
            return self._json(route, 200, body)
        if not self._auth_ok(req):
            return self._json(route, 401, {"error_summary": "invalid_access_token/"})

        arg_header = req.headers.get("dropbox-api-arg")
        if endpoint == "/2/users/get_current_account":
            return self._json(route, 200, {"account_id": "dbid:fake", "name": {"display_name": "Jason Batt"}, "email": "jason@example.com"})
        if endpoint == "/2/auth/token/revoke":
            return self._json(route, 200, None)
        if endpoint == "/2/files/list_folder":
            args = json.loads(req.post_data or "{}")
            path = args.get("path", "")
            if path and path.lower() not in self.folders():
                return self._err(route, "path/not_found/..")
            entries = self.list_entries(path, bool(args.get("recursive")))
            return self._json(route, 200, {"entries": entries, "cursor": f"cursor:{path}:{self.rev}", "has_more": False})
        if endpoint == "/2/files/list_folder/continue":
            args = json.loads(req.post_data or "{}")
            _, path, rev = args["cursor"].split(":", 2)
            changed = [self.meta(r) for low, r in self.files.items() if low.startswith(path.lower() + "/") and int(r["rev"], 16) > int(rev)]
            return self._json(route, 200, {"entries": changed, "cursor": f"cursor:{path}:{self.rev}", "has_more": False})
        if endpoint == "/2/files/get_metadata":
            args = json.loads(req.post_data or "{}")
            rec = self._find(args["path"])
            if rec:
                return self._json(route, 200, self.meta(rec))
            if args["path"].lower() in self.folders():
                return self._json(route, 200, {".tag": "folder", "name": args["path"].rsplit("/", 1)[-1], "path_display": args["path"], "path_lower": args["path"].lower(), "id": "id:folder"})
            return self._err(route, "path/not_found/..")
        if endpoint == "/2/files/download":
            args = json.loads(arg_header)
            rec = self._find(args["path"])
            if not rec or rec["path"].lower() in self.unreadable:
                return self._err(route, "path/not_found/..")
            data = rec["data"]
            headers = {**CORS, "Content-Type": "application/octet-stream", "Dropbox-API-Result": json.dumps(self.meta(rec))}
            rng = req.headers.get("range")
            if rng:
                start_s, end_s = rng.replace("bytes=", "").split("-")
                start = int(start_s)
                end = min(int(end_s) if end_s else len(data) - 1, len(data) - 1)
                headers["Content-Range"] = f"bytes {start}-{end}/{len(data)}"
                route.fulfill(status=206, headers=headers, body=data[start : end + 1])
            else:
                route.fulfill(status=200, headers=headers, body=data)
            return
        if endpoint == "/2/files/upload":
            args = json.loads(arg_header)
            path = args["path"]
            mode = args.get("mode", "add")
            existing = self._find(path)
            if isinstance(mode, dict) and mode.get(".tag") == "update":
                if not existing or existing["rev"] != mode["update"]:
                    return self._err(route, "path/conflict/file/..")
            elif mode == "add" and existing:
                return self._err(route, "path/conflict/file/..")
            rec = self._put(path, req.post_data_buffer or b"")
            return self._json(route, 200, self.meta(rec))
        if endpoint == "/2/files/delete_v2":
            args = json.loads(req.post_data or "{}")
            rec = self._find(args["path"])
            if not rec:
                return self._err(route, "path_lookup/not_found/..")
            del self.files[rec["path"].lower()]
            self.rev += 1
            return self._json(route, 200, {"metadata": self.meta(rec)})
        if endpoint == "/2/files/get_thumbnail_batch":
            args = json.loads(req.post_data or "{}")
            out = []
            for entry in args["entries"]:
                rec = self._find(entry["path"])
                if rec:
                    out.append({".tag": "success", "metadata": self.meta(rec), "thumbnail": base64.b64encode(rec["data"]).decode()})
                else:
                    out.append({".tag": "failure", "failure": {".tag": "path", "path": {".tag": "not_found"}}})
            return self._json(route, 200, {"entries": out})
        return self._json(route, 404, {"error_summary": f"unknown endpoint {endpoint}"})

    # -- helpers for assertions -------------------------------------------
    def json_file(self, path):
        rec = self._find(path)
        return json.loads(rec["data"]) if rec else None

    def meta_json(self):
        """Longbox's metadata, put back together from its 17 parts (1.6 on)."""
        out = {"comics": {}, "pruned": {}, "cv": {}, "arcs": {}, "cvIssues": {}}
        found = False
        for k in "0123456789abcdef":
            part = self.json_file(f"/Apps/Longbox/metadata/comics-{k}.json")
            if part:
                found = True
                out["comics"].update(part.get("comics") or {})
                out["pruned"].update(part.get("pruned") or {})
        cv = self.json_file("/Apps/Longbox/metadata/comicvine.json")
        if cv:
            found = True
            for key in ("cv", "arcs", "cvIssues"):
                out[key].update(cv.get(key) or {})
        return out if found else None

    def count(self, endpoint, with_range=None):
        return sum(1 for e, r in self.calls if e == endpoint and (with_range is None or bool(r) == with_range))
