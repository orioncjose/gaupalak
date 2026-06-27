"""Gau Sevak backend.

Endpoints:
  GET  /api/me                          -> current user (auto-creates, ticks darshan streak,
                                            returns active bonus window)
  POST /api/me/name        {name}       -> set/update display name for leaderboard
  POST /api/feed                        -> deduct 10, +Punya x active multiplier, update stats
  POST /api/wallet/create-order {amount}-> Razorpay order (mock if no keys)
  POST /api/wallet/verify {order_id,..} -> verify Razorpay signature + credit wallet
  GET  /api/leaderboard                 -> top donors sorted by punya desc

Bonus windows (IST = UTC+5:30):
  Brahma Muhurta   04:00–06:00  -> 2x Punya
  Godhuli          16:30–19:30  -> 2x Punya
  Otherwise                       1x Punya

Darshan streak: ticked on every GET /api/me. Same-day reads keep streak; consecutive-day
reads (yesterday IST) increment; any larger gap resets to 1.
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
FEED_COST = 10
IST = timezone(timedelta(hours=5, minutes=30))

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
# Time-aware bonus
# ---------------------------------------------------------------------------
def _ist_now() -> datetime:
    return datetime.now(IST)


def _active_bonus(now_ist: Optional[datetime] = None) -> dict:
    """Returns {name, multiplier, ends_at_ist}. When no bonus is active, name=None & mult=1."""
    n = now_ist or _ist_now()
    minutes = n.hour * 60 + n.minute

    brahma_start, brahma_end = 4 * 60, 6 * 60                    # 04:00 - 06:00 IST
    godhuli_start, godhuli_end = 16 * 60 + 30, 19 * 60 + 30      # 16:30 - 19:30 IST

    if brahma_start <= minutes < brahma_end:
        return {"name": "Brahma Muhurta", "multiplier": 2, "ends_at": "06:00"}
    if godhuli_start <= minutes < godhuli_end:
        return {"name": "Godhuli", "multiplier": 2, "ends_at": "19:30"}
    return {"name": None, "multiplier": 1, "ends_at": None}


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------
class Bonus(BaseModel):
    name: Optional[str] = None
    multiplier: int = 1
    ends_at: Optional[str] = None


MILESTONES = [
    {"threshold": 10,  "title": "First Steps",   "icon": "leaf"},
    {"threshold": 50,  "title": "Devoted Sevak", "icon": "flower"},
    {"threshold": 100, "title": "Param Bhakt",   "icon": "trophy"},
]


class Milestone(BaseModel):
    threshold: int
    title: str
    icon: str
    unlocked: bool


class User(BaseModel):
    user_id: str = DEFAULT_USER_ID
    name: str = ""
    wallet_balance: int = 0
    total_donated: int = 0
    feed_count: int = 0
    punya: int = 0
    streak_days: int = 0
    last_darshan_date: Optional[str] = None  # IST yyyy-mm-dd
    bonus: Bonus = Field(default_factory=Bonus)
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


# ---------------------------------------------------------------------------
# Seed / helpers
# ---------------------------------------------------------------------------
DEMO_DONORS = [
    {"donor_id": "demo-1", "name": "Radha Sharma",  "punya": 142, "total_donated": 710},
    {"donor_id": "demo-2", "name": "Arjun Patel",   "punya": 96,  "total_donated": 480},
    {"donor_id": "demo-3", "name": "Sita Iyer",     "punya": 78,  "total_donated": 390},
    {"donor_id": "demo-4", "name": "Vikram Singh",  "punya": 54,  "total_donated": 270},
    {"donor_id": "demo-5", "name": "Meera Joshi",   "punya": 40,  "total_donated": 200},
    {"donor_id": "demo-6", "name": "Karan Reddy",   "punya": 28,  "total_donated": 140},
    {"donor_id": "demo-7", "name": "Ananya Gupta",  "punya": 16,  "total_donated": 80},
]


def _milestones_for(punya: int) -> List[dict]:
    return [
        {**m, "unlocked": punya >= m["threshold"]} for m in MILESTONES
    ]


def _build_user_response(doc: dict) -> User:
    bonus = _active_bonus()
    milestones = _milestones_for(doc.get("punya", 0))
    payload = {
        **doc,
        "bonus": Bonus(**bonus),
        "milestones": [Milestone(**m) for m in milestones],
    }
    return User(**payload)


async def _tick_streak(user: dict) -> dict:
    """Mutates and persists streak based on today's IST date."""
    today_ist = _ist_now().date().isoformat()
    last = user.get("last_darshan_date")
    if last == today_ist:
        return user  # already counted today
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
        new_user = User().model_dump(exclude={"bonus", "milestones"})
        await db.users.insert_one(new_user.copy())
        user = await db.users.find_one({"user_id": DEFAULT_USER_ID}, {"_id": 0})

    # backfill new fields
    defaults = {"name": "", "punya": 0, "streak_days": 0, "last_darshan_date": None}
    updates = {k: v for k, v in defaults.items() if k not in user}
    if updates:
        if "punya" in updates:
            updates["punya"] = user.get("feed_count", 0) * 2
        await db.users.update_one({"user_id": DEFAULT_USER_ID}, {"$set": updates})
        user.update(updates)

    if tick_streak:
        user = await _tick_streak(user)
    return user


