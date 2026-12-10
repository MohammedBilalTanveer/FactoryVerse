import { create } from 'zustand';
import type { User } from '@/types/contracts';
import { getStoredToken, setStoredToken } from '@/services/apiClient';
import { authApi } from '@/services/endpoints';

const USER_KEY = 'fv.user';

function readUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

/** False only when the JWT's `exp` has clearly passed (opaque or undecodable tokens count as maybe-valid). */
function tokenMaybeValid(token: string): boolean {
  try {
    const part = token.split('.')[1];
    if (!part) return true;
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: unknown };
    return typeof json.exp !== 'number' || json.exp * 1000 > Date.now();
  } catch {
    return true;
  }
}

/**
 * Boot status. A returning user with an unexpired token and a cached profile gets the app shell at once
 * (optimistic): /api/auth/me still runs in the background, and a 401 signs them out. This takes a full
 * backend round trip off the path to the 3-D view.
 */
function initialStatus(): AuthState['status'] {
  const token = getStoredToken();
  if (!token) return 'anonymous';
  return readUser() && tokenMaybeValid(token) ? 'authenticated' : 'checking';
}

interface AuthState {
  token: string | null;
  user: User | null;
  /** 'checking' while /api/auth/me validates a stored token. */
  status: 'anonymous' | 'checking' | 'authenticated';
  signingInAs: string | null;
  setSession: (token: string, user: User) => void;
  signOut: () => void;
  /** One-click demo role switch (POST /api/auth/demo-login). */
  demoLogin: (username: string) => Promise<User>;
  login: (username: string, password: string) => Promise<User>;
  /** Validate a stored token at boot. */
  verify: () => Promise<void>;
}

export const useAuthStore = create<AuthState>()((set, get) => ({
  token: getStoredToken(),
  user: readUser(),
  status: initialStatus(),
  signingInAs: null,

  setSession: (token, user) => {
    setStoredToken(token);
    try {
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    } catch {
      /* ignore */
    }
    set({ token, user, status: 'authenticated' });
  },

  signOut: () => {
    setStoredToken(null);
    try {
      localStorage.removeItem(USER_KEY);
    } catch {
      /* ignore */
    }
    set({ token: null, user: null, status: 'anonymous' });
  },

  demoLogin: async (username) => {
    set({ signingInAs: username });
    try {
      const res = await authApi.demoLogin(username);
      get().setSession(res.accessToken, res.user);
      return res.user;
    } finally {
      set({ signingInAs: null });
    }
  },

  login: async (username, password) => {
    const res = await authApi.login(username, password);
    get().setSession(res.accessToken, res.user);
    return res.user;
  },

  verify: async () => {
    const token = get().token;
    if (!token) {
      set({ status: 'anonymous' });
      return;
    }
    try {
      const user = await authApi.me();
      get().setSession(token, user);
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 401) get().signOut();
      // Backend unreachable: keep the cached session so the UI can show error states with retry.
      else set({ status: get().user ? 'authenticated' : 'anonymous' });
    }
  },
}));
