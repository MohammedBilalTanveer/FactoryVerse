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
  status: getStoredToken() ? 'checking' : 'anonymous',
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
