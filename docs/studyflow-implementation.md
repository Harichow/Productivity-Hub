# StudyFlow implementation and demo guide

## What is ready

StudyFlow is a React/TypeScript web app backed by Express, Drizzle and PostgreSQL. Its default deterministic planner works without AI or signing in. The development demo is a **shared workspace**: do not enter personal information. Optional Clerk sign-in gives each account private, owner-scoped records. Anonymous demo records are not silently copied into an account.

The demo includes a real execution of the supplied ML/Azure/Python example through the development failure adapter. Its events and six tasks were created by the running backend, not seeded as fabricated history.

## Main files and components

### Frontend

- `artifacts/studyflow/src/App.tsx`: providers, optional sign-in controls, auth routes, account/cache isolation.
- `artifacts/studyflow/src/pages/planner.tsx`: editor, settings, plan generation, history selection, restored plans after refresh, replay controls.
- `artifacts/studyflow/src/components/flow-diagram.tsx`: eight execution nodes, actual result descriptions, status icons, durations, errors, timestamps and recovery log.
- `artifacts/studyflow/src/components/plan-views.tsx`: task completion/deletion and grouped study sessions.
- `artifacts/studyflow/src/components/auth-controls.tsx`: optional private account controls.
- `artifacts/studyflow/src/hooks/use-run-stream.ts`: live EventSource connection and cache refresh.
- `artifacts/studyflow/src/hooks/use-replay.ts`: recorded-event playback only.
- `artifacts/studyflow/src/hooks/use-draft.ts`: secondary local safety copy of unsent notes and planning settings.
- `artifacts/studyflow/src/lib/studyflow.ts`: node derivation, real-duration formatting, timezone and UI helpers.
- `artifacts/studyflow/src/index.css`: visual theme, responsive styling and reduced-motion support.
- `artifacts/studyflow/public/logo.svg`, `public/favicon.svg`, `index.html`, `vite.config.ts`: branding, page metadata and web build configuration.

### Backend and contracts

- `artifacts/api-server/src/lib/planner.ts`: deterministic parsing, urgency/importance scoring and budget-aware non-overlapping scheduling.
- `artifacts/api-server/src/lib/ai-parser.ts`: optional AI, verified structured output, bounded timeout, one retry, local fallback, development throwing adapter.
- `artifacts/api-server/src/lib/execution.ts`: measured execution, event persistence/broadcast, atomic saves, result delivery and interruption recovery.
- `artifacts/api-server/src/routes/studyflow.ts`: REST and SSE endpoints, owner scoping, idempotent create/start.
- `artifacts/api-server/src/app.ts`: middleware, Clerk proxy, JSON limits and safe request errors.
- `artifacts/api-server/src/index.ts`: startup and interrupted-run checks.
- `artifacts/api-server/src/middlewares/clerkProxyMiddleware.ts`: canonical managed-Clerk production proxy.
- `lib/api-spec/openapi.yaml`: API source of truth.
- `lib/api-client-react/src/generated/`: generated typed client and query/mutation hooks.
- `lib/api-zod/src/generated/`: generated server validation schemas.
- `lib/integrations-openai-ai-server/`: provider SDK template; optional parser dynamically imports it only when AI is configured.
- `artifacts/api-server/tests/planner.test.ts`: deterministic planner and retry/fallback tests.
- `artifacts/api-server/tests/api.integration.ts`: real API/database/SSE integration checks and isolated rollback test.
- Workspace/package manifests, lockfile, TypeScript references and `scripts/post-merge.sh` were updated for the new app and dependencies.

The complete path-by-path change manifest, including scaffolded UI primitives and generated files, is in `docs/studyflow-files.txt`.

## Database schema

All tables live in `lib/db/src/schema/`, exported through `index.ts`.

