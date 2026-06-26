// ── Beneficiaries (المستفيدين) storage layer ───────────────────────────────
// Address-book of people referenced as senders/recipients on documents and
// recordings. Persisted on the backend (Postgres) via the api-server. We
// keep a localStorage cache so autocomplete and findByName remain SYNC for
// hot paths (SmartDocs upload + sender/recipient pickers). Cache is hydrated
// from the server at app boot via `syncBeneficiariesFromServer()` and after
// every mutation.
//
// Why backend storage: localStorage on iOS Safari (especially on .repl.co
// preview URLs) is wiped by ITP after 7 days of inactivity, by Private
// Browsing, and whenever the preview hash rotates. Beneficiaries were being
// silently lost. Postgres survives all of that.

const KEY = 'aqar_beneficiaries_v1';
const API_BASE = '/api-dev-server/api/beneficiaries';

export interface Beneficiary {
  id: string;
  name: string;
  canonicalName?: string;
  accountNumber?: string;
  email: string;
  phone: string;
  role: string;          // الدور / المسمى الوظيفي (e.g. رئيس مجلس الإدارة)
  organization: string;  // الجهة (e.g. مكتب الفرج للمراجعة المالية)
  notes?: string;
  createdAt: string;
}

// ── Local cache (sync access) ──────────────────────────────────────────────
function readCache(): Beneficiary[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Beneficiary[]) : [];
  } catch (e) {
    console.error('[beneficiaries] failed to read cache', e);
    return [];
  }
}

function writeCache(list: Beneficiary[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch (e) {
    console.error('[beneficiaries] failed to write cache', e);
  }
}

export function getBeneficiaries(): Beneficiary[] {
  return readCache();
}

// ── Server sync ────────────────────────────────────────────────────────────
//
// Race-safety: a sync that started BEFORE a local mutation must not overwrite
// the cache with stale server data (which would briefly hide the newly-created
// row). We track the timestamp of the last local mutation and skip the cache
// write if the sync request started earlier than that.
let inflightSync: Promise<Beneficiary[]> | null = null;
let lastMutationAt = 0;
// Tombstones: ids the user just deleted. Used to suppress a stale sync
// snapshot from resurrecting them. Each tombstone expires after 60s — long
// enough to outlast any in-flight sync, short enough not to leak memory.
const tombstones = new Map<string, number>();
function pruneTombstones() {
  const cutoff = Date.now() - 60_000;
  for (const [id, t] of tombstones) if (t < cutoff) tombstones.delete(id);
}

export async function syncBeneficiariesFromServer(): Promise<Beneficiary[]> {
  if (inflightSync) return inflightSync;
  const startedAt = Date.now();
  inflightSync = (async () => {
    try {
      const res = await fetch(API_BASE, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let list = (await res.json()) as Beneficiary[];
      // Drop any rows the user deleted while this GET was in flight.
      pruneTombstones();
      if (tombstones.size > 0) {
        list = list.filter((b) => !tombstones.has(b.id));
      }
      // Server is the source of truth — newest first to match prior UX.
      const sorted = [...list].sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
      );
      // If a local mutation happened while this GET was in flight, MERGE
      // instead of replacing: keep any local rows the server snapshot doesn't
      // yet know about (the snapshot was generated before they were saved).
      if (lastMutationAt > startedAt) {
        const serverIds = new Set(sorted.map((b) => b.id));
        const localOnly = readCache().filter(
          (b) => !serverIds.has(b.id) && !tombstones.has(b.id),
        );
        const merged = [...localOnly, ...sorted];
        writeCache(merged);
        window.dispatchEvent(new CustomEvent('aqar:beneficiaries-changed'));
        return merged;
      }
      writeCache(sorted);
      window.dispatchEvent(new CustomEvent('aqar:beneficiaries-changed'));
      return sorted;
    } catch (e) {
      console.warn('[beneficiaries] server sync failed, using local cache', e);
      return readCache();
    } finally {
      inflightSync = null;
    }
  })();
  return inflightSync;
}

// Migrate legacy localStorage-only entries to the server (one-time).
//
// Data-safety: MIGRATED_KEY is set ONLY when every local row was either
// already present on the server or successfully POST'd (HTTP ok + JSON
// returned). Any failure leaves the flag unset so the next bootstrap retries.
// Without this, a partial migration would be followed by a sync that wipes
// the local-only rows from cache.
const MIGRATED_KEY = 'aqar_beneficiaries_migrated_v1';
async function migrateLocalToServerIfNeeded(): Promise<void> {
  if (localStorage.getItem(MIGRATED_KEY) === '1') return;
  const local = readCache();
  if (local.length === 0) {
    localStorage.setItem(MIGRATED_KEY, '1');
    return;
  }
  try {
    const res = await fetch(API_BASE);
    if (!res.ok) {
      console.warn('[beneficiaries] migration skipped, server returned', res.status);
      return; // leave flag unset → retry next bootstrap
    }
    const remote = (await res.json()) as Beneficiary[];
    const remoteSig = new Set(
      remote.map((b) => `${(b.canonicalName || b.name).toLowerCase()}|${b.phone}|${b.email}|${normalizeBeneficiaryAccount(b.accountNumber || '')}`),
    );
    let allOk = true;
    for (const b of local) {
      const sig = `${(b.canonicalName || b.name).toLowerCase()}|${b.phone}|${b.email}|${normalizeBeneficiaryAccount(b.accountNumber || '')}`;
      if (remoteSig.has(sig)) continue; // already on server
      try {
        const postRes = await fetch(API_BASE, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: b.name,
            canonicalName: b.canonicalName || '',
            accountNumber: b.accountNumber || '',
            email: b.email || '',
            phone: b.phone || '',
            role: b.role || '',
            organization: b.organization || '',
            notes: b.notes,
          }),
        });
        if (!postRes.ok) {
          allOk = false;
          console.warn('[beneficiaries] migrate POST failed', b.name, postRes.status);
        } else {
          // Confirm server returned a row before counting this as success.
          await postRes.json();
        }
      } catch (e) {
        allOk = false;
        console.warn('[beneficiaries] failed to migrate one entry', b.name, e);
      }
    }
    if (allOk) {
      localStorage.setItem(MIGRATED_KEY, '1');
    } else {
      console.warn('[beneficiaries] partial migration — will retry on next load');
    }
  } catch (e) {
    console.warn('[beneficiaries] migration skipped (server unreachable)', e);
    // Leave flag unset → retry next bootstrap.
  }
}

