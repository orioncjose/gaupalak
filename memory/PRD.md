# Gau Sevak — Iter 8

## What's new in Iter 8
1. **Live countdown** under the Feed button: "Next Godhuli opens in 01:21:49" — IST-aware, ticks every second, auto-refreshes the screen when it hits 00:00:00 so the user immediately sees the Feed button enable.
2. **Compact Share card** — width 320→300px, cow medallion 200→140px, user photo 120→86px, paddings tightened. The "Add Your Photo" button is now visible on small phones (360×640) without scrolling.

## Carry-overs (unchanged)
- Razorpay still MOCK
- App URL placeholder still `https://gausevak.in`
- Brahma Muhurta 06:00–09:00 IST, Godhuli 16:30–19:30 IST; feed once per window per day, ₹10/₹50/₹100
- Cow GIFs: resting outside windows, idle during windows, eating during feed animation
- Names auto-prefixed "Gau Sevak ", milestones 10/50/100, daily darshan streak, milestone celebration, WhatsApp share card

## Files
- `/app/backend/server.py` (unchanged in iter 8)
- `/app/frontend/app/index.tsx` — countdown logic + render
- `/app/frontend/app/share.tsx` — compact card dimensions
