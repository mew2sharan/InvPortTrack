export interface User {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
];

const CLIENT_ID = '900329871040-3t386o531hsoj4a4bq6s58733bbkc6tk.apps.googleusercontent.com';

const STORAGE_USER_KEY = 'meridian_auth_user';
const STORAGE_TOKEN_KEY = 'meridian_auth_token';
const STORAGE_EXPIRES_AT_KEY = 'meridian_auth_expires_at';

const DEFAULT_EXPIRY_SECONDS = 3600;

function readStoredExpiresAt(): number | null {
  try {
    const raw = localStorage.getItem(STORAGE_EXPIRES_AT_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

let cachedAccessToken: string | null = (() => {
  try {
    return localStorage.getItem(STORAGE_TOKEN_KEY);
  } catch {
    return null;
  }
})();

let cachedUser: User | null = (() => {
  try {
    const raw = localStorage.getItem(STORAGE_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
})();

let cachedExpiresAt: number | null = readStoredExpiresAt();

function persistAuthToken(token: string, expiresInSecRaw: unknown): number {
  const sec = Number(expiresInSecRaw);
  const ttlSec = Number.isFinite(sec) && sec > 60 ? sec : DEFAULT_EXPIRY_SECONDS;
  const expiresAt = Date.now() + ttlSec * 1000;
  cachedAccessToken = token;
  cachedExpiresAt = expiresAt;
  try {
    localStorage.setItem(STORAGE_TOKEN_KEY, token);
    localStorage.setItem(STORAGE_EXPIRES_AT_KEY, String(expiresAt));
  } catch {}
  return expiresAt;
}

export const requestSilentToken = async (): Promise<{
  user: User;
  accessToken: string;
  expiresAt: number;
} | null> => {
  return new Promise((resolve) => {
    try {
      const client = (window as any).google?.accounts?.oauth2?.initTokenClient({
        client_id: CLIENT_ID,
        scope: WORKSPACE_SCOPES.join(' '),
        callback: async (response: any) => {
          if (response.error || !response.access_token) {
            resolve(null);
            return;
          }
          const token = response.access_token;
          const expiresAt = persistAuthToken(token, response.expires_in);
          let user = cachedUser;
          if (!user) {
            user = await fetchGoogleUserInfo(token);
            cachedUser = user;
            try {
              localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(user));
            } catch {}
          }
          resolve({ user, accessToken: token, expiresAt });
        },
      });
      if (!client) {
        resolve(null);
        return;
      }
      client.requestAccessToken({ prompt: 'none' });
    } catch {
      resolve(null);
    }
  });
};

export const initAuth = (
  onAuthSuccess?: (user: User, token: string, expiresAt: number) => void,
  onAuthFailure?: (user: User | null) => void
) => {
  const now = Date.now();
  if (cachedAccessToken && cachedUser) {
    if (cachedExpiresAt && cachedExpiresAt <= now) {
      // Stored token has already expired: attempt silent refresh before restoring session
      requestSilentToken().then((res) => {
        if (res) {
          onAuthSuccess?.(res.user, res.accessToken, res.expiresAt);
        } else {
          clearAccessToken();
          onAuthFailure?.(null);
        }
      });
    } else {
      const initialExp =
        cachedExpiresAt || persistAuthToken(cachedAccessToken, DEFAULT_EXPIRY_SECONDS - 300);
      onAuthSuccess?.(cachedUser, cachedAccessToken, initialExp);
      requestSilentToken().then((res) => {
        if (res) {
          onAuthSuccess?.(res.user, res.accessToken, res.expiresAt);
        }
      });
    }
  } else if (cachedUser) {
    requestSilentToken().then((res) => {
      if (res) {
        onAuthSuccess?.(res.user, res.accessToken, res.expiresAt);
      } else {
        onAuthFailure?.(cachedUser);
      }
    });
  } else {
    onAuthFailure?.(cachedUser);
  }

  return () => {};
};

async function fetchGoogleUserInfo(token: string): Promise<User> {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error('Failed to fetch user profile');
    const data = (await res.json()) as any;
    return {
      uid: String(data.sub || data.id || 'google_user'),
      displayName: data.name || data.given_name || 'Google User',
      email: data.email || null,
      photoURL: data.picture || null,
    };
  } catch {
    return {
      uid: 'google_user',
      displayName: 'Google Account',
      email: null,
      photoURL: null,
    };
  }
}

export const googleSignIn = async (): Promise<{
  user: User;
  accessToken: string;
  expiresAt: number;
}> => {
  return new Promise((resolve, reject) => {
    try {
      const client = (window as any).google?.accounts?.oauth2?.initTokenClient({
        client_id: CLIENT_ID,
        scope: WORKSPACE_SCOPES.join(' '),
        callback: async (response: any) => {
          if (response.error) {
            reject(new Error(response.error_description || response.error || 'Google sign-in failed.'));
            return;
          }
          const token = response.access_token;
          if (!token) {
            reject(new Error('No access token returned from Google.'));
            return;
          }
          const expiresAt = persistAuthToken(token, response.expires_in);

          const user = await fetchGoogleUserInfo(token);
          cachedUser = user;
          try {
            localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(user));
          } catch {}

          resolve({ user, accessToken: token, expiresAt });
        },
      });

      if (!client) {
        reject(new Error('Google Identity Services client failed to load. Please check your network or ad blocker.'));
        return;
      }

      client.requestAccessToken({ prompt: 'select_account' });
    } catch (err: any) {
      reject(err || new Error('Google sign-in failed.'));
    }
  });
};

export const getAccessToken = (): string | null => {
  if (cachedAccessToken) return cachedAccessToken;
  try {
    return localStorage.getItem(STORAGE_TOKEN_KEY);
  } catch {
    return null;
  }
};

export const getTokenExpiresAt = (): number | null => {
  if (cachedExpiresAt) return cachedExpiresAt;
  return readStoredExpiresAt();
};

export const clearAccessToken = (): void => {
  cachedAccessToken = null;
  cachedUser = null;
  cachedExpiresAt = null;
  try {
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    localStorage.removeItem(STORAGE_USER_KEY);
    localStorage.removeItem(STORAGE_EXPIRES_AT_KEY);
  } catch {}
};

export const logout = async (): Promise<void> => {
  clearAccessToken();
};
