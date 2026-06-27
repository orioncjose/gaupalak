"""Gau Sevak iteration-3 backend test suite.

Tests bonus windows, milestones, streak, and feed multiplier wiring.
"""
import os
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
MONGO_URL = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
DB_NAME = os.environ.get("DB_NAME", "gau_rakshak")
IST = timezone(timedelta(hours=5, minutes=30))


def _reset_state(punya=0, balance=0, last_darshan=None, streak=0):
    mongo = MongoClient(MONGO_URL)
    db = mongo[DB_NAME]
    db.users.update_one(
        {"user_id": "default-user"},
        {"$set": {
            "user_id": "default-user",
            "name": "",
            "wallet_balance": balance,
            "total_donated": 0,
            "feed_count": 0,
            "punya": punya,
            "streak_days": streak,
            "last_darshan_date": last_darshan,
        }},
        upsert=True,
    )
    db.transactions.delete_many({})
    db.donors.delete_one({"donor_id": "self"})
    mongo.close()


def _set_punya(p):
    mongo = MongoClient(MONGO_URL)
    mongo[DB_NAME].users.update_one(
        {"user_id": "default-user"}, {"$set": {"punya": p}}, upsert=True
    )
    mongo.close()


def _set_wallet(amount):
    mongo = MongoClient(MONGO_URL)
    mongo[DB_NAME].users.update_one(
        {"user_id": "default-user"}, {"$set": {"wallet_balance": amount}}, upsert=True
    )
    mongo.close()


@pytest.fixture(scope="module")
def api_client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    _reset_state()
    yield s
    _reset_state()


def _is_brahma_now():
    n = datetime.now(IST)
    m = n.hour * 60 + n.minute
    return 4 * 60 <= m < 6 * 60


def _is_godhuli_now():
    n = datetime.now(IST)
    m = n.hour * 60 + n.minute
    return 16 * 60 + 30 <= m < 19 * 60 + 30


# -------- /api/me new fields ---------------------------------------------
class TestMeNewFields:
    def test_me_returns_new_fields(self, api_client):
        _reset_state()
        r = api_client.get(f"{BASE_URL}/api/me")
        assert r.status_code == 200, r.text
        d = r.json()
        # bonus
        assert "bonus" in d
        b = d["bonus"]
        assert set(b.keys()) >= {"name", "multiplier", "ends_at"}
        assert isinstance(b["multiplier"], int)
        # milestones
        assert "milestones" in d
        assert isinstance(d["milestones"], list)
        assert len(d["milestones"]) == 3
        thresholds = [m["threshold"] for m in d["milestones"]]
        assert thresholds == [10, 50, 100]
        titles = [m["title"] for m in d["milestones"]]
        assert titles == ["First Steps", "Devoted Sevak", "Param Bhakt"]
        for m in d["milestones"]:
            assert {"threshold", "title", "icon", "unlocked"} <= set(m.keys())
            assert isinstance(m["unlocked"], bool)
        # streak
        assert "streak_days" in d
        assert isinstance(d["streak_days"], int)
        assert d["streak_days"] >= 1
        assert "last_darshan_date" in d
        today_ist = datetime.now(IST).date().isoformat()
        assert d["last_darshan_date"] == today_ist


# -------- bonus multiplier logic (IST-aware self-consistency) -------------
class TestBonusLogic:
    def test_bonus_matches_ist_window(self, api_client):
        r = api_client.get(f"{BASE_URL}/api/me")
        b = r.json()["bonus"]
        if _is_brahma_now():
            assert b["name"] == "Brahma Muhurta"
            assert b["multiplier"] == 2
            assert b["ends_at"] == "06:00"
        elif _is_godhuli_now():
            assert b["name"] == "Godhuli"
            assert b["multiplier"] == 2
            assert b["ends_at"] == "19:30"
        else:
            assert b["name"] is None
            assert b["multiplier"] == 1
            assert b["ends_at"] is None


