import { pgTable, serial, text, numeric, integer, pgEnum, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const salesStatusEnum = pgEnum("sales_status", ["pending", "confirmed", "shipped", "delivered", "cancelled"]);

export const salesTable = pgTable("sales", {
  id: serial("id").primaryKey(),
  orderNumber: text("order_number").notNull(),
  productName: text("product_name").notNull(),
  quantity: integer("quantity").notNull().default(1),
  unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull(),
  totalAmount: numeric("total_amount", { precision: 12, scale: 2 }).notNull(),
  customerId: integer("customer_id"),
  customerName: text("customer_name").notNull().default(""),
  status: salesStatusEnum("status").notNull().default("pending"),
  orderDate: text("order_date").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertSaleSchema = createInsertSchema(salesTable).omit({ id: true, createdAt: true });
export type InsertSale = z.infer<typeof insertSaleSchema>;
export type Sale = typeof salesTable.$inferSelect;
