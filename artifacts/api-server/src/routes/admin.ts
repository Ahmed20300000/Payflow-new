// Owner login/logout for the Drive integration gate. See lib/adminAuth.
// These three routes are public (un-gated); everything they protect is gated
// elsewhere in routes/index.ts via requireAdmin.
import { Router, type IRouter, type Request } from "express";
import {
  isAdminConfigured,
  verifyPassword,
  setAdminCookie,
  clearAdminCookie,
  isAuthed,
} from "../lib/adminAuth";

const router: IRouter = Router();

// ── Minimal in-memory brute-force throttle (per client IP) ───────────────────
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 10;
const fails = new Map<string, { count: number; first: number }>();

function ipKey(req: Request): string {
  return req.ip || "unknown";
}

function tooMany(req: Request): boolean {
  const rec = fails.get(ipKey(req));
  if (!rec) return false;
  if (Date.now() - rec.first > WINDOW_MS) {
    fails.delete(ipKey(req));
    return false;
  }
  return rec.count >= MAX_FAILS;
}

function recordFail(req: Request): void {
  const key = ipKey(req);
  const now = Date.now();
  const rec = fails.get(key);
  if (!rec || now - rec.first > WINDOW_MS) fails.set(key, { count: 1, first: now });
  else rec.count += 1;
}

function clearFails(req: Request): void {
  fails.delete(ipKey(req));
}

router.get("/admin/session", (req, res) => {
  res.json({ authed: isAuthed(req), configured: isAdminConfigured() });
});

router.post("/admin/login", (req, res) => {
  if (!isAdminConfigured()) {
    res.status(503).json({ code: "ADMIN_NOT_CONFIGURED" });
    return;
  }
  if (tooMany(req)) {
    res.status(429).json({ code: "TOO_MANY_ATTEMPTS" });
    return;
  }
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!verifyPassword(password)) {
    recordFail(req);
    req.log.warn({ ip: ipKey(req) }, "admin login failed");
    res.status(401).json({ code: "BAD_PASSWORD" });
    return;
  }
  clearFails(req);
  setAdminCookie(res);
  res.json({ ok: true });
});

router.post("/admin/logout", (_req, res) => {
  clearAdminCookie(res);
  res.json({ ok: true });
});

export default router;
