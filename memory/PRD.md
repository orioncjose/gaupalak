# Gau Sevak — Product Requirements (Iter 3)

## Concept
Devotional Android mobile game where users feed sacred cow via ₹10 donations. Earn **Punya** (merit), build a **darshan streak**, unlock **milestone badges**, and ride **time-aware bonus windows**. Public leaderboard ranks top Sevaks.

## Implemented
### Visual & Animation
- Animated cow **GIFs** rendered via `expo-image`:
  - `cow_idle.gif` — plays in loop on app open
  - `cow_eating.gif` — crossfades in when Feed is pressed
- Divine-light halo + 14 falling marigold petals + cow bell + temple bell + Indian flute background loop on Feed

### Header / Branding
- Title **गौ सेवक / GAU SEVAK**
- Tagline directly under header: *"We partner with Gaushalas across India. Every offering on the app helps feed and care for real cows."*
- 🔥 Daily **darshan streak** chip

### Time-aware Bonus
- **Brahma Muhurta**: 04:00–06:00 IST → 2× Punya
- **Godhuli**: 16:30–19:30 IST → 2× Punya
- Outside windows → 1× Punya; banner shows next bonus times
- Feed button text reflects current multiplier: **"Feed (Nx Punya) · ₹10"**
- All evaluation is server-side (Asia/Kolkata) so the client clock cannot cheat

### Punya & Stats
- Each feed grants `1 × bonus.multiplier` Punya
- Stats cards: **Punya**, **Donated (₹)**

### Milestone Badges
- 10 Punya — *First Steps* 🍃
- 50 Punya — *Devoted Sevak* 🌸
- 100 Punya — *Param Bhakt* 🏆
- Locked badges show 🔒; unlocked badges go orange

### Darshan Streak
- Auto-ticks on each `GET /api/me`
- Increments on consecutive-day reads (IST), resets on a >1-day gap, keeps current on same-day reads

### Leaderboard
- 7 seeded demo donors + the user's own row (once name set) — sorted by Punya desc
- "(You)" highlight + orange border for self row

### Wallet & Recharge
- Wallet badge + dedicated screen
- Preset amounts ₹50 / ₹100 / ₹500 / ₹1000
- **Razorpay test-mode** integration via WebView with signature verification — currently in MOCK mode until real keys are added

## Backend (FastAPI + MongoDB)
- `gau_rakshak` DB, single `default-user` (no auth)
- Endpoints: `/api/me`, `/api/me/name`, `/api/feed`, `/api/wallet/create-order`, `/api/wallet/verify`, `/api/leaderboard`
- IST-aware bonus computation, streak ticker, milestone projection

## Razorpay Switch-to-Live
Replace placeholders in `/app/backend/.env`:
```
RAZORPAY_KEY_ID=rzp_test_<your_key>
RAZORPAY_KEY_SECRET=<your_secret>
```

## Out of Scope (deferred per user)
- Donation cause / specific Gaushala selection
- Friend invites / referral system
- Multi-user auth
