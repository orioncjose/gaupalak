"""Gau Sevak backend (Iter 7).

Bonus windows (IST = UTC+5:30):
  Brahma Muhurta   06:00–09:00  -> 2x Punya
  Godhuli          16:30–19:30  -> 2x Punya
Feeding is only allowed during these windows, at most ONCE per window per day.
Feed amount must be one of 10 / 50 / 100 (rupees).
Punya gained per feed = (amount / 10) * multiplier.

Display names on /me and /leaderboard are auto-prefixed with "Gau Sevak ".
The raw input remains in DB so the user sees just "John Doe" when editing.
"""

import logging
import os
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import List, Literal, Optional

import razorpay
from dotenv import load_dotenv
from fastapi import APIRouter, FastAPI, HTTPException
from fastapi.responses import FileResponse
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field
from starlette.middleware.cors import CORSMiddleware

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ["DB_NAME"]
RAZORPAY_KEY_ID = os.environ.get("RAZORPAY_KEY_ID", "")
RAZORPAY_KEY_SECRET = os.environ.get("RAZORPAY_KEY_SECRET", "")

DEFAULT_USER_ID = "default-user"
IST = timezone(timedelta(hours=5, minutes=30))

ALLOWED_AMOUNTS = (10, 20)
INITIAL_WALLET_BALANCE = 50   # every new user starts with ₹50 seed balance
NAME_PREFIX = "Gau Palak "

RAZORPAY_MOCK_MODE = (
    not RAZORPAY_KEY_ID
    or RAZORPAY_KEY_ID.endswith("PLACEHOLDER")
    or not RAZORPAY_KEY_SECRET
    or RAZORPAY_KEY_SECRET.endswith("PLACEHOLDER")
)

mongo_client = AsyncIOMotorClient(MONGO_URL)
db = mongo_client[DB_NAME]

razorpay_client = (
    razorpay.Client(auth=(RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET)) if not RAZORPAY_MOCK_MODE else None
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)
logger.info(f"Razorpay mode: {'MOCK' if RAZORPAY_MOCK_MODE else 'LIVE-TEST'}")


# ---------------------------------------------------------------------------
# Time-window logic
# ---------------------------------------------------------------------------
def _ist_now() -> datetime:
    return datetime.now(IST)


# (window_key, label, start_minutes_of_day, end_minutes_of_day, multiplier, start_str, end_str)
WINDOWS = [
    ("brahma", "Brahma Muhurta", 6 * 60, 9 * 60, 2, "6am", "9am"),
    ("godhuli", "Godhuli", 16 * 60 + 30, 19 * 60 + 30, 2, "4:30pm", "7:30pm"),
]


def _active_window(now: Optional[datetime] = None):
    n = now or _ist_now()
    mins = n.hour * 60 + n.minute
    for key, label, s, e, mult, ss, es in WINDOWS:
        if s <= mins < e:
            return {
                "key": key,
                "name": label,
                "multiplier": mult,
                "start_str": ss,
                "end_str": es,
                "ends_at": f"{e // 60:02d}:{e % 60:02d}",
            }
    return None


def _next_window(now: Optional[datetime] = None):
    n = now or _ist_now()
    mins = n.hour * 60 + n.minute
    # Find next window today, else first window tomorrow
    for key, label, s, e, mult, ss, es in WINDOWS:
        if mins < s:
            return {"key": key, "name": label, "start_str": ss, "end_str": es, "today": True}
    return {
        "key": WINDOWS[0][0],
        "name": WINDOWS[0][1],
        "start_str": WINDOWS[0][5],
        "end_str": WINDOWS[0][6],
        "today": False,
    }


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------
class Bonus(BaseModel):
    name: Optional[str] = None       # active window display name or None
    multiplier: int = 1               # 1 outside any window, else 2
    start_str: Optional[str] = None
    end_str: Optional[str] = None
    ends_at: Optional[str] = None     # "HH:MM" string


class FeedStatus(BaseModel):
    can_feed: bool = False
    reason: Optional[str] = None           # human-readable explanation
    active_window: Optional[str] = None    # "brahma" | "godhuli" | None
    next_window_name: Optional[str] = None
    next_window_start: Optional[str] = None
    next_window_today: Optional[bool] = None


