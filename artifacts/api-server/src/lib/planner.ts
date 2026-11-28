import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";

export interface ParsedTask {
  title: string;
  sourceExcerpt: string;
  subject: string;
  dueAt: string | null;
  importance: number;
  estimatedMinutes: number;
}
export interface RankedTask extends ParsedTask {
  id: string;
  priorityScore: number;
  priorityBand: "urgent" | "high" | "medium" | "low";
  priorityReason: string;
}
const actions = /\b(revise|review|study|learn|read|finish|complete|submit|practice|practise|prepare|write|solve|watch|work on|research|memorize|build|implement|do|take|redo|email)\b/i;
const subjects: [RegExp, string][] = [
  [/python|programming|coding|javascript/i, "Programming"],
  [/cnn|regression|machine learning|\bml\b|neural|deep learning/i, "Machine learning"],
  [/azure|cloud|aws/i, "Cloud computing"],
  [/interview|resume|résumé/i, "Career prep"],
  [/calculus|algebra|math|statistics/i, "Mathematics"],
  [/biology|chemistry|physics/i, "Science"],
];

export function validateNotes(input: string): void {
  if (!input.trim()) throw new Error("Your notes are empty. Add at least one study task, such as ‘Review algebra tomorrow’.");
  if (input.trim().length < 8 || !/[a-z]{3}/i.test(input) ||
      !actions.test(input) && !/\b(exam|midterm|report|problem set|assignment|interview|homework|project|essay|quiz|chapter|test)\b/i.test(input)) {
    throw new Error("I couldn’t identify a study task. Include an action and topic, for example ‘Practice Python tomorrow’.");
  }
}

export function deadline(text: string, now: DateTime): string | null {
  const explicit = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (explicit) {
    const date = DateTime.fromISO(explicit[1], { zone: now.zoneName! });
    return date.isValid ? date.endOf("day").toUTC().toISO() : null;
  }
  if (/\btoday|tonight\b/i.test(text)) return now.endOf("day").toUTC().toISO();
  if (/\btomorrow\b/i.test(text)) return now.plus({ days: 1 }).endOf("day").toUTC().toISO();
  const inDays = text.match(/\bin (\d+) days?\b/i);
  if (inDays) return now.plus({ days: Math.min(365, Number(inDays[1])) }).endOf("day").toUTC().toISO();
  const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
  const day = weekdays.findIndex(d => new RegExp(`\\b${d}\\b`, "i").test(text));
  if (day >= 0) {
    let difference = (day + 1 - now.weekday + 7) % 7;
    if (/\bnext\b/i.test(text) && difference === 0) difference = 7;
    return now.plus({ days: difference }).endOf("day").toUTC().toISO();
  }
  if (/\bnext week\b/i.test(text)) return now.plus({ weeks: 1 }).endOf("day").toUTC().toISO();
  return null;
}

export function parseLocal(input: string, timezone: string, now = DateTime.now()): ParsedTask[] {
  validateNotes(input);
  const localNow = now.setZone(timezone);
  const chunks = input.replace(/\r/g, "").replace(/\bch\.\s*/gi, "chapter ")
    .split(/[;\n]+|(?<!\d)[.!?]+(?:\s+|$)/).map(s => s.trim()).filter(Boolean);
  const examContext = chunks.find(s => /\bexam|quiz|test\b/i.test(s));
  const contextSubject = subjects.find(([re]) => re.test(examContext ?? ""))?.[1];
  const contextDue = examContext ? deadline(examContext, localNow) : null;
  const output: ParsedTask[] = [];
  for (const chunk of chunks) {
    const pieces = chunk.split(/,|\band\b|\bthen\b/i).map(p => p.trim()).filter(Boolean);
    let lastVerb = "";
    let chunkSubject = subjects.find(([re]) => re.test(chunk))?.[1] ?? "General study";
    for (let piece of pieces) {
      const original = piece;
      piece = piece.replace(/^[-*•\d.)\s]+/, "").replace(/^(?:and\s+)?(?:i\s+)?(?:have to|need to|must|want to|should|also need to|also)\s+/i, "");
      piece = piece.replace(/^i (?:have|have an?|have to)\s+/i, "");
      const action = piece.match(actions);
      if (action) lastVerb = action[0];
      else if (lastVerb && !/\bexam|assignment|interview|homework|project|essay|quiz|test\b/i.test(piece)) piece = `${lastVerb} ${piece}`;
      if (!actions.test(piece) && /\bexam|midterm|quiz|test\b/i.test(piece)) piece = `Prepare for ${piece}`;
      if (!actions.test(piece) && /\bassignment|project|essay|homework|report|problem set\b/i.test(piece)) piece = `Complete ${piece}`;
      if (!actions.test(piece) && /\binterview\b/i.test(piece)) piece = `Prepare for ${piece}`;
      if (!actions.test(piece) || piece.length < 6) continue;
      const subject = subjects.find(([re]) => re.test(piece))?.[1] ?? (lastVerb ? chunkSubject : "General study");
      chunkSubject = subject;
      const dueAt = deadline(original, localNow) ?? (contextSubject === subject ? contextDue : null);
      const duration = piece.match(/\b(\d+)\s*(hours?|hrs?|minutes?|mins?)\b/i);
      const estimatedMinutes = duration ? Math.max(15, Math.min(480, Number(duration[1]) * (/^h/i.test(duration[2]) ? 60 : 1)))
        : /\bassignment|project|essay|implement|build\b/i.test(piece) ? 90
        : /\bexam|interview\b/i.test(piece) ? 60 : /\bread|watch\b/i.test(piece) ? 30 : 45;
      const title = piece.charAt(0).toUpperCase() + piece.slice(1);
      if (output.some(t => t.title.toLowerCase() === title.toLowerCase())) continue;
      output.push({ title: title.slice(0, 240), sourceExcerpt: chunk, subject, dueAt,
        importance: /\burgent|important|critical|exam|interview|must\b/i.test(chunk) ? 3 : /\boptional|if time|someday\b/i.test(chunk) ? 1 : 2,
        estimatedMinutes });
    }
  }
  if (!output.length) throw new Error("No actionable tasks found. Try adding a verb and subject, such as ‘Read biology chapter 3’.");
  if (output.length > 40) throw new Error("Please plan at most 40 tasks at a time. Your original notes are saved.");
  return output;
}

