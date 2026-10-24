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

/** Tiny loading/error/data hook. `deps` decide when to refetch; `reload()` forces it. */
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
    fetcherRef.current().then(
      (value) => { if (id === latest.current) { setData(value); setLoading(false); } },
      (e: unknown) => { if (id === latest.current) { setError(toApiError(e)); setLoading(false); } },
    );
    return () => { latest.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback((): void => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}
