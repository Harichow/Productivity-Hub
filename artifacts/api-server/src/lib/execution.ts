import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db, events, runs, tasks, sessions, type ExecutionRecord, type RunRow } from "@workspace/db";
import { GetRunResponse, GetRunHistoryResponse } from "@workspace/api-zod";
import { extractTasks } from "./ai-parser";
import { prioritize, scheduleTasks, validateNotes } from "./planner";
import { logger } from "./logger";

export const live = new EventEmitter();
live.setMaxListeners(200);
export const stepNames = ["Request received", "Input validated", "Notes parsed", "Tasks prioritized",
  "Schedule generated", "Tasks saved", "Result returned", "Run completed"];
const now = () => new Date().toISOString();
export const canonicalDates = <T extends object>(row:T):T => Object.fromEntries(Object.entries(row).map(([key,value])=>
  [key, value && ["startedAt","endedAt","planningStart","dueAt","completedAt","createdAt","updatedAt","deletedAt","scheduledStart","scheduledEnd"].includes(key)
    ? new Date(value as string).toISOString():value])) as T;
export const publicRun = (run: RunRow) => ({
  ...run, startedAt: new Date(run.startedAt).toISOString(), planningStart: new Date(run.planningStart).toISOString(),
  endedAt: run.endedAt ? new Date(run.endedAt).toISOString() : null,
  userId: undefined, idempotencyKey: undefined,
});
export async function history(id: string) {
  const rows = await db.select().from(events).where(eq(events.runId, id)).orderBy(asc(events.sequence));
  return GetRunHistoryResponse.parse(rows.map(row => row.payload));
}
export async function detail(run: RunRow) {
  const [taskRows, sessionRows, recorded] = await Promise.all([
    db.select().from(tasks).where(and(eq(tasks.runId, run.id), isNull(tasks.deletedAt))).orderBy(sql`${tasks.priorityScore} desc`),
    db.select({ session: sessions }).from(sessions).innerJoin(tasks, eq(tasks.id, sessions.taskId))
      .where(and(eq(sessions.runId, run.id), isNull(tasks.deletedAt))).orderBy(asc(sessions.sequence)),
    history(run.id),
  ]);
  return GetRunResponse.parse({ run: publicRun(run), tasks: taskRows.map(canonicalDates), sessions: sessionRows.map(row => canonicalDates(row.session)), events: recorded });
}
export async function ownedRun(id: string, userId: string) {
  return (await db.select().from(runs).where(and(eq(runs.id, id), eq(runs.userId, userId))))[0];
}

