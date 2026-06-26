import { pgTable, serial, text, numeric, integer, pgEnum, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const purchaseStatusEnum = pgEnum("purchase_status", ["pending", "approved", "received", "cancelled"]);

export const purchasesTable = pgTable("purchases", {
  id: serial("id").primaryKey(),
  orderNumber: text("order_number").notNull(),
  productName: text("product_name").notNull(),
  productNameAr: text("product_name_ar").notNull().default(""),
  modelNumber: text("model_number").notNull(),
  purchasePrice: numeric("purchase_price", { precision: 12, scale: 2 }).notNull(),
  quantity: integer("quantity").notNull().default(1),
  totalAmount: numeric("total_amount", { precision: 12, scale: 2 }).notNull(),
  supplierId: integer("supplier_id"),
  supplierName: text("supplier_name").notNull().default(""),
  status: purchaseStatusEnum("status").notNull().default("pending"),
  orderDate: text("order_date").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertPurchaseSchema = createInsertSchema(purchasesTable).omit({ id: true, createdAt: true });
export type InsertPurchase = z.infer<typeof insertPurchaseSchema>;
export type Purchase = typeof purchasesTable.$inferSelect;
