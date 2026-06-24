# Gau Rakshak — Product Requirements (MVP)

## Concept
A devotional Android mobile game where the user feeds a sacred cow (Gau Mata) through ₹10 donations. Tapping "Feed" triggers a realistic cow-eating animation with sounds.

## Implemented in MVP
1. **Home Screen**
   - Realistic AI-generated image (Gemini Nano Banana) of a white cow with golden horns standing in a traditional Indian temple courtyard with marigolds, rangoli and warm sunset lighting
   - Idle animations: subtle breathing (scale 1 → 1.025) and gentle head bob (translateY)
   - Hindi+English title (गौ रक्षक / GAU RAKSHAK), wallet badge, mute toggle
2. **Feed Flow**
   - Tapping "Feed" calls `POST /api/feed` → deducts ₹10, increments donations & feed counter
   - Cross-fades to "cow eating grass" image, grass image rises into view, sparkle icons twinkle
   - Cow-bell sound on tap, Indian flute background music loop
3. **Wallet & Recharge**
   - Wallet balance, total donated, feed count displayed
   - Recharge screen with presets ₹50 / ₹100 / ₹500 / ₹1000
   - **Razorpay (test mode)** integration via WebView + signature verification
   - MOCK mode active until real `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET` are added to `/app/backend/.env`

## Backend
- FastAPI + MongoDB (`gau_rakshak` DB)
- Routes (all `/api`-prefixed): `GET /me`, `POST /feed`, `POST /wallet/create-order`, `POST /wallet/verify`
- Idempotent verify endpoint; rejects amounts outside ₹10 – ₹1,00,000
- Single default-user model (no auth in MVP per user request)

## Frontend
- Expo Router (`app/index.tsx`, `app/wallet.tsx`)
- `react-native-reanimated` animations, `expo-audio`, `expo-haptics`, `react-native-webview`
- Saffron / cream / gold palette per design guidelines

## Integration / Asset Generation
- One-time `/app/backend/generate_assets.py` produced `cow_idle.png`, `cow_eating.png` via Nano Banana; `grass.png` sourced from Pexels
- Audio streamed from Pixabay royalty-free CDN

## Razorpay Switch-to-Live
Replace placeholders in `/app/backend/.env`:
```
RAZORPAY_KEY_ID=rzp_test_<your_key>
RAZORPAY_KEY_SECRET=<your_secret>
```
No code change needed — backend auto-detects placeholders and switches modes.

## Out of Scope (deferred per user)
- Donation cause / charity recipient selection
- Leaderboard / social features
- Authentication
