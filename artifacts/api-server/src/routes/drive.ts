// Google Drive integration via the app owner's custom OAuth (see lib/googleAuth).
// Walks user-selected folders (or a legacy root as fallback) and classifies
// every file as a transfer-receipt, bank-statement, work-photo, or other.
// Per-cost-center matching is done client-side because folder naming varies.
import { Router, type IRouter, type Request, type Response } from "express";
import { getValidAccessToken, DriveNotConnectedError } from "../lib/googleAuth";
import { db, googleDriveFolderConfigTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const FOLDER_MIME = "application/vnd.google-apps.folder";
const MAX_DEPTH = 6;

type Category = "receipts" | "statements" | "photos" | "documents";
const VALID_CATEGORIES: Category[] = ["receipts", "statements", "photos", "documents"];

// Keyword hints used only for the legacy/root walk (no explicit folder config).
const STATEMENT_HINTS = ["كشف", "مصرف", "بنك", "statement", "bank"];
const RECEIPT_HINTS = ["ايصال", "إيصال", "حوال", "تحويل", "receipt", "transfer"];
const PHOTO_HINTS = ["صور", "اعمال", "أعمال", "photo", "image", "picture"];
const DOCUMENT_HINTS = ["مستند", "مستندات", "وثيق", "وثائق", "عقد", "اتفاق", "document", "docs", "word", "pdf", "excel"];

type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  thumbnailLink?: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
};

type ClassifiedFile = DriveFile & {
  path: string[];
  category: Category | "other";
};

const router: IRouter = Router();

function normalizeAr(s: string): string {
  return s
    .toLowerCase()
    .replace(/[ـ]/g, "")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
}

function classify(path: string[]): Category | "other" {
  const joined = normalizeAr(path.join(" / "));
  if (STATEMENT_HINTS.some((h) => joined.includes(normalizeAr(h)))) return "statements";
  if (RECEIPT_HINTS.some((h) => joined.includes(normalizeAr(h)))) return "receipts";
  if (PHOTO_HINTS.some((h) => joined.includes(normalizeAr(h)))) return "photos";
  if (DOCUMENT_HINTS.some((h) => joined.includes(normalizeAr(h)))) return "documents";
  return "other";
}

function parsePath(v: string | null): string[] {
  if (!v) return [];
  try {
    const p = JSON.parse(v);
    return Array.isArray(p) ? p.map(String) : [];
  } catch {
    return [];
  }
}

function handleDriveError(req: Request, res: Response, e: unknown): void {
  const msg = e instanceof Error ? e.message : "drive failed";
  if (e instanceof DriveNotConnectedError || /DRIVE_NOT_CONNECTED|(^|\D)401(\D|$)/.test(msg)) {
    res.status(401).json({ code: "DRIVE_NOT_CONNECTED", error: msg });
    return;
  }
  req.log.error({ err: e }, "drive op failed");
  res.status(500).json({ code: "DRIVE_SYNC_FAILED", error: msg });
}

async function listChildren(token: string, parentId: string): Promise<DriveFile[]> {
  const q = encodeURIComponent(`'${parentId}' in parents and trashed = false`);
  const fields = encodeURIComponent(
    "nextPageToken,files(id,name,mimeType,thumbnailLink,modifiedTime,size,webViewLink)",
  );
  const all: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const pt = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
    const r = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=1000&orderBy=name${pt}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!r.ok) {
      const text = await r.text().catch(() => "");
      if (r.status === 401) throw new DriveNotConnectedError(`Drive 401: ${text.slice(0, 120)}`);
      throw new Error(`Drive list ${r.status}: ${text.slice(0, 200)}`);
    }
    const data = (await r.json()) as { files?: DriveFile[]; nextPageToken?: string };
    all.push(...(data.files ?? []));
    pageToken = data.nextPageToken;
  } while (pageToken);
  return all;
}

async function walk(
  token: string,
  parentId: string,
  path: string[],
  depth: number,
  out: ClassifiedFile[],
  fixedCategory?: Category,
): Promise<void> {
  if (depth > MAX_DEPTH) return;
  const children = await listChildren(token, parentId);
  const subfolders = children.filter((c) => c.mimeType === FOLDER_MIME);
  const files = children.filter((c) => c.mimeType !== FOLDER_MIME);
  for (const f of files) {
    out.push({ ...f, path, category: fixedCategory ?? classify(path) });
  }
  await Promise.all(
    subfolders.map((sf) => walk(token, sf.id, [...path, sf.name], depth + 1, out, fixedCategory)),
  );
}

// ── Sync: walk configured folders (explicit category) or legacy root ─────────
router.get("/drive/sync", async (req, res) => {
  try {
    const token = await getValidAccessToken();
    let config = await db
      .select()
      .from(googleDriveFolderConfigTable)
      .where(eq(googleDriveFolderConfigTable.enabled, true));

    // Optional ?category= scopes the walk to ONE category's folders. Each page
    // (photos / receipts / documents) only needs its own files, so scoping it
    // avoids re-walking every other category's tree on every check — e.g. the
    // documents page must NOT walk the (possibly huge) receipts folders. With no
    // category param the full walk is kept (Cost Centers needs receipts+photos).
    const category = typeof req.query.category === "string" ? req.query.category : undefined;
    if (category !== undefined) {
      // A param was sent: scope to it when valid, otherwise walk NOTHING. Never
      // fall back to the full walk on a bad/typo'd category — that's the slow
      // path we're avoiding. The full walk is reserved for NO category at all.
      config = VALID_CATEGORIES.includes(category as Category)
        ? config.filter((c) => c.category === category)
        : [];
    }

    const files: ClassifiedFile[] = [];
    if (config.length > 0) {
      await Promise.all(
        config.map((c) =>
          VALID_CATEGORIES.includes(c.category as Category)
            ? walk(token, c.folderId, [c.folderName], 0, files, c.category as Category)
            : Promise.resolve(),
        ),
      );
    }
    // No folders configured → sync NOTHING. We deliberately do NOT fall back to
    // walking the whole Drive: that would pull every image (including private
    // photos), which the owner explicitly never wants. Folder selection in the
    // Drive settings is required before anything is pulled.

    res.json({
      lastSync: new Date().toISOString(),
      rootFolderId: config.length > 0 ? "configured" : "none",
      configured: config.length > 0,
      files,
    });
  } catch (e) {
    handleDriveError(req, res, e);
  }
});