export function prioritize(parsed: ParsedTask[], now = Date.now()): RankedTask[] {
  return parsed.map(task => {
    const hours = task.dueAt ? (Date.parse(task.dueAt) - now) / 3600000 : Infinity;
    const urgency = hours <= 24 ? 60 : hours <= 72 ? 42 : hours <= 168 ? 26 : hours < Infinity ? 10 : 0;
    const priorityScore = urgency + task.importance * 10 + Math.min(10, task.estimatedMinutes / 15);
    const priorityBand = hours <= 24 ? "urgent" : priorityScore >= 55 ? "high" : priorityScore >= 25 ? "medium" : "low";
    return { ...task, id: randomUUID(), priorityScore, priorityBand,
      priorityReason: `${hours < 0 ? "Deadline has passed" : hours <= 24 ? "Due within 24 hours" : hours <= 72 ? "Due within 3 days" : hours <= 168 ? "Due this week" : task.dueAt ? "Upcoming deadline" : "No deadline stated"} · ${task.importance === 3 ? "high" : task.importance === 1 ? "optional" : "standard"} importance · estimated ${task.estimatedMinutes} min` } as RankedTask;
  }).sort((a, b) => b.priorityScore - a.priorityScore || a.title.localeCompare(b.title));
}

interface BusySession { scheduledStart: string; scheduledEnd: string; durationMinutes: number }
export function scheduleTasks(ranked: RankedTask[], startISO: string, zone: string, dailyMinutes: number, busy: BusySession[] = []) {
  let day = DateTime.fromISO(startISO, { zone }).setZone(zone);
  if (day.toMillis() < Date.now()) day = DateTime.now().setZone(zone).plus({ minutes: 5 }).startOf("minute");
  const startHour = day.hour;
  const startMinute = day.minute;
  let cursor = day;
  let used = 0;
  let sequence = 0;
  const sessions: {id:string;taskId:string;title:string;scheduledStart:string;scheduledEnd:string;durationMinutes:number;sequence:number;breakAfterMinutes:number}[] = [];
  const warnings: string[] = ["Durations are estimates. Relative deadlines use your timezone; study days begin at your chosen start time."];
  for (const task of ranked) {
    let remaining = task.estimatedMinutes;
    while (remaining > 0) {
      // Budget counts focus minutes; breaks are additional elapsed time.
      const dateKey = cursor.toISODate();
      const existingMinutes = busy.filter(s => DateTime.fromISO(s.scheduledStart).setZone(zone).toISODate() === dateKey)
        .reduce((sum, s) => sum + s.durationMinutes, 0);
      if (used + existingMinutes >= dailyMinutes || cursor.toISODate() !== day.toISODate()) {
        day = day.plus({ days: 1 }).startOf("day").set({ hour: startHour, minute: startMinute });
        cursor = day; used = 0; continue;
      }
      const duration = Math.min(50, remaining, dailyMinutes - used - existingMinutes);
      const end = cursor.plus({ minutes: duration });
      const overlap = busy.find(s => Date.parse(s.scheduledStart) < end.toMillis() && Date.parse(s.scheduledEnd) > cursor.toMillis());
      if (overlap) { cursor = DateTime.fromISO(overlap.scheduledEnd).setZone(zone).plus({ minutes: 10 }); continue; }
      sessions.push({id:randomUUID(), taskId:task.id, title:task.title, scheduledStart:cursor.toUTC().toISO()!,
        scheduledEnd:end.toUTC().toISO()!, durationMinutes:duration, sequence:++sequence, breakAfterMinutes:10});
      remaining -= duration; used += duration; cursor = end.plus({ minutes: 10 });
      if (!remaining && task.dueAt && end.toMillis() > Date.parse(task.dueAt)) warnings.push(`“${task.title}” extends past its deadline. Increase your daily time or reduce the scope.`);
    }
  }
  return { sessions, warnings };
}
