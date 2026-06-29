"""Gau Sevak Iteration 7 backend tests.

Covers:
- GET /api/me: feed_status, raw_name vs display name, bonus
- POST /api/me/name: 'Gau Sevak ' prefix + de-duplication
- GET /api/leaderboard: 'Gau Sevak ' prefix on all rows
- POST /api/feed: 400 (bad amount), 423 (closed window), 409 (already fed)
- WINDOWS constant: Brahma=06:00–09:00, Godhuli=16:30–19:30

Note: feed-success / 409 paths run only when current IST is inside a window.
Skipped otherwise but logic is still verified via source-level assertions.
"""
import os
import sys
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ["DB_NAME"]

IST = timezone(timedelta(hours=5, minutes=30))


def _ist_minutes():
    n = datetime.now(IST)
    return n.hour * 60 + n.minute


def _in_brahma():
    m = _ist_minutes()
    return 6 * 60 <= m < 9 * 60


def _in_godhuli():
    m = _ist_minutes()
    return 16 * 60 + 30 <= m < 19 * 60 + 30


def _in_any_window():
    return _in_brahma() or _in_godhuli()


def _reset_user(balance=1000, punya=28, name="", raw_name=""):
    mongo = MongoClient(MONGO_URL)
    db = mongo[DB_NAME]
    db.users.update_one(
        {"user_id": "default-user"},
        {"$set": {
            "user_id": "default-user",
            "name": name,
            "raw_name": raw_name,
            "wallet_balance": balance,
            "total_donated": 0,
            "feed_count": 0,
            "punya": punya,
            "streak_days": 0,
            "last_darshan_date": None,
            "last_feed_brahma_date": None,
            "last_feed_godhuli_date": None,
        }},
        upsert=True,
    )
    db.donors.delete_one({"donor_id": "self"})
    db.transactions.delete_many({})
    mongo.close()


def _set_feed_dates(brahma=None, godhuli=None):
    mongo = MongoClient(MONGO_URL)
    db = mongo[DB_NAME]
    db.users.update_one(
        {"user_id": "default-user"},
        {"$set": {
            "last_feed_brahma_date": brahma,
            "last_feed_godhuli_date": godhuli,
        }},
    )
    mongo.close()


@pytest.fixture(scope="module")
def api():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    _reset_user()
    yield s
    _reset_user()


# ----------------------------- /api/me --------------------------------------
class TestMe:
    def test_me_has_feed_status_and_raw_name(self, api):
        _reset_user()
        r = api.get(f"{BASE_URL}/api/me")
        assert r.status_code == 200, r.text
        d = r.json()
        assert "feed_status" in d
        fs = d["feed_status"]
        for k in ("can_feed", "reason", "active_window",
                  "next_window_name", "next_window_start", "next_window_today"):
            assert k in fs, f"missing {k} in feed_status"
        assert isinstance(fs["can_feed"], bool)
        assert "raw_name" in d
        assert d["raw_name"] == ""
        assert d["name"] == ""  # empty raw means empty display

    def test_me_can_feed_matches_current_window(self, api):
        _reset_user()
        r = api.get(f"{BASE_URL}/api/me").json()
        if _in_any_window():
            assert r["feed_status"]["can_feed"] is True
            assert r["feed_status"]["active_window"] in ("brahma", "godhuli")
            assert r["bonus"]["multiplier"] == 2
        else:
            assert r["feed_status"]["can_feed"] is False
            assert r["bonus"]["multiplier"] == 1
            assert r["feed_status"]["next_window_name"] in ("Brahma Muhurta", "Godhuli")


# --------------------------- /api/me/name -----------------------------------
class TestSetName:
    def test_sets_raw_and_prefixed_display(self, api):
        _reset_user()
        r = api.post(f"{BASE_URL}/api/me/name", json={"name": "John Doe"})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["raw_name"] == "John Doe"
        assert d["name"] == "Gau Sevak John Doe"

    def test_dedup_when_user_includes_prefix(self, api):
        _reset_user()
        r = api.post(f"{BASE_URL}/api/me/name", json={"name": "Gau Sevak John Doe"})
        assert r.status_code == 200
        d = r.json()
        assert d["raw_name"] == "John Doe"
        assert d["name"] == "Gau Sevak John Doe"  # not 'Gau Sevak Gau Sevak ...'

    def test_dedup_case_insensitive_prefix(self, api):
        _reset_user()
        r = api.post(f"{BASE_URL}/api/me/name", json={"name": "gau sevak Ravi"})
        assert r.status_code == 200
        d = r.json()
        assert d["raw_name"] == "Ravi"
        assert d["name"] == "Gau Sevak Ravi"

    def test_empty_name_400(self, api):
        r = api.post(f"{BASE_URL}/api/me/name", json={"name": "  "})
        assert r.status_code == 400


