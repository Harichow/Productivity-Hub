---
name: StudyFlow product constraints
description: User-required execution transparency and durable study plans.
---

StudyFlow must show actual backend execution events, real operation counts and measured durations, never a predefined production animation. Playback delays are allowed only during clearly labeled replay of recorded events.

**Why:** The user explicitly requires a genuinely usable product with an honest execution visualization, not a mockup.

**How to apply:** Preserve event ordering, failures, recovery and original measured durations across live views, stored history and replay.

Tasks, original input, schedules, completion state, runs and events must survive refresh and work across devices. Browser storage must not be the primary database, and failures must never discard the user's original notes.

**Why:** The user explicitly requires durable study plans and deterministic recovery when AI is unavailable.

**How to apply:** Persist server-side, retain draft notes on failure, and keep deterministic parsing and prioritization available independently of AI.

Core functionality must not be blocked by Clerk authentication. The user approved PostgreSQL and a temporary unauthenticated core, with ownership-ready architecture and an explicitly demonstrable development failure mechanism.

**Why:** The user prioritized the challenge requirements over optional features and additional authentication setup.

**How to apply:** Keep the demo usable without signing in, clearly disclose shared demo data, retain private ownership when signed in, and distinguish simulated service failures from genuine AI requests.