async def _seed_demo_donors_if_empty():
    if await db.donors.count_documents({}) == 0:
        await db.donors.insert_many([d.copy() for d in DEMO_DONORS])


async def _upsert_self_donor(user: dict):
    if not user.get("name"):
        await db.donors.delete_one({"donor_id": "self"})
        return
    await db.donors.update_one(
        {"donor_id": "self"},
        {
            "$set": {
                "donor_id": "self",
                "name": user["name"],
                "punya": user.get("punya", 0),
                "total_donated": user.get("total_donated", 0),
            }
        },
        upsert=True,
    )


# ---------------------------------------------------------------------------
# App + Router
# ---------------------------------------------------------------------------
app = FastAPI(title="Gau Sevak API")
api = APIRouter(prefix="/api")


@app.on_event("startup")
async def startup():
    await _seed_demo_donors_if_empty()


@api.get("/")
async def root():
    return {
        "app": "Gau Sevak",
        "razorpay_mock": RAZORPAY_MOCK_MODE,
        "bonus": _active_bonus(),
    }


@api.get("/me", response_model=User)
async def get_me():
    user = await _get_or_create_user(tick_streak=True)
    return _build_user_response(user)


@api.post("/me/name", response_model=User)
async def set_name(payload: NameRequest):
    name = payload.name.strip()[:30]
    if not name:
        raise HTTPException(status_code=400, detail="Name cannot be empty")
    await _get_or_create_user()
    await db.users.update_one({"user_id": DEFAULT_USER_ID}, {"$set": {"name": name}})
    user = await db.users.find_one({"user_id": DEFAULT_USER_ID}, {"_id": 0})
    await _upsert_self_donor(user)
    return _build_user_response(user)


@api.post("/feed", response_model=User)
async def feed_cow():
    user = await _get_or_create_user(tick_streak=True)
    if user["wallet_balance"] < FEED_COST:
        raise HTTPException(status_code=402, detail="Insufficient wallet balance. Please recharge.")

    multiplier = _active_bonus()["multiplier"]
    punya_gained = 1 * multiplier
    new_balance = user["wallet_balance"] - FEED_COST
    new_total = user.get("total_donated", 0) + FEED_COST
    new_count = user.get("feed_count", 0) + 1
    new_punya = user.get("punya", 0) + punya_gained

    await db.users.update_one(
        {"user_id": DEFAULT_USER_ID},
        {
            "$set": {
                "wallet_balance": new_balance,
                "total_donated": new_total,
                "feed_count": new_count,
                "punya": new_punya,
            }
        },
    )

    txn = Transaction(
        user_id=DEFAULT_USER_ID, type="feed", amount=FEED_COST, status="success"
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
        is_you = d["donor_id"] == "self" and bool(user.get("name"))
        rows.append(Donor(**d, is_you=is_you))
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