# -------- /api/feed multiplier wiring -------------------------------------
class TestFeedMultiplier:
    def test_feed_punya_delta_matches_multiplier(self, api_client):
        _reset_state(balance=100)
        before = api_client.get(f"{BASE_URL}/api/me").json()
        mult = before["bonus"]["multiplier"]
        punya_before = before["punya"]
        r = api_client.post(f"{BASE_URL}/api/feed")
        assert r.status_code == 200, r.text
        after = r.json()
        assert after["punya"] - punya_before == mult, (
            f"expected delta {mult}, got {after['punya'] - punya_before}"
        )
        assert after["wallet_balance"] == before["wallet_balance"] - 10
        assert after["feed_count"] == before["feed_count"] + 1


# -------- milestones threshold flipping -----------------------------------
class TestMilestones:
    def _get_unlocks(self, api_client):
        d = api_client.get(f"{BASE_URL}/api/me").json()
        return [m["unlocked"] for m in d["milestones"]]

    def test_punya_9_all_locked(self, api_client):
        _set_punya(9)
        assert self._get_unlocks(api_client) == [False, False, False]

    def test_punya_10_first_unlocked(self, api_client):
        _set_punya(10)
        assert self._get_unlocks(api_client) == [True, False, False]

    def test_punya_50_two_unlocked(self, api_client):
        _set_punya(50)
        assert self._get_unlocks(api_client) == [True, True, False]

    def test_punya_100_all_unlocked(self, api_client):
        _set_punya(100)
        assert self._get_unlocks(api_client) == [True, True, True]
        _set_punya(0)


# -------- streak ----------------------------------------------------------
class TestStreak:
    def test_fresh_user_streak_is_1(self, api_client):
        _reset_state()
        d = api_client.get(f"{BASE_URL}/api/me").json()
        assert d["streak_days"] >= 1
        assert d["last_darshan_date"] == datetime.now(IST).date().isoformat()

    def test_consecutive_day_increments(self, api_client):
        # simulate yesterday's read
        yesterday = (datetime.now(IST).date() - timedelta(days=1)).isoformat()
        _reset_state(last_darshan=yesterday, streak=3)
        d = api_client.get(f"{BASE_URL}/api/me").json()
        assert d["streak_days"] == 4
        assert d["last_darshan_date"] == datetime.now(IST).date().isoformat()

    def test_gap_resets_streak(self, api_client):
        old = (datetime.now(IST).date() - timedelta(days=5)).isoformat()
        _reset_state(last_darshan=old, streak=8)
        d = api_client.get(f"{BASE_URL}/api/me").json()
        assert d["streak_days"] == 1

    def test_same_day_does_not_increment(self, api_client):
        _reset_state()
        d1 = api_client.get(f"{BASE_URL}/api/me").json()
        d2 = api_client.get(f"{BASE_URL}/api/me").json()
        assert d1["streak_days"] == d2["streak_days"]


# -------- recharge mock flow still works ----------------------------------
class TestRechargeMock:
    def test_create_and_verify_includes_new_fields(self, api_client):
        _reset_state()
        c = api_client.post(f"{BASE_URL}/api/wallet/create-order", json={"amount": 50})
        assert c.status_code == 200, c.text
        body = c.json()
        assert body["mock_mode"] is True
        assert body["order_id"].startswith("order_mock_")
        v = api_client.post(f"{BASE_URL}/api/wallet/verify", json={"order_id": body["order_id"]})
        assert v.status_code == 200
        u = v.json()
        assert u["wallet_balance"] == 50
        assert "bonus" in u and "milestones" in u and "streak_days" in u


# -------- feed crosses milestone threshold --------------------------------
class TestFeedCrossesMilestone:
    def test_feed_unlocks_first_milestone(self, api_client):
        _reset_state(balance=100)
        # set punya to (10 - multiplier) so one feed crosses 10
        before = api_client.get(f"{BASE_URL}/api/me").json()
        mult = before["bonus"]["multiplier"]
        _set_punya(10 - mult)
        _set_wallet(100)
        r = api_client.post(f"{BASE_URL}/api/feed").json()
        assert r["punya"] >= 10
        first = next(m for m in r["milestones"] if m["threshold"] == 10)
        assert first["unlocked"] is True
        _reset_state()
