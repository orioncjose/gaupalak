"""Gau Rakshak backend test suite.

Covers:
- GET /api/me (auto-creates default user)
- POST /api/feed (insufficient + happy path + counters)
- POST /api/wallet/create-order (mock mode + validation)
- POST /api/wallet/verify (credit + idempotency)
"""
import os
import time
import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "https://tap-donate.preview.emergentagent.com").rstrip("/")


# -------- reset helper: zero-out the default user so tests start clean -------
def _reset_user(client):
    """Drain wallet by calling /feed until 402, then verify it is 0."""
    # use direct mongo via API: feed repeatedly to deplete; OR rely on fresh db
    me = client.get(f"{BASE_URL}/api/me").json()
    while me["wallet_balance"] >= 10:
        r = client.post(f"{BASE_URL}/api/feed")
        if r.status_code != 200:
            break
        me = r.json()
    # Reset counters via Mongo directly
    from pymongo import MongoClient
    mongo = MongoClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017"))
    mongo[os.environ.get("DB_NAME", "gau_rakshak")].users.update_one(
        {"user_id": "default-user"},
        {"$set": {"wallet_balance": 0, "total_donated": 0, "feed_count": 0}},
        upsert=True,
    )
    mongo[os.environ.get("DB_NAME", "gau_rakshak")].transactions.delete_many({})
    mongo.close()


@pytest.fixture(scope="module")
def api_client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    _reset_user(s)
    yield s
    _reset_user(s)


# ---------------------------- /api/me ---------------------------------------
class TestMe:
    def test_me_returns_user_with_zero_balance(self, api_client):
        r = api_client.get(f"{BASE_URL}/api/me")
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["user_id"] == "default-user"
        assert data["wallet_balance"] == 0
        assert data["total_donated"] == 0
        assert data["feed_count"] == 0


# ---------------------------- /api/feed insufficient ------------------------
class TestFeedInsufficient:
    def test_feed_with_zero_balance_returns_402(self, api_client):
        r = api_client.post(f"{BASE_URL}/api/feed")
        assert r.status_code == 402, r.text
        assert "Insufficient" in r.json().get("detail", "")


# ---------------------------- /api/wallet/create-order ----------------------
class TestCreateOrder:
    def test_create_order_amount_100_returns_mock_order(self, api_client):
        r = api_client.post(f"{BASE_URL}/api/wallet/create-order", json={"amount": 100})
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["order_id"].startswith("order_mock_"), data
        assert data["amount"] == 10000  # paise
        assert data["currency"] == "INR"
        assert data["mock_mode"] is True

    def test_create_order_amount_too_low(self, api_client):
        r = api_client.post(f"{BASE_URL}/api/wallet/create-order", json={"amount": 5})
        assert r.status_code == 400

    def test_create_order_amount_too_high(self, api_client):
        r = api_client.post(f"{BASE_URL}/api/wallet/create-order", json={"amount": 100001})
        assert r.status_code == 400


# ---------------------------- /api/wallet/verify + feed flow ----------------
class TestRechargeAndFeed:
    @pytest.fixture(scope="class")
    def order_id(self, api_client):
        r = api_client.post(f"{BASE_URL}/api/wallet/create-order", json={"amount": 100})
        assert r.status_code == 200
        return r.json()["order_id"]

    def test_verify_credits_wallet(self, api_client, order_id):
        r = api_client.post(
            f"{BASE_URL}/api/wallet/verify",
            json={"order_id": order_id},
        )
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["wallet_balance"] == 100

    def test_verify_is_idempotent(self, api_client, order_id):
        r = api_client.post(
            f"{BASE_URL}/api/wallet/verify",
            json={"order_id": order_id},
        )
        assert r.status_code == 200
        data = r.json()
        # Should NOT have been credited a second time
        assert data["wallet_balance"] == 100, f"double-credit detected: {data}"

    def test_feed_once_decreases_balance(self, api_client):
        r = api_client.post(f"{BASE_URL}/api/feed")
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["wallet_balance"] == 90
        assert data["total_donated"] == 10
        assert data["feed_count"] == 1

    def test_feed_multiple_times_increments_counters(self, api_client):
        for expected_balance, expected_count, expected_donated in [
            (80, 2, 20),
            (70, 3, 30),
            (60, 4, 40),
        ]:
            r = api_client.post(f"{BASE_URL}/api/feed")
            assert r.status_code == 200, r.text
            data = r.json()
            assert data["wallet_balance"] == expected_balance
            assert data["feed_count"] == expected_count
            assert data["total_donated"] == expected_donated


# ---------------------------- verify unknown order --------------------------
class TestVerifyMissingOrder:
    def test_verify_unknown_order_returns_404(self, api_client):
        r = api_client.post(
            f"{BASE_URL}/api/wallet/verify",
            json={"order_id": "order_mock_doesnotexist"},
        )
        assert r.status_code == 404
