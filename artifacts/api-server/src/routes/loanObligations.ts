import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, loanObligationsTable, insertLoanObligationSchema } from "@workspace/db";
import { excludedSet } from "../lib/upsert";

const router: IRouter = Router();

function serialize<T extends { createdAt: Date; updatedAt: Date }>(row: T) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const conflictSet = excludedSet(loanObligationsTable);

router.get("/loan-obligations", async (req, res) => {
  try {
    const items = await db
      .select()
      .from(loanObligationsTable)
      .orderBy(loanObligationsTable.createdAt);
    res.json(items.map(serialize));
  } catch (err) {
    req.log.error(err, "Error listing loan obligations");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Single upsert (create OR update by client-supplied id).
router.post("/loan-obligations", async (req, res) => {
  try {
    const parsed = insertLoanObligationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues });
      return;
    }
    const [item] = await db
      .insert(loanObligationsTable)
      .values({ ...parsed.data, updatedAt: new Date() })
      .onConflictDoUpdate({ target: loanObligationsTable.id, set: conflictSet })
      .returning();
    res.status(201).json(serialize(item));
  } catch (err) {
    req.log.error(err, "Error upserting loan obligation");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Bulk upsert — used by the one-time local→server migration. Idempotent by id.
const bulkSchema = z.array(insertLoanObligationSchema).max(5000);
router.post("/loan-obligations/bulk-upsert", async (req, res) => {
  try {
    const parsed = bulkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues });
      return;
    }
    if (parsed.data.length === 0) {
      res.json([]);
      return;
    }
    const now = new Date();
    const rows = parsed.data.map((r) => ({ ...r, updatedAt: now }));
    const result = await db
      .insert(loanObligationsTable)
      .values(rows)
      .onConflictDoUpdate({ target: loanObligationsTable.id, set: conflictSet })
      .returning();
    res.json(result.map(serialize));
  } catch (err) {
    req.log.error(err, "Error bulk-upserting loan obligations");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/loan-obligations/:id", async (req, res) => {
  try {
    const parsed = insertLoanObligationSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues });
      return;
    }
    const [item] = await db
      .update(loanObligationsTable)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(loanObligationsTable.id, req.params.id))
      .returning();
    if (!item) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.json(serialize(item));
  } catch (err) {
    req.log.error(err, "Error updating loan obligation");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/loan-obligations/:id", async (req, res) => {
  try {
    const [item] = await db
      .delete(loanObligationsTable)
      .where(eq(loanObligationsTable.id, req.params.id))
      .returning();
    if (!item) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.status(204).end();
  } catch (err) {
    req.log.error(err, "Error deleting loan obligation");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
