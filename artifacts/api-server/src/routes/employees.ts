import { Router, type IRouter } from "express";
import { db, employeesTable, insertEmployeeSchema } from "@workspace/db";

const router: IRouter = Router();

router.get("/employees", async (req, res) => {
  try {
    const items = await db.select().from(employeesTable).orderBy(employeesTable.createdAt);
    res.json(items.map((item) => ({
      ...item,
      salary: parseFloat(item.salary),
      createdAt: item.createdAt.toISOString(),
    })));
  } catch (err) {
    req.log.error(err, "Error listing employees");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/employees", async (req, res) => {
  try {
    const parsed = insertEmployeeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues });
      return;
    }
    const [item] = await db.insert(employeesTable).values(parsed.data).returning();
    res.status(201).json({
      ...item,
      salary: parseFloat(item.salary),
      createdAt: item.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error(err, "Error creating employee");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
