import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { inventoryTable, purchasesTable, salesTable, employeesTable, transactionsTable } from "@workspace/db";
import { eq, sql, and } from "drizzle-orm";

const router: IRouter = Router();

router.get("/dashboard/kpis", async (req, res) => {
  try {
    const [salesRows] = await db
      .select({ total: sql<string>`COALESCE(SUM(total_amount), 0)` })
      .from(salesTable)
      .where(eq(salesTable.status, "delivered"));
    const totalRevenue = parseFloat(salesRows?.total ?? "0");

    const [expenseRows] = await db
      .select({ total: sql<string>`COALESCE(SUM(amount), 0)` })
      .from(transactionsTable)
      .where(eq(transactionsTable.type, "expense"));
    const totalExpenses = parseFloat(expenseRows?.total ?? "0");

    const [ordersCount] = await db
      .select({ count: sql<string>`COUNT(*)` })
      .from(salesTable);
    const totalOrders = parseInt(ordersCount?.count ?? "0");

    const [pendingPurchasesCount] = await db
      .select({ count: sql<string>`COUNT(*)` })
      .from(purchasesTable)
      .where(eq(purchasesTable.status, "pending"));
    const pendingPurchases = parseInt(pendingPurchasesCount?.count ?? "0");

    const [employeeCount] = await db
      .select({ count: sql<string>`COUNT(*)` })
      .from(employeesTable)
      .where(eq(employeesTable.status, "active"));
    const totalEmployees = parseInt(employeeCount?.count ?? "0");

    const [lowStockCount] = await db
      .select({ count: sql<string>`COUNT(*)` })
      .from(inventoryTable)
      .where(eq(inventoryTable.status, "low_stock"));
    const lowStockItems = parseInt(lowStockCount?.count ?? "0");

    const [customerCount] = await db
      .select({ count: sql<string>`COUNT(*)` })
      .from(salesTable);
    const totalCustomers = parseInt(customerCount?.count ?? "0");

    res.json({
      totalRevenue,
      totalExpenses,
      netProfit: totalRevenue - totalExpenses,
      totalOrders,
      pendingPurchases,
      totalEmployees,
      lowStockItems,
      totalCustomers,
    });
  } catch (err) {
    req.log.error(err, "Error fetching KPIs");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/dashboard/sales-chart", async (req, res) => {
  try {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const currentYear = new Date().getFullYear();

    const chartData = months.map((month, i) => {
      const monthStr = String(i + 1).padStart(2, "0");
      const prefix = `${currentYear}-${monthStr}`;
      return { month, prefix };
    });

    const salesByMonth = await db
      .select({
        month: sql<string>`TO_CHAR(created_at, 'YYYY-MM')`,
        revenue: sql<string>`COALESCE(SUM(total_amount), 0)`,
      })
      .from(salesTable)
      .groupBy(sql`TO_CHAR(created_at, 'YYYY-MM')`);

    const expensesByMonth = await db
      .select({
        month: sql<string>`TO_CHAR(created_at, 'YYYY-MM')`,
        expenses: sql<string>`COALESCE(SUM(amount), 0)`,
      })
      .from(transactionsTable)
      .where(eq(transactionsTable.type, "expense"))
      .groupBy(sql`TO_CHAR(created_at, 'YYYY-MM')`);

    const result = chartData.map(({ month, prefix }) => {
      const salesRow = salesByMonth.find((r) => r.month === prefix);
      const expRow = expensesByMonth.find((r) => r.month === prefix);
      return {
        month,
        revenue: parseFloat(salesRow?.revenue ?? "0"),
        expenses: parseFloat(expRow?.expenses ?? "0"),
      };
    });

    res.json(result);
  } catch (err) {
    req.log.error(err, "Error fetching chart data");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
