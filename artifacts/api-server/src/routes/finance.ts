import { Router, type IRouter } from "express";
import { db, transactionsTable, insertTransactionSchema } from "@workspace/db";

const router: IRouter = Router();

router.get("/finance/transactions", async (req, res) => {
  try {
    const items = await db.select().from(transactionsTable).orderBy(transactionsTable.createdAt);
    res.json(items.map((item) => ({
      ...item,
      amount: parseFloat(item.amount),
      createdAt: item.createdAt.toISOString(),
    })));
  } catch (err) {
    req.log.error(err, "Error listing transactions");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/finance/transactions", async (req, res) => {
  try {
    const parsed = insertTransactionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues });
      return;
    }
    const [item] = await db.insert(transactionsTable).values(parsed.data).returning();
    res.status(201).json({
      ...item,
      amount: parseFloat(item.amount),
      createdAt: item.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error(err, "Error creating transaction");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
