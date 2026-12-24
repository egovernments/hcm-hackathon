// Who is signed in. The token lives in this tab's sessionStorage, so a reload keeps the session and closing the tab ends it.
// It is never written anywhere else. When the engine says the session ended (401), the app signs out and says why.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, onUnauthorised, setToken } from "./api/client";
import type { User } from "./api/types";

const KEY = "niramaya.session";

interface Stored {
  token: string;
  user: User;
}
function load(): Stored | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    const s = raw ? (JSON.parse(raw) as Stored) : null;
    return s && typeof s.token === "string" && s.user?.id ? s : null;
  } catch {
    return null;
  }
}

interface Session {
  user: User | null;
  notice: string | null;
  signIn: (userId: string, pin: string) => Promise<void>;
  signOut: () => Promise<void>;
}
const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [stored] = useState(load);
  const [user, setUser] = useState<User | null>(stored?.user ?? null);
  const [notice, setNotice] = useState<string | null>(null);
  if (stored && !user) setToken(null);
  else if (stored) setToken(stored.token);

  const clear = useCallback((why: string | null) => {
    setToken(null);
    try {
      window.sessionStorage.removeItem(KEY);
    } catch {
      // storage may be blocked: the session is in memory anyway
    }
    setUser(null);
    setNotice(why);
  }, []);

  useEffect(() => {
    onUnauthorised(() => clear("Your session has ended. Please sign in again."));
    return () => onUnauthorised(null);
  }, [clear]);

  const signIn = useCallback(async (userId: string, pin: string) => {
    const res = await api.login(userId, pin);
    setToken(res.token);
    try {
      window.sessionStorage.setItem(KEY, JSON.stringify({ token: res.token, user: res.user }));
    } catch {
      // storage may be blocked: the session is in memory only
    }
    setNotice(null);
    setUser(res.user);
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // the token is dropped here either way
    }
    clear(null);
  }, [clear]);

  const value = useMemo(() => ({ user, notice, signIn, signOut }), [user, notice, signIn, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession needs a SessionProvider");
  return s;
}
