// Owner-only authentication gate for the Google Drive / Google OAuth routes.
//
// The Drive integration proxies the app owner's private Drive (financial docs,
// bank statements, building photos). Those routes MUST NOT be world-readable, so
// every /drive/* route and the Google connect/status/disconnect management
// routes sit behind a single shared owner password (PAYFLOW_ADMIN_PASSWORD).
//
// On success we set a signed, httpOnly cookie (signed via SESSION_SECRET through
// cookie-parser). No password is ever stored in a cookie or in the DB.
import { createHash, timingSafeEqual } from "node:crypto";
import type { Request, Response, NextFunction } from "express";

export const ADMIN_COOKIE = "pf_admin";
const COOKIE_VALUE = "ok";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function isAdminConfigured(): boolean {
  return !!process.env.PAYFLOW_ADMIN_PASSWORD;
}

function sha256(s: string): Buffer {
  return createHash("sha256").update(s, "utf8").digest();
}

// Constant-time comparison on fixed-length digests (avoids leaking length/prefix).
export function verifyPassword(input: string): boolean {
  const expected = process.env.PAYFLOW_ADMIN_PASSWORD;
  if (!expected || !input) return false;
  return timingSafeEqual(sha256(input), sha256(expected));
}

export function setAdminCookie(res: Response): void {
  res.cookie(ADMIN_COOKIE, COOKIE_VALUE, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    signed: true,
    maxAge: MAX_AGE_MS,
    path: "/",
  });
}

export function clearAdminCookie(res: Response): void {
  res.clearCookie(ADMIN_COOKIE, { path: "/" });
}

export function isAuthed(req: Request): boolean {
  return req.signedCookies?.[ADMIN_COOKIE] === COOKIE_VALUE;
}

// Fail-closed middleware: no configured password ⇒ deny everything.
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!isAdminConfigured()) {
    res.status(503).json({ code: "ADMIN_NOT_CONFIGURED", error: "admin password not set" });
    return;
  }
  if (isAuthed(req)) {
    next();
    return;
  }
  res.status(401).json({ code: "ADMIN_AUTH_REQUIRED", error: "auth required" });
}
