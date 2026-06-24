"""Gau Sevak backend test suite (iteration 2).

Covers:
- GET /api/me with new fields (name, punya) + backfill
- POST /api/me/name (success, empty, whitespace, truncation, leaderboard mirror)
- GET /api/leaderboard (>=7 demo donors sorted by punya desc)
- POST /api/feed (2x punya bonus, counters, leaderboard refresh)
- POST /api/wallet/create-order + /api/wallet/verify (mock mode, idempotent)
"""
import os
import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
MONGO_URL = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
DB_NAME = os.environ.get("DB_NAME", "gau_rakshak")


def _reset_state():
    mongo = MongoClient(MONGO_URL)
    db = mongo[DB_NAME]
    db.users.update_one(
        {"user_id": "default-user"},
        {"$set": {
            "user_id": "default-user",
            "name": "",
            "wallet_balance": 0,
            "total_donated": 0,
            "feed_count": 0,
            "punya": 0,
        }},
        upsert=True,
    )
    db.transactions.delete_many({})
    db.donors.delete_one({"donor_id": "self"})
    mongo.close()


@pytest.fixture(scope="module")
def api_client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    _reset_state()
    yield s
    _reset_state()


# -------------------------- /api/me -----------------------------------------
class TestMe:
    def test_me_returns_new_fields(self, api_client):
        r = api_client.get(f"{BASE_URL}/api/me")
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["user_id"] == "default-user"
        assert "name" in d and isinstance(d["name"], str)
        assert "punya" in d and isinstance(d["punya"], int)
        assert d["wallet_balance"] == 0
        assert d["feed_count"] == 0
        assert d["punya"] == 0

    def test_me_backfills_legacy_user(self, api_client):
        # Simulate MVP-1 user without name/punya fields
        mongo = MongoClient(MONGO_URL)
        db = mongo[DB_NAME]
        db.users.update_one(
            {"user_id": "default-user"},
            {"$set": {"feed_count": 3, "wallet_balance": 0, "total_donated": 30},
             "$unset": {"name": "", "punya": ""}},
            upsert=True,
        )
        mongo.close()
        r = api_client.get(f"{BASE_URL}/api/me")
        assert r.status_code == 200
        d = r.json()
        # punya should be backfilled to feed_count * 2 = 6
        assert d["punya"] == 6
        assert d["name"] == ""
        _reset_state()


# -------------------------- /api/me/name ------------------------------------
class TestSetName:
    def test_set_name_success_and_leaderboard_mirror(self, api_client):
        r = api_client.post(f"{BASE_URL}/api/me/name", json={"name": "Bhakti Sharma"})
        assert r.status_code == 200, r.text
        assert r.json()["name"] == "Bhakti Sharma"

        lb = api_client.get(f"{BASE_URL}/api/leaderboard").json()
        you_rows = [d for d in lb if d.get("is_you")]
        assert len(you_rows) == 1
        assert you_rows[0]["name"] == "Bhakti Sharma"

    def test_empty_name_returns_400(self, api_client):
        r = api_client.post(f"{BASE_URL}/api/me/name", json={"name": ""})
        assert r.status_code == 400

    def test_whitespace_name_returns_400(self, api_client):
        r = api_client.post(f"{BASE_URL}/api/me/name", json={"name": "   "})
        assert r.status_code == 400

    def test_long_name_truncated_to_30(self, api_client):
        long_name = "A" * 40
        r = api_client.post(f"{BASE_URL}/api/me/name", json={"name": long_name})
        assert r.status_code == 200
        assert len(r.json()["name"]) <= 30


# -------------------------- /api/leaderboard --------------------------------
class TestLeaderboard:
    def test_leaderboard_returns_demo_donors_sorted(self, api_client):
        r = api_client.get(f"{BASE_URL}/api/leaderboard")
        assert r.status_code == 200, r.text
        rows = r.json()
        # At least 7 demo donors
        non_self = [d for d in rows if d["donor_id"] != "self"]
        assert len(non_self) >= 7
        # Sorted descending by punya
        punyas = [d["punya"] for d in rows]
        assert punyas == sorted(punyas, reverse=True)
        # Radha Sharma at top with punya 142
        top = rows[0]
        # If self has higher punya than 142 it will be first - check Radha exists with 142
        radha = next((d for d in rows if d["name"] == "Radha Sharma"), None)
        assert radha is not None
        assert radha["punya"] == 142


# -------------------------- recharge + feed bonus ---------------------------
class TestRechargeAndFeed:
    @pytest.fixture(scope="class")
    def funded(self, api_client):
        # Set the user's name so 'self' row appears
        api_client.post(f"{BASE_URL}/api/me/name", json={"name": "Bhakti Sharma"})
        # Create + verify mock order to credit ₹100
        c = api_client.post(f"{BASE_URL}/api/wallet/create-order", json={"amount": 100})
        assert c.status_code == 200, c.text
        order_id = c.json()["order_id"]
        assert order_id.startswith("order_mock_")
        assert c.json()["amount"] == 10000
        assert c.json()["mock_mode"] is True
        v = api_client.post(f"{BASE_URL}/api/wallet/verify", json={"order_id": order_id})
        assert v.status_code == 200
        assert v.json()["wallet_balance"] == 100
        # idempotent re-verify
        v2 = api_client.post(f"{BASE_URL}/api/wallet/verify", json={"order_id": order_id})
        assert v2.status_code == 200
        assert v2.json()["wallet_balance"] == 100
        return order_id

    def test_feed_grants_2_punya_per_feed(self, api_client, funded):
        r = api_client.post(f"{BASE_URL}/api/feed")
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["wallet_balance"] == 90
        assert d["total_donated"] == 10
        assert d["feed_count"] == 1
        assert d["punya"] == 2  # 2x bonus

    def test_feed_again_increments_punya_by_2(self, api_client, funded):
        r = api_client.post(f"{BASE_URL}/api/feed")
        assert r.status_code == 200
        d = r.json()
        assert d["feed_count"] == 2
        assert d["punya"] == 4
        assert d["wallet_balance"] == 80

    def test_self_row_reflects_updated_punya(self, api_client, funded):
        lb = api_client.get(f"{BASE_URL}/api/leaderboard").json()
        self_row = next((d for d in lb if d["donor_id"] == "self"), None)
        assert self_row is not None
        assert self_row["is_you"] is True
        assert self_row["punya"] == 4
        assert self_row["name"] == "Bhakti Sharma"


# -------------------------- /api/feed insufficient --------------------------
class TestFeedInsufficient:
    def test_feed_with_zero_balance_returns_402(self, api_client):
        _reset_state()
        r = api_client.post(f"{BASE_URL}/api/feed")
        assert r.status_code == 402


# -------------------------- order validation --------------------------------
class TestOrderValidation:
    def test_amount_too_low(self, api_client):
        r = api_client.post(f"{BASE_URL}/api/wallet/create-order", json={"amount": 5})
        assert r.status_code == 400

    def test_amount_too_high(self, api_client):
        r = api_client.post(f"{BASE_URL}/api/wallet/create-order", json={"amount": 100001})
        assert r.status_code == 400

    def test_verify_unknown_order_404(self, api_client):
        r = api_client.post(f"{BASE_URL}/api/wallet/verify", json={"order_id": "order_mock_xxx"})
        assert r.status_code == 404
