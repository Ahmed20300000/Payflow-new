import { Router, type IRouter } from "express";
import { db, suppliersTable, insertSupplierSchema } from "@workspace/db";

const router: IRouter = Router();

router.get("/suppliers", async (req, res) => {
  try {
    const items = await db.select().from(suppliersTable).orderBy(suppliersTable.createdAt);
    res.json(items.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })));
  } catch (err) {
    req.log.error(err, "Error listing suppliers");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/suppliers", async (req, res) => {
  try {
    const parsed = insertSupplierSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues });
      return;
    }
    const [item] = await db.insert(suppliersTable).values(parsed.data).returning();
    res.status(201).json({ ...item, createdAt: item.createdAt.toISOString() });
  } catch (err) {
    req.log.error(err, "Error creating supplier");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
