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

export const requestSilentToken = async (): Promise<{ user: User; accessToken: string } | null> => {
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
          cachedAccessToken = token;
          try {
            localStorage.setItem(STORAGE_TOKEN_KEY, token);
          } catch {}
          let user = cachedUser;
          if (!user) {
            user = await fetchGoogleUserInfo(token);
            cachedUser = user;
            try {
              localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(user));
            } catch {}
          }
          resolve({ user, accessToken: token });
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
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: (user: User | null) => void
) => {
  if (cachedAccessToken && cachedUser) {
    onAuthSuccess?.(cachedUser, cachedAccessToken);
    requestSilentToken().then((res) => {
      if (res) {
        onAuthSuccess?.(res.user, res.accessToken);
      }
    });
  } else if (cachedUser) {
    requestSilentToken().then((res) => {
      if (res) {
        onAuthSuccess?.(res.user, res.accessToken);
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

export const googleSignIn = async (): Promise<{ user: User; accessToken: string }> => {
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
          cachedAccessToken = token;
          try {
            localStorage.setItem(STORAGE_TOKEN_KEY, token);
          } catch {}

          const user = await fetchGoogleUserInfo(token);
          cachedUser = user;
          try {
            localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(user));
          } catch {}

          resolve({ user, accessToken: token });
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

export const clearAccessToken = (): void => {
  cachedAccessToken = null;
  cachedUser = null;
  try {
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    localStorage.removeItem(STORAGE_USER_KEY);
  } catch {}
};

export const logout = async (): Promise<void> => {
  clearAccessToken();
};
