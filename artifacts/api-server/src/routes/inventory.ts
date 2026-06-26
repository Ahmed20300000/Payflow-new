import { Router, type IRouter } from "express";
import { db, inventoryTable, insertInventorySchema } from "@workspace/db";
import { eq } from "drizzle-orm";

const router: IRouter = Router();

router.get("/inventory", async (req, res) => {
  try {
    const items = await db.select().from(inventoryTable).orderBy(inventoryTable.createdAt);
    res.json(items.map((item) => ({
      ...item,
      purchasePrice: parseFloat(item.purchasePrice),
      sellingPrice: parseFloat(item.sellingPrice),
      createdAt: item.createdAt.toISOString(),
    })));
  } catch (err) {
    req.log.error(err, "Error listing inventory");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/inventory", async (req, res) => {
  try {
    const parsed = insertInventorySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues });
    const [item] = await db.insert(inventoryTable).values(parsed.data).returning();
    res.status(201).json({
      ...item,
      purchasePrice: parseFloat(item.purchasePrice),
      sellingPrice: parseFloat(item.sellingPrice),
      createdAt: item.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error(err, "Error creating inventory item");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/inventory/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const parsed = insertInventorySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues });
    const [item] = await db.update(inventoryTable).set(parsed.data).where(eq(inventoryTable.id, id)).returning();
    if (!item) return res.status(404).json({ error: "Not found" });
    res.json({
      ...item,
      purchasePrice: parseFloat(item.purchasePrice),
      sellingPrice: parseFloat(item.sellingPrice),
      createdAt: item.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error(err, "Error updating inventory item");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/inventory/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await db.delete(inventoryTable).where(eq(inventoryTable.id, id));
    res.status(204).send();
  } catch (err) {
    req.log.error(err, "Error deleting inventory item");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
