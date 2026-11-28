import type { ExecutionEvent, StudyTaskPriorityBand } from '@workspace/api-client-react';

export const STEPS = [
  { id: 1, name: 'Request received', hint: 'The server accepts your notes and planning settings.' },
  { id: 2, name: 'Input validated', hint: 'Length, timezone, start time and daily budget are checked.' },
  { id: 3, name: 'Notes parsed', hint: 'Free text becomes discrete tasks with subjects and due dates.' },
  { id: 4, name: 'Tasks prioritized', hint: 'Deadline pressure, importance and effort produce a score.' },
  { id: 5, name: 'Schedule generated', hint: 'Tasks are packed into sessions within your daily budget.' },
  { id: 6, name: 'Tasks saved', hint: 'Tasks and sessions are written to your workspace.' },
  { id: 7, name: 'Result returned', hint: 'The finished plan is sent back to this page.' },
  { id: 8, name: 'Run completed', hint: 'The run is closed with its total measured duration.' },
] as const;

export const EXAMPLE_NOTES = `BIO 210 — lab report on enzyme kinetics due Thursday 11:59pm, worth 15%
calc: problem set 7 (sections 4.3-4.5) due Friday morning
read ch. 9-10 of Sapiens for HIST seminar before Monday discussion
midterm for Organic Chem next Wednesday!! need to redo practice exams 2 and 3
email Prof. Okafor about the extension on the econ essay
econ essay draft (2000 words) — originally due Tuesday
review flashcards for Spanish vocab quiz, small, Thursday`;

export function eventsMerge(a: ExecutionEvent[], b: ExecutionEvent[]): ExecutionEvent[] {
  const map = new Map<number, ExecutionEvent>();
  for (const e of a) map.set(e.sequence, e);
  for (const e of b) map.set(e.sequence, e);
  return [...map.values()].sort((x, y) => x.sequence - y.sequence);
}

export type NodeState = 'pending' | 'running' | 'success' | 'failed' | 'retrying' | 'recovered';

export function deriveNodes(events: ExecutionEvent[]) {
  return STEPS.map((s) => {
    const own = events.filter((e) => e.stepId === s.id);
    const last = own[own.length - 1];
    const state: NodeState = last ? last.status : 'pending';
    const measured = [...own].reverse().find((e) => e.durationMs != null)?.durationMs ?? null;
    const hadTrouble = own.some((e) => e.status === 'failed' || e.status === 'retrying');
    return { ...s, events: own, state, durationMs: measured, hadTrouble, attempts: Math.max(0, ...own.map((e) => e.attempt)) };
  });
}

export function fmtMinutes(m: number) {
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

export function fmtMs(ms: number | null | undefined) {
  if (ms == null) return '—';
  if (ms < 1) return '<1ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

export function fmtDateTime(iso: string, tz?: string, opts?: Intl.DateTimeFormatOptions) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
      timeZone: tz, ...opts,
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString();
  }
}

export function relTime(iso: string) {
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  return `${Math.floor(d / 86400)}d ago`;
}

export function errMsg(e: unknown) {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  return 'Something went wrong.';
}

export const BAND: Record<StudyTaskPriorityBand, { label: string; color: string }> = {
  urgent: { label: 'Urgent', color: 'hsl(var(--p-urgent))' },
  high: { label: 'High', color: 'hsl(var(--p-high))' },
  medium: { label: 'Medium', color: 'hsl(var(--p-medium))' },
  low: { label: 'Low', color: 'hsl(var(--p-low))' },
};

export function localTz() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export function allTimezones(current: string): string[] {
  const fn = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
  const list = fn ? fn('timeZone') : [];
  return list.includes(current) ? list : [current, ...list];
}

/** Convert a wall-clock date + time in a given IANA timezone to a UTC ISO string. */
export function zonedToIso(date: string, time: string, tz: string): string {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = (time || '00:00').split(':').map(Number);
  if (!y || !mo || !d) return new Date().toISOString();
  const guess = Date.UTC(y, mo - 1, d, h || 0, mi || 0);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(guess));
    const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'), g('second'));
    return new Date(guess - (asUtc - guess)).toISOString();
  } catch {
    return new Date(guess).toISOString();
  }
}
