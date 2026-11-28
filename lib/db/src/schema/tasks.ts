import { pgTable, text, integer, doublePrecision, timestamp, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { users } from "./users";
import { runs } from "./runs";

export const tasks = pgTable("study_tasks", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  runId: text("run_id").notNull().references(() => runs.id),
  title: text("title").notNull(),
  sourceExcerpt: text("source_excerpt").notNull(),
  subject: text("subject").notNull(),
  dueAt: timestamp("due_at", { withTimezone: true, mode: "string" }),
  importance: integer("importance").notNull(),
  estimatedMinutes: integer("estimated_minutes").notNull(),
  priorityScore: doublePrecision("priority_score").notNull(),
  priorityBand: text("priority_band", { enum: ["urgent", "high", "medium", "low"] }).notNull(),
  priorityReason: text("priority_reason").notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true, mode: "string" }),
  deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "string" }),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
}, (t) => [index("study_tasks_owner_run").on(t.userId, t.runId)]);
export const insertTaskSchema = createInsertSchema(tasks);
export type TaskRow = typeof tasks.$inferSelect;
