import { Router, type IRouter } from "express";
import { db, customersTable, insertCustomerSchema } from "@workspace/db";

const router: IRouter = Router();

router.get("/customers", async (req, res) => {
  try {
    const items = await db.select().from(customersTable).orderBy(customersTable.createdAt);
    res.json(items.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })));
  } catch (err) {
    req.log.error(err, "Error listing customers");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/customers", async (req, res) => {
  try {
    const parsed = insertCustomerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues });
      return;
    }
    const [item] = await db.insert(customersTable).values(parsed.data).returning();
    res.status(201).json({ ...item, createdAt: item.createdAt.toISOString() });
  } catch (err) {
    req.log.error(err, "Error creating customer");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
