import { useCallback, useEffect, useState } from 'react';
import { localTz } from '@/lib/studyflow';

export interface Draft {
  text: string;
  date: string;
  time: string;
  timezone: string;
  minutes: number;
}

const KEY = 'studyflow:draft:v1';

function defaults(): Draft {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  now.setHours(now.getHours() + 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    text: '',
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    time: `${pad(now.getHours())}:00`,
    timezone: localTz(),
    minutes: 150,
  };
}

/** Local draft is a secondary safety net so typed notes survive sign-in navigation. */
export function useDraft() {
  const [draft, setDraft] = useState<Draft>(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return { ...defaults(), ...(JSON.parse(raw) as Partial<Draft>) };
    } catch {
      /* ignore */
    }
    return defaults();
  });

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(draft));
    } catch {
      /* storage may be unavailable */
    }
  }, [draft]);

  const update = useCallback((patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch })), []);
  return [draft, update] as const;
}
