# Gau Sevak — Product Requirements (Iter 7)

## Concept
Devotional Android app where users feed a sacred cow at **fixed daily prayer windows** to earn Punya, build a darshan streak, unlock milestones, and share their seva on WhatsApp.

## Iter 7 changes
1. **Layout reordered**: title → active-window banner → streak chip → cow → tagline → amount selector → feed button → stats → milestones → name field → share CTA → leaderboard.
2. **"Next bonus" line removed.** Banner only appears during an active window.
3. **Brahma Muhurta moved to 06:00–09:00 IST** (was 04:00–06:00). Godhuli unchanged 16:30–19:30 IST.
4. **Feed gating**: button greyed + non-clickable outside the two windows AND after the user has already fed during the current window today. Backend enforces with `last_feed_brahma_date` and `last_feed_godhuli_date`.
5. **Amount selector ₹10 / ₹50 / ₹100** above feed button (default ₹10). Punya gained = `(amount/10) × 2`.
6. **Name auto-prefixed "Gau Sevak "** on all display surfaces (leaderboard, edit row, share card). Raw input remains stored separately so editing shows the plain name.
7. **New resting cow GIF** (`cow_resting.gif`) shown whenever feeding is closed; `cow_idle.gif` during a window; `cow_eating.gif` during feed animation.

## Backend
- `POST /api/feed { amount }`: validates `amount ∈ {10, 50, 100}`, requires active window (else 423), enforces once-per-window-per-day (else 409), debits wallet, awards punya.
- `GET /api/me` returns `feed_status` (`can_feed`, `reason`, `active_window`, `next_window_*`) and `bonus` (active window only).
- `POST /api/me/name`: stores raw + prefixed version; collapses any 'Gau Sevak ' the user supplies (case-insensitive).
- `GET /api/leaderboard`: 'Gau Sevak ' prefix applied to all rows for display.

## Razorpay
Still MOCK until real test keys are added to `/app/backend/.env`.

## Out of Scope (deferred)
- Donation cause / specific Gaushala selection
- Friend invites / referral
- Multi-user auth
