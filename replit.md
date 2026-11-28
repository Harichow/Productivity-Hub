# StudyFlow

Turn messy study notes into persistent prioritized tasks and scheduled sessions, with real backend execution tracing and database-backed replay.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server test` — deterministic planner unit tests
- `pnpm --filter @workspace/api-server test:integration` — running API/database/SSE checks; deletes only its own fixtures
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/studyflow/src/pages/planner.tsx` — full planner UI
- `artifacts/studyflow/src/components/flow-diagram.tsx` — actual execution states and event log
- `artifacts/studyflow/src/hooks/use-replay.ts` — recorded playback only
- `artifacts/api-server/src/lib/planner.ts` — deterministic extraction, priorities, schedule
- `artifacts/api-server/src/lib/execution.ts` — instrumented pipeline and durable events
- `artifacts/api-server/src/routes/studyflow.ts` — REST and SSE
- `lib/db/src/schema/` — users, runs, tasks, sessions, events
- `lib/api-spec/openapi.yaml` — contract, generated hooks and validators
- `docs/studyflow-implementation.md` — implementation and demonstration guide

## Architecture decisions

- PostgreSQL, not local SQLite: deployed filesystem persistence would not meet the user's requirement.
- Core app must remain usable without login. Signed-out visitors share an explicitly labeled demo workspace; signed-in visitors have private owner-scoped records.
- Local parsing is the default. AI assistance is optional and never required for a working plan.
- Every live execution state comes from persisted backend events; no artificial processing sleeps. Only replay adds a disclosed viewing interval.
- Simulated service failures use a development-only throwing adapter, explicitly distinguished from real AI requests.

## Product

Notes editor with retained drafts; prioritized tasks with completion/deletion; study budget and timezone-aware scheduling; eight-step live execution; historical replay at 0.5x, 1x, 2x; real counts, timestamps, failure and fallback details.

## User preferences

Prioritize the core challenge and real execution diagram. Do not block the app on Clerk or AI setup. Preserve original notes, never fabricate calls/timings/results, and make retry-to-fallback visible.

## Gotchas

- Start the exact artifact-managed workflows; frontend and API must both be running.
- Normalize PostgreSQL timestamp strings to ISO before passing them to Luxon.
- Clerk uses cookie auth on web, never explicit browser bearer tokens. The production Clerk proxy must stay before body parsers.
- Failure simulation is available only when the API has `NODE_ENV=development`; production rejects it even if requested manually.
- Re-run API codegen after any OpenAPI contract changes.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
