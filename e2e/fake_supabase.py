"""A stand-in for the Longbox project on Supabase, for the browser test.

Answers the parts of Supabase Auth that Longbox uses (passkeys, the one-time
sign-in token an invite link hands out, session refresh) and the longbox Edge
Function (invites, members, the Dropbox connection kept with an account).
Passkeys are made by Chromium's virtual authenticator; this stand-in keeps the
credential ids it was told about and doesn't check signatures.
"""
import base64
import hashlib
import json
import re
import secrets
import time
from urllib.parse import parse_qs, unquote, urlparse

HOST = "https://jlplwgbjsakkemzyhwor.supabase.co"
CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
}


SHORT = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
LONG_CODE = re.compile(r"^[A-Za-z0-9_-]{20,64}$")


def read_code(text):
    """What the longbox function's readCode does: a typed sign-in code, a long invite code, or either inside a pasted link."""
    if not isinstance(text, str):
        return None, False
    s = text.strip()
    m = re.search(r"#/join/([^\s?#&]+)", s)
    if m:
        s = unquote(m.group(1))
    if LONG_CODE.match(s):
        return s, False
    c = re.sub(r"[\s-]+", "", s).upper().replace("O", "0").replace("I", "1").replace("L", "1")
    if len(c) == 8 and all(ch in SHORT for ch in c):
        return c, True
    return None, False


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def now_iso(offset=0):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + offset))


