import { integer, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const payflowReceiptFilesTable = pgTable("payflow_receipt_files", {
  id: uuid("id").primaryKey().defaultRandom(),
  documentName: text("document_name").notNull(),
  mime: text("mime").notNull().default(""),
  size: integer("size").notNull().default(0),
  storagePath: text("storage_path"),
  fileHash: text("file_hash"),
  originalFileHash: text("original_file_hash"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const payflowReceiptsTable = pgTable("payflow_receipts", {
  id: uuid("id").primaryKey().defaultRandom(),
  fileId: uuid("file_id").references(() => payflowReceiptFilesTable.id),
  date: text("date").notNull().default(""),
  operationType: text("operation_type").notNull().default(""),
  senderName: text("sender_name").notNull().default(""),
  senderAccount: text("sender_account").notNull().default(""),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull().default("0"),
  recipientName: text("recipient_name").notNull().default(""),
  recipientAccount: text("recipient_account").notNull().default(""),
  costCenter: text("cost_center").notNull().default(""),
  referenceNumber: text("reference_number").notNull().default(""),
  phone: text("phone").notNull().default(""),
  documentName: text("document_name").notNull().default(""),
  dedupStatus: text("dedup_status").notNull().default("valid"),
  dedupReviewReason: text("dedup_review_reason"),
  aiStatus: text("ai_status"),
  aiAttemptedAt: timestamp("ai_attempted_at"),
  aiError: text("ai_error"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const payflowBankStatementFilesTable = pgTable("payflow_bank_statement_files", {
  id: uuid("id").primaryKey().defaultRandom(),
  fileName: text("file_name").notNull(),
  mime: text("mime").notNull().default(""),
  bankName: text("bank_name"),
  accountLabel: text("account_label"),
  accountHolder: text("account_holder"),
  accountNumber: text("account_number"),
  iban: text("iban"),
  rowCount: integer("row_count").notNull().default(0),
  storagePath: text("storage_path"),
  fileHash: text("file_hash"),
  uploadedAt: timestamp("uploaded_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const payflowBankStatementRowsTable = pgTable("payflow_bank_statement_rows", {
  id: uuid("id").primaryKey().defaultRandom(),
  fileId: uuid("file_id").notNull().references(() => payflowBankStatementFilesTable.id),
  date: text("date").notNull().default(""),
  description: text("description").notNull().default(""),
  debit: numeric("debit", { precision: 14, scale: 2 }).notNull().default("0"),
  credit: numeric("credit", { precision: 14, scale: 2 }).notNull().default("0"),
  balance: numeric("balance", { precision: 14, scale: 2 }).notNull().default("0"),
  referenceNumber: text("reference_number").notNull().default(""),
  counterparty: text("counterparty").notNull().default(""),
  counterpartyAccount: text("counterparty_account").notNull().default(""),
  operationType: text("operation_type"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertPayflowReceiptFileSchema = createInsertSchema(payflowReceiptFilesTable).omit({ createdAt: true, updatedAt: true });
export const insertPayflowReceiptSchema = createInsertSchema(payflowReceiptsTable).omit({ createdAt: true, updatedAt: true });
export const insertPayflowBankStatementFileSchema = createInsertSchema(payflowBankStatementFilesTable).omit({ createdAt: true, updatedAt: true });
export const insertPayflowBankStatementRowSchema = createInsertSchema(payflowBankStatementRowsTable).omit({ createdAt: true, updatedAt: true });

export type InsertPayflowReceiptFile = z.infer<typeof insertPayflowReceiptFileSchema>;
export type InsertPayflowReceipt = z.infer<typeof insertPayflowReceiptSchema>;
export type InsertPayflowBankStatementFile = z.infer<typeof insertPayflowBankStatementFileSchema>;
export type InsertPayflowBankStatementRow = z.infer<typeof insertPayflowBankStatementRowSchema>;
