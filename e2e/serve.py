"""Serve the production build the way Vercel will: same headers (CSP included) and SPA fallback."""
import json
import mimetypes
import os
import re
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")


def load_header_rules(vercel_json):
    with open(vercel_json) as fh:
        cfg = json.load(fh)
    rules = []
    for rule in cfg.get("headers", []):
        pattern = "^" + rule["source"].replace("(.*)", "(.*)") + "$"
        rules.append((re.compile(pattern), [(h["key"], h["value"]) for h in rule["headers"]]))
    return rules


def make_handler(root, rules):
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=root, **kwargs)

        def log_message(self, *_args):
            pass

        def end_headers(self):
            path = self.path.split("?", 1)[0]
            for pattern, headers in rules:
                if pattern.match(path):
                    for k, v in headers:
                        self.send_header(k, v)
            super().end_headers()

        def send_head(self):
            path = self.translate_path(self.path)
            if not os.path.exists(path) and not self.path.startswith("/api/"):
                self.path = "/index.html"
            return super().send_head()

    return Handler


def start(root, vercel_json, port=4173):
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(root, load_header_rules(vercel_json)))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server