// ── File-access scoping ──────────────────────────────────────────────────────
// Defense-in-depth: even though every /drive/* route is behind owner auth, the
// single-file proxy must not become a general "read any file in my Drive" hole.
// A file may only be streamed if it lives under one of the user's configured
// (enabled) folders. When NO folders are configured (keyword-fallback mode) we
// can't scope by folder, so we allow it — the owner-auth gate still applies.
async function getParents(token: string, id: string): Promise<string[]> {
  const r = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=parents&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!r.ok) return [];
  const d = (await r.json()) as { parents?: string[] };
  return Array.isArray(d.parents) ? d.parents : [];
}

async function isFileUnderConfiguredFolders(token: string, fileId: string): Promise<boolean> {
  const config = await db
    .select()
    .from(googleDriveFolderConfigTable)
    .where(eq(googleDriveFolderConfigTable.enabled, true));
  const roots = new Set(config.map((c) => c.folderId).filter(Boolean));
  if (roots.size === 0) return true; // no folder scoping configured → owner-auth only
  const seen = new Set<string>();
  let frontier = await getParents(token, fileId);
  let budget = 100; // cap the upward walk so a deep/cyclic tree can't hang the request
  while (frontier.length > 0 && budget > 0) {
    const next: string[] = [];
    for (const p of frontier) {
      if (roots.has(p)) return true;
      if (seen.has(p)) continue;
      seen.add(p);
      if (--budget <= 0) break;
      next.push(...(await getParents(token, p)));
    }
    frontier = next;
  }
  return false;
}

// ── Stream a single Drive file's bytes ───────────────────────────────────────
router.get("/drive/file/:fileId", async (req, res) => {
  try {
    const token = await getValidAccessToken();
    if (!(await isFileUnderConfiguredFolders(token, req.params.fileId))) {
      res.status(403).json({ code: "FILE_NOT_ALLOWED" });
      return;
    }
    const r = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(req.params.fileId)}?alt=media`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!r.ok) {
      res.status(r.status).end();
      return;
    }
    res.setHeader("Content-Type", r.headers.get("content-type") ?? "application/octet-stream");
    res.setHeader("Cache-Control", "private, max-age=3600");
    const buf = Buffer.from(await r.arrayBuffer());
    res.send(buf);
  } catch (e) {
    if (e instanceof DriveNotConnectedError) {
      res.status(401).json({ code: "DRIVE_NOT_CONNECTED" });
      return;
    }
    req.log.error({ err: e }, "drive file fetch failed");
    res.status(500).end();
  }
});

// ── Folder picker: list subfolders of a parent (default Drive root) ──────────
router.get("/drive/folders", async (req, res) => {
  try {
    const token = await getValidAccessToken();
    const parentId =
      typeof req.query.parentId === "string" && req.query.parentId ? req.query.parentId : "root";
    const children = await listChildren(token, parentId);
    const folders = children
      .filter((c) => c.mimeType === FOLDER_MIME)
      .map((f) => ({ id: f.id, name: f.name }));
    res.json({ parentId, folders });
  } catch (e) {
    handleDriveError(req, res, e);
  }
});

// ── Folder → category configuration (replace-all on PUT) ─────────────────────
router.get("/drive/folder-config", async (req, res) => {
  try {
    const rows = await db.select().from(googleDriveFolderConfigTable);
    res.json({
      folders: rows.map((r) => ({
        id: r.id,
        category: r.category,
        folderId: r.folderId,
        folderName: r.folderName,
        path: parsePath(r.path),
        enabled: r.enabled,
      })),
    });
  } catch (e) {
    req.log.error({ err: e }, "folder-config get failed");
    res.status(500).json({ error: e instanceof Error ? e.message : "error" });
  }
});

router.put("/drive/folder-config", async (req, res) => {
  try {
    const body = req.body as {
      folders?: Array<{ category: string; folderId: string; folderName: string; path?: string[] }>;
    };
    const incoming = Array.isArray(body.folders) ? body.folders : [];
    // Validate + dedupe by category+folderId (unique index in DB).
    const seen = new Set<string>();
    const cleaned = incoming.filter((f) => {
      if (!VALID_CATEGORIES.includes(f.category as Category) || !f.folderId || !f.folderName)
        return false;
      const key = `${f.category}::${f.folderId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    await db.transaction(async (tx) => {
      await tx.delete(googleDriveFolderConfigTable);
      if (cleaned.length > 0) {
        await tx.insert(googleDriveFolderConfigTable).values(
          cleaned.map((f) => ({
            category: f.category,
            folderId: f.folderId,
            folderName: f.folderName,
            path: f.path ? JSON.stringify(f.path) : null,
            enabled: true,
          })),
        );
      }
    });

    res.json({ ok: true, count: cleaned.length });
  } catch (e) {
    req.log.error({ err: e }, "folder-config put failed");
    res.status(500).json({ error: e instanceof Error ? e.message : "error" });
  }
});

export default router;
