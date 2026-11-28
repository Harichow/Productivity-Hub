import { pgTable, text, integer, timestamp, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { runs } from "./runs";
import { tasks } from "./tasks";

export const sessions = pgTable("study_sessions", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull().references(() => runs.id),
  taskId: text("task_id").notNull().references(() => tasks.id),
  title: text("title").notNull(),
  scheduledStart: timestamp("scheduled_start", { withTimezone: true, mode: "string" }).notNull(),
  scheduledEnd: timestamp("scheduled_end", { withTimezone: true, mode: "string" }).notNull(),
  durationMinutes: integer("duration_minutes").notNull(),
  sequence: integer("sequence").notNull(),
  breakAfterMinutes: integer("break_after_minutes").notNull(),
}, (t) => [index("study_sessions_run").on(t.runId)]);
export const insertSessionSchema = createInsertSchema(sessions);
export type SessionRow = typeof sessions.$inferSelect;
