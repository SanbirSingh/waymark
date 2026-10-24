import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

const KEY = 'waymark.userId';

function readStored(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

interface UserContextValue {
  userId: string | null;
  setUserId: (id: string | null) => void;
}

const UserContext = createContext<UserContextValue | null>(null);

export function UserProvider({ children }: { children: ReactNode }): ReactNode {
  const [userId, setId] = useState<string | null>(readStored);
  const setUserId = useCallback((id: string | null): void => {
    setId(id);
    try {
      if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY);
    } catch { /* storage can be unavailable; the in-memory value still works */ }
  }, []);
  const value = useMemo<UserContextValue>(() => ({ userId, setUserId }), [userId, setUserId]);
  return <UserContext.Provider value={value}>{children}</UserContext.Provider>;
}

export function useCurrentUser(): UserContextValue {
  const ctx = useContext(UserContext);
  if (!ctx) throw new Error('useCurrentUser must be used inside UserProvider');
  return ctx;
}

/** For screens that only render when a user is selected. */
export function useRequiredUserId(): string {
  const { userId } = useCurrentUser();
  if (!userId) throw new Error('No user selected');
  return userId;
}
