"""Iteration 9 backend tests:
  - ALLOWED_AMOUNTS changed to (10, 20)
  - INITIAL_WALLET_BALANCE=50 (new users auto-seed with ₹50)
"""
import os
import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "https://tap-donate.preview.emergentagent.com").rstrip("/")
MONGO_URL = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
DB_NAME = os.environ.get("DB_NAME", "gau_rakshak")


@pytest.fixture
def api():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture
def mongo():
    c = MongoClient(MONGO_URL)
    yield c[DB_NAME]
    c.close()


# ---- Feature 1: fresh user seed = 50 -----------------------------------------
class TestFreshUserSeed:
    def test_fresh_user_seeds_with_wallet_50(self, api, mongo):
        # Snapshot existing user so we can restore
        original = mongo.users.find_one({"user_id": "default-user"}, {"_id": 0})
        try:
            mongo.users.delete_one({"user_id": "default-user"})
            r = api.get(f"{BASE_URL}/api/me")
            assert r.status_code == 200, r.text
            data = r.json()
            assert data["wallet_balance"] == 50, f"Expected 50, got {data['wallet_balance']}"
            assert data["punya"] == 0
            assert data["total_donated"] == 0
            assert data["feed_count"] == 0
            # Verify persisted
            doc = mongo.users.find_one({"user_id": "default-user"}, {"_id": 0})
            assert doc["wallet_balance"] == 50
        finally:
            # Restore original user
            mongo.users.delete_one({"user_id": "default-user"})
            if original:
                mongo.users.insert_one(original)


# ---- Feature 2: feed amount validation ---------------------------------------
class TestFeedAmountValidation:
    def test_feed_amount_50_rejected(self, api):
        r = api.post(f"{BASE_URL}/api/feed", json={"amount": 50})
        assert r.status_code == 400, f"Expected 400, got {r.status_code}: {r.text}"
        detail = r.json().get("detail", "")
        assert "Amount must be one of" in detail
        assert "10" in detail and "20" in detail
        assert "50" not in detail.replace("(10, 20)", "")  # 50 should not be an allowed value

    def test_feed_amount_100_rejected(self, api):
        r = api.post(f"{BASE_URL}/api/feed", json={"amount": 100})
        assert r.status_code == 400
        assert "Amount must be one of" in r.json().get("detail", "")

    def test_feed_amount_5_rejected(self, api):
        r = api.post(f"{BASE_URL}/api/feed", json={"amount": 5})
        assert r.status_code == 400

    def test_feed_amount_10_allowed_when_out_of_window(self, api):
        # If out-of-window we expect 423, not a 400 (validation passes)
        r = api.post(f"{BASE_URL}/api/feed", json={"amount": 10})
        # Either 423 (out of window), 409 (already fed), 402 (no balance) — but NOT 400
        assert r.status_code != 400, f"amount=10 should pass validation, got 400: {r.text}"
        assert r.status_code in (200, 402, 409, 423), r.text

    def test_feed_amount_20_allowed_validation(self, api):
        r = api.post(f"{BASE_URL}/api/feed", json={"amount": 20})
        assert r.status_code != 400, f"amount=20 should pass validation, got 400: {r.text}"
        assert r.status_code in (200, 402, 409, 423), r.text


# ---- Sanity: root + leaderboard still working --------------------------------
class TestSanity:
    def test_root(self, api):
        r = api.get(f"{BASE_URL}/api/")
        assert r.status_code == 200
        assert r.json()["app"] == "Gau Sevak"

    def test_leaderboard(self, api):
        r = api.get(f"{BASE_URL}/api/leaderboard")
        assert r.status_code == 200
        assert isinstance(r.json(), list)
