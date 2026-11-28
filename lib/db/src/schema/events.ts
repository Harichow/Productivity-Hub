import { pgTable, text, integer, jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { runs } from "./runs";

export interface ExecutionRecord {
  runId: string;
  sequence: number;
  stepId: number;
  stepName: string;
  status: "running" | "success" | "failed" | "retrying" | "recovered";
  attempt: number;
  timestamp: string;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  description: string;
  error: string | null;
  recoveryAction: string | null;
  metadata?: Record<string, unknown>;
}
export const events = pgTable("study_events", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull().references(() => runs.id),
  sequence: integer("sequence").notNull(),
  payload: jsonb("payload").$type<ExecutionRecord>().notNull(),
}, (t) => [uniqueIndex("study_events_sequence").on(t.runId, t.sequence)]);
export const insertEventSchema = createInsertSchema(events);
