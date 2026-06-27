import { Router, type IRouter } from "express";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  insertPayflowReceiptFileSchema,
  insertPayflowReceiptSchema,
  insertPayflowBankStatementFileSchema,
  insertPayflowBankStatementRowSchema,
  payflowReceiptFilesTable,
  payflowReceiptsTable,
  payflowBankStatementFilesTable,
  payflowBankStatementRowsTable,
} from "@workspace/db";

const router: IRouter = Router();

function iso<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  for (const k of Object.keys(out)) {
    const v = out[k];
    if (v instanceof Date) out[k] = v.toISOString();
  }
  return out as T;
}

router.get("/payflow/receipts", async (req, res) => {
  try {
    const [files, receipts] = await Promise.all([
      db.select().from(payflowReceiptFilesTable).orderBy(payflowReceiptFilesTable.createdAt),
      db.select().from(payflowReceiptsTable).orderBy(payflowReceiptsTable.createdAt),
    ]);
    res.json({ files: files.map(iso), receipts: receipts.map(iso) });
  } catch (err) {
    req.log.error(err, "Error listing central receipts");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/payflow/receipts/bulk", async (req, res) => {
  try {
    const body = req.body as { files?: unknown[]; receipts?: unknown[] };
    const files = Array.isArray(body.files) ? body.files : [];
    const receipts = Array.isArray(body.receipts) ? body.receipts : [];
    const parsedFiles = files.map((x) => insertPayflowReceiptFileSchema.parse(x));
    const parsedReceipts = receipts.map((x) => insertPayflowReceiptSchema.parse(x));
    if (parsedFiles.length) {
      await db.insert(payflowReceiptFilesTable).values(parsedFiles).onConflictDoNothing();
    }
    if (parsedReceipts.length) {
      await db.insert(payflowReceiptsTable).values(parsedReceipts).onConflictDoNothing();
    }
    res.status(201).json({ files: parsedFiles.length, receipts: parsedReceipts.length });
  } catch (err) {
    req.log.error(err, "Error bulk saving central receipts");
    res.status(400).json({ error: err instanceof Error ? err.message : "Bad request" });
  }
});

router.delete("/payflow/receipts/:id", async (req, res) => {
  try {
    await db.delete(payflowReceiptsTable).where(eq(payflowReceiptsTable.id, req.params.id));
    res.status(204).end();
  } catch (err) {
    req.log.error(err, "Error deleting central receipt");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/payflow/bank-statements", async (req, res) => {
  try {
    const [files, rows] = await Promise.all([
      db.select().from(payflowBankStatementFilesTable).orderBy(payflowBankStatementFilesTable.uploadedAt),
      db.select().from(payflowBankStatementRowsTable).orderBy(payflowBankStatementRowsTable.createdAt),
    ]);
    res.json({ files: files.map(iso), rows: rows.map(iso) });
  } catch (err) {
    req.log.error(err, "Error listing central bank statements");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/payflow/bank-statements/bulk", async (req, res) => {
  try {
    const body = req.body as { files?: unknown[]; rows?: unknown[] };
    const files = Array.isArray(body.files) ? body.files : [];
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const parsedFiles = files.map((x) => insertPayflowBankStatementFileSchema.parse(x));
    const parsedRows = rows.map((x) => insertPayflowBankStatementRowSchema.parse(x));
    if (parsedFiles.length) {
      await db.insert(payflowBankStatementFilesTable).values(parsedFiles).onConflictDoNothing();
    }
    if (parsedRows.length) {
      await db.insert(payflowBankStatementRowsTable).values(parsedRows).onConflictDoNothing();
    }
    res.status(201).json({ files: parsedFiles.length, rows: parsedRows.length });
  } catch (err) {
    req.log.error(err, "Error bulk saving central bank statements");
    res.status(400).json({ error: err instanceof Error ? err.message : "Bad request" });
  }
});

router.delete("/payflow/bank-statements/files/:id", async (req, res) => {
  try {
    const rows = await db.select({ id: payflowBankStatementRowsTable.id }).from(payflowBankStatementRowsTable).where(eq(payflowBankStatementRowsTable.fileId, req.params.id));
    if (rows.length) await db.delete(payflowBankStatementRowsTable).where(inArray(payflowBankStatementRowsTable.id, rows.map((r) => r.id)));
    await db.delete(payflowBankStatementFilesTable).where(eq(payflowBankStatementFilesTable.id, req.params.id));
    res.status(204).end();
  } catch (err) {
    req.log.error(err, "Error deleting central bank statement file");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
