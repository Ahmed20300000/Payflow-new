import {
  pgTable,
  text,
  timestamp,
  doublePrecision,
  integer,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

// Loan obligations (التزامات القروض). Client-supplied `id` (text) primary key so
// row IDs — and the IndexedDB blob keyed by the same id — stay valid across the
// device-local → server migration. Mirrors the `Loan` interface in the SPA.
export const loanObligationsTable = pgTable("aqar_loan_obligations", {
  id: text("id").primaryKey(),
  date: text("date").notNull().default(""),
  funder: text("funder").notNull().default(""),
  borrower: text("borrower").notNull().default(""),
  amount: doublePrecision("amount").notNull().default(0),
  interestRate: doublePrecision("interest_rate").notNull().default(0),
  paymentMethod: text("payment_method").notNull().default("monthly"),
  installmentValue: doublePrecision("installment_value").notNull().default(0),
  installmentCount: integer("installment_count").notNull().default(0),
  firstInstallment: text("first_installment").notNull().default(""),
  lastInstallment: text("last_installment").notNull().default(""),
  status: text("status").notNull().default("regular"),
  phone: text("phone").notNull().default(""),
  notes: text("notes").notNull().default(""),
  receiptName: text("receipt_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertLoanObligationSchema = createInsertSchema(loanObligationsTable).omit({
  createdAt: true,
  updatedAt: true,
});
export type InsertLoanObligation = z.infer<typeof insertLoanObligationSchema>;
export type LoanObligation = typeof loanObligationsTable.$inferSelect;