class FakeSupabase:
    def __init__(self, rp_id="localhost"):
        self.rp_id = rp_id
        self.users = {}  # id -> {id, email, name}
        self.members = {}  # id -> {name, role}
        self.invites = []  # {id, hash, kind, label, role, user_id, used, revoked, expires}
        self.sessions = {}  # access token -> user id
        self.refresh = {}  # refresh token -> user id
        self.challenges = {}  # challenge id -> ("register" | "login", user id or None)
        self.passkeys = {}  # credential id -> {id, user, created}
        self.token_hashes = {}  # one-time sign-in token hash -> user id
        self.links = {}  # user id -> {refresh, app_key, account_id}
        self.settings = {}
        self.calls = []
        self.issued = 0
        self.passkeys_on = True  # the Passkeys switch in Supabase Authentication

    # -- setup from the test --------------------------------------------------
    def add_invite(self, code, role="member", kind="join", user_id=None, label=None, lasts=7 * 86400, created_by=None):
        self.invites.append(
            {
                "id": f"inv-{len(self.invites) + 1}",
                "hash": hashlib.sha256(code.encode()).hexdigest(),
                "kind": kind,
                "label": label,
                "role": role,
                "user_id": user_id,
                "created_by": created_by,
                "used": False,
                "revoked": False,
                "expires": time.time() + lasts,
                "created": now_iso(),
            }
        )

    # -- plumbing ----------------------------------------------------------------
    def _json(self, route, status, body):
        route.fulfill(status=status, headers={**CORS, "Content-Type": "application/json"}, body=json.dumps(body))

    def _problem(self, route, status, code, message):
        self._json(route, status, {"error": code, "message": message})

    def _auth_problem(self, route, status, code, message):
        self._json(route, status, {"code": status, "error_code": code, "msg": message})

    def _user_from(self, req):
        h = req.headers.get("authorization", "")
        return self.sessions.get(h[7:]) if h.startswith("Bearer ") else None

    def _jwt(self, user_id):
        header = b64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
        u = self.users[user_id]
        payload = b64url(
            json.dumps(
                {"sub": user_id, "email": u["email"], "role": "authenticated", "aud": "authenticated", "exp": int(time.time()) + 3600, "session_id": secrets.token_hex(8)}
            ).encode()
        )
        return f"{header}.{payload}.{b64url(secrets.token_bytes(16))}"

    def _user_json(self, user_id):
        u = self.users[user_id]
        return {
            "id": user_id,
            "aud": "authenticated",
            "role": "authenticated",
            "email": u["email"],
            "email_confirmed_at": now_iso(),
            "app_metadata": {"provider": "email"},
            "user_metadata": {"name": u["name"]},
            "identities": [],
            "created_at": now_iso(),
            "updated_at": now_iso(),
        }

    def _session(self, user_id):
        access = self._jwt(user_id)
        refresh = secrets.token_urlsafe(16)
        self.sessions[access] = user_id
        self.refresh[refresh] = user_id
        return {
            "access_token": access,
            "token_type": "bearer",
            "expires_in": 3600,
            "expires_at": int(time.time()) + 3600,
            "refresh_token": refresh,
            "user": self._user_json(user_id),
        }

    def handle(self, route):
        req = route.request
        url = urlparse(req.url)
        if req.method == "OPTIONS":
            route.fulfill(status=204, headers=CORS)
            return
        path = url.path
        body = {}
        if req.post_data:
            try:
                body = json.loads(req.post_data)
            except ValueError:
                body = {}
        self.calls.append((req.method, path))
        if path.startswith("/auth/v1"):
            return self._auth(route, req, path[len("/auth/v1") :], parse_qs(url.query), body)
        if path.startswith("/functions/v1/longbox"):
            return self._function(route, req, path[len("/functions/v1/longbox") :], body)
        self._json(route, 404, {"message": "not here"})

    # -- Supabase Auth -----------------------------------------------------------------
    def _auth(self, route, req, path, query, body):
        method = req.method
        if path == "/passkeys/registration/options" and method == "POST":
            user = self._user_from(req)
            if not user:
                return self._auth_problem(route, 401, "no_authorization", "Sign in first")
            cid = secrets.token_hex(8)
            self.challenges[cid] = ("register", user)
            u = self.users[user]
            return self._json(
                route,
                200,
                {
                    "challenge_id": cid,
                    "options": {
                        "challenge": b64url(secrets.token_bytes(32)),
                        "rp": {"name": "Longbox", "id": self.rp_id},
                        "user": {"id": b64url(user.encode()), "name": u["email"], "displayName": u["name"]},
                        "pubKeyCredParams": [{"type": "public-key", "alg": -7}, {"type": "public-key", "alg": -257}],
                        "timeout": 60000,
                        "attestation": "none",
                        "authenticatorSelection": {"residentKey": "required", "requireResidentKey": True, "userVerification": "preferred"},
                        "excludeCredentials": [{"type": "public-key", "id": k} for k, p in self.passkeys.items() if p["user"] == user],
                    },
                },
            )
        if path == "/passkeys/registration/verify" and method == "POST":
            user = self._user_from(req)
            kind = self.challenges.pop(body.get("challenge_id"), None)
            if not user or not kind or kind[1] != user:
                return self._auth_problem(route, 400, "webauthn_challenge_not_found", "Unknown challenge")
            cred = body.get("credential") or {}
            pid = f"pk-{len(self.passkeys) + 1}"
            self.passkeys[cred.get("id")] = {"id": pid, "user": user, "created": now_iso(), "name": "Virtual authenticator"}
            return self._json(route, 200, {"id": pid, "friendly_name": "Virtual authenticator", "created_at": now_iso()})
        if path == "/passkeys/authentication/options" and method == "POST":
            cid = secrets.token_hex(8)
            self.challenges[cid] = ("login", None)
            return self._json(
                route, 200, {"challenge_id": cid, "options": {"challenge": b64url(secrets.token_bytes(32)), "rpId": self.rp_id, "timeout": 60000, "userVerification": "preferred"}}
            )
        if path == "/passkeys/authentication/verify" and method == "POST":
            if not self.challenges.pop(body.get("challenge_id"), None):
                return self._auth_problem(route, 400, "webauthn_challenge_not_found", "Unknown challenge")
            cred = body.get("credential") or {}
            pk = self.passkeys.get(cred.get("id"))
            if not pk:
                return self._auth_problem(route, 400, "webauthn_credential_not_found", "Unknown passkey")
            pk["used"] = now_iso()
            return self._json(route, 200, self._session(pk["user"]))
        if path == "/passkeys" and method == "GET":
            user = self._user_from(req)
            if not user:
                return self._auth_problem(route, 401, "no_authorization", "Sign in first")
            mine = [{"id": p["id"], "friendly_name": p["name"], "created_at": p["created"], "last_used_at": p.get("used")} for p in self.passkeys.values() if p["user"] == user]
            return self._json(route, 200, mine)
        if path.startswith("/passkeys/") and method == "DELETE":
            user = self._user_from(req)
            pid = path.rsplit("/", 1)[1]
            for k, p in list(self.passkeys.items()):
                if p["id"] == pid and p["user"] == user:
                    del self.passkeys[k]
            return route.fulfill(status=204, headers=CORS)
        if path == "/verify" and method == "POST":
            user = self.token_hashes.pop(body.get("token_hash"), None)
            if not user:
                return self._auth_problem(route, 403, "otp_expired", "Token has expired or is invalid")
            return self._json(route, 200, self._session(user))
        if path == "/token" and query.get("grant_type") == ["refresh_token"]:
            user = self.refresh.pop(body.get("refresh_token"), None)
            if not user:
                return self._auth_problem(route, 400, "refresh_token_not_found", "Invalid Refresh Token")
            return self._json(route, 200, self._session(user))
        if path == "/user" and method == "GET":
            user = self._user_from(req)
            if not user:
                return self._auth_problem(route, 401, "bad_jwt", "invalid JWT")
            return self._json(route, 200, self._user_json(user))
        if path == "/logout":
            h = req.headers.get("authorization", "")
            self.sessions.pop(h[7:], None)
            return route.fulfill(status=204, headers=CORS)
        return self._auth_problem(route, 404, "not_found", f"no {method} {path}")

    # -- the longbox Edge Function ---------------------------------------------------------
    def _invite(self, code):
        h = hashlib.sha256((code or "").encode()).hexdigest()
        return next((i for i in self.invites if i["hash"] == h), None)

    def _invite_problem(self, route, inv, typed=False):
        what = "That sign-in code" if typed else "This invite link"
        if not inv:
            return self._problem(route, 404, "invite_not_found", f"{what} isn’t one Longbox knows.")
        if inv["revoked"]:
            return self._problem(route, 410, "invite_revoked", f"{what} was withdrawn.")
        if inv["used"]:
            return self._problem(route, 410, "invite_used", f"{what} has been used already. Make a new one." if typed else f"{what} has already been used.")
        return self._problem(route, 410, "invite_expired", f"{what} has expired.")

    def _good(self, inv):
        return inv and not inv["used"] and not inv["revoked"] and inv["expires"] > time.time()

    def _function(self, route, req, path, body):
        if path == "/health":
            return self._json(route, 200, {"ok": True, "passkeys": self.passkeys_on})
        if path in ("/invite/check", "/invite/accept"):
            code, typed = read_code(body.get("code"))
            if not code:
                return self._problem(route, 400, "invite_not_found", "That isn’t a whole sign-in code or invite link.")
            body = {**body, "code": code}
        if path == "/invite/check":
            inv = self._invite(body.get("code"))
            if not self._good(inv):
                return self._invite_problem(route, inv, typed)
            return self._json(route, 200, {"kind": inv["kind"], "label": inv["label"], "expiresAt": now_iso(7 * 86400)})
        if path == "/invite/accept":
            inv = self._invite(body.get("code"))
            if not self._good(inv):
                return self._invite_problem(route, inv, typed)
            if inv["kind"] == "join":
                email = (body.get("email") or "").strip().lower()
                name = (body.get("name") or "").strip()
                if not name or "@" not in email:
                    return self._problem(route, 400, "email_needed", "Add your name and email.")
                if any(u["email"] == email for u in self.users.values()):
                    return self._problem(route, 409, "email_exists", "That email already has a Longbox account.")
                uid = f"user-{len(self.users) + 1}"
                self.users[uid] = {"id": uid, "email": email, "name": name}
                self.members[uid] = {"name": name, "role": inv["role"], "since": now_iso()}
            else:
                uid = inv["user_id"]
                email = self.users[uid]["email"]
            inv["used"] = True
            inv["used_by"] = uid
            token_hash = secrets.token_hex(16)
            self.token_hashes[token_hash] = uid
            return self._json(route, 200, {"email": email, "tokenHash": token_hash})

        user = self._user_from(req)
        if not user:
            return self._problem(route, 401, "signed_out", "Sign in to your Longbox account again.")
        member = self.members.get(user)
        if not member:
            return self._problem(route, 403, "not_member", "This account isn’t a member of this Longbox.")
        link = self.links.get(user)
        if path == "/me":
            return self._json(
                route,
                200,
                {
                    "user": {"id": user, "email": self.users[user]["email"]},
                    "member": {"name": member["name"], "role": member["role"], "since": member["since"]},
                    "dropbox": {"accountId": link["account_id"], "name": "Jason Batt", "email": "jason@example.com", "linkedAt": now_iso()} if link else None,
                    "appKey": link["app_key"] if link else self.settings.get("dropbox_app_key"),
                },
            )
        if path == "/dropbox/link":
            refresh, app_key = body.get("refreshToken"), body.get("appKey")
            if not refresh or not app_key:
                return self._problem(route, 400, "bad_request", "That isn’t a Dropbox connection Longbox can keep.")
            self.links[user] = {"refresh": refresh, "app_key": app_key, "account_id": "dbid:fake"}
            if member["role"] == "owner":
                self.settings["dropbox_app_key"] = app_key
            self.issued += 1
            return self._json(route, 200, {"accessToken": f"token-acct-{self.issued}", "expiresIn": 14400, "dropbox": {"accountId": "dbid:fake", "name": "Jason Batt", "email": "jason@example.com"}})
        if path == "/dropbox/token":
            if not link:
                return self._problem(route, 404, "dropbox_not_linked", "Your account doesn’t have a Dropbox connection yet.")
            self.issued += 1
            return self._json(route, 200, {"accessToken": f"token-acct-{self.issued}", "expiresIn": 14400, "accountId": link["account_id"]})
        if path == "/dropbox/unlink":
            self.links.pop(user, None)
            return self._json(route, 200, {"ok": True})
        own_link = path == "/invites/create" and body.get("kind") == "recover" and body.get("userId") in (None, user)
        if member["role"] != "owner" and not own_link:
            return self._problem(route, 403, "owner_only", "Only the owner of this Longbox can do that.")
        if path == "/invites/create":
            kind = "recover" if body.get("kind") == "recover" else "join"
            # Your own device: a short code to type, for 15 minutes. Someone else: a link.
            own = kind == "recover" and body.get("userId") in (None, user)
            code = "".join(secrets.choice(SHORT) for _ in range(8)) if own else secrets.token_urlsafe(32)
            lasts = 15 * 60 if own else (86400 if kind == "recover" else 7 * 86400)
            self.add_invite(code, kind=kind, user_id=body.get("userId") or (user if kind == "recover" else None), label=body.get("label"), lasts=lasts, created_by=user)
            inv = self.invites[-1]
            return self._json(route, 200, {"code": code, "id": inv["id"], "kind": kind, "expiresAt": now_iso(lasts)})
        if path == "/invites/list":
            names = {uid: m["name"] for uid, m in self.members.items()}
            return self._json(
                route,
                200,
                {
                    "invites": [
                        {
                            "id": i["id"],
                            "kind": i["kind"],
                            "label": i["label"],
                            "createdAt": i["created"],
                            "expiresAt": now_iso(7 * 86400),
                            "usedAt": now_iso() if i["used"] else None,
                            "usedBy": names.get(i.get("used_by")),
                            "forName": names.get(i["user_id"]),
                            "own": i["kind"] == "recover" and i["user_id"] is not None and i["user_id"] == i.get("created_by"),
                            "expired": False,
                        }
                        for i in reversed(self.invites)
                        if not i["revoked"]
                    ],
                    "members": [
                        {"userId": uid, "name": m["name"], "role": m["role"], "email": self.users[uid]["email"], "lastSignIn": now_iso(), "since": m["since"]}
                        for uid, m in self.members.items()
                    ],
                },
            )
        if path == "/invites/revoke":
            for i in self.invites:
                if i["id"] == body.get("id") and not i["used"]:
                    i["revoked"] = True
            return self._json(route, 200, {"ok": True})
        if path == "/members/remove":
            uid = body.get("userId")
            self.members.pop(uid, None)
            self.users.pop(uid, None)
            self.links.pop(uid, None)
            return self._json(route, 200, {"ok": True})
        return self._problem(route, 404, "not_found", "No such request.")
