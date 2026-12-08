#!/usr/bin/env python3
"""A stand-in for the two HTTP endpoints the deploy script asks about the connector client secret (v2.3.8):

  POST /<tenant>/oauth2/v2.0/token   Entra ID, client credentials: is this a valid secret of this application?
  GET  /healthz                      the MCP front-end: which state does the RUNNING server report for its secret?

Usage: fake-entra.py <dir>   - listens on 127.0.0.1 (free port, written to <dir>/port) until it is killed.
State (all in <dir>, shared with ci/fake-az/az through FAKE_ENTRA_DIR):
  secrets.json   {"<client id>": [{"secret": "...", "lag": n}]}  written by the fake az on `ad app credential reset /
                 delete`; "lag" = how many more requests still get AADSTS7000215 (replication of a new secret)
  healthz        the connector_secret state the "server" reports (no file = 404, like a server that cannot be reached);
                 "invalid" turns into "ok" once <dir>/restarted exists (written by `az containerapp revision restart`)
  requests.log   one JSON line per request - never a secret value"""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs

DIR = sys.argv[1]


def load():
    try:
        return json.load(open(os.path.join(DIR, "secrets.json"), encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def note(**what):
    with open(os.path.join(DIR, "requests.log"), "a", encoding="utf-8") as f:
        f.write(json.dumps(what) + "\n")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path != "/healthz" or not os.path.exists(os.path.join(DIR, "healthz")):
            note(kind="healthz", answer=404)
            return self.reply(404, {"detail": "Not Found"})
        state = open(os.path.join(DIR, "healthz"), encoding="utf-8").read().strip()
        if state == "invalid" and os.path.exists(os.path.join(DIR, "restarted")):
            state = "ok"
        note(kind="healthz", answer=state)
        body = {"status": "ok", "connector_secret": state}
        if state == "invalid":
            body["connector_secret_error"] = "AADSTS7000215"
        self.reply(200, body)

    def do_POST(self):
        form = {k: v[0] for k, v in parse_qs(self.rfile.read(int(self.headers.get("Content-Length", "0"))).decode()).items()}
        client, secret = form.get("client_id", ""), form.get("client_secret", "")
        ok_shape = (self.path.endswith("/oauth2/v2.0/token") and form.get("grant_type") == "client_credentials"
                    and form.get("scope") == "https://graph.microsoft.com/.default"
                    and "application/x-www-form-urlencoded" in self.headers.get("Content-Type", ""))
        if not ok_shape:
            note(kind="token", client=client, answer="bad request", path=self.path, fields=sorted(form))
            return self.reply(400, {"error": "invalid_request", "error_description": "AADSTS900144: fake entra: unexpected request"})
        secrets = load()
        entry = next((e for e in secrets.get(client, []) if e["secret"] == secret), None)
        if entry and entry.get("lag", 0) > 0:
            entry["lag"] -= 1
            json.dump(secrets, open(os.path.join(DIR, "secrets.json"), "w", encoding="utf-8"))
            entry = None
        note(kind="token", client=client, answer="ok" if entry else "AADSTS7000215")
        if entry:
            return self.reply(200, {"token_type": "Bearer", "expires_in": 3599, "access_token": "fake-app-only-token"})
        self.reply(401, {"error": "invalid_client", "error_codes": [7000215],
                         "error_description": "AADSTS7000215: Invalid client secret provided. Ensure the secret being sent in the request is the "
                                              f"client secret value, not the client secret ID, for a secret added to app '{client}'. "
                                              "Trace ID: 00000000-0000-0000-0000-000000000000 Correlation ID: 0 Timestamp: 2026-12-08 10:00:00Z"})


server = HTTPServer(("127.0.0.1", 0), Handler)
with open(os.path.join(DIR, "port.tmp"), "w", encoding="utf-8") as f:
    f.write(str(server.server_address[1]))
os.replace(os.path.join(DIR, "port.tmp"), os.path.join(DIR, "port"))
server.serve_forever()
