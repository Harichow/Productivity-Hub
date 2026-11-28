import { pgTable, text, integer, boolean, doublePrecision, timestamp, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { users } from "./users";

export const runs = pgTable("study_runs", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  originalInput: text("original_input").notNull(),
  timezone: text("timezone").notNull(),
  planningStart: timestamp("planning_start", { withTimezone: true, mode: "string" }).notNull(),
  dailyStudyMinutes: integer("daily_study_minutes").notNull(),
  status: text("status", { enum: ["pending", "running", "completed", "failed", "interrupted"] }).notNull().default("pending"),
  parserSource: text("parser_source", { enum: ["local", "ai"] }).notNull().default("local"),
  parserMode: text("parser_mode", { enum: ["local", "ai", "simulate-failure"] }).notNull().default("local"),
  recoveryNeeded: boolean("recovery_needed").notNull().default(false),
  taskCount: integer("task_count").notNull().default(0),
  startedAt: timestamp("started_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  endedAt: timestamp("ended_at", { withTimezone: true, mode: "string" }),
  durationMs: doublePrecision("duration_ms"),
  error: text("error"),
  warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
  idempotencyKey: text("idempotency_key"),
}, (t) => [index("study_runs_owner").on(t.userId, t.startedAt), uniqueIndex("study_runs_request").on(t.userId, t.idempotencyKey)]);
export const insertRunSchema = createInsertSchema(runs);
export type RunRow = typeof runs.$inferSelect;
