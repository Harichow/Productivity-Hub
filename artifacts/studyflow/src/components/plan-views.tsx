import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useUpdateTask,
  useDeleteTask,
  getListTasksQueryKey,
  getGetSummaryQueryKey,
  getGetRunQueryKey,
  type StudyTask,
  type StudySession,
} from '@workspace/api-client-react';
import { Check, Trash2, Clock, Coffee } from 'lucide-react';
import { BAND, errMsg, fmtDateTime, fmtMinutes } from '@/lib/studyflow';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

const ORDER = ['urgent', 'high', 'medium', 'low'] as const;

export function TaskList({ tasks, tz }: { tasks: StudyTask[]; tz: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const update = useUpdateTask();
  const del = useDeleteTask();
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = (runId: string) => {
    qc.invalidateQueries({ queryKey: getListTasksQueryKey() });
    qc.invalidateQueries({ queryKey: getGetSummaryQueryKey() });
    qc.invalidateQueries({ queryKey: getGetRunQueryKey(runId) });
  };

  const toggle = async (t: StudyTask) => {
    setBusy(t.id);
    try {
      await update.mutateAsync({ id: t.id, data: { completed: !t.completedAt } });
      refresh(t.runId);
    } catch (e) {
      toast({ title: 'Could not update task', description: errMsg(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };
  const remove = async (t: StudyTask) => {
    setBusy(t.id);
    try {
      await del.mutateAsync({ id: t.id });
      setConfirm(null);
      refresh(t.runId);
    } catch (e) {
      toast({ title: 'Could not delete task', description: errMsg(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  if (!tasks.length)
    return (
      <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
        No tasks in this plan. The parser found nothing actionable, or every task was deleted.
      </div>
    );

  return (
    <div className="space-y-5">
      {ORDER.map((band) => {
        const list = tasks.filter((t) => t.priorityBand === band);
        if (!list.length) return null;
        return (
          <section key={band}>
            <h4 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em]" style={{ color: BAND[band].color }}>
              <span className="h-2 w-2 rounded-full" style={{ background: BAND[band].color }} />
              {BAND[band].label} <span className="text-muted-foreground font-mono">{list.length}</span>
            </h4>
            <ul className="space-y-2">
              {list.map((t) => {
                const done = !!t.completedAt;
                return (
                  <li
                    key={t.id}
                    data-testid={`card-task-${t.id}`}
                    className={cn('group rounded-xl border bg-card p-3 sm:p-4 transition-all sf-rise border-l-4', done && 'opacity-60')}
                    style={{ borderLeftColor: BAND[band].color }}
                  >
                    <div className="flex items-start gap-3">
                      <button
                        role="checkbox"
                        aria-checked={done}
                        data-testid={`button-complete-${t.id}`}
                        aria-label={done ? 'Mark incomplete' : 'Mark complete'}
                        disabled={busy === t.id}
                        onClick={() => toggle(t)}
                        className={cn(
                          'mt-0.5 h-6 w-6 shrink-0 rounded-full border-2 flex items-center justify-center transition-all active:scale-90',
                          done ? 'bg-[hsl(var(--ok))] border-[hsl(var(--ok))] text-primary-foreground' : 'border-input hover:border-primary',
                        )}
                      >
                        {done && <Check className="h-3.5 w-3.5 sf-pop" />}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className={cn('font-semibold leading-snug break-words', done && 'line-through')}>{t.title}</div>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="font-medium text-foreground/80">{t.subject}</span>
                          <span className="inline-flex items-center gap-1 font-mono"><Clock className="h-3 w-3" />{fmtMinutes(t.estimatedMinutes)}</span>
                          {t.dueAt && <span>due {fmtDateTime(t.dueAt, tz)}</span>}
                          <span className="font-mono">score {t.priorityScore.toFixed(1)}</span>
                        </div>
                        <p className="mt-2 text-sm text-muted-foreground break-words" data-testid={`text-reason-${t.id}`}>{t.priorityReason}</p>
                      </div>
                      {confirm === t.id ? (
                        <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
                          <button data-testid={`button-confirm-delete-${t.id}`} onClick={() => remove(t)} disabled={busy === t.id} className="rounded-md bg-destructive px-2 py-1 text-xs font-semibold text-destructive-foreground">Delete</button>
                          <button onClick={() => setConfirm(null)} className="rounded-md border px-2 py-1 text-xs">Keep</button>
                        </div>
                      ) : (
                        <button data-testid={`button-delete-${t.id}`} aria-label="Delete task" onClick={() => setConfirm(t.id)} className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function Schedule({ sessions, tz, tasks }: { sessions: StudySession[]; tz: string; tasks: StudyTask[] }) {
  if (!sessions.length)
    return <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No sessions scheduled.</div>;
  const dayKey = (iso: string) => fmtDateTime(iso, tz, { hour: undefined, minute: undefined, weekday: 'long', month: 'short', day: 'numeric' });
  const groups = new Map<string, StudySession[]>();
  [...sessions].sort((a, b) => a.sequence - b.sequence).forEach((s) => {
    const k = dayKey(s.scheduledStart);
    groups.set(k, [...(groups.get(k) ?? []), s]);
  });
  const bandOf = (id: string) => tasks.find((t) => t.id === id)?.priorityBand;
  const time = (iso: string) => fmtDateTime(iso, tz, { weekday: undefined, month: undefined, day: undefined });
  return (
    <div className="space-y-5">
      {[...groups.entries()].map(([day, list]) => (
        <section key={day}>
          <h4 className="font-display text-lg mb-2">{day} <span className="font-mono text-xs text-muted-foreground">{fmtMinutes(list.reduce((a, s) => a + s.durationMinutes, 0))}</span></h4>
          <ol className="relative border-l-2 border-dashed border-border ml-2 space-y-2">
            {list.map((s) => {
              const b = bandOf(s.taskId);
              return (
                <li key={s.id} className="relative pl-5" data-testid={`row-session-${s.id}`}>
                  <span className="absolute -left-[7px] top-3 h-3 w-3 rounded-full border-2 border-background" style={{ background: b ? BAND[b].color : 'hsl(var(--primary))' }} />
                  <div className="rounded-lg bg-card border p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-mono text-xs text-muted-foreground">{time(s.scheduledStart)} – {time(s.scheduledEnd)}</span>
                      <span className="font-mono text-xs">{fmtMinutes(s.durationMinutes)}</span>
                    </div>
                    <div className="font-medium break-words">{s.title}</div>
                  </div>
                  {s.breakAfterMinutes > 0 && (
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><Coffee className="h-3 w-3" />{s.breakAfterMinutes}m break</div>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
