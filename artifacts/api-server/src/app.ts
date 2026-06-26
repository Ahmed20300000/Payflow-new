import express, { type Express } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

// Behind the Replit proxy (dev) and a reverse proxy on Hostinger (prod), so
// trust the X-Forwarded-* headers for correct protocol detection + secure cookies.
app.set("trust proxy", 1);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// CORS allowlist. Same-origin requests (the app itself, in dev and prod) bypass
// CORS entirely, so this only governs genuine cross-origin credentialed XHR.
// Reflecting any origin (the old behaviour) would let an arbitrary third-party
// site read proxied Drive data in a logged-in owner's browser. We allow:
//   • requests with no Origin header (same-origin / curl / server-to-server)
//   • explicit prod origins from CORS_ALLOWED_ORIGINS (comma-separated)
//   • the Replit dev domain(s) from REPLIT_DOMAINS (comma-separated)
const allowedOrigins = new Set<string>();
for (const o of (process.env.CORS_ALLOWED_ORIGINS ?? "").split(",")) {
  const t = o.trim();
  if (t) allowedOrigins.add(t);
}
for (const d of (process.env.REPLIT_DOMAINS ?? "").split(",")) {
  const t = d.trim();
  if (t) allowedOrigins.add(`https://${t}`);
}
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      cb(null, allowedOrigins.has(origin));
    },
    credentials: true,
  }),
);
app.use(cookieParser(process.env.SESSION_SECRET));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Routes are reachable both directly on the api-server port (`/api/...`)
// and through the shared reverse proxy which keeps the artifact prefix
// (`/api-dev-server/api/...`).
app.use("/api", router);
app.use("/api-dev-server/api", router);

export default app;
