import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useGetConfig,
  useListRuns,
  useCreateRun,
  useGetRun,
  useGetRunHistory,
  useListTasks,
  useGetSummary,
  getRunHistory,
  getGetRunQueryKey,
  getGetRunHistoryQueryKey,
  getListTasksQueryKey,
  getListRunsQueryKey,
  getGetSummaryQueryKey,
  type RunInputParserMode,
  type StudyRun,
} from '@workspace/api-client-react';
import { AlertTriangle, BookOpenText, Play, RotateCcw, Square, Sparkles, Wand2, History, RefreshCw, ShieldAlert, Lock } from 'lucide-react';
import { useDraft } from '@/hooks/use-draft';
import { useRunStream, type StreamTarget } from '@/hooks/use-run-stream';
import { useReplay, MIN_GAP_MS, type Speed } from '@/hooks/use-replay';
import { EXAMPLE_NOTES, allTimezones, errMsg, eventsMerge, fmtDateTime, fmtMinutes, fmtMs, relTime, zonedToIso } from '@/lib/studyflow';
import { FlowDiagram, EventLog } from '@/components/flow-diagram';
import { TaskList, Schedule } from '@/components/plan-views';
import { AuthControls } from '@/components/auth-controls';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

const TERMINAL = ['completed', 'failed', 'interrupted'];

function StatusChip({ status }: { status: StudyRun['status'] }) {
  const map: Record<string, string> = {
    completed: 'hsl(var(--ok))', failed: 'hsl(var(--destructive))', interrupted: 'hsl(var(--warn))',
    running: 'hsl(var(--primary))', pending: 'hsl(var(--muted-foreground))',
  };
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ color: map[status], background: `color-mix(in srgb, ${map[status]} 12%, transparent)` }}>
      {status === 'running' && <span className="h-1.5 w-1.5 rounded-full bg-current sf-pulse" />}{status}
    </span>
  );
}

