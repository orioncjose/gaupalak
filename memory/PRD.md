# Gau Sevak — Product Requirements (Iter 2)

## Concept
Devotional Android mobile game where users feed sacred cow "Nandini" via ₹10 donations. Each feed earns **Punya** (merit). Currently a **Brahma Muhurta Bonus** is active → 2× Punya per feed. A public leaderboard ranks top Sevaks.

## Implemented
### Home
- Title **गौ सेवक / GAU SEVAK**, wallet badge, mute toggle
- Realistic AI-generated white cow with golden horns (Gemini Nano Banana) on Indian temple background
- **Idle animations**: subtle breathing scale + gentle head bob + slight head tilt (rotation)
- **Bonus banner**: "Brahma Muhurta Bonus! 2X Punya"
- Stats cards: **Punya** + **Donated**
- "Add your name to the leaderboard" CTA → modal with text input → name saved
- After name set: "You: <name>" row with edit option
- Scrollable leaderboard (7 demo donors + "self" entry once name is set, sorted by Punya desc, "(You)" highlight)
- Feed button: **"Feed Nandini (2x Punya) · ₹10"**

### Feed flow
- Tap → ₹10 deducted, +2 Punya credited, feed_count +1
- Animations: cow image cross-fades to eating pose, grass image rises, **rotating golden divine-light halo** with rays, **falling marigold petals** (14 staggered)
- **Sounds**: cow bell + temple bell + Indian flute background loop
- Leaderboard auto-refreshes ~1.5s after feed
- Haptic feedback (heavy impact)

### Wallet
- Balance / Punya / Donated displayed
- Recharge presets ₹50/₹100/₹500/₹1000
- Razorpay test-mode integration via WebView (MOCK mode active until real keys added)

## Backend
- FastAPI + MongoDB (`gau_rakshak` DB)
- User model now has `name` and `punya` fields (legacy users auto-backfilled)
- New endpoints: `POST /api/me/name`, `GET /api/leaderboard`
- 7 demo donors auto-seeded on startup
- BONUS_MULTIPLIER = 2

## Razorpay Switch-to-Live
Replace placeholders in `/app/backend/.env`:
```
RAZORPAY_KEY_ID=rzp_test_<your_key>
RAZORPAY_KEY_SECRET=<your_secret>
```

## Out of Scope (deferred)
- Donation cause / charity recipient selection
- Multi-user auth (currently single default-user)
- Toggling bonus on/off based on time-of-day