| Table | Columns |
| --- | --- |
| `study_users` | `id` (authentication subject or shared-demo identity), `created_at` |
| `study_runs` | `id`, `user_id`, `original_input`, `timezone`, `planning_start`, `daily_study_minutes`, `status`, `parser_source`, `parser_mode`, `recovery_needed`, `task_count`, `started_at`, `ended_at`, `duration_ms`, `error`, `warnings` JSON, `idempotency_key` |
| `study_tasks` | `id`, `user_id`, `run_id`, `title`, `source_excerpt`, `subject`, `due_at`, `importance`, `estimated_minutes`, `priority_score`, `priority_band`, `priority_reason`, `completed_at`, `deleted_at`, `created_at`, `updated_at` |
| `study_sessions` | `id`, `run_id`, `task_id`, `title`, `scheduled_start`, `scheduled_end`, `duration_minutes`, `sequence`, `break_after_minutes` |
| `study_events` | `id`, `run_id`, `sequence`, `payload` JSON |

The immutable event payload contains `runId`, `sequence`, `stepId`, `stepName`, `status`, `attempt`, `timestamp`, `startedAt`, `endedAt`, `durationMs`, `description`, `error`, `recoveryAction`, and optional operation metadata. Running/retrying events have null end/duration because that operation has not yet finished.

Foreign keys link owners, runs, tasks and sessions. Indexes support owner/run access. Run request keys and per-run event sequence numbers are unique. Tasks are soft-deleted so historical execution counts remain truthful; deleted task sessions are excluded from the active schedule.

## API endpoints

