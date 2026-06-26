import { Router, type IRouter } from "express";
import { db, purchasesTable, insertPurchaseSchema } from "@workspace/db";
import { eq } from "drizzle-orm";

const router: IRouter = Router();

router.get("/purchases", async (req, res) => {
  try {
    const items = await db.select().from(purchasesTable).orderBy(purchasesTable.createdAt);
    res.json(items.map((item) => ({
      ...item,
      purchasePrice: parseFloat(item.purchasePrice),
      totalAmount: parseFloat(item.totalAmount),
      createdAt: item.createdAt.toISOString(),
    })));
  } catch (err) {
    req.log.error(err, "Error listing purchases");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/purchases", async (req, res) => {
  try {
    const body = {
      ...req.body,
      orderNumber: req.body.orderNumber || `PO-${Date.now()}`,
      totalAmount: String(Number(req.body.purchasePrice) * Number(req.body.quantity)),
    };
    const parsed = insertPurchaseSchema.safeParse(body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues });
    const [item] = await db.insert(purchasesTable).values(parsed.data).returning();
    res.status(201).json({
      ...item,
      purchasePrice: parseFloat(item.purchasePrice),
      totalAmount: parseFloat(item.totalAmount),
      createdAt: item.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error(err, "Error creating purchase");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/purchases/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const body = {
      ...req.body,
      orderNumber: req.body.orderNumber || `PO-${Date.now()}`,
      totalAmount: String(Number(req.body.purchasePrice) * Number(req.body.quantity)),
    };
    const parsed = insertPurchaseSchema.safeParse(body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues });
    const [item] = await db.update(purchasesTable).set(parsed.data).where(eq(purchasesTable.id, id)).returning();
    if (!item) return res.status(404).json({ error: "Not found" });
    res.json({
      ...item,
      purchasePrice: parseFloat(item.purchasePrice),
      totalAmount: parseFloat(item.totalAmount),
      createdAt: item.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error(err, "Error updating purchase");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/purchases/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await db.delete(purchasesTable).where(eq(purchasesTable.id, id));
    res.status(204).send();
  } catch (err) {
    req.log.error(err, "Error deleting purchase");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