// Call once at app startup.
export async function bootstrapBeneficiaries(): Promise<void> {
  await migrateLocalToServerIfNeeded();
  await syncBeneficiariesFromServer();
}

// ── Mutations ──────────────────────────────────────────────────────────────
export async function createBeneficiary(
  input: Omit<Beneficiary, 'id' | 'createdAt'>,
): Promise<Beneficiary> {
  const res = await fetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: input.name,
      canonicalName: input.canonicalName || '',
      accountNumber: input.accountNumber || '',
      email: input.email || '',
      phone: input.phone || '',
      role: input.role || '',
      organization: input.organization || '',
      notes: input.notes,
    }),
  });
  if (!res.ok) throw new Error(`Create failed: HTTP ${res.status}`);
  const created = (await res.json()) as Beneficiary;
  lastMutationAt = Date.now();
  writeCache([created, ...readCache().filter((b) => b.id !== created.id)]);
  window.dispatchEvent(new CustomEvent('aqar:beneficiaries-changed'));
  return created;
}

export async function updateBeneficiary(
  id: string,
  patch: Partial<Beneficiary>,
): Promise<void> {
  const body: Record<string, unknown> = {};
  for (const k of ['name', 'canonicalName', 'accountNumber', 'email', 'phone', 'role', 'organization', 'notes'] as const) {
    if (patch[k] !== undefined) body[k] = patch[k];
  }
  const res = await fetch(`${API_BASE}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Update failed: HTTP ${res.status}`);
  const updated = (await res.json()) as Beneficiary;
  lastMutationAt = Date.now();
  writeCache(readCache().map((b) => (b.id === id ? updated : b)));
  window.dispatchEvent(new CustomEvent('aqar:beneficiaries-changed'));
}

