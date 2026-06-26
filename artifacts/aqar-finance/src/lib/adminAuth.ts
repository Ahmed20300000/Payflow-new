// Owner login for the Google Drive integration. The api-server gates every
// /drive/* route and the Google connect/status/disconnect routes behind a single
// owner password; a successful login sets an httpOnly cookie shared across the
// origin, so logging in once (on Drive Settings) unlocks the import bars
// everywhere. See api-server lib/adminAuth + routes/admin.
const API_PREFIX = (import.meta.env.VITE_API_BASE ?? '/api-dev-server') as string;
const ADMIN_BASE = `${API_PREFIX}/api/admin`;

export type AdminSession = { authed: boolean; configured: boolean };

export class AdminAuthError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export async function getAdminSession(): Promise<AdminSession> {
  try {
    const r = await fetch(`${ADMIN_BASE}/session`, { credentials: 'include' });
    if (!r.ok) return { authed: false, configured: false };
    return (await r.json()) as AdminSession;
  } catch {
    return { authed: false, configured: false };
  }
}

export async function adminLogin(password: string): Promise<void> {
  const r = await fetch(`${ADMIN_BASE}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ password }),
  });
  if (!r.ok) {
    let code = `HTTP_${r.status}`;
    try {
      const b = (await r.json()) as { code?: string };
      if (b?.code) code = b.code;
    } catch {
      /* not JSON */
    }
    throw new AdminAuthError(code, code);
  }
}

export async function adminLogout(): Promise<void> {
  try {
    await fetch(`${ADMIN_BASE}/logout`, { method: 'POST', credentials: 'include' });
  } catch {
    /* best-effort */
  }
}