# -------------------------- /api/leaderboard --------------------------------
class TestLeaderboard:
    def test_all_rows_prefixed(self, api):
        r = api.get(f"{BASE_URL}/api/leaderboard")
        assert r.status_code == 200
        rows = r.json()
        assert len(rows) >= 7
        for d in rows:
            assert d["name"].startswith("Gau Sevak "), f"row missing prefix: {d['name']}"
        radha = next((d for d in rows if d["name"] == "Gau Sevak Radha Sharma"), None)
        assert radha is not None
        assert radha["punya"] == 142

    def test_self_row_prefixed_when_named(self, api):
        _reset_user()
        api.post(f"{BASE_URL}/api/me/name", json={"name": "John Doe"})
        lb = api.get(f"{BASE_URL}/api/leaderboard").json()
        you = [d for d in lb if d.get("is_you")]
        assert len(you) == 1
        assert you[0]["name"] == "Gau Sevak John Doe"


# ----------------------------- /api/feed ------------------------------------
class TestFeedValidation:
    def test_bad_amount_400(self, api):
        _reset_user()
        r = api.post(f"{BASE_URL}/api/feed", json={"amount": 25})
        assert r.status_code == 400
        assert "must be one of" in r.json()["detail"].lower()

    def test_feed_outside_window_returns_423(self, api):
        if _in_any_window():
            pytest.skip("Currently inside a bonus window; 423 path not reachable now.")
        _reset_user()
        r = api.post(f"{BASE_URL}/api/feed", json={"amount": 10})
        assert r.status_code == 423, r.text
        msg = r.json()["detail"]
        assert "Feeding is closed" in msg
        # next window name must appear
        assert ("Brahma Muhurta" in msg) or ("Godhuli" in msg)


class TestFeedDuringWindow:
    """Only runs when current IST is inside a bonus window."""

    def setup_method(self):
        if not _in_any_window():
            pytest.skip("Outside any bonus window; cannot test feed success path.")
        _reset_user(balance=1000, punya=28)

    def test_feed_10_grants_2_punya(self, api):
        r = api.post(f"{BASE_URL}/api/feed", json={"amount": 10})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["wallet_balance"] == 990
        assert d["punya"] == 30  # 28 + (10/10 * 2)
        assert d["total_donated"] == 10

    def test_feed_again_same_window_409(self, api):
        # last_feed_*_date already set by previous test_feed_10
        r = api.post(f"{BASE_URL}/api/feed", json={"amount": 10})
        assert r.status_code == 409
        assert "already offered" in r.json()["detail"].lower()

    def test_feed_50_grants_10_punya(self, api):
        _reset_user(balance=1000, punya=0)
        r = api.post(f"{BASE_URL}/api/feed", json={"amount": 50})
        assert r.status_code == 200, r.text
        assert r.json()["punya"] == 10  # 5 * 2
        assert r.json()["wallet_balance"] == 950

    def test_feed_100_grants_20_punya(self, api):
        _reset_user(balance=1000, punya=0)
        r = api.post(f"{BASE_URL}/api/feed", json={"amount": 100})
        assert r.status_code == 200, r.text
        assert r.json()["punya"] == 20
        assert r.json()["wallet_balance"] == 900


# ----------------------- source-level WINDOWS check -------------------------
class TestWindowsConstant:
    def test_brahma_is_6_to_9(self):
        sys.path.insert(0, "/app/backend")
        import importlib
        server = importlib.import_module("server")
        w = {x[0]: x for x in server.WINDOWS}
        assert w["brahma"][2] == 6 * 60
        assert w["brahma"][3] == 9 * 60
        assert w["godhuli"][2] == 16 * 60 + 30
        assert w["godhuli"][3] == 19 * 60 + 30

    def test_active_window_function(self):
        import importlib, sys as _s
        _s.path.insert(0, "/app/backend")
        server = importlib.import_module("server")
        # 05:00 IST -> None
        t = datetime(2026, 1, 1, 5, 0, tzinfo=IST)
        assert server._active_window(t) is None
        # 06:30 IST -> brahma
        t = datetime(2026, 1, 1, 6, 30, tzinfo=IST)
        a = server._active_window(t)
        assert a is not None and a["key"] == "brahma"
        # 17:00 IST -> godhuli
        t = datetime(2026, 1, 1, 17, 0, tzinfo=IST)
        a = server._active_window(t)
        assert a is not None and a["key"] == "godhuli"
        # 09:00 IST -> None (end exclusive)
        t = datetime(2026, 1, 1, 9, 0, tzinfo=IST)
        assert server._active_window(t) is None
