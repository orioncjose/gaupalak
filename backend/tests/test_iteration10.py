"""Iteration 10 — Gau Palak rebrand backend tests."""
import os
import asyncio
import pytest
import requests
from motor.motor_asyncio import AsyncIOMotorClient
from dotenv import load_dotenv
from pathlib import Path

load_dotenv(Path(__file__).parent.parent / ".env")
load_dotenv(Path(__file__).parent.parent.parent / "frontend" / ".env")

BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ["DB_NAME"]


@pytest.fixture(scope="module")
def api():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


def _reset_user():
    async def _do():
        c = AsyncIOMotorClient(MONGO_URL)
        db = c[DB_NAME]
        await db.users.delete_many({"user_id": "default-user"})
        await db.donors.delete_many({"donor_id": "self"})
        c.close()
    asyncio.run(_do())


# --- /api/ root branding
def test_root_branding(api):
    r = api.get(f"{BASE_URL}/api/")
    assert r.status_code == 200
    data = r.json()
    assert data.get("app") == "Gau Palak", f"Expected app='Gau Palak', got {data.get('app')}"
    assert data.get("razorpay_mock") is True


# --- fresh user seed wallet=50
def test_fresh_me_wallet_seed_50(api):
    _reset_user()
    r = api.get(f"{BASE_URL}/api/me")
    assert r.status_code == 200
    d = r.json()
    assert d["wallet_balance"] == 50, f"Expected wallet_balance=50, got {d['wallet_balance']}"
    assert d["punya"] == 0
    assert d["total_donated"] == 0
    assert d["feed_count"] == 0


# --- Name prefixing: raw name → Gau Palak <raw>
def test_set_name_prefix(api):
    _reset_user()
    api.get(f"{BASE_URL}/api/me")
    r = api.post(f"{BASE_URL}/api/me/name", json={"name": "John Doe"})
    assert r.status_code == 200
    d = r.json()
    assert d["name"] == "Gau Palak John Doe", f"got {d['name']}"
    assert d["raw_name"] == "John Doe"


# --- de-dupe if user already types Gau Palak prefix
def test_set_name_dedupe_gau_palak_prefix(api):
    _reset_user()
    api.get(f"{BASE_URL}/api/me")
    r = api.post(f"{BASE_URL}/api/me/name", json={"name": "Gau Palak John"})
    assert r.status_code == 200
    d = r.json()
    assert d["name"] == "Gau Palak John", f"got {d['name']}"
    assert d["raw_name"] == "John"


# --- Legacy 'Gau Sevak' input is NOT stripped (only Gau Palak is stripped)
def test_set_name_legacy_prefix_not_stripped(api):
    _reset_user()
    api.get(f"{BASE_URL}/api/me")
    r = api.post(f"{BASE_URL}/api/me/name", json={"name": "gau sevak Ravi"})
    assert r.status_code == 200
    d = r.json()
    # Acceptable per spec: legacy prefix pass-through
    assert d["name"] == "Gau Palak gau sevak Ravi", f"got {d['name']}"
    assert d["raw_name"] == "gau sevak Ravi"


# --- leaderboard has 'Gau Palak ' prefix
def test_leaderboard_gau_palak_prefix(api):
    r = api.get(f"{BASE_URL}/api/leaderboard")
    assert r.status_code == 200
    rows = r.json()
    assert len(rows) > 0
    # find demo donor Radha
    radha = next((x for x in rows if "Radha" in x["name"]), None)
    assert radha is not None, "Radha Sharma demo donor missing"
    assert radha["name"] == "Gau Palak Radha Sharma", f"got {radha['name']}"
    # every row starts with 'Gau Palak '
    for row in rows:
        assert row["name"].startswith("Gau Palak "), f"row missing prefix: {row['name']}"
