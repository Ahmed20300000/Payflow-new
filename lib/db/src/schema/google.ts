import { pgTable, text, serial, boolean, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

// Single-row store (id = 'primary') for the app owner's Google OAuth tokens.
// Refresh/access tokens are stored AES-256-GCM encrypted (see api-server lib/googleAuth).
export const googleOauthTokensTable = pgTable("google_oauth_tokens", {
  id: text("id").primaryKey().default("primary"),
  encryptedRefreshToken: text("encrypted_refresh_token").notNull(),
  encryptedAccessToken: text("encrypted_access_token"),
  expiryDate: timestamp("expiry_date", { withTimezone: true }),
  scope: text("scope"),
  tokenType: text("token_type"),
  connectedEmail: text("connected_email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertGoogleOauthTokenSchema = createInsertSchema(googleOauthTokensTable).omit({
  createdAt: true,
  updatedAt: true,
});
export type InsertGoogleOauthToken = z.infer<typeof insertGoogleOauthTokenSchema>;
export type GoogleOauthToken = typeof googleOauthTokensTable.$inferSelect;

// User-selected Drive folders mapped to an import category. `path` is a JSON
// string of the folder-name breadcrumb (display only).
export const googleDriveFolderConfigTable = pgTable("google_drive_folder_config", {
  id: serial("id").primaryKey(),
  category: text("category").notNull(), // 'receipts' | 'statements' | 'photos'
  folderId: text("folder_id").notNull(),
  folderName: text("folder_name").notNull(),
  path: text("path"),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertGoogleDriveFolderConfigSchema = createInsertSchema(
  googleDriveFolderConfigTable,
).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertGoogleDriveFolderConfig = z.infer<typeof insertGoogleDriveFolderConfigSchema>;
export type GoogleDriveFolderConfig = typeof googleDriveFolderConfigTable.$inferSelect;
