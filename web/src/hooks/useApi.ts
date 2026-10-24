import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client';

export interface ApiState<T> {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
  reload: () => void;
  setData: (next: T) => void;
}

export function toApiError(e: unknown): ApiError {
  return e instanceof ApiError ? e : new ApiError(e instanceof Error ? e.message : 'Something went wrong.', 0);
}

/** Waits before each retry of a temporary failure (server restarting, network blip). */
const RETRY_DELAYS_MS = [700, 2000];

/** No response at all (status 0) or the server/proxy restarting (502–504). Real errors (4xx, 500) aren't retried. */
function isTransient(e: ApiError): boolean {
  return e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => { window.setTimeout(resolve, ms); });

/** Tiny loading/error/data hook. `deps` decide when to refetch; `reload()` forces it. Temporary failures retry quietly. */
export function useApi<T>(fetcher: () => Promise<T>, deps: readonly unknown[]): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [tick, setTick] = useState<number>(0);
  const latest = useRef<number>(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  useEffect(() => {
    const id = ++latest.current;
    setLoading(true);
    setError(null);
    const attempt = async (): Promise<T> => {
      for (let i = 0; ; i++) {
        try {
          return await fetcherRef.current();
        } catch (e: unknown) {
          const err = toApiError(e);
          const delay = RETRY_DELAYS_MS[i];
          if (delay === undefined || !isTransient(err) || id !== latest.current) throw err;
          await wait(delay);
        }
      }
    };
    attempt().then(
      (value) => { if (id === latest.current) { setData(value); setLoading(false); } },
      (e: unknown) => { if (id === latest.current) { setError(toApiError(e)); setLoading(false); } },
    );
    return () => { latest.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback((): void => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}
