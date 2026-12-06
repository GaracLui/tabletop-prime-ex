#!/usr/bin/env python3
"""R52 round-timer API QA — guards, happy path, auto-clear hooks, cleanup."""
import json, urllib.request, urllib.error

BASE = "http://localhost:3000"
PASS, FAIL = 0, 0

def api(method, path, body=None):
    req = urllib.request.Request(BASE + path, method=method)
    data = None
    if body is not None:
        req.add_header("Content-Type", "application/json")
        data = json.dumps(body).encode()
    try:
        with urllib.request.urlopen(req, data) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"raw": raw[:200]}

def check(name, cond, extra=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  ok - {name}")
    else:
        FAIL += 1
        print(f"  FAIL - {name} {extra}")

# --- create throwaway event (roster pre-checked-in) ---
st, d = api("POST", "/api/events", {
    "name": "R52 Timer QA", "gameName": "Timer Game", "totalRounds": 2,
    "minPlayersPerTable": 3, "maxPlayersPerTable": 3,
    "playerNames": ["A1", "A2", "A3", "A4", "A5", "A6", "A7"],
})
check("create 201", st == 201, f"got {st}")
ev = d["data"]; EID, CODE = ev["id"], ev["eventCode"]

try:
    # --- guards: timer only runs while ACTIVE ---
    st, d = api("POST", f"/api/events/{EID}/timer", {"action": "start", "durationMin": 60})
    check("start while DRAFT -> 409", st == 409 and d.get("code") == "TIMER_NOT_ACTIVE", f"got {st} {d}")

    api("POST", f"/api/events/{EID}/lifecycle", {"status": "CHECK_IN"})
    st, d = api("POST", f"/api/events/{EID}/timer", {"action": "start", "durationMin": 60})
    check("start while CHECK_IN -> 409", st == 409, f"got {st}")

    st, d = api("POST", f"/api/events/{EID}/timer", {"action": "stop"})
    check("stop while CHECK_IN -> 200 (idempotent)", st == 200 and d["data"]["roundTimer"] is None, f"got {st}")

    api("POST", f"/api/events/{EID}/lifecycle", {"status": "ACTIVE"})

    # --- validation ---
    st, d = api("POST", f"/api/events/{EID}/timer", {"action": "start"})
    check("start without duration -> 422", st == 422, f"got {st}")
    st, d = api("POST", f"/api/events/{EID}/timer", {"action": "start", "durationMin": 4})
    check("start below min (4) -> 422", st == 422, f"got {st}")
    st, d = api("POST", f"/api/events/{EID}/timer", {"action": "start", "durationMin": 1000})
    check("start above max (1000) -> 422", st == 422, f"got {st}")
    st, d = api("POST", f"/api/events/{EID}/timer", {"action": "rewind", "durationMin": 60})
    check("unknown action -> 422", st == 422, f"got {st}")

    # oversized body -> 413 (readJson cap, R49 contract preserved on the new route)
    req = urllib.request.Request(BASE + f"/api/events/{EID}/timer", method="POST",
                                 data=b'{"pad":"' + b"x" * (300 * 1024) + b'"}',
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            st = r.status
    except urllib.error.HTTPError as e:
        st = e.code
    check("oversized body -> 413", st == 413, f"got {st}")

    # --- happy path ---
    st, d = api("POST", f"/api/events/{EID}/timer", {"action": "start", "durationMin": 75})
    rt = d.get("data", {}).get("roundTimer")
    check("start 75 -> 200 with roundTimer", st == 200 and rt and rt["durationMin"] == 75 and rt["startedAt"], f"got {st} {rt}")

    st, d = api("GET", f"/api/events/{EID}")
    check("workspace payload carries roundTimer", d["data"]["roundTimer"] is not None and d["data"]["roundTimer"]["durationMin"] == 75)

    st, d = api("GET", f"/api/events/by-code/{CODE}")
    check("venue payload carries roundTimer", d["data"]["event"]["roundTimer"] is not None, f"got {d['data']['event'].get('roundTimer')}")

    # --- auto-clear: pairing a new round invalidates the clock ---
    st, d = api("POST", f"/api/events/{EID}/pairings", {"format": "SWISS"})
    check("pair 201", st == 201, f"got {st}")
    st, d = api("GET", f"/api/events/{EID}")
    check("new round cleared the timer", d["data"]["roundTimer"] is None, f"got {d['data']['roundTimer']}")

    # --- auto-clear: finishing the event clears a running clock ---
    api("POST", f"/api/events/{EID}/timer", {"action": "start", "durationMin": 30})
    api("POST", f"/api/events/{EID}/lifecycle", {"status": "FINISHED"})
    st, d = api("GET", f"/api/events/{EID}")
    check("FINISH cleared the timer", d["data"]["roundTimer"] is None and d["data"]["status"] == "FINISHED")

    # --- unknown event ---
    st, d = api("POST", "/api/events/nonexistent-id/timer", {"action": "stop"})
    check("unknown event -> 404", st == 404, f"got {st}")

finally:
    st, d = api("DELETE", f"/api/events/{EID}")
    check("cleanup delete", st == 200, f"got {st}")
    st, d = api("GET", f"/api/events/{EID}")
    check("cleanup 404", st == 404, f"got {st}")

print(f"\n{'ALL PASS' if FAIL == 0 else 'FAILURES'}: {PASS} passed, {FAIL} failed")
raise SystemExit(1 if FAIL else 0)
