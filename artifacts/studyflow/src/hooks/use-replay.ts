import { useCallback, useEffect, useRef, useState } from 'react';
import type { ExecutionEvent } from '@workspace/api-client-react';

export const MIN_GAP_MS = 300;
export type Speed = 0.5 | 1 | 2;

/** Replays stored events using real timestamp deltas. Never touches task data. */
export function useReplay() {
  const [runId, setRunId] = useState<string | null>(null);
  const [source, setSource] = useState<ExecutionEvent[]>([]);
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>(1);
  const speedRef = useRef<Speed>(1);
  speedRef.current = speed;
  const timer = useRef<number | null>(null);

  const clear = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  const play = useCallback((id: string, events: ExecutionEvent[]) => {
    clear();
    const sorted = [...events].sort((a, b) => a.sequence - b.sequence);
    setRunId(id);
    setSource(sorted);
    setShown(0);
    if (!sorted.length) {
      setPlaying(false);
      return;
    }
    setPlaying(true);
    const ts = sorted.map((e) => new Date(e.timestamp).getTime());
    const gap = (i: number) =>
      (i === 0 ? MIN_GAP_MS : Math.max(MIN_GAP_MS, (ts[i] - ts[i - 1]) || 0)) / speedRef.current;
    const step = (i: number) => {
      setShown(i + 1);
      if (i + 1 < sorted.length) timer.current = window.setTimeout(() => step(i + 1), gap(i + 1));
      else setPlaying(false);
    };
    timer.current = window.setTimeout(() => step(0), gap(0));
  }, []);

  const stop = useCallback(() => {
    clear();
    setPlaying(false);
    setRunId(null);
    setSource([]);
    setShown(0);
  }, []);

  useEffect(() => clear, []);

  return {
    active: runId != null,
    runId,
    playing,
    speed,
    setSpeed,
    play,
    stop,
    restart: () => runId && play(runId, source),
    visible: source.slice(0, shown),
    total: source.length,
    shown,
  };
}
