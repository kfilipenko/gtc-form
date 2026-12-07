// Shared authentication utilities for GTC chat frontends.
export function notifySessionChange() {
  try { localStorage.setItem('gtc.auth.changed', `${Date.now()}:${crypto.randomUUID()}`); } catch {}
}

async function authJsonPost(path, body) {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(15000),
      redirect: 'error'
    });
    let data;
    try {
      data = await response.json();
    } catch {
      data = { error: 'bad_json' };
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) data = { error: 'bad_json' };
    if (!response.ok && !data.error) data.error = 'request_failed';
    return { ...data, _status: response.status };
  } catch {
    return { error: 'connection_unavailable', _status: 0 };
  }
}

export function safeAuthNext(value, origin = window.location.origin) {
  try {
    const url = new URL(value || '/user/', origin);
    if (url.origin !== origin || !/^\/(user|chat)(\/|$)/.test(url.pathname)) return '/user/';
    return url.pathname + url.search + url.hash;
  } catch { return '/user/'; }
}

export async function fetchAuthStatus() {
  try {
    const response = await fetch('/auth/status', { credentials: 'include', signal: AbortSignal.timeout(15000), redirect: 'error' });
    if (!response.ok) {
      return { ok: false, status: response.status };
    }
    const data = await response.json().catch(() => null);
    if (!/^[1-9][0-9]*$/.test(String(data?.gtc_user_id)) || !Number.isSafeInteger(Number(data.gtc_user_id))) {
      return { ok: false, status: response.status, data };
    }
    const resolvedId = data.id ?? data.user_id ?? data.userId ?? null;
    const emailVerified = typeof data.email_verified === 'boolean'
      ? data.email_verified
      : (typeof data.emailVerified === 'boolean' ? data.emailVerified : undefined);
    return {
      ok: true,
      status: response.status,
      data: {
        gtc_user_id: data.gtc_user_id,
        email: data.email || '',
        full_name: data.full_name || '',
        id: resolvedId,
        email_verified: emailVerified
      }
    };
  } catch (error) {
    return { ok: false, error };
  }
}

export async function checkEmail(email) {
  return authJsonPost('/auth/check_email', { email });
}

export async function login(email, password) {
  const result = await authJsonPost('/auth/login', { email, password });
  if (!result.error && !/^[1-9][0-9]*$/.test(String(result.gtc_user_id))) {
    return { error: 'invalid_login_response', _status: result._status };
  }
  if (!result.error) notifySessionChange();
  return result;
}

export async function register(payload) {
  return authJsonPost('/auth/register', payload);
}

export async function logout() {
  try {
    const response = await fetch('/auth/logout', { method: 'POST', credentials: 'include', signal: AbortSignal.timeout(15000) });
    if (!response.ok) return { error: 'logout_failed' };
    notifySessionChange();
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

export async function requestPasswordReset(email) {
  return authJsonPost('/auth/request_password_reset', { email });
}
