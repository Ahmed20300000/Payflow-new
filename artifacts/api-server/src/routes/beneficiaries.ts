import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, beneficiariesTable, insertBeneficiarySchema } from "@workspace/db";

const router: IRouter = Router();

function serialize<T extends { createdAt: Date }>(row: T) {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

router.get("/beneficiaries", async (req, res) => {
  try {
    const items = await db
      .select()
      .from(beneficiariesTable)
      .orderBy(beneficiariesTable.createdAt);
    res.json(items.map(serialize));
  } catch (err) {
    req.log.error(err, "Error listing beneficiaries");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/beneficiaries", async (req, res) => {
  try {
    const parsed = insertBeneficiarySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues });
      return;
    }
    const [item] = await db
      .insert(beneficiariesTable)
      .values(parsed.data)
      .returning();
    res.status(201).json(serialize(item));
  } catch (err) {
    req.log.error(err, "Error creating beneficiary");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/beneficiaries/:id", async (req, res) => {
  try {
    const parsed = insertBeneficiarySchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues });
    }
    const [item] = await db
      .update(beneficiariesTable)
      .set(parsed.data)
      .where(eq(beneficiariesTable.id, req.params.id))
      .returning();
    if (!item) return res.status(404).json({ error: "Not found" });
    res.json(serialize(item));
  } catch (err) {
    req.log.error(err, "Error updating beneficiary");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/beneficiaries/:id", async (req, res) => {
  try {
    const [item] = await db
      .delete(beneficiariesTable)
      .where(eq(beneficiariesTable.id, req.params.id))
      .returning();
    if (!item) return res.status(404).json({ error: "Not found" });
    res.status(204).end();
  } catch (err) {
    req.log.error(err, "Error deleting beneficiary");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