export async function processRun(run: RunRow, testHooks?: { beforeCommit?: () => void }) {
  if(testHooks && process.env.NODE_ENV !== "test") throw new Error("Test hooks cannot be used outside test mode.");
  const totalStart = performance.now();
  let sequence = (await history(run.id)).at(-1)?.sequence ?? 0;
  let stepId = 1;
  let stageStart = performance.now();
  let stageDate = now();
  let saved = false;
  const buildEvent = (status: ExecutionRecord["status"], description: string, options: Partial<ExecutionRecord> = {}): ExecutionRecord => ({
    runId: run.id, sequence: ++sequence, stepId, stepName: stepNames[stepId - 1],
    status, attempt: 1, timestamp: now(), startedAt: stageDate,
    endedAt: status === "running" || status === "retrying" ? null : now(),
    durationMs: status === "running" || status === "retrying" ? null : Math.max(0, performance.now() - stageStart),
    description, error: null, recoveryAction: null, ...options,
  });
  const emit = async (status: ExecutionRecord["status"], description: string, options?: Partial<ExecutionRecord>) => {
    const payload = buildEvent(status, description, options);
    await db.insert(events).values({ id: randomUUID(), runId: run.id, sequence: payload.sequence, payload });
    live.emit(run.id, "execution", payload);
    return payload;
  };
  const begin = async (id: number, description: string) => {
    stepId = id; stageStart = performance.now(); stageDate = now();
    await emit("running", description);
  };
  try {
    await begin(2, "Checking for usable study notes and planning settings");
    validateNotes(run.originalInput);
    await emit("success", "Input contains actionable study notes and valid planning settings");
    await begin(3, "Extracting individual study tasks");
    let attemptStart = stageStart, attemptDate = stageDate;
    const parsed = await extractTasks(run.originalInput, run.timezone, run.parserMode, async (status, attempt, description, error, recovery) => {
      if (status === "running") { attemptStart = performance.now(); attemptDate = now(); }
      await emit(status, description, { attempt, error: error ?? null, recoveryAction: recovery ?? null,
        startedAt: attemptDate, endedAt: status === "failed" ? now() : null,
        durationMs: status === "failed" ? performance.now() - attemptStart : null });
    });
    await db.update(runs).set({ parserSource: parsed.source, recoveryNeeded: parsed.recovery }).where(eq(runs.id, run.id));
    await emit(parsed.recovery ? "recovered" : "success", `Parsed ${parsed.tasks.length} study tasks. ${parsed.description}`,
      { metadata: { taskCount: parsed.tasks.length, parserSource: parsed.source, simulated: run.parserMode === "simulate-failure" } });
    await begin(4, "Scoring urgency, importance, and estimated effort");
    const ranked = prioritize(parsed.tasks);
    await emit("success", `Prioritized ${ranked.length} tasks by deadline, importance, and effort`,
      { metadata: { priorities: ranked.map(t => ({ title: t.title, priority: t.priorityBand })) } });
    await begin(5, "Fitting focused sessions into your daily study budget");
    const busy = await db.select({ scheduledStart: sessions.scheduledStart, scheduledEnd: sessions.scheduledEnd, durationMinutes: sessions.durationMinutes })
      .from(sessions).innerJoin(tasks, eq(tasks.id, sessions.taskId))
      .where(and(eq(tasks.userId, run.userId), isNull(tasks.deletedAt), isNull(tasks.completedAt), sql`${sessions.scheduledEnd} > now()`));
    const schedule = scheduleTasks(ranked, new Date(run.planningStart).toISOString(), run.timezone, run.dailyStudyMinutes, busy.map(canonicalDates));
    await emit("success", `Generated ${schedule.sessions.length} study sessions for ${ranked.length} tasks`,
      { metadata: { sessionCount: schedule.sessions.length, warnings: schedule.warnings } });
    await begin(6, "Saving tasks and sessions in one database transaction");
    // Only the committed event is broadcast: a rollback can never masquerade as a save.
    const savedEvent = await db.transaction(async tx => {
      await tx.insert(tasks).values(ranked.map(t => ({ ...t, runId: run.id, userId: run.userId })));
      await tx.insert(sessions).values(schedule.sessions.map(s => ({ ...s, runId: run.id })));
      testHooks?.beforeCommit?.();
      await tx.update(runs).set({ taskCount: ranked.length, warnings: schedule.warnings }).where(eq(runs.id, run.id));
      const payload = buildEvent("success", `Saved ${ranked.length} tasks and ${schedule.sessions.length} study sessions`,
        { metadata: { taskCount: ranked.length, sessionCount: schedule.sessions.length } });
      await tx.insert(events).values({id:randomUUID(), runId:run.id, sequence:payload.sequence, payload});
      return payload;
    });
    saved = true;
    live.emit(run.id, "execution", savedEvent);
    await begin(7, "Loading the committed plan for delivery");
    const current = (await db.select().from(runs).where(eq(runs.id, run.id)))[0];
    const result = await detail(current);
    const listeners = live.listenerCount(run.id);
    live.emit(run.id, "result", result);
    await emit("success", listeners ? `Returned the saved plan to ${listeners} live connection${listeners === 1 ? "" : "s"}` :
      "Result prepared; no live browser connected. Saved plan is available to retrieve.",
      { metadata: { liveConnections: listeners, taskCount: ranked.length } });
    await begin(8, "Finalizing the recorded execution run");
    await db.update(runs).set({ status: "completed", error: null }).where(eq(runs.id, run.id));
    await emit("success", `Run completed${parsed.recovery ? " using recovery" : ""}; ${ranked.length} tasks ready to study`);
    await db.update(runs).set({ endedAt: now(), durationMs: performance.now() - totalStart }).where(eq(runs.id, run.id));
    live.emit(run.id, "done", { runId: run.id });
  } catch (error) {
    const cause = error instanceof Error ? error.cause as {code?:string;column?:string;constraint?:string}|undefined : undefined;
    logger.warn({ runId: run.id, stepId, errorType: error instanceof Error ? error.name : "unknown",
      message: error instanceof Error && !("query" in error) ? error.message : undefined,
      databaseCode:cause?.code, column:cause?.column, constraint:cause?.constraint }, "Study run failed");
    const safeError = stepId === 2 || stepId === 3 && error instanceof Error && /No actionable|40 tasks/.test(error.message)
      ? (error as Error).message
      : saved ? "Your plan was saved, but final delivery was interrupted. Reload this run to retrieve it."
      : "The operation could not finish. Your original notes are preserved. Please retry.";
    const recoveryAction = saved ? "Reload the saved run; do not regenerate it unless you want another plan." : "Edit or retry your original notes.";
    try {
      await emit("failed", safeError, {error:safeError, recoveryAction});
      await db.update(runs).set({status:"failed", error:safeError, endedAt:now(), durationMs:performance.now()-totalStart}).where(eq(runs.id,run.id));
    } catch {
      live.emit(run.id, "error-info", {error:safeError, persisted:false,
        instruction:"The error could not be recorded in the database. Keep your notes in the editor and retry when the database recovers."});
    }
    live.emit(run.id, "done", {runId:run.id, error:safeError});
  }
}

// Runs are bounded by API timeouts. A run left running for over two minutes is
// stale rather than silently successful; this also recovers after a restart.
export async function recoverInterruptedRuns() {
  const stale = await db.update(runs).set({ status:"interrupted", endedAt:now(),
    error:"Processing was interrupted. Your original notes are saved; retry to create a new run." })
    .where(and(eq(runs.status,"running"), sql`${runs.startedAt} < now() - interval '2 minutes'`)).returning();
  for (const run of stale) {
    const recorded = await history(run.id);
    const last = recorded.at(-1);
    const payload: ExecutionRecord = {runId:run.id, sequence:(last?.sequence ?? 0)+1,
      stepId:last?.stepId ?? 1, stepName:last?.stepName ?? stepNames[0], status:"failed", attempt:last?.attempt ?? 1,
      timestamp:now(), startedAt:last?.startedAt ?? run.startedAt, endedAt:now(),
      durationMs:Math.max(0,Date.now()-Date.parse(last?.startedAt ?? run.startedAt)),
      description:"Run interrupted; original notes retained", error:run.error,
      recoveryAction:"Restore the notes from this run and build a new plan."};
    await db.insert(events).values({id:randomUUID(),runId:run.id,sequence:payload.sequence,payload}).onConflictDoNothing();
    live.emit(run.id,"execution",payload); live.emit(run.id,"done",{runId:run.id});
  }
}
