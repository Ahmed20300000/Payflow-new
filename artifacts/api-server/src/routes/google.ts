// Custom Google OAuth routes (connect / callback / status / disconnect).
// Reachable through the proxy at /api-dev-server/api/google/* in dev and at
// /api/google/* in production (Hostinger). The redirect URI is env-driven
// (GOOGLE_REDIRECT_URI) so it can differ per environment without code changes.
import { Router, type IRouter } from "express";
import crypto from "node:crypto";
import {
  createOAuthClient,
  GOOGLE_SCOPES,
  saveTokens,
  clearTokens,
  getConnectionStatus,
  getValidAccessToken,
} from "../lib/googleAuth";

const router: IRouter = Router();
const STATE_COOKIE = "g_oauth_state";

function postAuthUrl(params: Record<string, string>): string {
  const base = process.env.GOOGLE_POST_AUTH_REDIRECT || "/aqar-finance/";
  const qs = new URLSearchParams(params).toString();
  return `${base}${base.includes("?") ? "&" : "?"}${qs}`;
}

router.get("/google/connect", (req, res) => {
  try {
    const client = createOAuthClient();
    const state = crypto.randomBytes(16).toString("hex");
    res.cookie(STATE_COOKIE, state, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      signed: true,
      maxAge: 10 * 60 * 1000,
      path: "/",
    });
    const url = client.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: GOOGLE_SCOPES,
      state,
      include_granted_scopes: true,
    });
    res.redirect(url);
  } catch (e) {
    req.log.error({ err: e }, "google connect failed");
    res
      .status(500)
      .json({ code: "OAUTH_CONFIG_ERROR", error: e instanceof Error ? e.message : "config error" });
  }
});

router.get("/google/callback", async (req, res) => {
  try {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const oauthError = typeof req.query.error === "string" ? req.query.error : "";

    if (oauthError) {
      res.redirect(postAuthUrl({ drive: "error", reason: oauthError }));
      return;
    }

    const cookieState = req.signedCookies?.[STATE_COOKIE];
    if (!code || !state || !cookieState || state !== cookieState) {
      res.redirect(postAuthUrl({ drive: "error", reason: "state" }));
      return;
    }
    res.clearCookie(STATE_COOKIE, { path: "/" });

    const client = createOAuthClient();
    const { tokens } = await client.getToken(code);

    let email: string | null = null;
    try {
      if (tokens.access_token) {
        const ui = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
          headers: { Authorization: `Bearer ${tokens.access_token}` },
        });
        if (ui.ok) {
          const data = (await ui.json()) as { email?: string };
          email = data.email ?? null;
        }
      }
    } catch {
      /* email is best-effort */
    }

    await saveTokens(tokens, email);
    res.redirect(postAuthUrl({ drive: "connected" }));
  } catch (e) {
    req.log.error({ err: e }, "google callback failed");
    res.redirect(postAuthUrl({ drive: "error", reason: "exchange" }));
  }
});

router.get("/google/status", async (req, res) => {
  try {
    res.json(await getConnectionStatus());
  } catch (e) {
    req.log.error({ err: e }, "google status failed");
    res.status(500).json({ connected: false, error: e instanceof Error ? e.message : "error" });
  }
});

router.post("/google/disconnect", async (req, res) => {
  try {
    // Best-effort revoke at Google before clearing local tokens.
    try {
      const token = await getValidAccessToken();
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      });
    } catch {
      /* ignore revoke errors — we still clear locally */
    }
    await clearTokens();
    res.json({ connected: false });
  } catch (e) {
    req.log.error({ err: e }, "google disconnect failed");
    res.status(500).json({ error: e instanceof Error ? e.message : "error" });
  }
});

export default router;
