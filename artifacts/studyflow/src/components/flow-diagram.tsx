import type { ExecutionEvent } from '@workspace/api-client-react';
import { Check, X, RotateCw, LifeBuoy, Circle } from 'lucide-react';
import { deriveNodes, fmtMs, type NodeState } from '@/lib/studyflow';
import { cn } from '@/lib/utils';

const TONE: Record<NodeState, { ring: string; bg: string; text: string; label: string }> = {
  pending: { ring: 'hsl(var(--border))', bg: 'hsl(var(--card))', text: 'hsl(var(--muted-foreground))', label: 'Waiting' },
  running: { ring: 'hsl(var(--primary))', bg: 'hsl(var(--primary) / 0.08)', text: 'hsl(var(--primary))', label: 'Running' },
  success: { ring: 'hsl(var(--ok))', bg: 'hsl(var(--ok) / 0.08)', text: 'hsl(var(--ok))', label: 'Done' },
  failed: { ring: 'hsl(var(--destructive))', bg: 'hsl(var(--destructive) / 0.08)', text: 'hsl(var(--destructive))', label: 'Failed' },
  retrying: { ring: 'hsl(var(--warn))', bg: 'hsl(var(--warn) / 0.10)', text: 'hsl(var(--warn))', label: 'Retrying' },
  recovered: { ring: 'hsl(var(--chart-5))', bg: 'hsl(var(--chart-5) / 0.10)', text: 'hsl(var(--chart-5))', label: 'Recovered' },
};

function StateIcon({ s }: { s: NodeState }) {
  const c = 'h-3.5 w-3.5';
  if (s === 'success') return <Check className={c} />;
  if (s === 'failed') return <X className={c} />;
  if (s === 'retrying') return <RotateCw className={cn(c, 'animate-spin')} />;
  if (s === 'recovered') return <LifeBuoy className={c} />;
  if (s === 'running') return <span className="h-2 w-2 rounded-full bg-current sf-pulse" />;
  return <Circle className="h-2.5 w-2.5" />;
}

export function FlowDiagram({ events }: { events: ExecutionEvent[] }) {
  const nodes = deriveNodes(events);
  return (
    <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5" data-testid="flow-diagram">
      {nodes.map((n) => {
        const t = TONE[n.state];
        return (
          <li
            key={n.id}
            data-testid={`node-step-${n.id}`}
            className="relative rounded-xl border p-3 transition-colors duration-300 min-w-0"
            style={{ borderColor: t.ring, background: t.bg }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] tracking-widest text-muted-foreground">STEP {String(n.id).padStart(2, '0')}</span>
              <span className="flex items-center gap-1 text-[11px] font-semibold" style={{ color: t.text }}>
                <span key={n.state} className="sf-pop inline-flex"><StateIcon s={n.state} /></span>
                {t.label}
              </span>
            </div>
            <div className="mt-1.5 font-semibold text-[15px] leading-tight">{n.name}</div>
            {n.events.length > 0 && <p className="mt-2 break-words text-xs text-muted-foreground">{n.events[n.events.length - 1].description}</p>}
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
              <span data-testid={`text-step-duration-${n.id}`}>{fmtMs(n.durationMs)}</span>
              {n.attempts > 1 && <span>attempt {n.attempts}</span>}
              {n.hadTrouble && n.state !== 'failed' && (
                <span style={{ color: 'hsl(var(--warn))' }}>had failures</span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function EventLog({ events }: { events: ExecutionEvent[] }) {
  if (!events.length)
    return <p className="text-sm text-muted-foreground py-3">No events recorded yet.</p>;
  return (
    <ul className="divide-y divide-border/70 text-sm" data-testid="list-events">
      {events.map((e) => {
        const t = TONE[e.status];
        return (
          <li key={e.sequence} className="py-2.5 sf-rise grid grid-cols-[auto_1fr] gap-3 min-w-0" data-testid={`row-event-${e.sequence}`}>
            <span className="mt-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full border" style={{ color: t.text, borderColor: t.ring }}>
              <StateIcon s={e.status} />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{e.stepName}</span>
                <span className="text-xs font-semibold" style={{ color: t.text }}>{e.status}</span>
                {e.attempt > 1 && <span className="font-mono text-[11px] text-muted-foreground">try {e.attempt}</span>}
                <span className="ml-auto font-mono text-[11px] text-muted-foreground">#{e.sequence} · {fmtMs(e.durationMs)}</span>
              </div>
              <p className="text-muted-foreground break-words">{e.description}</p>
              <time dateTime={e.timestamp} title={`Started: ${e.startedAt}${e.endedAt ? ` · Ended: ${e.endedAt}` : ' · Not finished at this event'}`}
                className="font-mono text-[10px] text-muted-foreground">{e.timestamp}</time>
              {e.error && <p className="mt-1 break-words font-mono text-xs text-destructive">{e.error}</p>}
              {e.recoveryAction && <p className="mt-1 break-words text-xs" style={{ color: 'hsl(var(--chart-5))' }}>Recovery: {e.recoveryAction}</p>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
