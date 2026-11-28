---
name: PostgreSQL timestamp interoperability
description: A timestamp format boundary between Drizzle string mode and Luxon ISO parsing.
---

Normalize PostgreSQL timestamp strings to canonical ISO before using Luxon's `fromISO`.

**Why:** Drizzle's PostgreSQL timestamp string mode can return a space-separated database timestamp rather than ISO. Luxon rejects that format, and an apparently valid saved planning start can otherwise produce null session timestamps.

**How to apply:** Treat database timestamp string mode as a transport format, not an ISO guarantee. Normalize before scheduling and at response boundaries; verify scheduling against a run read back from the actual database, not only freshly created ISO fixtures.
