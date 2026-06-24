"""Gau Rakshak backend.

Endpoints:
  GET  /api/me                          -> user profile (wallet balance, total donated, feed count)
  POST /api/feed                        -> deduct 10 from wallet, increment feed counter
  POST /api/wallet/create-order         -> create Razorpay order (or mock if no real keys)
  POST /api/wallet/verify               -> verify Razorpay signature + credit wallet
                                            (or mock-credit when payment_mode=mock)

Single-user MVP: a single "default-user" document is auto-created.
Razorpay runs in MOCK mode when env keys are placeholders (rzp_test_PLACEHOLDER).
"""

import logging
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

import razorpay
from dotenv import load_dotenv
from fastapi import APIRouter, FastAPI, HTTPException
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field
from starlette.middleware.cors import CORSMiddleware

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

# ---------------------------------------------------------------------------
# Config & clients
# ---------------------------------------------------------------------------
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ["DB_NAME"]
RAZORPAY_KEY_ID = os.environ.get("RAZORPAY_KEY_ID", "")
RAZORPAY_KEY_SECRET = os.environ.get("RAZORPAY_KEY_SECRET", "")

DEFAULT_USER_ID = "default-user"
FEED_COST = 10  # rupees

RAZORPAY_MOCK_MODE = (
    not RAZORPAY_KEY_ID
    or RAZORPAY_KEY_ID.endswith("PLACEHOLDER")
    or not RAZORPAY_KEY_SECRET
    or RAZORPAY_KEY_SECRET.endswith("PLACEHOLDER")
)

mongo_client = AsyncIOMotorClient(MONGO_URL)
db = mongo_client[DB_NAME]

if not RAZORPAY_MOCK_MODE:
    razorpay_client = razorpay.Client(auth=(RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET))
else:
    razorpay_client = None

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)
logger.info(f"Razorpay mode: {'MOCK' if RAZORPAY_MOCK_MODE else 'LIVE-TEST'}")

# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------
class User(BaseModel):
    user_id: str = DEFAULT_USER_ID
    wallet_balance: int = 0     # in rupees
    total_donated: int = 0      # cumulative rupees fed to cow
    feed_count: int = 0         # number of times cow was fed
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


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
    amount: int  # rupees


class CreateOrderResponse(BaseModel):
    order_id: str
    amount: int           # in paise
    currency: str = "INR"
    key_id: str
    mock_mode: bool


class VerifyPaymentRequest(BaseModel):
    order_id: str
    payment_id: Optional[str] = None
    signature: Optional[str] = None


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _strip_id(doc: dict) -> dict:
    if doc and "_id" in doc:
        doc = {k: v for k, v in doc.items() if k != "_id"}
    return doc


async def _get_or_create_user() -> dict:
    user = await db.users.find_one({"user_id": DEFAULT_USER_ID}, {"_id": 0})
    if user:
        return user
    new_user = User().model_dump()
    await db.users.insert_one(new_user.copy())
    return new_user


# ---------------------------------------------------------------------------
# App + Router
# ---------------------------------------------------------------------------
app = FastAPI(title="Gau Rakshak API")
api = APIRouter(prefix="/api")


@api.get("/")
async def root():
    return {"app": "Gau Rakshak", "razorpay_mock": RAZORPAY_MOCK_MODE}


@api.get("/me", response_model=User)
async def get_me():
    user = await _get_or_create_user()
    return User(**user)


@api.post("/feed", response_model=User)
async def feed_cow():
    user = await _get_or_create_user()
    if user["wallet_balance"] < FEED_COST:
        raise HTTPException(status_code=402, detail="Insufficient wallet balance. Please recharge.")

    new_balance = user["wallet_balance"] - FEED_COST
    new_total = user["total_donated"] + FEED_COST
    new_count = user["feed_count"] + 1

    await db.users.update_one(
        {"user_id": DEFAULT_USER_ID},
        {
            "$set": {
                "wallet_balance": new_balance,
                "total_donated": new_total,
                "feed_count": new_count,
            }
        },
    )

    txn = Transaction(
        user_id=DEFAULT_USER_ID, type="feed", amount=FEED_COST, status="success"
    ).model_dump()
    await db.transactions.insert_one(txn.copy())

    updated = await db.users.find_one({"user_id": DEFAULT_USER_ID}, {"_id": 0})
    return User(**updated)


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
                {
                    "amount": amount_paise,
                    "currency": "INR",
                    "payment_capture": 1,
                }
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
        order_id=order_id,
        amount=amount_paise,
        key_id=key_id,
        mock_mode=RAZORPAY_MOCK_MODE,
    )


@api.post("/wallet/verify", response_model=User)
async def verify_payment(payload: VerifyPaymentRequest):
    txn = await db.transactions.find_one({"razorpay_order_id": payload.order_id}, {"_id": 0})
    if not txn:
        raise HTTPException(status_code=404, detail="Order not found")
    if txn["status"] == "success":
        # idempotent
        user = await _get_or_create_user()
        return User(**user)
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
                {"razorpay_order_id": payload.order_id},
                {"$set": {"status": "failed"}},
            )
            raise HTTPException(status_code=400, detail="Signature verification failed")

    # Credit wallet
    await db.transactions.update_one(
        {"razorpay_order_id": payload.order_id},
        {"$set": {"status": "success", "razorpay_payment_id": payload.payment_id or "mock_payment"}},
    )
    user = await _get_or_create_user()
    new_balance = user["wallet_balance"] + txn["amount"]
    await db.users.update_one(
        {"user_id": DEFAULT_USER_ID}, {"$set": {"wallet_balance": new_balance}}
    )
    updated = await db.users.find_one({"user_id": DEFAULT_USER_ID}, {"_id": 0})
    return User(**updated)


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
