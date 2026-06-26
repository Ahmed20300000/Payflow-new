import { Router, type IRouter } from "express";
import { db, salesTable, insertSaleSchema } from "@workspace/db";
import { eq } from "drizzle-orm";

const router: IRouter = Router();

router.get("/sales", async (req, res) => {
  try {
    const items = await db.select().from(salesTable).orderBy(salesTable.createdAt);
    res.json(items.map((item) => ({
      ...item,
      unitPrice: parseFloat(item.unitPrice),
      totalAmount: parseFloat(item.totalAmount),
      createdAt: item.createdAt.toISOString(),
    })));
  } catch (err) {
    req.log.error(err, "Error listing sales");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/sales", async (req, res) => {
  try {
    const body = {
      ...req.body,
      orderNumber: req.body.orderNumber || `SO-${Date.now()}`,
      totalAmount: String(Number(req.body.unitPrice) * Number(req.body.quantity)),
    };
    const parsed = insertSaleSchema.safeParse(body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues });
      return;
    }
    const [item] = await db.insert(salesTable).values(parsed.data).returning();
    res.status(201).json({
      ...item,
      unitPrice: parseFloat(item.unitPrice),
      totalAmount: parseFloat(item.totalAmount),
      createdAt: item.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error(err, "Error creating sale");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