export async function deleteBeneficiary(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Delete failed: HTTP ${res.status}`);
  }
  lastMutationAt = Date.now();
  tombstones.set(id, lastMutationAt);
  writeCache(readCache().filter((b) => b.id !== id));
  window.dispatchEvent(new CustomEvent('aqar:beneficiaries-changed'));
}

// ── Queries (sync, read from cache) ────────────────────────────────────────
export function searchBeneficiaries(query: string): Beneficiary[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return readCache()
    .filter((b) =>
      [b.name, b.canonicalName, b.accountNumber, b.email, b.phone, b.role, b.organization]
        .some((v) => (v || '').toLowerCase().includes(q)),
    )
    .slice(0, 8);
}

export function normalizeBeneficiaryAccount(v: string): string {
  return (v || '').replace(/\s+/g, '').toUpperCase();
}

function baseBeneficiaryName(v: string): string {
  return (v || '').trim().replace(/\s+\d+$/, '').trim();
}

export function findBeneficiaryByAccount(name: string, accountNumber: string): Beneficiary | undefined {
  const n = normalizeName(name);
  const acct = normalizeBeneficiaryAccount(accountNumber);
  if (!n || !acct) return undefined;
  return readCache().find((b) =>
    normalizeName(b.canonicalName || b.name) === n &&
    normalizeBeneficiaryAccount(b.accountNumber || '') === acct,
  );
}

export async function ensureBeneficiaryAccount(input: {
  name: string;
  accountNumber: string;
  role?: string;
  organization?: string;
}): Promise<Beneficiary | null> {
  const baseName = baseBeneficiaryName(input.name);
  const accountNumber = (input.accountNumber || '').trim();
  const accountNorm = normalizeBeneficiaryAccount(accountNumber);
  if (!baseName || !accountNorm) return null;

  const exact = findBeneficiaryByAccount(baseName, accountNumber);
  if (exact) return exact;

  const all = readCache();
  const sameBase = all.filter((b) => normalizeName(b.canonicalName || b.name) === normalizeName(baseName));
  const blankAccount = sameBase.find((b) => !normalizeBeneficiaryAccount(b.accountNumber || ''));
  if (blankAccount) {
    await updateBeneficiary(blankAccount.id, {
      canonicalName: blankAccount.canonicalName || baseName,
      accountNumber,
      role: blankAccount.role || input.role || '',
      organization: blankAccount.organization || input.organization || '',
    });
    return readCache().find((b) => b.id === blankAccount.id) || null;
  }

  const numberedCount = sameBase.filter((b) => normalizeBeneficiaryAccount(b.accountNumber || '')).length;
  const displayName = numberedCount === 0 ? baseName : `${baseName} ${numberedCount}`;
  return createBeneficiary({
    name: displayName,
    canonicalName: baseName,
    accountNumber,
    email: '',
    phone: '',
    role: input.role || '',
    organization: input.organization || '',
    notes: undefined,
  });
}

// Normalize a person name for fuzzy matching:
//   - lowercase, collapse whitespace
//   - drop common Arabic honorifics ("الأستاذ", "السيد", "الدكتور", "أ.", "د.", "م.")
//   - strip parenthetical or bracketed segments (often emails / job titles)
//   - remove punctuation
//
// NOTE on word boundaries: JavaScript's `\b` is ASCII-only — it does not
// recognize Arabic letters. Using `\b` here would silently fail to strip
// "الأستاذ أحمد" → "أحمد". Instead we anchor each honorific between
// explicit delimiter characters (start/end, whitespace, or punctuation)
// using lookbehind/lookahead.
const NAME_DELIM = `(?:^|$|[\\s.,،:;()«»\\[\\]"'])`;
const HONORIFIC_RE = new RegExp(
  `(?<=${NAME_DELIM})` +
  `(?:الأستاذ|السيد|السيدة|الدكتور|الدكتورة|المهندس|المحامي|أ\\.|د\\.|م\\.|mr\\.?|mrs\\.?|ms\\.?|dr\\.?|eng\\.?)` +
  `(?=${NAME_DELIM})`,
  'giu',
);

function normalizeName(s: string): string {
  let v = (s || '').toLowerCase().trim();
  v = v.replace(/\([^)]*\)|\[[^\]]*\]|<[^>]*>/g, ' ');     // ( ... ) [ ... ] < ... >
  v = v.replace(HONORIFIC_RE, ' ');
  v = v.replace(/[.,،;:]/g, ' ');
  v = v.replace(/\s+/g, ' ').trim();
  return v;
}

// Fuzzy lookup used by upload auto-link: matches by normalized full equality
// first, then falls back to "AI string contains the beneficiary name as a
// whole word" — avoids the false positive of a 2-letter name matching inside
// an unrelated word.
export function findByName(name: string): Beneficiary | undefined {
  const n = normalizeName(name);
  if (!n) return undefined;
  const all = readCache();
  // 1. Exact normalized match.
  const exact = all.find((b) => normalizeName(b.canonicalName || b.name) === n);
  if (exact) return exact;
  // 2. Whole-word containment in either direction (only for names ≥ 3 chars
  //    to avoid noisy partial hits).
  if (n.length < 3) return undefined;
  return all.find((b) => {
    const bn = normalizeName(b.canonicalName || b.name);
    if (bn.length < 3) return false;
    const bnRe = new RegExp(`(^|\\s)${escapeRegExp(bn)}(\\s|$)`);
    const nRe  = new RegExp(`(^|\\s)${escapeRegExp(n)}(\\s|$)`);
    return bnRe.test(n) || nRe.test(bn);
  });
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
