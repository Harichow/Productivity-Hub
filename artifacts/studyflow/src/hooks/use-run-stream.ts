import { useEffect, useRef, useState } from 'react';
import { useStartRun, type ExecutionEvent, type RunDetail } from '@workspace/api-client-react';
import { errMsg, eventsMerge } from '@/lib/studyflow';

export type ConnState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'error';
export interface StreamTarget {
  id: string;
  start: boolean;
}

export function useRunStream(target: StreamTarget | null, onDone: (id: string) => void) {
  const [events, setEvents] = useState<ExecutionEvent[]>([]);
  const [conn, setConn] = useState<ConnState>('idle');
  const [errorInfo, setErrorInfo] = useState<string | null>(null);
  const [result, setResult] = useState<RunDetail | null>(null);
  const startRun = useStartRun();
  const startRef = useRef(startRun.mutateAsync);
  startRef.current = startRun.mutateAsync;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    setEvents([]);
    setResult(null);
    setErrorInfo(null);
    if (!target) {
      setConn('idle');
      return;
    }
    let started = false;
    let finished = false;
    setConn('connecting');
    const es = new EventSource(`/api/runs/${encodeURIComponent(target.id)}/events`, { withCredentials: true });

    es.onopen = () => {
      setConn('open');
      if (target.start && !started) {
        started = true;
        startRef.current({ id: target.id }).catch((e) => {
          setErrorInfo(errMsg(e));
          finished = true;
          es.close();
          setConn('error');
        });
      }
    };
    es.onerror = () => {
      if (finished) return;
      setConn(es.readyState === EventSource.CLOSED ? 'error' : 'reconnecting');
    };
    es.addEventListener('execution', (e) => {
      try {
        const ev = JSON.parse((e as MessageEvent).data) as ExecutionEvent;
        setEvents((p) => eventsMerge(p, [ev]));
      } catch {
        /* malformed frame ignored */
      }
    });
    es.addEventListener('result', (e) => {
      try {
        setResult(JSON.parse((e as MessageEvent).data) as RunDetail);
      } catch {
        /* ignore */
      }
    });
    es.addEventListener('error-info', (e) => {
      const raw = (e as MessageEvent).data as string;
      try {
        const d = JSON.parse(raw) as { message?: string; error?: string; instruction?: string; persisted?: boolean };
        setErrorInfo([d.message ?? d.error ?? raw, d.instruction].filter(Boolean).join(' '));
      } catch {
        setErrorInfo(raw);
      }
    });
    es.addEventListener('done', () => {
      finished = true;
      es.close();
      setConn('closed');
      doneRef.current(target.id);
    });
    return () => {
      finished = true;
      es.close();
    };
  }, [target]);

  return { events, conn, errorInfo, result };
}