function Panel({ title, kicker, children, right, className }: { title: string; kicker?: string; children: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <section id={title === 'How it works' ? 'execution' : undefined} className={cn('rounded-2xl border bg-card/80 backdrop-blur-sm p-4 sm:p-6 shadow-sm min-w-0 scroll-mt-28', className)}>
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          {kicker && <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-accent">{kicker}</div>}
          <h2 className="font-display text-2xl sm:text-[28px] leading-tight">{title}</h2>
        </div>
        {right}
      </header>
      {children}
    </section>
  );
}

export default function Planner() {
  const qc = useQueryClient();
  const [draft, setDraft] = useDraft();
  const [mode, setMode] = useState<RunInputParserMode>('local');
  const [planId, setPlanId] = useState<string | null>(null);
  const [diagramId, setDiagramId] = useState<string | null>(null);
  const [target, setTarget] = useState<StreamTarget | null>(null);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const config = useGetConfig();
  const summary = useGetSummary({ query: { refetchInterval: 30000 } });
  const runs = useListRuns(undefined, { query: { refetchInterval: 15000 } });
  const create = useCreateRun();
  const replay = useReplay();

  const plan = useGetRun(planId ?? '', { query: { enabled: !!planId, queryKey: getGetRunQueryKey(planId ?? ''), refetchInterval: 15000 } });
  const tasks = useListTasks(planId ? { runId: planId } : undefined, {
    query: { enabled: !!planId, queryKey: getListTasksQueryKey(planId ? { runId: planId } : undefined), refetchInterval: 15000 },
  });
  const history = useGetRunHistory(diagramId ?? '', { query: { enabled: !!diagramId, queryKey: getGetRunHistoryQueryKey(diagramId ?? '') } });

  const onDone = useCallback((id: string) => {
    qc.invalidateQueries({ queryKey: getGetRunQueryKey(id) });
    qc.invalidateQueries({ queryKey: getGetRunHistoryQueryKey(id) });
    qc.invalidateQueries({ queryKey: getListTasksQueryKey() });
    qc.invalidateQueries({ queryKey: getGetSummaryQueryKey() });
    qc.invalidateQueries({ queryKey: getListRunsQueryKey() });
  }, [qc]);
  const stream = useRunStream(target, onDone);

  const tzList = useMemo(() => allTimezones(draft.timezone), [draft.timezone]);
  const cfg = config.data;
  const live = !!target && target.id === diagramId && stream.conn !== 'closed';

  const diagramEvents = replay.active
    ? replay.visible
    : target && target.id === diagramId
      ? eventsMerge(history.data ?? [], stream.events)
      : history.data ?? [];

  const runList = runs.data ?? [];
  const diagramRun = runList.find((r) => r.id === diagramId) ?? (plan.data?.run.id === diagramId ? plan.data?.run : undefined);
  const lastRun = runList[0];
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !runs.data) return;
    restored.current = true;
    const latest = runs.data[0];
    const saved = runs.data.find(r => r.taskCount > 0);
    if (!planId && saved) setPlanId(saved.id);
    if (!diagramId && latest) {
      setDiagramId(latest.id);
      if (latest.status === 'pending' || latest.status === 'running') {
        setTarget({ id: latest.id, start: latest.status === 'pending' });
      }
    }
  }, [runs.data, planId, diagramId]);

  const build = async () => {
    setTouched(true);
    setSubmitErr(null);
    replay.stop();
    try {
      const run = await create.mutateAsync({
        data: {
          originalInput: draft.text,
          timezone: draft.timezone,
          planningStart: zonedToIso(draft.date, draft.time, draft.timezone),
          dailyStudyMinutes: Number(draft.minutes),
          idempotencyKey: crypto.randomUUID(),
          parserMode: mode,
        },
      });
      setPlanId(run.id);
      setDiagramId(run.id);
      setTarget({ id: run.id, start: true });
      qc.invalidateQueries({ queryKey: getListRunsQueryKey() });
    } catch (e) {
      setSubmitErr(errMsg(e));
    }
  };

  const selectRun = (r: StudyRun) => {
    replay.stop();
    setDiagramId(r.id);
    if (r.status === 'pending') setTarget({ id: r.id, start: true });
    else if (r.status === 'running') setTarget({ id: r.id, start: false });
  };

  const replayRun = async (id: string) => {
    setDiagramId(id);
    try {
      const evs = await qc.fetchQuery({
        queryKey: getGetRunHistoryQueryKey(id),
        queryFn: () => getRunHistory(id),
      });
      replay.play(id, evs);
    } catch (e) {
      setSubmitErr(`Could not load stored history for replay: ${errMsg(e)}`);
    }
  };

  const building = create.isPending || (live && !!target?.start && !stream.result && stream.conn !== 'error');
  const run = plan.data?.run;
  const tooLong = draft.text.length > 12000;

  return (
    <div className="min-h-[100dvh] overflow-x-hidden">
      {/* Top bar */}
      <header className="sticky top-0 z-20 border-b bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="" className="h-8 w-8" />
            <span className="font-display text-xl font-semibold">StudyFlow</span>
            <a href="#execution" className="ml-2 text-xs text-primary underline underline-offset-4">Execution</a>
          </div>
          {cfg?.authAvailable !== false && <AuthControls />}
        </div>
        {cfg && (
          <div
            data-testid="status-workspace"
            className={cn('px-4 py-1.5 text-center text-xs font-medium', cfg.workspaceMode === 'demo' ? 'bg-[hsl(var(--warn)/0.16)] text-foreground' : 'bg-[hsl(var(--ok)/0.12)] text-foreground')}
          >
            {cfg.workspaceMode === 'demo' ? (
              <span className="inline-flex items-center gap-1.5"><ShieldAlert className="h-3.5 w-3.5 shrink-0" />Shared demo workspace — do not enter personal information. Sign in for a private workspace.</span>
            ) : (
              <span className="inline-flex items-center gap-1.5"><Lock className="h-3.5 w-3.5" />Private workspace — only you can see these notes, tasks and runs.</span>
            )}
          </div>
        )}
      </header>

      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-8 sm:py-12 space-y-8">
        {/* Hero */}
        <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr] items-end sf-rise">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.22em] text-accent">Scattered notes in · realistic plan out</p>
            <h1 className="font-display text-4xl sm:text-6xl leading-[1.02] mt-3">
              Your week, <em className="text-primary">sorted</em> by what<br className="hidden sm:block" /> actually matters first.
            </h1>
          </div>
          <dl className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2" data-testid="summary">
            {summary.isLoading
              ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-xl" />)
              : summary.isError
                ? <p className="col-span-full text-sm text-destructive">Summary unavailable. <button className="underline" onClick={() => summary.refetch()}>Retry</button></p>
                : ([
                    ['Open tasks', (summary.data!.totalTasks - summary.data!.completedTasks).toString()],
                    ['Urgent', summary.data!.urgentTasks.toString()],
                    ['Planned', fmtMinutes(summary.data!.studyMinutes)],
                    ['Runs', summary.data!.totalRuns.toString()],
                  ] as const).map(([k, v]) => (
                    <div key={k} className="rounded-xl border bg-card px-3 py-2.5">
                      <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">{k}</dt>
                      <dd className="font-display text-2xl" data-testid={`text-summary-${k.toLowerCase().replace(' ', '-')}`}>{v}</dd>
                    </div>
                  ))}
          </dl>
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
          {/* Notes editor */}
          <Panel
            kicker="01 · Notes"
            title="Messy Notes"
            right={
              <button data-testid="button-example" onClick={() => setDraft({ text: EXAMPLE_NOTES })} className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm hover:bg-secondary transition-colors">
                <BookOpenText className="h-4 w-4" /> Use example
              </button>
            }
          >
            <div className="rounded-xl border bg-[hsl(44_60%_99%)] focus-within:ring-2 focus-within:ring-ring/40 transition-shadow">
              <textarea
                aria-label="Messy Notes"
                data-testid="input-notes"
                value={draft.text}
                onChange={(e) => setDraft({ text: e.target.value })}
                placeholder={'One thing per line works best.\nchem midterm next wed, redo practice exams\nessay draft due tuesday 2000 words...'}
                className="ruled block w-full min-h-[280px] resize-y bg-transparent px-4 pt-1 text-[15px] outline-none placeholder:text-muted-foreground/70"
              />
              <div className="flex justify-between border-t px-4 py-2 font-mono text-[11px] text-muted-foreground">
                <span>Draft saved on this device</span>
                <span className={cn(tooLong && 'text-destructive font-semibold')}>{draft.text.length.toLocaleString()} / 12,000</span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="text-xs font-medium col-span-1">Start date
                <input data-testid="input-date" type="date" value={draft.date} onChange={(e) => setDraft({ date: e.target.value })} className="mt-1 w-full rounded-lg border bg-card px-2.5 py-2 text-sm" />
              </label>
              <label className="text-xs font-medium col-span-1">Start time
                <input data-testid="input-time" type="time" value={draft.time} onChange={(e) => setDraft({ time: e.target.value })} className="mt-1 w-full rounded-lg border bg-card px-2.5 py-2 text-sm" />
              </label>
              <label className="text-xs font-medium col-span-2">Timezone
                <select data-testid="select-timezone" value={draft.timezone} onChange={(e) => setDraft({ timezone: e.target.value })} className="mt-1 w-full rounded-lg border bg-card px-2.5 py-2 text-sm">
                  {tzList.map((z) => <option key={z} value={z}>{z}</option>)}
                </select>
              </label>
              <label className="text-xs font-medium col-span-2 sm:col-span-4">
                <span className="flex justify-between">Daily study budget <span className="font-mono text-primary" data-testid="text-budget">{fmtMinutes(draft.minutes)}</span></span>
                <input data-testid="input-budget" type="range" min={30} max={480} step={15} value={draft.minutes} onChange={(e) => setDraft({ minutes: Number(e.target.value) })} className="mt-2 w-full accent-[hsl(var(--primary))]" />
              </label>
            </div>

            <fieldset className="mt-4">
              <legend className="text-xs font-medium mb-1.5">Parser</legend>
              <div className="flex flex-wrap gap-2" role="radiogroup">
                {([
                  ['local', 'Local rules', true, 'Deterministic, runs on the server'],
                  ['ai', 'AI-assisted', !!cfg?.aiAvailable, cfg?.aiAvailable ? 'Falls back to local on failure' : 'Not configured on this server'],
                  ...(cfg?.simulationEnabled ? [['simulate-failure', 'Simulate failure', true, 'Test adapter errors twice, then local fallback. Not a genuine AI call.'] as const] : []),
                ] as const).map(([v, l, ok, hint]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={mode === v}
                    disabled={!ok}
                    title={hint}
                    data-testid={`radio-parser-${v}`}
                    onClick={() => setMode(v)}
                    className={cn('rounded-full border px-3 py-1.5 text-sm transition-all disabled:opacity-40', mode === v ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-secondary')}
                  >
                    {v === 'ai' && <Sparkles className="inline h-3.5 w-3.5 mr-1" />}{l}
                  </button>
                ))}
              </div>
              {mode === 'simulate-failure' && <p className="mt-2 text-xs text-[hsl(var(--warn))]">Simulation: injects two real test-adapter errors, then recovers with the local parser. This is not a genuine AI call.</p>}
              {mode === 'ai' && <p className="mt-2 text-xs text-muted-foreground">Your notes are sent to an AI model for parsing. If it fails, the local parser takes over and the diagram shows it.</p>}
            </fieldset>

            {(submitErr || stream.errorInfo) && (
              <div className="mt-4 flex gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert" data-testid="status-error">
                <AlertTriangle className="h-4 w-4 shrink-0 text-destructive mt-0.5" />
                <div className="min-w-0 break-words">
                  <strong className="text-destructive">{submitErr ? 'The server rejected this request.' : 'The run reported a problem.'}</strong>
                  <p className="text-muted-foreground">{submitErr ?? stream.errorInfo} Your notes are untouched — adjust and build again.</p>
                </div>
              </div>
            )}

            <button
              data-testid="button-build"
              onClick={build}
              disabled={building}
              className="mt-5 group relative w-full overflow-hidden rounded-xl bg-primary px-5 py-3.5 text-base font-semibold text-primary-foreground shadow-md transition-transform active:scale-[0.99] disabled:opacity-80"
            >
              <span className="relative z-10 inline-flex items-center gap-2">
                {building ? <><RefreshCw className="h-4 w-4 animate-spin" />Building your plan…</> : <><Wand2 className="h-4 w-4" />Build My Study Plan</>}
              </span>
              <span className="absolute inset-y-0 left-0 w-1/3 -translate-x-full bg-accent/40 transition-transform duration-500 group-hover:translate-x-[300%]" />
            </button>
            {touched && !draft.text.trim() && !submitErr && <p className="mt-2 text-xs text-muted-foreground">Blank notes are still sent so you can see exactly how the server handles them.</p>}
          </Panel>

          {/* How it works */}
          <Panel
            kicker={replay.active ? '02 · Recorded replay' : live ? '02 · Live on the server' : '02 · Execution trace'}
            title="How it works"
            right={
              <div className="flex items-center gap-2 text-xs font-mono text-muted-foreground" data-testid="status-connection">
                {live && <><span className="h-2 w-2 rounded-full bg-[hsl(var(--ok))] sf-pulse" />{stream.conn}</>}
                {diagramRun && !live && <StatusChip status={diagramRun.status} />}
              </div>
            }
          >
            <div className="mb-4 rounded-xl border bg-secondary/60 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  data-testid="button-replay-last"
                  disabled={!lastRun}
                  onClick={() => lastRun && replayRun(lastRun.id)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground shadow-sm transition active:scale-95 disabled:opacity-40"
                >
                  <Play className="h-4 w-4 fill-current" /> Replay last run
                </button>
                <div className="inline-flex rounded-full border bg-card p-0.5" role="group" aria-label="Replay speed">
                  {([0.5, 1, 2] as Speed[]).map((s) => (
                    <button key={s} data-testid={`button-speed-${s}`} onClick={() => replay.setSpeed(s)} className={cn('rounded-full px-2.5 py-1 font-mono text-xs transition', replay.speed === s ? 'bg-foreground text-background' : 'hover:bg-secondary')}>{s}x</button>
                  ))}
                </div>
                <button data-testid="button-replay-stop" disabled={!replay.active} onClick={replay.stop} className="rounded-full border bg-card p-2 disabled:opacity-40" aria-label="Stop replay"><Square className="h-3.5 w-3.5" /></button>
                <button data-testid="button-replay-restart" disabled={!replay.active} onClick={replay.restart} className="rounded-full border bg-card p-2 disabled:opacity-40" aria-label="Restart replay"><RotateCcw className="h-3.5 w-3.5" /></button>
                {replay.active && <span className="font-mono text-xs text-muted-foreground" data-testid="text-replay-progress">{replay.shown}/{replay.total}</span>}
              </div>
              {replay.active && (
                <>
                  <div className="mt-2 h-1 overflow-hidden rounded-full bg-border"><div className="h-full bg-accent transition-all duration-300" style={{ width: `${(replay.shown / Math.max(1, replay.total)) * 100}%` }} /></div>
                  <p className="mt-2 text-[11px] text-muted-foreground">Replay reads stored events only — no planning runs, tasks are untouched. Gaps follow recorded timestamps with a {MIN_GAP_MS}ms minimum at 1x, scaled by playback speed; durations shown are the original measurements.</p>
                </>
              )}
            </div>

            {!diagramId ? (
              <div className="rounded-xl border border-dashed p-6 text-center">
                <FlowDiagram events={[]} />
                <p className="mt-4 text-sm text-muted-foreground">Build a plan and watch each of the eight server steps light up with real measured timings.</p>
              </div>
            ) : history.isLoading && !replay.active && !live ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}</div>
            ) : history.isError && !replay.active && !live ? (
              <div className="rounded-xl border border-destructive/40 p-4 text-sm">Could not load this run's history. <button className="underline" onClick={() => history.refetch()}>Retry</button></div>
            ) : (
              <>
                <FlowDiagram events={diagramEvents} />
                {diagramRun?.recoveryNeeded && <p className="mt-3 text-xs" style={{ color: 'hsl(var(--chart-5))' }}>This run needed recovery — failures and retries are kept below.</p>}
                <details className="mt-4 group" open>
                  <summary className="cursor-pointer text-sm font-semibold">Event log <span className="font-mono text-xs text-muted-foreground">{diagramEvents.length}</span></summary>
                  <div className="mt-2 max-h-[360px] overflow-y-auto pr-1"><EventLog events={diagramEvents} /></div>
                </details>
              </>
            )}
          </Panel>
        </div>

        {/* Plan output */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <Panel kicker="03 · Tasks" title="What to do, in order" right={run && <StatusChip status={run.status} />}>
            {!planId ? (
              <div className="rounded-xl border border-dashed p-8 text-center">
                <p className="font-display text-xl">Nothing planned yet.</p>
                <p className="mt-1 text-sm text-muted-foreground">Tasks arrive sorted urgent, high, medium, low — each with an estimate and the reason it landed there.</p>
              </div>
            ) : plan.isLoading || tasks.isLoading || (run && !TERMINAL.includes(run.status)) ? (
              <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}</div>
            ) : plan.isError || tasks.isError ? (
              <div className="rounded-xl border border-destructive/40 p-4 text-sm">Could not load this plan. <button className="underline" onClick={() => { plan.refetch(); tasks.refetch(); }}>Retry</button></div>
            ) : (run?.status === 'failed' || run?.status === 'interrupted') && run.taskCount === 0 ? (
              <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm" data-testid="status-run-failed">
                <strong className="text-destructive">This run {run.status}.</strong>
                <p className="mt-1 text-muted-foreground break-words">{run.error ?? 'No error message was recorded.'}</p>
              </div>
            ) : (
              <>
                {run && run.warnings.length > 0 && (
                  <ul className="mb-4 space-y-1 rounded-xl bg-[hsl(var(--warn)/0.1)] p-3 text-xs">{run.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
                )}
                {run?.error && <p className="mb-4 text-sm text-destructive" role="alert">{run.error}</p>}
                {run && <p className="mb-4 text-sm text-[hsl(var(--ok))] font-medium" data-testid="status-success">Saved plan — {run.taskCount} tasks via {run.parserSource} parser in {fmtMs(run.durationMs)}.</p>}
                <TaskList tasks={tasks.data ?? []} tz={run?.timezone ?? draft.timezone} />
              </>
            )}
            {run && (
              <details className="mt-4 rounded-xl border p-3">
                <summary className="cursor-pointer text-sm font-medium">Original saved notes</summary>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{run.originalInput || '(Empty input)'}</p>
                <button className="mt-3 rounded-full border px-3 py-1 text-xs hover:bg-secondary"
                  onClick={() => setDraft({ text: run.originalInput })}>Restore to editor</button>
              </details>
            )}
          </Panel>

          <Panel kicker="04 · Sessions" title="When you'll do it">
            {!planId || !plan.data || (run && !TERMINAL.includes(run.status)) ? (
              planId && !plan.isError ? <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-xl" />)}</div>
                : <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">Sessions respect your daily budget and include breaks.</div>
            ) : (
              <Schedule sessions={plan.data.sessions} tz={plan.data.run.timezone} tasks={plan.data.tasks} />
            )}
          </Panel>
        </div>

        {/* Runs */}
        <Panel kicker="05 · History" title="Recent runs" right={<History className="h-5 w-5 text-muted-foreground" />}>
          {runs.isLoading ? (
            <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-xl" />)}</div>
          ) : runs.isError ? (
            <div className="rounded-xl border border-destructive/40 p-4 text-sm">Could not load runs: {errMsg(runs.error)} <button className="underline" onClick={() => runs.refetch()}>Retry</button></div>
          ) : !runList.length ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No runs yet. Your first build will appear here.</p>
          ) : (
            <ul className="divide-y" data-testid="list-runs">
              {runList.map((r) => (
                <li key={r.id} className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 py-3 px-2 -mx-2 rounded-lg transition-colors', diagramId === r.id && 'bg-secondary/70')} data-testid={`row-run-${r.id}`}>
                  <button onClick={() => selectRun(r)} className="min-w-0 flex-1 text-left" data-testid={`button-select-run-${r.id}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{fmtDateTime(r.startedAt)}</span>
                      <StatusChip status={r.status} />
                      {r.recoveryNeeded && <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ color: 'hsl(var(--chart-5))', background: 'hsl(var(--chart-5)/0.1)' }}>recovered</span>}
                    </div>
                    <div className="font-mono text-xs text-muted-foreground mt-0.5">{relTime(r.startedAt)} · {r.taskCount} tasks · {fmtMs(r.durationMs)} · {r.parserSource}</div>
                  </button>
                  <div className="flex gap-2">
                    <button onClick={() => replayRun(r.id)} data-testid={`button-replay-run-${r.id}`} className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs hover:bg-card"><Play className="h-3 w-3" />Replay</button>
                    <button onClick={() => { setPlanId(r.id); selectRun(r); }} data-testid={`button-open-plan-${r.id}`} className="rounded-full bg-foreground px-3 py-1 text-xs text-background">Open plan</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <footer className="pb-6 text-center text-xs text-muted-foreground">Every timing on this page was measured by the server. Nothing here is seeded.</footer>
      </main>
    </div>
  );
}
