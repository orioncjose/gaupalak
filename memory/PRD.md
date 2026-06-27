# Gau Sevak — Product Requirements (Iter 4)

## Concept
Devotional Android mobile game. Users feed sacred cow via ₹10 donations, earn time-aware **Punya** (1× normal, 2× during Brahma Muhurta 04:00–06:00 IST or Godhuli 16:30–19:30 IST), build a **darshan streak**, unlock **milestone badges** (10 / 50 / 100 Punya), and **share a WhatsApp card** of their merit to invite others.

## Iteration 4 changes
1. **Bug fix:** removed the extra `grass.png` overlay that appeared on top of the cow GIF during Feed (the user's `cow_eating.gif` already shows the cow eating grass). Verified by testing agent.
2. **New: Share Punya screen** (`/share` route)
   - WhatsApp-style card composed live in-app:
     - "गौ सेवक / GAU SEVAK" branding with flower glyphs
     - First frame of `cow_idle.gif` in a circular gold-bordered medallion
     - User's photo (picked via `expo-image-picker`) in a circular ring; placeholder shown until picked
     - Punya pill ("X Punya")
     - Text: *"I received X Punya for my donation through Gau Sevak App 🐄🌸"*
     - Footer: `https://gausevak.in`
   - Picked photo: handled with the full permission contract (denied → re-ask, permanently blocked → Open Settings)
   - Captured via `react-native-view-shot` as PNG → opens native share sheet via `expo-sharing`
   - Caption *"I received X Punya for my donation through Gau Sevak App 🐄🌸 Join me: https://gausevak.in"* is auto-copied to clipboard (`expo-clipboard`) so the user can paste it in WhatsApp after sharing the image
   - "Copy caption" button for manual copy
3. **Home screen**: new "Share your Punya" CTA (whatsapp icon) below the leaderboard name row — navigates to `/share`

## Backend
- Unchanged in Iter 4. Existing endpoints and time-aware bonus + streak + milestone logic from Iter 3 continue to power /share.

## Razorpay
- Still MOCK mode. Replace placeholders in `/app/backend/.env` to go live test.

## Placeholder to replace later
- App URL: `APP_URL = "https://gausevak.in"` (hard-coded at `/app/frontend/app/share.tsx:34`)

## Out of Scope
- Option 1 (AI-generated photo of user + cow) — explicitly deferred per user
- Donation cause / specific Gaushala selection
- Multi-user auth / referral tracking
