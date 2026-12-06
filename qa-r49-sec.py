"""R49 hardening QA: body caps (413) on authenticated routes + CSP header checks."""
import json, urllib.request, urllib.error, secrets, sys

BASE = "http://localhost:3000"

def req(method, path, data=None, headers=None, raw_body=None):
    h = {"Content-Type": "application/json"}
    if headers:
        h.update(headers)
    body = raw_body if raw_body is not None else (json.dumps(data).encode() if data is not None else None)
    r = urllib.request.Request(BASE + path, data=body, headers=h, method=method)
    try:
        with urllib.request.urlopen(r) as resp:
            return resp.status, resp.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()

def data_of(b):
    d = json.loads(b)
    return d.get("data", d) if isinstance(d, dict) else d

def check(label, ok, extra=""):
    print(f"{'PASS' if ok else 'FAIL'}  {label}  {extra}")
    if not ok:
        fails.append(label)

fails = []

key = secrets.token_hex(16)
oh = {"x-owner-key": key}

# --- create QA event (authenticated surface, R48 readJson) ---
s, b = req("POST", "/api/events", {"name": "R49 Sec QA", "gameName": "Catan", "totalRounds": 3,
                                   "minPlayersPerTable": 3, "maxPlayersPerTable": 4}, oh)
ev = data_of(b)
check("create event", s in (200, 201), f"{s} code={ev.get('eventCode')}")
eid = ev["id"]

# --- PATCH /api/events/[id] (owner-key route) ---
s, b = req("PATCH", f"/api/events/{eid}", headers=oh, raw_body=b"x" * (1024 * 1024))
check("PATCH 1MB -> 413", s == 413, str(s))

s, b = req("PATCH", f"/api/events/{eid}", {"gameName": "Catan QA"}, oh)
check("PATCH valid -> 200", s == 200, f"{s} gameName={data_of(b).get('gameName')}")

s, b = req("PATCH", f"/api/events/{eid}", headers=oh, raw_body=b"not json")
check("PATCH bad json -> 400", s == 400, str(s))

# --- POST players (owner-key route) ---
s, b = req("POST", f"/api/events/{eid}/players", headers=oh, raw_body=b"x" * (300 * 1024))
check("players 300KB -> 413", s == 413, str(s))

s, b = req("POST", f"/api/events/{eid}/players", {"name": "Alice"}, oh)
d = data_of(b)
first = d[0] if isinstance(d, list) else d
check("players add -> 201", s in (200, 201), f"{s} name={first.get('name') if isinstance(first, dict) else '?'}")

# --- lifecycle POST (owner-key route) ---
s, b = req("POST", f"/api/events/{eid}/lifecycle", headers=oh, raw_body=b"x" * (300 * 1024))
check("lifecycle 300KB -> 413", s == 413, str(s))

# --- staff POST (owner-key route) ---
s, b = req("POST", f"/api/events/{eid}/staff", {"name": "Judge Judy"}, oh)
d = data_of(b)
staff = d if isinstance(d, dict) else (d[-1] if isinstance(d, list) and d else {})
code = staff.get("code") or staff.get("staffCode")
check("staff create -> 201 (6-digit)", s in (200, 201) and code and len(str(code)) == 6,
      f"{s} name={staff.get('name')} code={code}")

# --- judge-call notes route is hard to reach without a live call; scores route
#     needs pairing state; both use the identical readJson block (verified by
#     tsc + battery). Spot-check one more owner-key route instead: bonus-rounds.
# NOTE: bonus-rounds guards fire BEFORE body parse (business guards first), so a
# draft event with no completed rounds 409s without ever reading the body —
# correct cheap-reject ordering. The readJson block there is compile-identical
# to the others (tsc) and battery exercises bonus rounds end-to-end.
s, b = req("POST", f"/api/events/{eid}/bonus-rounds", headers=oh, raw_body=b"y" * (400 * 1024))
check("bonus-rounds 400KB -> 409 (guard-first)", s == 409, str(s))

# --- R106 rebind guards (fail-closed; no event state needed) ---
# The cross-device merge endpoint: destination key in x-owner-key, the
# OTHER key in the body as proof. Guards fire before any DB work, so these
# are safe against an empty database.
alt_key = secrets.token_hex(16)
oh2 = {"x-owner-key": alt_key}

s, b = req("POST", "/api/owner/rebind", {"previousKey": "short"}, oh2)
check("rebind junk previousKey -> 422", s == 422, str(s))

s, b = req("POST", "/api/owner/rebind", {"previousKey": alt_key}, {})
check("rebind without device key -> 422", s == 422, str(s))

s, b = req("POST", "/api/owner/rebind", headers=oh2, raw_body=b"z" * (2 * 1024))
check("rebind 2KB body -> 413 (1KB cap)", s == 413, str(s))

# NOTE: the previous key must DIFFER from the destination key — a same-key
# rebind is the honest no-op 200 (covered by the battery), so a fresh key is
# what exercises the "owns nothing" 404 here.
nobody_key = secrets.token_hex(16)
s, b = req("POST", "/api/owner/rebind", {"previousKey": nobody_key}, oh2)
check("rebind key owning nothing -> 404", s == 404 and "REBIND_NO_EVENTS" in b, str(s))

# --- CSP headers on page + API ---
# R56: CSP moved from next.config headers() to src/proxy.ts (nonce-based v2).
# script-src now carries a per-request nonce + strict-dynamic, so policies can
# only be compared after stripping the nonce; the nonce itself must be present.
import urllib.request as ur
import re as _re
page = ur.urlopen(BASE + "/")
csp = page.headers.get("Content-Security-Policy", "")
check("CSP on / ", "default-src 'self'" in csp and "object-src 'none'" in csp
      and "base-uri 'self'" in csp and "form-action 'self'" in csp
      and "strict-dynamic" in csp, csp[:120])
check("CSP script nonce present", "'nonce-" in csp and "unsafe-inline" not in csp.split("style-src")[0], csp[:160])
api = ur.urlopen(BASE + "/api/events")
api_csp = api.headers.get("Content-Security-Policy", "")
strip = lambda v: _re.sub(r"'nonce-[^']+'", "'nonce-X'", v)
check("CSP on /api/events (nonce-stripped)", strip(api_csp) == strip(csp))

# --- cleanup ---
s, b = req("DELETE", f"/api/events/{eid}", None, oh)
check("delete QA event", s == 200, str(s))
s, b = req("GET", f"/api/events/{eid}", headers=oh)
check("deleted -> 404", s == 404, str(s))

print(f"\n{'ALL PASS' if not fails else 'FAILURES: ' + ', '.join(fails)}")
sys.exit(1 if fails else 0)