MILESTONES = [
    {"threshold": 10,  "title": "First Steps",   "icon": "leaf"},
    {"threshold": 50,  "title": "Devoted Palak", "icon": "flower"},
    {"threshold": 100, "title": "Param Bhakt",   "icon": "trophy"},
]


class Milestone(BaseModel):
    threshold: int
    title: str
    icon: str
    unlocked: bool


class User(BaseModel):
    user_id: str = DEFAULT_USER_ID
    name: str = ""                    # display name with prefix (e.g. "Gau Sevak John Doe")
    raw_name: str = ""                # exactly what the user typed
    wallet_balance: int = INITIAL_WALLET_BALANCE
    total_donated: int = 0
    feed_count: int = 0
    punya: int = 0
    streak_days: int = 0
    last_darshan_date: Optional[str] = None
    last_feed_brahma_date: Optional[str] = None
    last_feed_godhuli_date: Optional[str] = None
    bonus: Bonus = Field(default_factory=Bonus)
    feed_status: FeedStatus = Field(default_factory=FeedStatus)
    milestones: List[Milestone] = Field(default_factory=list)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class Donor(BaseModel):
    donor_id: str
    name: str
    punya: int
    total_donated: int
    is_you: bool = False


class Transaction(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    user_id: str
    type: Literal["recharge", "feed"]
    amount: int
    status: Literal["created", "success", "failed"]
    razorpay_order_id: Optional[str] = None
    razorpay_payment_id: Optional[str] = None
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class CreateOrderRequest(BaseModel):
    amount: int


class CreateOrderResponse(BaseModel):
    order_id: str
    amount: int
    currency: str = "INR"
    key_id: str
    mock_mode: bool


class VerifyPaymentRequest(BaseModel):
    order_id: str
    payment_id: Optional[str] = None
    signature: Optional[str] = None


class NameRequest(BaseModel):
    name: str


class FeedRequest(BaseModel):
    amount: int = 10


# ---------------------------------------------------------------------------
# Seed / helpers
# ---------------------------------------------------------------------------
DEMO_DONORS = [
    {"donor_id": "demo-1", "raw_name": "Radha Sharma",  "punya": 142, "total_donated": 710},
    {"donor_id": "demo-2", "raw_name": "Arjun Patel",   "punya": 96,  "total_donated": 480},
    {"donor_id": "demo-3", "raw_name": "Sita Iyer",     "punya": 78,  "total_donated": 390},
    {"donor_id": "demo-4", "raw_name": "Vikram Singh",  "punya": 54,  "total_donated": 270},
    {"donor_id": "demo-5", "raw_name": "Meera Joshi",   "punya": 40,  "total_donated": 200},
    {"donor_id": "demo-6", "raw_name": "Karan Reddy",   "punya": 28,  "total_donated": 140},
    {"donor_id": "demo-7", "raw_name": "Ananya Gupta",  "punya": 16,  "total_donated": 80},
]


def _display_name(raw: str) -> str:
    raw = (raw or "").strip()
    return f"{NAME_PREFIX}{raw}" if raw else ""


def _milestones_for(punya: int) -> List[dict]:
    return [{**m, "unlocked": punya >= m["threshold"]} for m in MILESTONES]


def _feed_status_for(user: dict) -> FeedStatus:
    active = _active_window()
    today_ist = _ist_now().date().isoformat()
    if active:
        already_today = False
        if active["key"] == "brahma" and user.get("last_feed_brahma_date") == today_ist:
            already_today = True
        if active["key"] == "godhuli" and user.get("last_feed_godhuli_date") == today_ist:
            already_today = True
        if already_today:
            nxt = _next_window()
            return FeedStatus(
                can_feed=False,
                reason=f"You've already offered during this {active['name']} today. Next at {nxt['name']} {nxt['start_str']}.",
                active_window=active["key"],
                next_window_name=nxt["name"],
                next_window_start=nxt["start_str"],
                next_window_today=nxt["today"],
            )
        return FeedStatus(can_feed=True, active_window=active["key"])
    nxt = _next_window()
    when = "today" if nxt["today"] else "tomorrow"
    return FeedStatus(
        can_feed=False,
        reason=f"Feeding opens during {nxt['name']} ({nxt['start_str']} {when}).",
        active_window=None,
        next_window_name=nxt["name"],
        next_window_start=nxt["start_str"],
        next_window_today=nxt["today"],
    )


def _bonus_for_now() -> Bonus:
    active = _active_window()
    if active:
        return Bonus(
            name=active["name"],
            multiplier=active["multiplier"],
            start_str=active["start_str"],
            end_str=active["end_str"],
            ends_at=active["ends_at"],
        )
    return Bonus(name=None, multiplier=1, start_str=None, end_str=None, ends_at=None)


def _build_user_response(doc: dict) -> User:
    raw = doc.get("raw_name") or doc.get("name") or ""
    # Strip legacy prefixed names so editing shows raw
    if raw.startswith(NAME_PREFIX):
        raw = raw[len(NAME_PREFIX):]
    payload = {
        **doc,
        "raw_name": raw,
        "name": _display_name(raw),
        "bonus": _bonus_for_now(),
        "feed_status": _feed_status_for(doc),
        "milestones": [Milestone(**m) for m in _milestones_for(doc.get("punya", 0))],
    }
    return User(**payload)


async def _tick_streak(user: dict) -> dict:
    today_ist = _ist_now().date().isoformat()
    last = user.get("last_darshan_date")
    if last == today_ist:
        return user
    if not last:
        new_streak = 1
    else:
        try:
            last_date = datetime.fromisoformat(last).date()
            today_date = _ist_now().date()
            diff = (today_date - last_date).days
            if diff == 1:
                new_streak = user.get("streak_days", 0) + 1
            elif diff > 1:
                new_streak = 1
            else:
                new_streak = max(user.get("streak_days", 0), 1)
        except Exception:
            new_streak = 1
    await db.users.update_one(
        {"user_id": DEFAULT_USER_ID},
        {"$set": {"streak_days": new_streak, "last_darshan_date": today_ist}},
    )
    user["streak_days"] = new_streak
    user["last_darshan_date"] = today_ist
    return user


async def _get_or_create_user(tick_streak: bool = False) -> dict:
    user = await db.users.find_one({"user_id": DEFAULT_USER_ID}, {"_id": 0})
    if not user:
        new_user = User().model_dump(exclude={"bonus", "feed_status", "milestones"})
        await db.users.insert_one(new_user.copy())
        user = await db.users.find_one({"user_id": DEFAULT_USER_ID}, {"_id": 0})

    defaults = {
        "raw_name": "",
        "punya": 0,
        "streak_days": 0,
        "last_darshan_date": None,
        "last_feed_brahma_date": None,
        "last_feed_godhuli_date": None,
    }
    updates = {}
    for k, v in defaults.items():
        if k not in user:
            updates[k] = v
    # Migrate legacy `name` -> `raw_name`
    if user.get("name") and "raw_name" not in user:
        legacy = user["name"]
        if legacy.startswith(NAME_PREFIX):
            legacy = legacy[len(NAME_PREFIX):]
        updates["raw_name"] = legacy
    if "punya" in updates:
        updates["punya"] = user.get("feed_count", 0) * 2
    if updates:
        await db.users.update_one({"user_id": DEFAULT_USER_ID}, {"$set": updates})
        user.update(updates)

    if tick_streak:
        user = await _tick_streak(user)
    return user


async def _seed_demo_donors_if_empty():
    if await db.donors.count_documents({}) == 0:
        await db.donors.insert_many([d.copy() for d in DEMO_DONORS])


async def _upsert_self_donor(user: dict):
    raw = user.get("raw_name") or ""
    if not raw:
        await db.donors.delete_one({"donor_id": "self"})
        return
    await db.donors.update_one(
        {"donor_id": "self"},
        {
            "$set": {
                "donor_id": "self",
                "raw_name": raw,
                "punya": user.get("punya", 0),
                "total_donated": user.get("total_donated", 0),
            }
        },
        upsert=True,
    )


# ---------------------------------------------------------------------------
# App + Router
# ---------------------------------------------------------------------------
app = FastAPI(title="Gau Palak API")
api = APIRouter(prefix="/api")


@app.on_event("startup")
async def startup():
    await _seed_demo_donors_if_empty()


@api.get("/")
async def root():
    return {"app": "Gau Palak", "razorpay_mock": RAZORPAY_MOCK_MODE, "bonus": _bonus_for_now().model_dump()}


@api.get("/policies/privacy")
async def download_privacy():
    return FileResponse(
        "/app/policies/gau-palak-privacy-policy.html",
        media_type="text/html",
        filename="gau-palak-privacy-policy.html",
    )


@api.get("/policies/refund")
async def download_refund():
    return FileResponse(
        "/app/policies/gau-palak-refund-policy.html",
        media_type="text/html",
        filename="gau-palak-refund-policy.html",
    )


@api.get("/policies/index")
async def download_index():
    return FileResponse(
        "/app/policies/index.html",
        media_type="text/html",
        filename="index.html",
    )


@api.get("/store-assets/feature-graphic")
async def download_feature_graphic():
    return FileResponse(
        "/app/policies/feature-graphic-1024x500.png",
        media_type="image/png",
        filename="gau-palak-feature-graphic-1024x500.png",
    )


@api.get("/store-assets/screenshot/{n}")
async def download_screenshot(n: int):
    files = {
        1: ("01-home-hero.png",     "gau-palak-01-home.png"),
        2: ("02-milestones.png",    "gau-palak-02-milestones.png"),
        3: ("03-leaderboard.png",   "gau-palak-03-leaderboard.png"),
        4: ("04-share-punya.png",   "gau-palak-04-share.png"),
        5: ("05-wallet.png",        "gau-palak-05-wallet.png"),
    }
    if n not in files:
        raise HTTPException(status_code=404, detail="Not found")
    src, dl = files[n]
    return FileResponse(
        f"/app/policies/screenshots/{src}", media_type="image/png", filename=dl
    )


@api.get("/me", response_model=User)
async def get_me():
    user = await _get_or_create_user(tick_streak=True)
    return _build_user_response(user)


@api.post("/me/name", response_model=User)
async def set_name(payload: NameRequest):
    raw = payload.name.strip()
    # Strip any user-supplied prefix so we don't double up
    if raw.lower().startswith(NAME_PREFIX.lower()):
        raw = raw[len(NAME_PREFIX):].strip()
    raw = raw[:30]
    if not raw:
        raise HTTPException(status_code=400, detail="Name cannot be empty")
    await _get_or_create_user()
    await db.users.update_one(
        {"user_id": DEFAULT_USER_ID},
        {"$set": {"raw_name": raw, "name": _display_name(raw)}},
    )
    user = await db.users.find_one({"user_id": DEFAULT_USER_ID}, {"_id": 0})
    await _upsert_self_donor(user)
    return _build_user_response(user)


@api.post("/feed", response_model=User)
async def feed_cow(payload: FeedRequest):
    if payload.amount not in ALLOWED_AMOUNTS:
        raise HTTPException(status_code=400, detail=f"Amount must be one of {ALLOWED_AMOUNTS}")

    user = await _get_or_create_user(tick_streak=True)

    active = _active_window()
    if not active:
        nxt = _next_window()
        when = "today" if nxt["today"] else "tomorrow"
        raise HTTPException(
            status_code=423,
            detail=f"Feeding is closed. Next window: {nxt['name']} {nxt['start_str']} {when}.",
        )

    today_ist = _ist_now().date().isoformat()
    field = "last_feed_brahma_date" if active["key"] == "brahma" else "last_feed_godhuli_date"
    if user.get(field) == today_ist:
        raise HTTPException(
            status_code=409,
            detail=f"You've already offered during this {active['name']} today.",
        )

    if user["wallet_balance"] < payload.amount:
        raise HTTPException(status_code=402, detail="Insufficient wallet balance. Please recharge.")

    punya_gained = (payload.amount // 10) * active["multiplier"]
    updates = {
        "wallet_balance": user["wallet_balance"] - payload.amount,
        "total_donated": user.get("total_donated", 0) + payload.amount,
        "feed_count": user.get("feed_count", 0) + 1,
        "punya": user.get("punya", 0) + punya_gained,
        field: today_ist,
    }
    await db.users.update_one({"user_id": DEFAULT_USER_ID}, {"$set": updates})

    txn = Transaction(
        user_id=DEFAULT_USER_ID, type="feed", amount=payload.amount, status="success"
    ).model_dump()
    await db.transactions.insert_one(txn.copy())

    updated = await db.users.find_one({"user_id": DEFAULT_USER_ID}, {"_id": 0})
    await _upsert_self_donor(updated)
    return _build_user_response(updated)


@api.post("/wallet/create-order", response_model=CreateOrderResponse)
async def create_recharge_order(payload: CreateOrderRequest):
    if payload.amount < 10 or payload.amount > 100000:
        raise HTTPException(status_code=400, detail="Amount must be between 10 and 100000")

    amount_paise = payload.amount * 100

    if RAZORPAY_MOCK_MODE:
        order_id = f"order_mock_{uuid.uuid4().hex[:16]}"
        key_id = "rzp_test_MOCK"
    else:
        try:
            order = razorpay_client.order.create(
                {"amount": amount_paise, "currency": "INR", "payment_capture": 1}
            )
            order_id = order["id"]
            key_id = RAZORPAY_KEY_ID
        except Exception as e:
            logger.exception("Razorpay order creation failed")
            raise HTTPException(status_code=500, detail=f"Razorpay error: {e}")

    txn = Transaction(
        user_id=DEFAULT_USER_ID,
        type="recharge",
        amount=payload.amount,
        status="created",
        razorpay_order_id=order_id,
    ).model_dump()
    await db.transactions.insert_one(txn.copy())

    return CreateOrderResponse(
        order_id=order_id, amount=amount_paise, key_id=key_id, mock_mode=RAZORPAY_MOCK_MODE
    )


@api.post("/wallet/verify", response_model=User)
async def verify_payment(payload: VerifyPaymentRequest):
    txn = await db.transactions.find_one({"razorpay_order_id": payload.order_id}, {"_id": 0})
    if not txn:
        raise HTTPException(status_code=404, detail="Order not found")
    if txn["status"] == "success":
        user = await _get_or_create_user()
        return _build_user_response(user)
    if txn["type"] != "recharge":
        raise HTTPException(status_code=400, detail="Not a recharge order")

    if not RAZORPAY_MOCK_MODE:
        if not (payload.payment_id and payload.signature):
            raise HTTPException(status_code=400, detail="payment_id and signature required")
        try:
            razorpay_client.utility.verify_payment_signature(
                {
                    "razorpay_order_id": payload.order_id,
                    "razorpay_payment_id": payload.payment_id,
                    "razorpay_signature": payload.signature,
                }
            )
        except razorpay.errors.SignatureVerificationError:
            await db.transactions.update_one(
                {"razorpay_order_id": payload.order_id}, {"$set": {"status": "failed"}}
            )
            raise HTTPException(status_code=400, detail="Signature verification failed")

    await db.transactions.update_one(
        {"razorpay_order_id": payload.order_id},
        {"$set": {"status": "success", "razorpay_payment_id": payload.payment_id or "mock_payment"}},
    )
    user = await _get_or_create_user()
    new_balance = user["wallet_balance"] + txn["amount"]
    await db.users.update_one({"user_id": DEFAULT_USER_ID}, {"$set": {"wallet_balance": new_balance}})
    updated = await db.users.find_one({"user_id": DEFAULT_USER_ID}, {"_id": 0})
    return _build_user_response(updated)


@api.get("/leaderboard", response_model=List[Donor])
async def leaderboard():
    user = await _get_or_create_user()
    cursor = db.donors.find({}, {"_id": 0}).sort("punya", -1).limit(50)
    rows = []
    async for d in cursor:
        is_you = d["donor_id"] == "self" and bool(user.get("raw_name"))
        raw = d.get("raw_name") or d.get("name") or ""
        if raw.startswith(NAME_PREFIX):
            raw = raw[len(NAME_PREFIX):]
        rows.append(
            Donor(
                donor_id=d["donor_id"],
                name=_display_name(raw),
                punya=d["punya"],
                total_donated=d["total_donated"],
                is_you=is_you,
            )
        )
    return rows


app.include_router(api)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("shutdown")
async def shutdown_db_client():
    mongo_client.close()