Base path: `/api`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/config` | Workspace mode and available AI/auth/development simulation capabilities |
| GET | `/healthz` | Basic HTTP readiness |
| POST | `/runs` | Persist original notes and the real request-received events; create pending run |
| POST | `/runs/:id/start` | Atomically claim a pending run; duplicates do not execute it twice |
| GET | `/runs?offset=0` | Newest 20 runs with measured duration and recovery flag |
| GET | `/runs/:id` | Persisted original input, tasks, sessions and events |
| GET | `/runs/:id/history` | Recorded events only; no planning side effects |
| GET | `/runs/:id/events` | SSE execution, result, error and completion stream |
| GET | `/tasks` | Tasks; optional `runId`, `status=open/completed`, `priority` |
| PATCH | `/tasks/:id` | JSON `{ "completed": true/false }` |
| DELETE | `/tasks/:id` | Soft-delete the active task |
| GET | `/summary` | Real task, completion, urgent, focus-time and run totals |

Create-run body:

```json
{
  "originalInput": "Review regression tomorrow and practice Python",
  "timezone": "Asia/Kolkata",
  "planningStart": "2026-11-29T03:30:00.000Z",
  "dailyStudyMinutes": 120,
  "parserMode": "local",
  "idempotencyKey": "a-unique-request-id"
}
```

Choose an actual current/future start time when sending your own request. Parser modes are `local`, `ai`, and development-only `simulate-failure`.

## How SSE works

1. The create request writes original notes before any parsing. It also records the actual request-received start/end events.
2. The browser opens `EventSource` to that run, then sends the idempotent start request.
3. Real backend operations emit running and terminal events, with `performance.now()` durations and ISO wall-clock timestamps.
4. Each event is written to PostgreSQL **before** being broadcast to connected browsers.
5. Tasks, sessions, counts and the successful save event are committed together. Rolled-back saves never produce a successful save event.
6. Frames use `event: execution`, JSON `data:`, and `id:` set to the event sequence. The browser merges by sequence to avoid duplicates.
7. Reconnects send `Last-Event-ID`; the server sends missed stored events and resumes live delivery. Catch-up buffering prevents gaps between history loading and live subscription.
8. Named `result`, `error-info` and `done` events deliver the plan, actionable exceptional errors and completion. Heartbeat comments keep idle connections open.

The result-returned event describes actual stream delivery, or explicitly says no live browser was connected. It does not claim proof of browser rendering.

The request's real operations run immediately. There are no artificial visualization sleeps in the execution path. Retry backoff is bounded service-recovery behavior.

## How replay works

Replay fetches `/runs/:id/history` from PostgreSQL. It sorts immutable events by sequence and updates the same diagram from those events. It never calls create/start, AI or task-writing endpoints.

Recorded timestamp differences determine event spacing, with a disclosed minimum of 300ms at 1x so millisecond runs remain readable. The whole spacing is scaled by 0.5x, 1x or 2x. The duration displayed on a step remains the original measured duration, not playback time.

Stop/restart controls are available. Diagram selection is separate from the active plan: viewing/replaying old history does not silently replace the currently open task list. Use **Open plan** to change the plan.

## Trigger the failure scenario

In Replit Preview:

1. Enter notes or choose **Use example**.
2. Choose **Simulate failure** under Parser.
3. Click **Build My Study Plan**.
4. Expand the event log under **How it works**.
5. Observe two failed test-adapter attempts, the retry, the deterministic local recovery, and successful prioritization/scheduling/saving.
6. Choose **Replay last run** to watch the same recorded failure/recovery sequence slowly.

This deliberately throws actual test-adapter errors; it is clearly labeled and makes **no genuine AI call**. Actual error handling, timing, persistence and fallback are executed. The control is exposed only when the API runs with `NODE_ENV=development`. The production API rejects a manually submitted simulation request.

For a real AI request, choose **AI-assisted**. It uses an 8-second request timeout and one retry, then local fallback. Missing AI configuration goes directly to local parsing and says no AI call occurred.

## Test the complete flow yourself

| Scenario | Input/action | Expected outcome |
| --- | --- | --- |
| Normal | The supplied ML/CNN/regression/Azure/Python/interview example | Six prioritized tasks, saved sessions, all eight measured steps |
| Different | `Read biology tomorrow; finish chemistry assignment Friday` | Two different tasks and corresponding actual descriptions/counts |
| Empty | Clear the editor and build | Saved failed-validation run, clear correction message |
| Unusable | `asdf qwer zxcvb` | Failed validation; no invented tasks |
| Service failure | Choose Simulate failure and build normal notes | Two failures → retry → recovered local parse → persisted plan |
| Persistence | Complete a task, refresh, reopen the browser | Latest saved plan restored and completion still set |
| Deletion | Delete a task and confirm | Task and active sessions disappear; original run count/history stays unchanged |
| Replay | Replay the latest run and an older selected run at every speed | Only the diagram changes; no extra run/tasks created |
| Preserved notes | Open a failed plan, expand Original saved notes, Restore to editor | Original text restored without silent replacement |
| Mobile | Narrow Preview to phone width | Single-column steps and wrapped labels, no horizontal scrolling |

### Automated commands

With API and web workflows running:

```sh
pnpm run typecheck
pnpm --filter @workspace/api-server test
pnpm --filter @workspace/api-server test:integration
```

The integration script creates known fixtures, verifies real streamed/persisted events, completion/reopen/deletion, duplicate protection, failure recovery, replay reads, private-owner isolation and transaction rollback, then removes **only its own fixture IDs**. The deliberate transaction failure in its logs is expected.

Verified during implementation:

- Seven planner/service tests passed.
- Normal input generated 6 tasks; different input generated 2.
- Recorded processing durations differed: approximately 132ms and 69ms in that test run; these are observations, not promised durations.
- SSE execution frames exactly matched database events, including reconnect catch-up.
- Real AI-assisted parsing succeeded; the local fallback path was also verified.
- The rollback test left no partial tasks or sessions and retained original notes.
- Desktop and phone screenshots were inspected; TypeScript checks passed.

No browser-driven end-to-end sign-in or cross-device UI test was run for this first build. Optional sign-in is configured, but these interactive account journeys should be checked before claiming a production launch has been verified.

## Replit setup and publishing

- PostgreSQL schema is already applied in development.
- Managed AI and Clerk provisioning were completed. No user-entered API key is needed.
- The app runs with `artifacts/studyflow: web` and `artifacts/api-server: API Server`. Both workflows are required.
- No extra setup is required for the default local-planner/shared-demo flow.
- If dependencies need restoring, run `pnpm install --frozen-lockfile`.
- Apply future development schema changes with `pnpm --filter @workspace/db run push`; do not add startup-time production schema creation. Replit's Publish flow handles managed production schema changes.
- Publishing has not been performed automatically. Production and development auth user stores are separate; a development account is not automatically a production account.
- Failure simulation is intentionally unavailable on the published production app.
- The shared demo is intentionally public. Use optional sign-in for private notes. For a public high-traffic launch, add request/AI quotas and a retention policy rather than leaving the demo unrestricted.
