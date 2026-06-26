// Custom Google OAuth for the app owner's single Google account.
// Replaces the Replit connector so the app can be hosted off-Replit (payflow.art).
// Tokens are stored AES-256-GCM encrypted in Postgres; access tokens are
// refreshed on demand using the long-lived refresh token.
import crypto from "node:crypto";
import { OAuth2Client, type Credentials } from "google-auth-library";
import { db, googleOauthTokensTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const ROW_ID = "primary";

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/drive.readonly",
];

export class DriveNotConnectedError extends Error {
  code = "DRIVE_NOT_CONNECTED" as const;
  constructor(message = "Google Drive is not connected") {
    super(message);
    this.name = "DriveNotConnectedError";
  }
}

function envOrThrow(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

export function createOAuthClient(): OAuth2Client {
  return new OAuth2Client(
    envOrThrow("GOOGLE_CLIENT_ID"),
    envOrThrow("GOOGLE_CLIENT_SECRET"),
    envOrThrow("GOOGLE_REDIRECT_URI"),
  );
}

// ── Encryption (AES-256-GCM, key derived from a server secret) ──────────────
function encryptionKey(): Buffer {
  const secret =
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error(
      "GOOGLE_TOKEN_ENCRYPTION_KEY or SESSION_SECRET must be set to encrypt tokens",
    );
  }
  return crypto.createHash("sha256").update(secret).digest(); // 32 bytes
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export function decryptSecret(payload: string): string {
  const raw = Buffer.from(payload, "base64");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const enc = raw.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}

// ── Token persistence ───────────────────────────────────────────────────────
export async function saveTokens(
  tokens: Credentials,
  email: string | null,
): Promise<void> {
  const refresh = tokens.refresh_token ?? null;
  const access = tokens.access_token ?? null;
  const expiry = tokens.expiry_date ? new Date(tokens.expiry_date) : null;
  const encAccess = access ? encryptSecret(access) : null;

  const existing = await db
    .select()
    .from(googleOauthTokensTable)
    .where(eq(googleOauthTokensTable.id, ROW_ID))
    .limit(1);

  if (existing.length > 0) {
    const patch: Partial<typeof googleOauthTokensTable.$inferInsert> = {
      encryptedAccessToken: encAccess,
      expiryDate: expiry,
      scope: tokens.scope ?? existing[0].scope,
      tokenType: tokens.token_type ?? existing[0].tokenType,
      connectedEmail: email ?? existing[0].connectedEmail,
    };
    // Google only returns a refresh_token on first consent (or prompt=consent).
    if (refresh) patch.encryptedRefreshToken = encryptSecret(refresh);
    await db
      .update(googleOauthTokensTable)
      .set(patch)
      .where(eq(googleOauthTokensTable.id, ROW_ID));
    return;
  }

  if (!refresh) {
    throw new Error(
      "Google did not return a refresh_token. Re-consent with prompt=consent is required.",
    );
  }
  await db.insert(googleOauthTokensTable).values({
    id: ROW_ID,
    encryptedRefreshToken: encryptSecret(refresh),
    encryptedAccessToken: encAccess,
    expiryDate: expiry,
    scope: tokens.scope ?? null,
    tokenType: tokens.token_type ?? null,
    connectedEmail: email,
  });
}

export async function clearTokens(): Promise<void> {
  await db.delete(googleOauthTokensTable).where(eq(googleOauthTokensTable.id, ROW_ID));
}

export type ConnectionStatus = {
  connected: boolean;
  email?: string | null;
  scope?: string | null;
  connectedAt?: Date | null;
};

export async function getConnectionStatus(): Promise<ConnectionStatus> {
  const rows = await db
    .select()
    .from(googleOauthTokensTable)
    .where(eq(googleOauthTokensTable.id, ROW_ID))
    .limit(1);
  const row = rows[0];
  if (!row) return { connected: false };
  return {
    connected: true,
    email: row.connectedEmail,
    scope: row.scope,
    connectedAt: row.createdAt,
  };
}

// Returns a valid access token, refreshing on demand. Throws
// DriveNotConnectedError when there is no usable connection.
export async function getValidAccessToken(): Promise<string> {
  const rows = await db
    .select()
    .from(googleOauthTokensTable)
    .where(eq(googleOauthTokensTable.id, ROW_ID))
    .limit(1);
  const row = rows[0];
  if (!row) throw new DriveNotConnectedError();

  const now = Date.now();
  const expiry = row.expiryDate ? row.expiryDate.getTime() : 0;
  if (row.encryptedAccessToken && expiry - now > 60_000) {
    return decryptSecret(row.encryptedAccessToken);
  }

  const refresh = decryptSecret(row.encryptedRefreshToken);
  const client = createOAuthClient();
  client.setCredentials({ refresh_token: refresh });

  let token: string | null | undefined;
  try {
    const resp = await client.getAccessToken();
    token = resp.token;
  } catch (e) {
    throw new DriveNotConnectedError(
      `Token refresh failed: ${e instanceof Error ? e.message : "unknown"}`,
    );
  }
  if (!token) throw new DriveNotConnectedError("No access token after refresh");

  const newExpiry = client.credentials.expiry_date
    ? new Date(client.credentials.expiry_date)
    : null;
  await db
    .update(googleOauthTokensTable)
    .set({ encryptedAccessToken: encryptSecret(token), expiryDate: newExpiry })
    .where(eq(googleOauthTokensTable.id, ROW_ID));
  return token;
}
