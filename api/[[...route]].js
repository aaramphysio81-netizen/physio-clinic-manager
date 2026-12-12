var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// server/_core/index.ts
import "dotenv/config";
import { execFile as execFile2 } from "node:child_process";
import { promisify as promisify2 } from "node:util";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { trpcServer } from "@hono/trpc-server";

// server/routers.ts
import { execFile } from "node:child_process";
import crypto3 from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { TRPCError as TRPCError3 } from "@trpc/server";
import { compare as compare2, hash as bcryptHash2 } from "bcryptjs";
import { asc as asc4, eq as eq6 } from "drizzle-orm";

// server/_core/db.ts
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleHttp } from "drizzle-orm/neon-http";
import { drizzle as drizzleTcp } from "drizzle-orm/node-postgres";
import pg from "pg";

// drizzle/schema.ts
var schema_exports = {};
__export(schema_exports, {
  admissions: () => admissions,
  bills: () => bills,
  expenses: () => expenses,
  files: () => files,
  fiscalYears: () => fiscalYears,
  journalEntries: () => journalEntries,
  journalLines: () => journalLines,
  ledgers: () => ledgers,
  opdPackages: () => opdPackages,
  opdPatientItems: () => opdPatientItems,
  opdServices: () => opdServices,
  opdVisits: () => opdVisits,
  patients: () => patients,
  purchaseBills: () => purchaseBills,
  purchaseItems: () => purchaseItems,
  receipts: () => receipts,
  salesBills: () => salesBills,
  salesItems: () => salesItems,
  settings: () => settings,
  tradeItems: () => tradeItems,
  users: () => users
});
import {
  pgTable,
  uuid,
  text,
  timestamp,
  index,
  uniqueIndex,
  bigint,
  integer,
  boolean,
  numeric,
  date
} from "drizzle-orm/pg-core";
var users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    username: text("username").notNull(),
    email: text("email"),
    // optional when signing in / creating users by username + password
    passwordHash: text("password_hash"),
    // null for SSO-linked users (future)
    name: text("name"),
    role: text("role").notNull().default("viewer"),
    // 'owner' | 'admin' | 'staff' | 'viewer'
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    uniqueIndex("users_username_uq").on(t2.username),
    index("users_email_idx").on(t2.email)
  ]
);
var files = pgTable(
  "files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull().unique(),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    contentType: text("content_type"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [index("files_owner_idx").on(t2.ownerId), index("files_created_idx").on(t2.createdAt)]
);
var fiscalYears = pgTable(
  "fiscal_years",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    // e.g. '2083/84'
    label: text("label").notNull(),
    // e.g. 'FY 2083/84 BS'
    startBs: text("start_bs").notNull(),
    // e.g. '2083-04-01'
    startDateAd: date("start_date_ad", { mode: "string" }).notNull(),
    endDateAd: date("end_date_ad", { mode: "string" }),
    status: text("status").notNull().default("open"),
    // 'open' | 'closed'
    isActive: boolean("is_active").notNull().default(false),
    rolledOverFrom: text("rolled_over_from"),
    rolledOverAt: timestamp("rolled_over_at", { withTimezone: true }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("fiscal_years_owner_idx").on(t2.ownerId),
    uniqueIndex("fiscal_years_owner_code_uq").on(t2.ownerId, t2.code)
  ]
);
var patients = pgTable(
  "patients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    // e.g. PT-0001
    fullName: text("full_name").notNull(),
    age: integer("age"),
    sex: text("sex"),
    // male | female | other
    phone: text("phone"),
    address: text("address"),
    complaint: text("complaint"),
    notes: text("notes"),
    stage: text("stage").notNull().default("registered"),
    // registered | opd | ipd | discharged
    registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("patients_owner_idx").on(t2.ownerId),
    index("patients_owner_stage_idx").on(t2.ownerId, t2.stage)
  ]
);
var admissions = pgTable(
  "admissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id").notNull().references(() => patients.id, { onDelete: "cascade" }),
    admittedAt: date("admitted_at", { mode: "string" }).notNull(),
    dischargedAt: date("discharged_at", { mode: "string" }),
    roomType: text("room_type").notNull().default("non_ac"),
    // 'ac' | 'non_ac'
    ratePerDay: numeric("rate_per_day", { precision: 12, scale: 2 }).notNull().default("0"),
    foodIncluded: boolean("food_included").notNull().default(false),
    foodRatePerDay: numeric("food_rate_per_day", { precision: 12, scale: 2 }).notNull().default("0"),
    bedWard: text("bed_ward"),
    admittingNotes: text("admitting_notes"),
    status: text("status").notNull().default("active"),
    // active | closed
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("admissions_owner_idx").on(t2.ownerId),
    index("admissions_patient_idx").on(t2.patientId),
    index("admissions_owner_status_idx").on(t2.ownerId, t2.status)
  ]
);
var opdVisits = pgTable(
  "opd_visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id").notNull().references(() => patients.id, { onDelete: "cascade" }),
    visitAt: timestamp("visit_at", { withTimezone: true }).notNull().defaultNow(),
    fee: numeric("fee", { precision: 12, scale: 2 }).notNull().default("0"),
    treatmentNotes: text("treatment_notes"),
    sessionsPlanned: integer("sessions_planned"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("opd_owner_idx").on(t2.ownerId),
    index("opd_patient_idx").on(t2.patientId)
  ]
);
var opdServices = pgTable(
  "opd_services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    rate: numeric("rate", { precision: 12, scale: 2 }).notNull().default("0"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [index("opd_services_owner_idx").on(t2.ownerId)]
);
var opdPackages = pgTable(
  "opd_packages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    sessionsIncluded: integer("sessions_included").notNull().default(1),
    price: numeric("price", { precision: 12, scale: 2 }).notNull().default("0"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [index("opd_packages_owner_idx").on(t2.ownerId)]
);
var opdPatientItems = pgTable(
  "opd_patient_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id").notNull().references(() => patients.id, { onDelete: "cascade" }),
    opdVisitId: uuid("opd_visit_id").references(() => opdVisits.id, { onDelete: "set null" }),
    itemType: text("item_type").notNull(),
    // 'service' | 'package'
    serviceId: uuid("service_id").references(() => opdServices.id, { onDelete: "set null" }),
    packageId: uuid("package_id").references(() => opdPackages.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    quantity: integer("quantity").notNull().default(1),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull().default("0"),
    billId: uuid("bill_id").references(() => bills.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("opd_patient_items_owner_idx").on(t2.ownerId),
    index("opd_patient_items_patient_idx").on(t2.patientId),
    index("opd_patient_items_bill_idx").on(t2.billId)
  ]
);
var bills = pgTable(
  "bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id").notNull().references(() => patients.id, { onDelete: "cascade" }),
    admissionId: uuid("admission_id").references(() => admissions.id, { onDelete: "set null" }),
    billType: text("bill_type").notNull().default("ipd"),
    // 'opd' | 'ipd'
    billNo: text("bill_no").notNull(),
    // e.g. INV-0001
    days: integer("days").notNull().default(0),
    ratePerDay: numeric("rate_per_day", { precision: 12, scale: 2 }).notNull().default("0"),
    roomTotal: numeric("room_total", { precision: 12, scale: 2 }).notNull().default("0"),
    foodRatePerDay: numeric("food_rate_per_day", { precision: 12, scale: 2 }).notNull().default("0"),
    foodTotal: numeric("food_total", { precision: 12, scale: 2 }).notNull().default("0"),
    opdFee: numeric("opd_fee", { precision: 12, scale: 2 }).notNull().default("0"),
    packageTotal: numeric("package_total", { precision: 12, scale: 2 }).notNull().default("0"),
    otherCharges: numeric("other_charges", { precision: 12, scale: 2 }).notNull().default("0"),
    discount: numeric("discount", { precision: 12, scale: 2 }).notNull().default("0"),
    total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("bills_owner_idx").on(t2.ownerId),
    index("bills_patient_idx").on(t2.patientId)
  ]
);
var receipts = pgTable(
  "receipts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    receiptNo: text("receipt_no").notNull().default("REC-000"),
    // e.g. REC-001
    billId: uuid("bill_id").references(() => bills.id, { onDelete: "set null" }),
    // null for advance receipts
    patientId: uuid("patient_id").notNull().references(() => patients.id, { onDelete: "cascade" }),
    isAdvance: boolean("is_advance").notNull().default(false),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull().default("0"),
    method: text("method").notNull().default("cash"),
    // cash | card | upi | bank | other
    reference: text("reference"),
    notes: text("notes"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("receipts_owner_idx").on(t2.ownerId),
    index("receipts_bill_idx").on(t2.billId),
    index("receipts_patient_idx").on(t2.patientId)
  ]
);
var expenses = pgTable(
  "expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    spentAt: date("spent_at", { mode: "string" }).notNull(),
    category: text("category").notNull(),
    description: text("description"),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull().default("0"),
    paidFrom: text("paid_from").notNull().default("cash"),
    // cash | bank
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("expenses_owner_idx").on(t2.ownerId),
    index("expenses_date_idx").on(t2.ownerId, t2.spentAt)
  ]
);
var tradeItems = pgTable(
  "trade_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    // e.g. ITM-0001
    name: text("name").notNull(),
    unit: text("unit").notNull().default("pcs"),
    // pcs | box | pack | bottle | set
    purchasePrice: numeric("purchase_price", { precision: 12, scale: 2 }).notNull().default("0"),
    salePrice: numeric("sale_price", { precision: 12, scale: 2 }).notNull().default("0"),
    stockQty: integer("stock_qty").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("trade_items_owner_idx").on(t2.ownerId),
    uniqueIndex("trade_items_owner_sku_uq").on(t2.ownerId, t2.sku)
  ]
);
var purchaseBills = pgTable(
  "purchase_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    purchaseNo: text("purchase_no").notNull(),
    // e.g. PUR-0001
    supplierName: text("supplier_name").notNull(),
    supplierPhone: text("supplier_phone"),
    supplierInvoiceNo: text("supplier_invoice_no"),
    purchasedAt: date("purchased_at", { mode: "string" }).notNull(),
    paymentMethod: text("payment_method").notNull().default("cash"),
    // cash | bank | credit
    subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull().default("0"),
    discount: numeric("discount", { precision: 12, scale: 2 }).notNull().default("0"),
    total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("purchase_bills_owner_idx").on(t2.ownerId),
    index("purchase_bills_date_idx").on(t2.ownerId, t2.purchasedAt)
  ]
);
var purchaseItems = pgTable(
  "purchase_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    purchaseId: uuid("purchase_id").notNull().references(() => purchaseBills.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").references(() => tradeItems.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    unit: text("unit").notNull().default("pcs"),
    quantity: integer("quantity").notNull().default(1),
    unitCost: numeric("unit_cost", { precision: 12, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull().default("0")
  },
  (t2) => [
    index("purchase_items_owner_idx").on(t2.ownerId),
    index("purchase_items_purchase_idx").on(t2.purchaseId)
  ]
);
var salesBills = pgTable(
  "sales_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    salesNo: text("sales_no").notNull(),
    // e.g. SAL-0001
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone"),
    soldAt: date("sold_at", { mode: "string" }).notNull(),
    paymentMethod: text("payment_method").notNull().default("cash"),
    // cash | bank | credit
    paidAmount: numeric("paid_amount", { precision: 12, scale: 2 }).notNull().default("0"),
    subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull().default("0"),
    discount: numeric("discount", { precision: 12, scale: 2 }).notNull().default("0"),
    total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("sales_bills_owner_idx").on(t2.ownerId),
    index("sales_bills_date_idx").on(t2.ownerId, t2.soldAt)
  ]
);
var salesItems = pgTable(
  "sales_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    salesId: uuid("sales_id").notNull().references(() => salesBills.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").references(() => tradeItems.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    unit: text("unit").notNull().default("pcs"),
    quantity: integer("quantity").notNull().default(1),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull().default("0")
  },
  (t2) => [
    index("sales_items_owner_idx").on(t2.ownerId),
    index("sales_items_sales_idx").on(t2.salesId)
  ]
);
var ledgers = pgTable(
  "ledgers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    // 1000, 1010, 1100, 2000, 3000, 4000, 5000, or a custom liability
    name: text("name").notNull(),
    type: text("type").notNull(),
    // asset | liability | equity | income | expense
    group: text("group"),
    // cash | bank | receivable | payable | equity | revenue | expense
    isCashBank: boolean("is_cash_bank").notNull().default(false),
    isSystem: boolean("is_system").notNull().default(false),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("ledgers_owner_idx").on(t2.ownerId),
    uniqueIndex("ledgers_owner_code_uq").on(t2.ownerId, t2.code)
  ]
);
var journalEntries = pgTable(
  "journal_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    entryNo: text("entry_no").notNull(),
    // JV-0001
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    sourceType: text("source_type").notNull(),
    // invoice | receipt | expense | liability | transfer | opening | purchase | sale
    sourceId: text("source_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("journal_entries_owner_idx").on(t2.ownerId),
    index("journal_entries_owner_date_idx").on(t2.ownerId, t2.entryDate),
    uniqueIndex("journal_entries_source_uq").on(t2.ownerId, t2.sourceType, t2.sourceId)
  ]
);
var journalLines = pgTable(
  "journal_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    entryId: uuid("entry_id").notNull().references(() => journalEntries.id, { onDelete: "cascade" }),
    ledgerId: uuid("ledger_id").notNull().references(() => ledgers.id, { onDelete: "cascade" }),
    debit: numeric("debit", { precision: 14, scale: 2 }).notNull().default("0"),
    credit: numeric("credit", { precision: 14, scale: 2 }).notNull().default("0"),
    memo: text("memo")
  },
  (t2) => [
    index("journal_lines_owner_idx").on(t2.ownerId),
    index("journal_lines_entry_idx").on(t2.entryId),
    index("journal_lines_ledger_idx").on(t2.ledgerId)
  ]
);
var settings = pgTable("settings", {
  ownerId: uuid("owner_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  clinicName: text("clinic_name").notNull().default("My Physio Clinic"),
  currency: text("currency").notNull().default("NPR"),
  defaultRateWithFood: numeric("default_rate_with_food", { precision: 12, scale: 2 }).notNull().default("0"),
  defaultRateWithoutFood: numeric("default_rate_without_food", { precision: 12, scale: 2 }).notNull().default("0"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
});

// server/_core/env.ts
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
var envPath = path.resolve(process.cwd(), ".env");
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath, override: true });
}
function required(name) {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}
var isProd = process.env.NODE_ENV === "production";
var RESERVED_ENV_KEYS = /* @__PURE__ */ new Set([
  "DATABASE_URL",
  "DB_DRIVER",
  "DB_POOL_MAX",
  "JWT_SECRET",
  "AUTH_PROVIDER",
  "APP_SLUG",
  "APP_STORAGE_PRESIGN_URL",
  "APP_STORAGE_TOKEN",
  "NODE_ENV",
  "PORT",
  "API_PORT"
]);
var SETTINGS_HINT = `Add it in Web Admin \u2192 Secrets (${isProd ? "prod" : "dev"})${isProd ? ", then click Apply to production" : ""}`;
function userVar(name) {
  if (RESERVED_ENV_KEYS.has(name)) {
    throw new Error(
      `${name} is a platform variable \u2014 read it from env.* instead of env.config/env.secret`
    );
  }
  return process.env[name];
}
function resolveDbDriver() {
  const raw = process.env.DB_DRIVER?.trim().toLowerCase();
  if (raw === "http") return "http";
  if (raw === "tcp" || !raw) return "tcp";
  return "tcp";
}
function resolveAuthProvider() {
  const raw = process.env.AUTH_PROVIDER?.trim().toLowerCase();
  if (raw === "none" || raw === "sso" || raw === "local") return raw;
  return "local";
}
function parsePositiveInt(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
var env = {
  isProd,
  get databaseUrl() {
    return required("DATABASE_URL");
  },
  get dbDriver() {
    return resolveDbDriver();
  },
  get dbPoolMax() {
    return parsePositiveInt(process.env.DB_POOL_MAX, 5);
  },
  get jwtSecret() {
    return required("JWT_SECRET");
  },
  get authProvider() {
    return resolveAuthProvider();
  },
  get appSlug() {
    return process.env.APP_SLUG?.trim() || "app";
  },
  get port() {
    return parsePositiveInt(process.env.PORT, 3e3);
  },
  get apiPort() {
    return parsePositiveInt(process.env.API_PORT, 3001);
  },
  storage: {
    get presignUrl() {
      return process.env.APP_STORAGE_PRESIGN_URL?.trim() ?? "";
    },
    get token() {
      return process.env.APP_STORAGE_TOKEN?.trim() ?? "";
    }
  },
  config(name, fallback) {
    const v = userVar(name);
    if (v === void 0 || v === "") {
      if (fallback !== void 0) return fallback;
      throw new Error(`Missing configuration: ${name}. ${SETTINGS_HINT}.`);
    }
    return v;
  },
  secret(name) {
    const v = userVar(name);
    if (!v) {
      throw new Error(`Missing secret: ${name}. ${SETTINGS_HINT}.`);
    }
    return v;
  }
};

// server/_core/db-errors.ts
var UNIQUE_VIOLATION = "23505";
var UNIQUE_VIOLATION_TEXT = /duplicate key value violates unique constraint(?: "([^"]+)")?/i;
function isUniqueViolation(e, constraint) {
  const seen = /* @__PURE__ */ new Set();
  for (let err = e; err && typeof err === "object" && !seen.has(err); ) {
    seen.add(err);
    const { code, constraint: name, message, cause } = err;
    const text2 = typeof message === "string" ? message : "";
    const matched = UNIQUE_VIOLATION_TEXT.exec(text2);
    if (String(code) === UNIQUE_VIOLATION || matched) {
      const violated = typeof name === "string" ? name : matched?.[1] ?? "";
      if (!constraint || violated === constraint) return true;
    }
    err = cause;
  }
  return false;
}

// server/_core/db.ts
function requireDatabaseUrl() {
  const url = env.databaseUrl?.trim();
  if (!url) {
    throw new Error("[db] DATABASE_URL is missing or empty.");
  }
  return url;
}
function makeTcp() {
  const connectionString = requireDatabaseUrl();
  const isSupabaseOrSsl = /supabase\.co|pooler\.supabase\.com|sslmode=require/i.test(connectionString);
  const poolMax = typeof env.dbPoolMax === "number" && Number.isFinite(env.dbPoolMax) && env.dbPoolMax > 0 ? env.dbPoolMax : 10;
  const pool = new pg.Pool({
    connectionString,
    max: poolMax,
    ...isSupabaseOrSsl ? { ssl: { rejectUnauthorized: false } } : {}
  });
  pool.on("error", (err) => console.error("[db] idle client error", err));
  return drizzleTcp(pool, { schema: schema_exports });
}
var cachedDriver = null;
function getDriver() {
  if (cachedDriver) return cachedDriver;
  if (env.dbDriver === "http") {
    const connectionString = requireDatabaseUrl();
    cachedDriver = drizzleHttp(neon(connectionString), { schema: schema_exports });
  } else {
    cachedDriver = makeTcp();
  }
  return cachedDriver;
}
var db = new Proxy({}, {
  get(_target, prop) {
    const target = getDriver();
    const value = Reflect.get(target, prop, target);
    return typeof value === "function" ? value.bind(target) : value;
  }
});
async function atomic(build) {
  const activeDriver = getDriver();
  if (env.dbDriver === "http") {
    return activeDriver.batch(build(db));
  }
  const out = [];
  await activeDriver.transaction(async (tx) => {
    for (const q of build(tx)) out.push(await q);
  });
  return out;
}

// server/_core/trpc.ts
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { asc, eq } from "drizzle-orm";
var OPAQUE_SERVER_ERROR = "Something went wrong. Please try again.";
function normalizeAppRole(role) {
  const normalized = role?.trim().toLowerCase();
  if (normalized === "owner" || normalized === "admin" || normalized === "staff" || normalized === "viewer") {
    return normalized;
  }
  return "viewer";
}
function canPerformActivityRole(role) {
  const r = normalizeAppRole(role);
  return r === "owner" || r === "admin" || r === "staff";
}
function canEditPostedEntriesRole(role) {
  const r = normalizeAppRole(role);
  return r === "owner" || r === "admin";
}
function canManageOwnerRole(role) {
  return normalizeAppRole(role) === "owner";
}
async function resolveClinicOwnerId(userId, role) {
  if (role === "owner") return userId;
  const [owner] = await db.select({ id: users.id }).from(users).where(eq(users.role, "owner")).orderBy(asc(users.createdAt)).limit(1);
  return owner?.id ?? userId;
}
var t = initTRPC.context().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    if (error.code !== "INTERNAL_SERVER_ERROR") return shape;
    const underlying = error.cause ?? error;
    console.error("[trpc] unhandled error", underlying);
    const { stack: _stack, ...data } = shape.data;
    const isProduction = process.env.NODE_ENV === "production";
    const detail = !isProduction && underlying instanceof Error && underlying.message ? `${OPAQUE_SERVER_ERROR} (${underlying.message})` : OPAQUE_SERVER_ERROR;
    return { ...shape, message: detail, data };
  }
});
var router = t.router;
var middleware = t.middleware;
var publicProcedure = t.procedure;
var protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }
  const role = normalizeAppRole(ctx.user.role);
  const clinicOwnerId = await resolveClinicOwnerId(ctx.user.id, role);
  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
      role,
      clinicOwnerId
    }
  });
});
var activeMemberProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canPerformActivityRole(ctx.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Viewers have read-only access and cannot perform actions on the app."
    });
  }
  return next({ ctx });
});
var accountingEditorProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canEditPostedEntriesRole(ctx.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only Owner or Admin can edit or delete posted accounting entries or bills."
    });
  }
  return next({ ctx });
});
var adminProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (ctx.role !== "admin") {
    throw new TRPCError({ code: "FORBIDDEN" });
  }
  return next({ ctx });
});
var ownerProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canManageOwnerRole(ctx.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only the Owner can manage users, assign roles, or update owner settings."
    });
  }
  return next({ ctx });
});

// server/_core/auth.ts
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { SignJWT, jwtVerify } from "jose";
import { compare, hash as bcryptHash } from "bcryptjs";
import { count, eq as eq2, or, sql } from "drizzle-orm";
import { TRPCError as TRPCError2 } from "@trpc/server";

// shared/constants.ts
function sessionCookieName(slug) {
  return `app_session_${slug}`;
}

// server/_core/session-cookie.ts
var SESSION_MAX_AGE = 60 * 60 * 24 * 30;
var HTTPS_HOST_SUFFIXES = [
  ".teamily.run",
  ".chainopera.run",
  ".chainopera.io",
  ".vercel.app"
];
function sessionCookieOptions(https) {
  if (https) {
    return {
      httpOnly: true,
      path: "/",
      maxAge: SESSION_MAX_AGE,
      sameSite: "None",
      secure: true,
      partitioned: true
    };
  }
  return {
    httpOnly: true,
    path: "/",
    maxAge: SESSION_MAX_AGE,
    sameSite: "Lax",
    secure: false
  };
}
function sessionCookieClearOptions() {
  return [
    { path: "/", sameSite: "None", secure: true, partitioned: true },
    { path: "/", sameSite: "None", secure: true },
    { path: "/", sameSite: "Lax", secure: true },
    { path: "/", sameSite: "Lax", secure: false }
  ];
}
function requestIsSecure(c) {
  if (urlIsHttps(c.req.url)) return true;
  const forwardedHost = firstHop(c.req.header("x-forwarded-host"));
  const host = firstHop(c.req.header("host"));
  if (hostIsHttpsApp(forwardedHost) || hostIsHttpsApp(host)) return true;
  if (firstHop(c.req.header("x-forwarded-proto"))?.toLowerCase() === "https") return true;
  if ((c.req.header("x-forwarded-ssl") ?? "").trim().toLowerCase() === "on") return true;
  if (urlIsHttps(c.req.header("origin")) || urlIsHttps(c.req.header("referer"))) return true;
  return false;
}
function firstHop(raw) {
  const hop = raw?.split(",")[0]?.trim();
  return hop || void 0;
}
function hostIsHttpsApp(host) {
  if (!host) return false;
  const hostname = host.split(":")[0]?.trim().toLowerCase() ?? "";
  return HTTPS_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}
function urlIsHttps(raw) {
  if (!raw || !raw.includes("://")) return false;
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}

// server/_core/auth.ts
function normalizeAssignableRole(role) {
  if (role === "owner" || role === "admin" || role === "staff" || role === "viewer") {
    return role;
  }
  return "viewer";
}
function getCookieName() {
  return sessionCookieName(env.appSlug);
}
function getSecretKey() {
  return new TextEncoder().encode(env.jwtSecret);
}
function normalizeUsername(username) {
  return username.trim().toLowerCase();
}
function normalizeEmail(email) {
  return email.trim().toLowerCase();
}
function isEmailUniqueViolation(err, normalizedEmail) {
  if (!normalizedEmail || !isUniqueViolation(err)) return false;
  const detail = String(
    err?.detail ?? err?.cause?.detail ?? err?.message ?? ""
  ).toLowerCase();
  return detail.includes("email") || detail.includes(normalizedEmail);
}
async function runInTransaction(fn) {
  const txFn = db.transaction;
  if (typeof txFn === "function") {
    return await txFn.call(db, async (tx) => await fn(tx));
  }
  return await fn(db);
}
function toSessionUser(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    name: row.name,
    role: normalizeAssignableRole(row.role)
  };
}
var LocalAuthProvider = class {
  async getSession(c) {
    const token = getCookie(c, getCookieName());
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, getSecretKey());
      const userId = payload.sub;
      if (!userId) return null;
      const [row] = await db.select().from(users).where(eq2(users.id, userId)).limit(1);
      return row ? toSessionUser(row) : null;
    } catch {
      return null;
    }
  }
  async login(c, username, password) {
    const rawIdentifier = username.trim();
    const cleanUsername = normalizeUsername(rawIdentifier);
    const cleanEmail = normalizeEmail(rawIdentifier);
    const [row] = await db.select().from(users).where(
      or(
        eq2(users.username, cleanUsername),
        sql`lower(${users.email}) = ${cleanEmail}`
      )
    ).limit(1);
    const hash = row?.passwordHash ?? "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv";
    const ok = await compare(password, hash);
    if (!row || !row.passwordHash || !ok) {
      throw new AuthError("Invalid username or password");
    }
    await this.#setSession(c, row.id);
    return toSessionUser(row);
  }
  async logout(c) {
    for (const opt of sessionCookieClearOptions()) {
      deleteCookie(c, getCookieName(), opt);
    }
  }
  async #setSession(c, userId) {
    const token = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject(userId).setIssuedAt().setExpirationTime("30d").sign(getSecretKey());
    setCookie(c, getCookieName(), token, sessionCookieOptions(env.isProd || requestIsSecure(c)));
  }
};
var SsoAuthProvider = class {
  async getSession() {
    throw new Error("SsoAuthProvider not implemented (reserved seam \u2014 DESIGN \xA75.1).");
  }
  async login() {
    throw new Error("SsoAuthProvider not implemented (reserved seam \u2014 DESIGN \xA75.1).");
  }
  async logout() {
    throw new Error("SsoAuthProvider not implemented (reserved seam \u2014 DESIGN \xA75.1).");
  }
};
var NO_ACCOUNTS_MESSAGE = "This app does not have user accounts.";
function noAccountsError() {
  return new TRPCError2({ code: "FORBIDDEN", message: NO_ACCOUNTS_MESSAGE });
}
var NoAuthProvider = class {
  async getSession() {
    return null;
  }
  async login() {
    throw noAccountsError();
  }
  async logout() {
  }
};
var AuthError = class extends Error {
};
var RegistrationClosedError = class extends AuthError {
};
var UsernameTakenError = class extends AuthError {
};
var EmailTakenError = class extends AuthError {
};
var _provider;
function authProvider() {
  if (!_provider) {
    _provider = env.authProvider === "none" ? new NoAuthProvider() : env.authProvider === "sso" ? new SsoAuthProvider() : new LocalAuthProvider();
  }
  return _provider;
}
async function hasExistingOwnerOrUser() {
  const [{ value }] = await db.select({ value: count() }).from(users);
  return Number(value) > 0;
}
async function registerLocalUser(username, password, name, email) {
  if (env.authProvider === "none") throw noAccountsError();
  const cleanUsername = normalizeUsername(username);
  if (!cleanUsername) {
    throw new AuthError("Username is required.");
  }
  const normalizedEmail = email ? normalizeEmail(email) : null;
  const passwordHash = await bcryptHash(password, 10);
  return await runInTransaction(async (txDb) => {
    const [{ value }] = await txDb.select({ value: count() }).from(users);
    if (Number(value) > 0) {
      throw new RegistrationClosedError(
        "Public signup is disabled. Ask the clinic owner to create your account."
      );
    }
    try {
      const [row] = await txDb.insert(users).values({
        username: cleanUsername,
        email: normalizedEmail,
        passwordHash,
        name: name?.trim() || cleanUsername,
        role: "owner"
      }).returning();
      return toSessionUser(row);
    } catch (e) {
      if (isEmailUniqueViolation(e, normalizedEmail)) {
        throw new EmailTakenError("That email is already taken.");
      }
      if (isUniqueViolation(e)) {
        throw new UsernameTakenError("That username is already taken.");
      }
      throw e;
    }
  });
}
async function createUserByOwner(actorRole, input) {
  if (env.authProvider === "none") throw noAccountsError();
  if (actorRole !== "owner") {
    throw new TRPCError2({
      code: "FORBIDDEN",
      message: "Only the owner can create new users."
    });
  }
  const cleanUsername = normalizeUsername(input.username);
  if (!cleanUsername) {
    throw new AuthError("Username is required.");
  }
  const normalizedEmail = input.email ? normalizeEmail(input.email) : null;
  const passwordHash = await bcryptHash(input.password, 10);
  const assignedRole = normalizeAssignableRole(input.role);
  try {
    const [row] = await db.insert(users).values({
      username: cleanUsername,
      email: normalizedEmail,
      passwordHash,
      name: input.name?.trim() || cleanUsername,
      role: assignedRole
    }).returning();
    return toSessionUser(row);
  } catch (e) {
    if (isEmailUniqueViolation(e, normalizedEmail)) {
      throw new EmailTakenError("That email already exists.");
    }
    if (isUniqueViolation(e)) {
      throw new UsernameTakenError("That username already exists.");
    }
    throw e;
  }
}

// server/_core/storage.ts
import { and, count as count2, desc, eq as eq3, isNull } from "drizzle-orm";
var StorageError = class extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
    this.name = "StorageError";
  }
  code;
};
function canonicalKey(relKey) {
  const stripped = relKey.replace(/^\/+/, "");
  if (!stripped) throw new StorageError("empty storage key", "forbidden");
  for (const segment of stripped.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new StorageError(`unsafe storage key (diverges from platform normalization): ${relKey}`, "forbidden");
    }
  }
  return stripped;
}
async function callStorage(op, path3, contentType) {
  if (!env.storage.presignUrl || !env.storage.token) {
    throw new StorageError(
      "App storage not configured (APP_STORAGE_PRESIGN_URL / APP_STORAGE_TOKEN).",
      "not_configured"
    );
  }
  const res = await fetch(env.storage.presignUrl, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.storage.token}` },
    body: JSON.stringify({ op, path: path3, contentType })
  });
  if (res.status === 404) throw new StorageError(`no such object: ${path3}`, "not_found");
  if (!res.ok) throw new StorageError(`storage ${op} failed: ${res.status}`, "failed");
  const body = await res.json();
  if (typeof body.path === "string" && body.path !== path3) {
    throw new StorageError(
      `storage key normalization disagrees with the platform: sent ${path3}, platform used ${body.path}`,
      "forbidden"
    );
  }
  return body;
}
async function storageGet(relKey) {
  const [row] = await db.select().from(files).where(eq3(files.key, canonicalKey(relKey))).limit(1);
  return row ?? null;
}
async function assertNotOwnedByOther(relKey, ownerId) {
  if (!ownerId) return;
  const existing = await storageGet(relKey);
  if (existing?.ownerId && existing.ownerId !== ownerId) {
    throw new StorageError(`key already owned by another user: ${canonicalKey(relKey)}`, "forbidden");
  }
}
async function storageCommit(relKey, opts = {}) {
  const key = canonicalKey(relKey);
  await assertNotOwnedByOther(key, opts.ownerId);
  const meta = await callStorage("head", key);
  const values = {
    key,
    ownerId: opts.ownerId ?? null,
    name: opts.name ?? key.split("/").pop() ?? key,
    size: meta.size,
    contentType: meta.contentType
  };
  const [row] = await db.insert(files).values(values).onConflictDoUpdate({
    target: files.key,
    set: { name: values.name, size: values.size, contentType: values.contentType }
  }).returning();
  return row;
}
var MAX_LIMIT = 200;
function page(opts) {
  return {
    limit: Math.max(1, Math.min(opts.limit ?? 50, MAX_LIMIT)),
    offset: Math.max(0, opts.offset ?? 0)
  };
}
async function storageListByOwner(ownerId, opts = {}) {
  const { limit, offset } = page(opts);
  return db.select().from(files).where(eq3(files.ownerId, ownerId)).orderBy(desc(files.createdAt)).limit(limit).offset(offset);
}
async function deleteRowThenObject(key, where) {
  const removed = await db.delete(files).where(where).returning();
  if (removed.length === 0) return false;
  await callStorage("delete", key);
  return true;
}
async function storageDeleteOwned(ownerId, relKey) {
  const key = canonicalKey(relKey);
  return deleteRowThenObject(key, and(eq3(files.key, key), eq3(files.ownerId, ownerId)));
}
async function storagePutUrl(relKey, contentType, opts = {}) {
  const key = canonicalKey(relKey);
  await assertNotOwnedByOther(key, opts.ownerId);
  const { url } = await callStorage("put", key, contentType);
  return { uploadUrl: url, publicPath: `/app-storage/${key}` };
}
async function serveAppStorage(c) {
  const raw = c.req.path.replace(/^\/app-storage\//, "");
  try {
    const key = canonicalKey(raw);
    const { url } = await callStorage("get", key);
    c.header("Cache-Control", "no-store");
    return c.redirect(url, 307);
  } catch {
    return c.text("Not found", 404);
  }
}

// server/db.ts
import crypto2 from "node:crypto";
import { and as and3, asc as asc3, desc as desc3, eq as eq5, ilike, inArray as inArray2, isNull as isNull2, or as or2, sql as sql3 } from "drizzle-orm";

// shared/clinic.ts
function round2(n) {
  const v = Number(n) || 0;
  const scaled = v * 100;
  const nudged = scaled + (scaled >= 0 ? 1e-9 : -1e-9);
  return Math.round(nudged) / 100;
}
function billingDays(admittedAt, dischargedAt) {
  const a = Date.parse(`${admittedAt.slice(0, 10)}T00:00:00Z`);
  const d = Date.parse(`${dischargedAt.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(d)) return 1;
  return Math.max(1, Math.round((d - a) / 864e5));
}
function calcBill(input) {
  const days = Math.max(0, Number(input.days) || 0);
  const roomTotal = round2(days * (Number(input.ratePerDay) || 0));
  const foodTotal = input.foodIncluded ? round2(days * (Number(input.foodRatePerDay) || 0)) : 0;
  const subtotal = round2(
    roomTotal + foodTotal + (Number(input.opdFee) || 0) + (Number(input.otherCharges) || 0)
  );
  const total = round2(Math.max(0, subtotal - (Number(input.discount) || 0)));
  return { roomTotal, foodTotal, subtotal, total };
}
function dueOf(total, paid) {
  return round2(Math.max(0, (Number(total) || 0) - (Number(paid) || 0)));
}
function todayISO(d = /* @__PURE__ */ new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
var BS_MONTH_DAYS = {
  2078: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
  2079: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2080: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2081: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2082: [31, 32, 31, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2083: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2084: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31],
  2085: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2086: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2087: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2088: [31, 32, 31, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2089: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2090: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31]
};
var BS_YEARS = Object.keys(BS_MONTH_DAYS).map(Number);
var ANCHOR_AD_UTC_MS = Date.UTC(2023, 3, 14);
var MS_PER_DAY = 864e5;
function parsePackageDaysFromName(name) {
  const match = String(name || "").match(/(\d+)\s*[- ]?\s*day/i);
  return match ? Number(match[1]) : 0;
}
function toDayUtcMs(isoOrDate) {
  if (!isoOrDate) return null;
  if (isoOrDate instanceof Date) {
    if (Number.isNaN(isoOrDate.getTime())) return null;
    return Date.UTC(isoOrDate.getFullYear(), isoOrDate.getMonth(), isoOrDate.getDate());
  }
  const trimmed = String(isoOrDate).trim();
  if (!trimmed) return null;
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (ymdMatch) {
    return Date.UTC(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]));
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}
function computeInclusivePackageDays({
  totalDays,
  baseCompleted = 0,
  startDate,
  todayStr = todayISO()
}) {
  const safeTotal = totalDays > 0 ? totalDays : Math.max(1, Number(baseCompleted) || 1);
  const startMs = toDayUtcMs(startDate);
  const endMs = toDayUtcMs(todayStr);
  let daysCompleted;
  if (startMs === null || endMs === null) {
    daysCompleted = Math.min(safeTotal, Math.max(0, Number(baseCompleted) || 0));
  } else {
    const diffDays = Math.max(0, Math.floor((endMs - startMs) / MS_PER_DAY));
    const inclusiveDays = diffDays + 1;
    daysCompleted = Math.min(safeTotal, Math.max(Number(baseCompleted) || 0, inclusiveDays));
  }
  const daysRemaining = Math.max(0, safeTotal - daysCompleted);
  const isCompleted = daysRemaining === 0;
  const status = isCompleted ? "completed" : daysRemaining <= 2 ? "expiring" : "active";
  return { daysCompleted, daysRemaining, isCompleted, status };
}

// server/ledger.ts
import crypto from "node:crypto";
import { and as and2, asc as asc2, desc as desc2, eq as eq4, inArray, sql as sql2 } from "drizzle-orm";

// shared/accounting.ts
function isDebitNormal(type) {
  const normalized = type.trim().toLowerCase();
  return normalized === "asset" || normalized === "expense";
}
function signedBalance(type, debit, credit) {
  const d = Number(debit) || 0;
  const c = Number(credit) || 0;
  return isDebitNormal(type) ? d - c : c - d;
}
var DEFAULT_CHART = [
  { code: "1000", name: "Cash in Hand", type: "asset", group: "cash", isCashBank: true, isSystem: true },
  { code: "1010", name: "Bank Account", type: "asset", group: "bank", isCashBank: true, isSystem: true },
  { code: "2000", name: "Accounts Payable", type: "liability", group: "payable", isCashBank: false, isSystem: true },
  { code: "3000", name: "Owner's Equity", type: "equity", group: "equity", isCashBank: false, isSystem: true },
  { code: "4000", name: "Patient Revenue", type: "income", group: "revenue", isCashBank: false, isSystem: true },
  { code: "5000", name: "Clinic Expenses", type: "expense", group: "expense", isCashBank: false, isSystem: true }
];
var CASH_CODE = "1000";
var BANK_CODE = "1010";
var EQUITY_CODE = "3000";
var REVENUE_CODE = "4000";
var EXPENSE_CODE = "5000";
var BANK_METHODS = /* @__PURE__ */ new Set([
  "card",
  "upi",
  "bank",
  "bank_transfer",
  "transfer",
  "fonepay",
  "connectips",
  "qr"
]);
function accountForMethod(method) {
  const normalized = (method ?? "").trim().toLowerCase();
  return BANK_METHODS.has(normalized) ? BANK_CODE : CASH_CODE;
}
function accountForPaidFrom(paidFrom) {
  return (paidFrom ?? "").trim().toLowerCase() === "bank" ? BANK_CODE : CASH_CODE;
}
function trialTotals(rows) {
  const debit = Math.round(rows.reduce((s, r) => s + r.debit, 0) * 100) / 100;
  const credit = Math.round(rows.reduce((s, r) => s + r.credit, 0) * 100) / 100;
  return { debit, credit, balanced: Math.abs(debit - credit) < 5e-3 };
}

// server/ledger.ts
var num = (v) => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
var str = (n) => (round2(n) || 0).toFixed(2);
var toLocalDateISO = (value) => {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    const dateOnlyMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})$/);
    if (dateOnlyMatch) return dateOnlyMatch[1];
  }
  const parsed = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return null;
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};
function formatAdvanceLabel(description) {
  return description.replace(/^Advance Receipt(?:\s+\S+)?\s+[—-]\s+/i, "Advance \u2014 ");
}
async function ensureChart(ownerId) {
  await db.insert(ledgers).values(DEFAULT_CHART.map((a) => ({ ownerId, ...a }))).onConflictDoNothing();
}
async function listLedgers(ownerId) {
  await ensureChart(ownerId);
  const rows = await db.select().from(ledgers).where(eq4(ledgers.ownerId, ownerId)).orderBy(asc2(ledgers.code));
  return rows.map((l) => ({
    id: l.id,
    code: l.code,
    name: l.name,
    type: l.type,
    group: l.group,
    isCashBank: l.isCashBank,
    isSystem: l.isSystem
  }));
}
function defaultCodeRangeForType(type) {
  switch (type.trim().toLowerCase()) {
    case "asset":
      return { start: 1001, defaultGroup: "asset" };
    case "liability":
      return { start: 2001, defaultGroup: "payable" };
    case "equity":
      return { start: 3001, defaultGroup: "equity" };
    case "income":
    case "revenue":
      return { start: 4001, defaultGroup: "income" };
    case "expense":
      return { start: 5001, defaultGroup: "expense" };
    default:
      return { start: 9001, defaultGroup: type.trim().toLowerCase() || "custom" };
  }
}
function contraCodeForAccount(account) {
  if (account === "cash") return accountForPaidFrom("cash");
  if (account === "bank") return accountForPaidFrom("bank");
  return EQUITY_CODE;
}
async function ensurePartyLedger(ownerId, partyName) {
  await ensureChart(ownerId);
  const cleanName = (partyName || "Customer").trim() || "Customer";
  const prefixedTarget = `customer - ${cleanName}`.toLowerCase();
  const plainTarget = cleanName.toLowerCase();
  const existing = await db.select().from(ledgers).where(eq4(ledgers.ownerId, ownerId));
  const matched = existing.find((l) => l.name.trim().toLowerCase() === prefixedTarget) ?? existing.find((l) => l.name.trim().toLowerCase() === plainTarget);
  if (matched) {
    return matched;
  }
  const used = new Set(existing.map((r) => r.code));
  let n = 1001;
  while (used.has(String(n))) n += 1;
  const code = String(n);
  const [created] = await db.insert(ledgers).values({
    ownerId,
    code,
    name: `Customer - ${cleanName}`,
    type: "asset",
    group: "customer",
    isCashBank: false,
    isSystem: false,
    notes: `Customer/patient ledger for ${cleanName}`
  }).returning();
  return created;
}
async function createLedger(ownerId, input) {
  await ensureChart(ownerId);
  const normalizedType = input.type.trim().toLowerCase();
  const { start, defaultGroup } = defaultCodeRangeForType(normalizedType);
  const existingCodes = await db.select({ code: ledgers.code }).from(ledgers).where(eq4(ledgers.ownerId, ownerId));
  const used = new Set(existingCodes.map((r) => r.code));
  let code = input.code?.trim() || "";
  if (!code || used.has(code)) {
    let n = start;
    while (used.has(String(n))) n += 1;
    code = String(n);
  }
  const isCashBank = Boolean(
    input.isCashBank ?? (normalizedType === "asset" && /cash|bank/i.test(input.name))
  );
  const resolvedGroup = input.group?.trim() || (isCashBank ? "cash_bank" : defaultGroup);
  const [row] = await db.insert(ledgers).values({
    ownerId,
    code,
    name: input.name.trim(),
    type: normalizedType,
    group: resolvedGroup,
    isCashBank,
    isSystem: false,
    notes: input.notes?.trim() || null
  }).returning();
  const amount = round2(input.openingBalance ?? 0);
  if (amount > 0) {
    const entryDate = toLocalDateISO(input.openedAt) ?? todayISO();
    const contraCode = contraCodeForAccount(
      input.contraAccount ?? (normalizedType === "liability" ? "cash" : normalizedType === "asset" ? "equity" : "equity")
    );
    const isCreditNormal = !isDebitNormal(normalizedType);
    const lines = isCreditNormal ? [
      { code: contraCode, debit: amount, memo: `Opening balance \u2014 ${row.name}` },
      { code, credit: amount, memo: `Opening balance \u2014 ${row.name}` }
    ] : [
      { code, debit: amount, memo: `Opening balance \u2014 ${row.name}` },
      { code: contraCode, credit: amount, memo: `Opening balance \u2014 ${row.name}` }
    ];
    await postEntry(ownerId, {
      entryDate,
      description: `Opening balance \u2014 ${row.name} (${code})`,
      sourceType: "opening",
      sourceId: row.id,
      lines
    });
  }
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    type: row.type,
    group: row.group,
    isCashBank: row.isCashBank,
    isSystem: row.isSystem
  };
}
async function postEntry(ownerId, input) {
  const lines = input.lines.map((l) => ({ ...l, debit: round2(l.debit ?? 0), credit: round2(l.credit ?? 0) })).filter((l) => l.debit > 0 || l.credit > 0);
  if (lines.length === 0) return null;
  const totalDebit = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(totalDebit - totalCredit) > 5e-3) {
    throw new Error(
      `Unbalanced journal entry: debits ${totalDebit} vs credits ${totalCredit}.`
    );
  }
  await ensureChart(ownerId);
  const existing = await db.select({ id: journalEntries.id }).from(journalEntries).where(
    and2(
      eq4(journalEntries.ownerId, ownerId),
      eq4(journalEntries.sourceType, input.sourceType),
      eq4(journalEntries.sourceId, input.sourceId)
    )
  ).limit(1);
  if (existing.length > 0) return existing[0].id;
  const codes = [...new Set(lines.map((l) => l.code))];
  const ledgerRows = await db.select({ id: ledgers.id, code: ledgers.code }).from(ledgers).where(and2(eq4(ledgers.ownerId, ownerId), inArray(ledgers.code, codes)));
  const byCode = new Map(ledgerRows.map((l) => [l.code, l.id]));
  for (const c of codes) {
    if (!byCode.has(c)) throw new Error(`Ledger ${c} is missing from the chart of accounts.`);
  }
  const [countRow] = await db.select({ n: sql2`count(*)::int` }).from(journalEntries).where(eq4(journalEntries.ownerId, ownerId));
  const entryNo = `JV-${String((countRow?.n ?? 0) + 1).padStart(4, "0")}`;
  const entryId = crypto.randomUUID();
  await atomic((d) => [
    d.insert(journalEntries).values({
      id: entryId,
      ownerId,
      entryNo,
      entryDate: input.entryDate,
      description: input.description,
      sourceType: input.sourceType,
      sourceId: input.sourceId
    }),
    d.insert(journalLines).values(
      lines.map((l) => ({
        ownerId,
        entryId,
        ledgerId: byCode.get(l.code),
        debit: str(l.debit),
        credit: str(l.credit),
        memo: l.memo ?? null
      }))
    )
  ]);
  return entryId;
}
async function replaceJournalEntryForSource(ownerId, sourceType, sourceId) {
  const existing = await db.select({ id: journalEntries.id }).from(journalEntries).where(
    and2(
      eq4(journalEntries.ownerId, ownerId),
      eq4(journalEntries.sourceType, sourceType),
      eq4(journalEntries.sourceId, sourceId)
    )
  );
  if (existing.length === 0) return;
  const ids = existing.map((e) => e.id);
  await atomic((d) => [
    d.delete(journalLines).where(and2(eq4(journalLines.ownerId, ownerId), inArray(journalLines.entryId, ids))),
    d.delete(journalEntries).where(and2(eq4(journalEntries.ownerId, ownerId), inArray(journalEntries.id, ids)))
  ]);
}
async function postInvoice(ownerId, bill) {
  if (round2(bill.total) <= 0) return null;
  const partyLedger = await ensurePartyLedger(ownerId, bill.patientName);
  const entryDate = toLocalDateISO(bill.issuedAt) ?? todayISO();
  return postEntry(ownerId, {
    entryDate,
    description: `Invoice ${bill.billNo} \u2014 ${bill.patientName}`,
    sourceType: "invoice",
    sourceId: bill.id,
    lines: [
      { code: partyLedger.code, debit: bill.total, memo: `${bill.billNo} \u2014 ${bill.patientName}` },
      { code: REVENUE_CODE, credit: bill.total, memo: bill.billNo }
    ]
  });
}
async function postReceipt(ownerId, receipt) {
  if (round2(receipt.amount) <= 0) return null;
  const partyLedger = await ensurePartyLedger(ownerId, receipt.patientName);
  const description = receipt.description ?? (receipt.isAdvance ? `Advance \u2014 ${receipt.patientName}` : `Receipt (${receipt.billNo}) \u2014 ${receipt.patientName}`);
  const entryDate = toLocalDateISO(receipt.receivedAt) ?? todayISO();
  return postEntry(ownerId, {
    entryDate,
    description,
    sourceType: "receipt",
    sourceId: receipt.id,
    lines: [
      { code: accountForMethod(receipt.method), debit: receipt.amount, memo: receipt.method },
      { code: partyLedger.code, credit: receipt.amount, memo: receipt.patientName }
    ]
  });
}
async function postExpense(ownerId, expense) {
  if (round2(expense.amount) <= 0) return null;
  await ensureChart(ownerId);
  const isCredit = expense.paidFrom === "credit";
  let creditCode;
  let payeeLabel = null;
  if (isCredit) {
    if (!expense.liabilityLedgerId) {
      throw new Error("Select a party, staff, or liability ledger for credit expenses.");
    }
    const [targetLedger] = await db.select({
      id: ledgers.id,
      code: ledgers.code,
      name: ledgers.name,
      type: ledgers.type
    }).from(ledgers).where(and2(eq4(ledgers.id, expense.liabilityLedgerId), eq4(ledgers.ownerId, ownerId))).limit(1);
    if (!targetLedger) {
      throw new Error("Selected liability ledger was not found.");
    }
    if (targetLedger.type !== "liability") {
      throw new Error("Credit expense payee must be a ledger under Liability.");
    }
    creditCode = targetLedger.code;
    payeeLabel = `${targetLedger.name} (${targetLedger.code})`;
  } else {
    creditCode = accountForPaidFrom(expense.paidFrom);
  }
  const baseDesc = `Expense \u2014 ${expense.category}${expense.description ? `: ${expense.description}` : ""}`;
  const description = isCredit && payeeLabel && !baseDesc.includes(payeeLabel) ? `${baseDesc} [Payable to: ${payeeLabel}]` : baseDesc;
  return postEntry(ownerId, {
    entryDate: toLocalDateISO(expense.spentAt) ?? todayISO(),
    description,
    sourceType: "expense",
    sourceId: expense.id,
    lines: [
      { code: EXPENSE_CODE, debit: expense.amount, memo: expense.category },
      { code: creditCode, credit: expense.amount, memo: payeeLabel ?? expense.category }
    ]
  });
}
async function postPurchase(ownerId, purchase) {
  const amount = round2(purchase.total);
  if (amount <= 0) return null;
  await ensureChart(ownerId);
  const isCredit = purchase.paymentMethod === "credit";
  let creditCode;
  let payeeLabel = null;
  if (isCredit) {
    if (!purchase.liabilityLedgerId) {
      throw new Error("Select a supplier/liability ledger for credit purchases.");
    }
    const [targetLedger] = await db.select({
      id: ledgers.id,
      code: ledgers.code,
      name: ledgers.name,
      type: ledgers.type
    }).from(ledgers).where(and2(eq4(ledgers.id, purchase.liabilityLedgerId), eq4(ledgers.ownerId, ownerId))).limit(1);
    if (!targetLedger) {
      throw new Error("Selected supplier liability ledger was not found.");
    }
    if (targetLedger.type !== "liability") {
      throw new Error("Credit purchase supplier must be a ledger under Liability.");
    }
    creditCode = targetLedger.code;
    payeeLabel = `${targetLedger.name} (${targetLedger.code})`;
  } else {
    creditCode = accountForPaidFrom(purchase.paymentMethod);
  }
  return postEntry(ownerId, {
    entryDate: toLocalDateISO(purchase.purchasedAt) ?? todayISO(),
    description: `Purchase ${purchase.purchaseNo} \u2014 ${purchase.supplierName}${payeeLabel ? ` [Payable: ${payeeLabel}]` : ""}`,
    sourceType: "purchase",
    sourceId: purchase.id,
    lines: [
      { code: EXPENSE_CODE, debit: amount, memo: `Purchase ${purchase.purchaseNo}` },
      { code: creditCode, credit: amount, memo: purchase.supplierName }
    ]
  });
}
async function postSale(ownerId, sale) {
  const total = round2(sale.total);
  if (total <= 0) return null;
  const customerLedger = await ensurePartyLedger(ownerId, sale.customerName);
  const paid = Math.min(total, Math.max(0, round2(sale.paidAmount)));
  const due = round2(Math.max(0, total - paid));
  const lines = [
    {
      code: customerLedger.code,
      debit: total,
      memo: `${sale.salesNo} \u2014 ${sale.customerName}`
    },
    {
      code: REVENUE_CODE,
      credit: total,
      memo: `${sale.salesNo} \u2014 ${sale.customerName}`
    }
  ];
  if (paid > 0) {
    const resolvedMethod = sale.paymentMethod === "credit" ? sale.paidMethod ?? "cash" : sale.paymentMethod;
    const methodCode = accountForMethod(resolvedMethod);
    lines.push(
      {
        code: methodCode,
        debit: paid,
        memo: `Payment received on ${sale.salesNo}`
      },
      {
        code: customerLedger.code,
        credit: paid,
        memo: `Payment received on ${sale.salesNo}`
      }
    );
  }
  return postEntry(ownerId, {
    entryDate: toLocalDateISO(sale.soldAt) ?? todayISO(),
    description: `Sales Bill ${sale.salesNo} \u2014 ${sale.customerName}${due > 0 ? ` (Due: ${due})` : ""}`,
    sourceType: "sale",
    sourceId: sale.id,
    lines
  });
}
async function createLiability(ownerId, input) {
  await ensureChart(ownerId);
  const existing = await db.select({ code: ledgers.code }).from(ledgers).where(and2(eq4(ledgers.ownerId, ownerId), eq4(ledgers.type, "liability")));
  const used = new Set(existing.map((r) => r.code));
  let n = 2001;
  while (used.has(String(n))) n += 1;
  const code = String(n);
  const [row] = await db.insert(ledgers).values({
    ownerId,
    code,
    name: input.name,
    type: "liability",
    group: "payable",
    isCashBank: false,
    isSystem: false,
    notes: input.notes ?? input.kind
  }).returning();
  const amount = round2(input.openingBalance);
  if (amount > 0) {
    await postEntry(ownerId, {
      entryDate: toLocalDateISO(input.openedAt) ?? todayISO(),
      description: `Liability opened \u2014 ${input.name} (${input.kind})`,
      sourceType: "liability",
      sourceId: row.id,
      lines: [
        { code: accountForPaidFrom(input.account), debit: amount, memo: input.kind },
        { code, credit: amount, memo: input.name }
      ]
    });
  }
  return { id: row.id, code: row.code, name: row.name };
}
async function settleLiability(ownerId, input) {
  await ensureChart(ownerId);
  const amount = round2(input.amount);
  if (amount <= 0) {
    throw new Error("Enter a payment amount greater than zero.");
  }
  const [target] = await db.select().from(ledgers).where(and2(eq4(ledgers.id, input.liabilityId), eq4(ledgers.ownerId, ownerId))).limit(1);
  if (!target) {
    throw new Error("Liability ledger not found.");
  }
  if (target.type !== "liability") {
    throw new Error("Selected ledger is not a liability account.");
  }
  const entryDate = toLocalDateISO(input.paidAt) ?? todayISO();
  const creditCode = accountForPaidFrom(input.account);
  const paymentId = crypto.randomUUID();
  await postEntry(ownerId, {
    entryDate,
    description: `Liability payment \u2014 ${target.name} (${input.account})${input.notes ? `: ${input.notes.trim()}` : ""}`,
    sourceType: "liability",
    sourceId: paymentId,
    lines: [
      { code: target.code, debit: amount, memo: `Paid via ${input.account}` },
      { code: creditCode, credit: amount, memo: `To ${target.name}` }
    ]
  });
  return {
    ok: true,
    id: paymentId,
    liabilityId: target.id,
    code: target.code,
    name: target.name,
    amount,
    account: input.account,
    paidAt: entryDate
  };
}
async function transferCashBank(ownerId, input) {
  if (input.from === input.to) throw new Error("Choose two different accounts to transfer between.");
  const amount = round2(input.amount);
  if (amount <= 0) throw new Error("Enter an amount greater than zero.");
  await ensureChart(ownerId);
  const fromCode = accountForPaidFrom(input.from);
  const toCode = accountForPaidFrom(input.to);
  const id = crypto.randomUUID();
  await postEntry(ownerId, {
    entryDate: toLocalDateISO(input.movedAt) ?? todayISO(),
    description: `Transfer ${input.from} \u2192 ${input.to}${input.notes ? `: ${input.notes}` : ""}`,
    sourceType: "transfer",
    sourceId: id,
    lines: [
      { code: toCode, debit: amount, memo: `from ${input.from}` },
      { code: fromCode, credit: amount, memo: `to ${input.to}` }
    ]
  });
  return { ok: true, id };
}
async function syncBooks(ownerId) {
  await ensureChart(ownerId);
  const [
    billRows,
    receiptRows,
    expenseRows,
    purchaseRows,
    saleRows,
    allLedgers,
    existingEntries,
    patientRows
  ] = await Promise.all([
    db.select().from(bills).where(eq4(bills.ownerId, ownerId)),
    db.select().from(receipts).where(eq4(receipts.ownerId, ownerId)),
    db.select().from(expenses).where(eq4(expenses.ownerId, ownerId)),
    db.select().from(purchaseBills).where(eq4(purchaseBills.ownerId, ownerId)),
    db.select().from(salesBills).where(eq4(salesBills.ownerId, ownerId)),
    db.select().from(ledgers).where(eq4(ledgers.ownerId, ownerId)),
    db.select({
      id: journalEntries.id,
      sourceType: journalEntries.sourceType,
      sourceId: journalEntries.sourceId
    }).from(journalEntries).where(eq4(journalEntries.ownerId, ownerId)),
    db.select({ id: patients.id, fullName: patients.fullName }).from(patients).where(eq4(patients.ownerId, ownerId))
  ]);
  const entryIds = existingEntries.map((e) => e.id);
  const existingLines = entryIds.length > 0 ? await db.select({
    entryId: journalLines.entryId,
    ledgerId: journalLines.ledgerId
  }).from(journalLines).where(
    and2(
      eq4(journalLines.ownerId, ownerId),
      inArray(journalLines.entryId, entryIds)
    )
  ) : [];
  const usedCodes = new Set(allLedgers.map((l) => l.code));
  const ledgersInEntry = /* @__PURE__ */ new Map();
  for (const line of existingLines) {
    let set = ledgersInEntry.get(line.entryId);
    if (!set) {
      set = /* @__PURE__ */ new Set();
      ledgersInEntry.set(line.entryId, set);
    }
    set.add(line.ledgerId);
  }
  const entriesBySource = /* @__PURE__ */ new Map();
  for (const e of existingEntries) {
    const key = `${e.sourceType}:${e.sourceId}`;
    const list = entriesBySource.get(key) ?? [];
    list.push(e.id);
    entriesBySource.set(key, list);
  }
  const partyLedgerCache = /* @__PURE__ */ new Map();
  const getOrCreatePartyLedger = async (partyName) => {
    const cleanName = (partyName || "Customer").trim() || "Customer";
    const prefixedTarget = `customer - ${cleanName}`.toLowerCase();
    const plainTarget = cleanName.toLowerCase();
    const cached = partyLedgerCache.get(prefixedTarget);
    if (cached) return cached;
    const matched = allLedgers.find((l) => l.name.trim().toLowerCase() === prefixedTarget) ?? allLedgers.find((l) => l.name.trim().toLowerCase() === plainTarget);
    if (matched) {
      partyLedgerCache.set(prefixedTarget, matched);
      return matched;
    }
    let n = 1001;
    while (usedCodes.has(String(n))) n += 1;
    const code = String(n);
    usedCodes.add(code);
    const [created] = await db.insert(ledgers).values({
      ownerId,
      code,
      name: `Customer - ${cleanName}`,
      type: "asset",
      group: "customer",
      isCashBank: false,
      isSystem: false,
      notes: `Customer/patient ledger for ${cleanName}`
    }).returning();
    allLedgers.push(created);
    partyLedgerCache.set(prefixedTarget, created);
    return created;
  };
  const entryTargetsParty = async (sourceType, sourceId, partyLedgerId) => {
    const eIds = entriesBySource.get(`${sourceType}:${sourceId}`);
    if (!eIds || eIds.length === 0) return false;
    for (const eid of eIds) {
      if (ledgersInEntry.get(eid)?.has(partyLedgerId)) {
        return true;
      }
    }
    await replaceJournalEntryForSource(ownerId, sourceType, sourceId);
    entriesBySource.delete(`${sourceType}:${sourceId}`);
    return false;
  };
  const nameOf = new Map(patientRows.map((p) => [p.id, p.fullName]));
  const billById = new Map(billRows.map((b) => [b.id, b]));
  for (const b of billRows) {
    const patientName = nameOf.get(b.patientId) ?? "Patient";
    try {
      const partyLedger = await getOrCreatePartyLedger(patientName);
      if (await entryTargetsParty("invoice", b.id, partyLedger.id)) continue;
      await postInvoice(ownerId, {
        id: b.id,
        total: num(b.total),
        billNo: b.billNo,
        patientName,
        issuedAt: toLocalDateISO(b.issuedAt) ?? todayISO()
      });
    } catch (err) {
      console.error(`[syncBooks] skipped invoice ${b.id}:`, err);
    }
  }
  for (const r of receiptRows) {
    const patientName = nameOf.get(r.patientId) ?? "Patient";
    const bill = r.billId ? billById.get(r.billId) : void 0;
    try {
      const partyLedger = await getOrCreatePartyLedger(patientName);
      if (await entryTargetsParty("receipt", r.id, partyLedger.id)) continue;
      await postReceipt(ownerId, {
        id: r.id,
        amount: num(r.amount),
        method: r.method,
        billNo: r.receiptNo || bill?.billNo || "\u2014",
        patientName,
        receivedAt: toLocalDateISO(r.receivedAt) ?? todayISO(),
        isAdvance: r.isAdvance
      });
    } catch (err) {
      console.error(`[syncBooks] skipped receipt ${r.id}:`, err);
    }
  }
  for (const e of expenseRows) {
    if (entriesBySource.has(`expense:${e.id}`)) continue;
    if (e.paidFrom === "credit") continue;
    try {
      await postExpense(ownerId, {
        id: e.id,
        amount: num(e.amount),
        category: e.category,
        description: e.description,
        spentAt: toLocalDateISO(e.spentAt) ?? todayISO(),
        paidFrom: e.paidFrom ?? "cash"
      });
    } catch (err) {
      console.error(`[syncBooks] skipped expense ${e.id}:`, err);
    }
  }
  for (const p of purchaseRows) {
    if (entriesBySource.has(`purchase:${p.id}`)) continue;
    if (p.paymentMethod === "credit") continue;
    try {
      await postPurchase(ownerId, {
        id: p.id,
        purchaseNo: p.purchaseNo,
        supplierName: p.supplierName,
        total: num(p.total),
        purchasedAt: toLocalDateISO(p.purchasedAt) ?? todayISO(),
        paymentMethod: p.paymentMethod ?? "cash"
      });
    } catch (err) {
      console.error(`[syncBooks] skipped purchase ${p.id}:`, err);
    }
  }
  for (const s of saleRows) {
    try {
      const partyLedger = await getOrCreatePartyLedger(s.customerName);
      if (await entryTargetsParty("sale", s.id, partyLedger.id)) continue;
      await postSale(ownerId, {
        id: s.id,
        salesNo: s.salesNo,
        customerName: s.customerName,
        total: num(s.total),
        paidAmount: num(s.paidAmount),
        soldAt: toLocalDateISO(s.soldAt) ?? todayISO(),
        paymentMethod: s.paymentMethod
      });
    } catch (err) {
      console.error(`[syncBooks] skipped sale ${s.id}:`, err);
    }
  }
  const legacyAr = allLedgers.find(
    (l) => l.code === "1100" && l.name === "Accounts Receivable"
  );
  if (legacyAr) {
    const isReferenced = existingLines.some((l) => l.ledgerId === legacyAr.id);
    if (!isReferenced) {
      await db.delete(ledgers).where(and2(eq4(ledgers.id, legacyAr.id), eq4(ledgers.ownerId, ownerId)));
    }
  }
}
async function ledgerBalances(ownerId) {
  await syncBooks(ownerId);
  const rows = await db.select({
    id: ledgers.id,
    code: ledgers.code,
    name: ledgers.name,
    type: ledgers.type,
    group: ledgers.group,
    isCashBank: ledgers.isCashBank,
    isSystem: ledgers.isSystem,
    debit: sql2`coalesce(sum(${journalLines.debit}), 0)`,
    credit: sql2`coalesce(sum(${journalLines.credit}), 0)`
  }).from(ledgers).leftJoin(journalLines, eq4(journalLines.ledgerId, ledgers.id)).where(eq4(ledgers.ownerId, ownerId)).groupBy(ledgers.id).orderBy(asc2(ledgers.code));
  return rows.map((r) => {
    const type = r.type;
    const debit = round2(num(r.debit));
    const credit = round2(num(r.credit));
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      type,
      group: r.group,
      isCashBank: r.isCashBank,
      isSystem: r.isSystem,
      debit,
      credit,
      balance: round2(signedBalance(type, debit, credit))
    };
  });
}
async function trialBalance(ownerId) {
  const rows = await ledgerBalances(ownerId);
  const trial = rows.map((r) => ({
    ledgerId: r.id,
    code: r.code,
    name: r.name,
    type: r.type,
    debit: r.debit,
    credit: r.credit,
    balance: r.balance
  }));
  return { rows: trial, ...trialTotals(trial) };
}
async function journal(ownerId, limit = 200) {
  const entries = await db.select().from(journalEntries).where(eq4(journalEntries.ownerId, ownerId)).orderBy(desc2(journalEntries.entryDate), desc2(journalEntries.createdAt)).limit(limit);
  if (entries.length === 0) return [];
  const lines = await db.select({
    entryId: journalLines.entryId,
    debit: journalLines.debit,
    credit: journalLines.credit,
    memo: journalLines.memo,
    code: ledgers.code,
    name: ledgers.name
  }).from(journalLines).innerJoin(ledgers, eq4(ledgers.id, journalLines.ledgerId)).where(
    and2(
      eq4(journalLines.ownerId, ownerId),
      inArray(
        journalLines.entryId,
        entries.map((e) => e.id)
      )
    )
  ).orderBy(asc2(ledgers.code));
  const byEntry = /* @__PURE__ */ new Map();
  for (const l of lines) {
    const list = byEntry.get(l.entryId) ?? [];
    list.push(l);
    byEntry.set(l.entryId, list);
  }
  return entries.map((e) => ({
    id: e.id,
    entryNo: e.entryNo,
    entryDate: e.entryDate,
    description: formatAdvanceLabel(e.description),
    sourceType: e.sourceType,
    lines: (byEntry.get(e.id) ?? []).map((l) => ({
      code: l.code,
      name: l.name,
      debit: round2(num(l.debit)),
      credit: round2(num(l.credit)),
      memo: l.memo
    }))
  }));
}
async function ledgerStatement(ownerId, ledgerId) {
  const [ledger] = await db.select().from(ledgers).where(and2(eq4(ledgers.id, ledgerId), eq4(ledgers.ownerId, ownerId))).limit(1);
  if (!ledger) return null;
  const rows = await db.select({
    id: journalLines.id,
    entryId: journalLines.entryId,
    debit: journalLines.debit,
    credit: journalLines.credit,
    memo: journalLines.memo,
    entryDate: journalEntries.entryDate,
    entryNo: journalEntries.entryNo,
    description: journalEntries.description
  }).from(journalLines).innerJoin(journalEntries, eq4(journalEntries.id, journalLines.entryId)).where(and2(eq4(journalLines.ownerId, ownerId), eq4(journalLines.ledgerId, ledgerId))).orderBy(asc2(journalEntries.entryDate), asc2(journalEntries.createdAt));
  const type = ledger.type;
  let running = 0;
  const movements = rows.map((r) => {
    const debit = round2(num(r.debit));
    const credit = round2(num(r.credit));
    running = round2(running + signedBalance(type, debit, credit));
    return {
      id: r.id,
      entryId: r.entryId,
      entryNo: r.entryNo,
      entryDate: r.entryDate,
      description: formatAdvanceLabel(r.description),
      memo: r.memo,
      debit,
      credit,
      balance: running
    };
  });
  return {
    ledger: {
      id: ledger.id,
      code: ledger.code,
      name: ledger.name,
      type,
      group: ledger.group,
      isCashBank: ledger.isCashBank
    },
    movements,
    debit: round2(movements.reduce((s, m) => s + m.debit, 0)),
    credit: round2(movements.reduce((s, m) => s + m.credit, 0)),
    balance: running
  };
}
async function accountingOverview(ownerId) {
  const [balances, billRows, saleRowsRaw, receiptRows, expenseRows, patientRows] = await Promise.all([
    ledgerBalances(ownerId),
    db.select().from(bills).where(eq4(bills.ownerId, ownerId)).orderBy(desc2(bills.issuedAt)),
    db.select().from(salesBills).where(eq4(salesBills.ownerId, ownerId)).orderBy(desc2(salesBills.soldAt)),
    db.select().from(receipts).where(eq4(receipts.ownerId, ownerId)),
    db.select().from(expenses).where(eq4(expenses.ownerId, ownerId)).orderBy(desc2(expenses.spentAt), desc2(expenses.createdAt)),
    db.select({ id: patients.id, fullName: patients.fullName, code: patients.code, phone: patients.phone }).from(patients).where(eq4(patients.ownerId, ownerId))
  ]);
  const patientById = new Map(patientRows.map((p) => [p.id, p]));
  const paidByBill = /* @__PURE__ */ new Map();
  for (const r of receiptRows) {
    if (r.billId) {
      paidByBill.set(r.billId, (paidByBill.get(r.billId) ?? 0) + num(r.amount));
    }
  }
  const clinicSalesRows = billRows.map((b) => {
    const p = patientById.get(b.patientId);
    const paid = round2(paidByBill.get(b.id) ?? 0);
    const total = num(b.total);
    return {
      id: b.id,
      billNo: b.billNo,
      patientId: b.patientId,
      patientName: p?.fullName ?? "Unknown patient",
      patientCode: p?.code ?? "\u2014",
      phone: p?.phone ?? null,
      issuedAt: b.issuedAt ? new Date(b.issuedAt).toISOString() : (/* @__PURE__ */ new Date()).toISOString(),
      total,
      paid,
      due: dueOf(total, paid)
    };
  });
  const tradeSalesRows = saleRowsRaw.map((s) => {
    const total = num(s.total);
    const paid = round2(Math.min(total, num(s.paidAmount)));
    return {
      id: s.id,
      billNo: s.salesNo,
      patientId: `trade:${s.customerName.trim().toLowerCase()}`,
      patientName: s.customerName,
      patientCode: "SALE",
      phone: s.customerPhone ?? null,
      issuedAt: s.soldAt ? (/* @__PURE__ */ new Date(`${s.soldAt}T00:00:00`)).toISOString() : (/* @__PURE__ */ new Date()).toISOString(),
      total,
      paid,
      due: dueOf(total, paid)
    };
  });
  const salesRows = [...clinicSalesRows, ...tradeSalesRows].sort(
    (a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime()
  );
  const sales = round2(salesRows.reduce((s, r) => s + r.total, 0));
  const dueByParty = /* @__PURE__ */ new Map();
  for (const r of salesRows) {
    const cur = dueByParty.get(r.patientId) ?? {
      patientName: r.patientName,
      patientCode: r.patientCode,
      phone: r.phone,
      total: 0,
      paid: 0,
      due: 0,
      bills: 0
    };
    cur.total = round2(cur.total + r.total);
    cur.paid = round2(cur.paid + r.paid);
    cur.due = round2(cur.due + r.due);
    cur.bills += 1;
    dueByParty.set(r.patientId, cur);
  }
  const receivableRows = [...dueByParty.entries()].map(([patientId, v]) => ({
    patientId,
    ...v
  })).filter((r) => r.due > 5e-3).sort((a, b) => b.due - a.due);
  const receivable = round2(receivableRows.reduce((s, r) => s + r.due, 0));
  const expenseList = expenseRows.map((e) => ({
    id: e.id,
    spentAt: e.spentAt,
    category: e.category,
    description: e.description,
    amount: num(e.amount),
    paidFrom: e.paidFrom ?? "cash"
  }));
  const totalExpenses = round2(expenseList.reduce((s, e) => s + e.amount, 0));
  const payableRows = balances.filter((b) => b.type === "liability").map((b) => ({
    ledgerId: b.id,
    code: b.code,
    name: b.name,
    group: b.group,
    balance: b.balance,
    isSystem: b.isSystem
  })).filter((b) => Math.abs(b.balance) > 5e-3);
  const totalPayable = round2(payableRows.reduce((s, b) => s + b.balance, 0));
  const cashBankLedgers = balances.filter((b) => b.isCashBank);
  const cashBankIds = cashBankLedgers.map((b) => b.id);
  const cashBankBalance = round2(cashBankLedgers.reduce((s, b) => s + b.balance, 0));
  let cashBankMovements = [];
  if (cashBankIds.length > 0) {
    const rows = await db.select({
      id: journalLines.id,
      entryId: journalLines.entryId,
      debit: journalLines.debit,
      credit: journalLines.credit,
      ledgerName: ledgers.name,
      entryNo: journalEntries.entryNo,
      entryDate: journalEntries.entryDate,
      description: journalEntries.description
    }).from(journalLines).innerJoin(journalEntries, eq4(journalEntries.id, journalLines.entryId)).innerJoin(ledgers, eq4(ledgers.id, journalLines.ledgerId)).where(and2(eq4(journalLines.ownerId, ownerId), inArray(journalLines.ledgerId, cashBankIds))).orderBy(desc2(journalEntries.entryDate), desc2(journalEntries.createdAt)).limit(300);
    cashBankMovements = rows.map((r) => ({
      id: r.id,
      entryId: r.entryId,
      entryNo: r.entryNo,
      entryDate: r.entryDate,
      description: formatAdvanceLabel(r.description),
      ledgerName: r.ledgerName,
      debit: round2(num(r.debit)),
      credit: round2(num(r.credit))
    }));
  }
  const trial = trialTotals(
    balances.map((b) => ({
      ledgerId: b.id,
      code: b.code,
      name: b.name,
      type: b.type,
      debit: b.debit,
      credit: b.credit,
      balance: b.balance
    }))
  );
  const today = todayISO();
  const todayReceiptIncome = round2(
    receiptRows.filter((r) => toLocalDateISO(r.receivedAt) === today).reduce((s, r) => s + num(r.amount), 0)
  );
  const todayTradeSaleIncome = round2(
    saleRowsRaw.filter((s) => toLocalDateISO(s.soldAt) === today).reduce((s, item) => s + Math.min(num(item.total), num(item.paidAmount)), 0)
  );
  const todayIncome = round2(todayReceiptIncome + todayTradeSaleIncome);
  const todayExpenses = round2(
    expenseList.filter((e) => toLocalDateISO(e.spentAt) === today).reduce((s, e) => s + e.amount, 0)
  );
  return {
    figures: {
      sales,
      receivable,
      totalExpenses,
      totalPayable,
      cashBankBalance
    },
    salesRows,
    receivableRows,
    expenseList,
    payableRows,
    cashBankLedgers: cashBankLedgers.map((b) => ({
      id: b.id,
      code: b.code,
      name: b.name,
      balance: b.balance
    })),
    cashBankMovements,
    balances,
    trial,
    todayIncome,
    todayExpenses,
    counts: {
      invoices: salesRows.length,
      customersWithDues: receivableRows.length,
      expenses: expenseList.length,
      liabilities: payableRows.length,
      movements: cashBankMovements.length
    }
  };
}

// server/db.ts
var VISITOR_FOOD_TAG = "[VISITOR_FOOD]";
var FY_STORE_MARKER_PREFIX = "<!--FY_STORE:";
var FY_STORE_MARKER_SUFFIX = ":FY_STORE-->";
var num2 = (v) => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
var str2 = (n) => (round2(n) || 0).toFixed(2);
var toIsoOrNow = (value) => {
  if (!value) return (/* @__PURE__ */ new Date()).toISOString();
  const parsed = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? (/* @__PURE__ */ new Date()).toISOString() : parsed.toISOString();
};
var toLocalDateISO2 = (value) => {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    const dateOnlyMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})$/);
    if (dateOnlyMatch) return dateOnlyMatch[1];
  }
  const parsed = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return null;
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};
async function deleteEntryFor(ownerId, sourceType, sourceId) {
  const rows = await db.select({ id: journalEntries.id }).from(journalEntries).where(
    and3(
      eq5(journalEntries.ownerId, ownerId),
      eq5(journalEntries.sourceType, sourceType),
      eq5(journalEntries.sourceId, sourceId)
    )
  );
  if (rows.length === 0) return;
  const ids = rows.map((r) => r.id);
  await db.delete(journalLines).where(and3(eq5(journalLines.ownerId, ownerId), inArray2(journalLines.entryId, ids)));
  await db.delete(journalEntries).where(and3(eq5(journalEntries.ownerId, ownerId), inArray2(journalEntries.id, ids)));
}
function defaultShrawan1AdDate(fyCode) {
  const bsStartYear = Number(fyCode.split("/")[0]);
  if (!Number.isFinite(bsStartYear) || bsStartYear < 2e3) return todayISO();
  const adYear = bsStartYear - 57;
  return `${adYear}-07-17`;
}
function getActiveFyRecord(store) {
  return store.years.find((y) => y.code === store.activeFiscalYear) ?? store.years[0];
}
function extractFyStoreFromText(raw) {
  if (!raw) return null;
  const startIdx = raw.indexOf(FY_STORE_MARKER_PREFIX);
  const endIdx = raw.indexOf(FY_STORE_MARKER_SUFFIX);
  if (startIdx >= 0 && endIdx > startIdx) {
    const jsonStr = raw.slice(startIdx + FY_STORE_MARKER_PREFIX.length, endIdx);
    try {
      const parsed = JSON.parse(jsonStr);
      if (parsed && Array.isArray(parsed.years) && parsed.years.length > 0) {
        return parsed;
      }
    } catch {
      return null;
    }
  }
  return null;
}
function embedFyStoreInText(existing, store) {
  const cleaned = existing ? existing.replace(/<!--FY_STORE:[\s\S]*?:FY_STORE-->/g, "").trim() : "";
  const encoded = `${FY_STORE_MARKER_PREFIX}${JSON.stringify(store)}${FY_STORE_MARKER_SUFFIX}`;
  return cleaned ? `${cleaned}
${encoded}` : encoded;
}
async function readFiscalYearStore(ownerId) {
  await db.insert(settings).values({ ownerId }).onConflictDoNothing();
  const [row] = await db.select().from(settings).where(eq5(settings.ownerId, ownerId)).limit(1);
  const rowNotes = row?.notes;
  const parsed = extractFyStoreFromText(rowNotes);
  if (parsed) return parsed;
  const initialStore = {
    activeFiscalYear: "2083/84",
    years: [
      {
        code: "2083/84",
        label: "FY 2083/84 BS",
        startBs: "2083-04-01",
        startDateAd: "2026-07-17",
        endDateAd: null,
        status: "open",
        rolledOverFrom: null,
        rolledOverAt: null,
        notes: "Initial running financial year"
      }
    ]
  };
  await writeFiscalYearStore(ownerId, initialStore);
  return initialStore;
}
async function writeFiscalYearStore(ownerId, store) {
  await db.insert(settings).values({ ownerId }).onConflictDoNothing();
  const [row] = await db.select().from(settings).where(eq5(settings.ownerId, ownerId)).limit(1);
  const existingNotes = row?.notes;
  const nextNotes = embedFyStoreInText(existingNotes, store);
  await db.update(settings).set({
    notes: nextNotes,
    updatedAt: /* @__PURE__ */ new Date()
  }).where(eq5(settings.ownerId, ownerId));
}
function classifyAccountNature(typeRaw) {
  const t2 = typeRaw.trim().toLowerCase();
  if (t2.includes("asset") || t2.includes("cash") || t2.includes("bank") || t2.includes("receivable") || t2.includes("stock") || t2.includes("inventory")) {
    return "asset";
  }
  if (t2.includes("liab") || t2.includes("payable") || t2.includes("loan") || t2.includes("creditor")) {
    return "liability";
  }
  if (t2.includes("equity") || t2.includes("capital") || t2.includes("reserve") || t2.includes("retained")) {
    return "equity";
  }
  if (t2.includes("income") || t2.includes("revenue") || t2.includes("sales")) {
    return "income";
  }
  return "expense";
}
async function listFiscalYears(ownerId) {
  const store = await readFiscalYearStore(ownerId);
  return {
    activeFiscalYear: store.activeFiscalYear,
    activeRecord: getActiveFyRecord(store) ?? null,
    years: store.years.map((y) => ({
      ...y,
      isActive: y.code === store.activeFiscalYear
    }))
  };
}
async function setActiveFiscalYear(ownerId, fiscalYear) {
  const store = await readFiscalYearStore(ownerId);
  const exists = store.years.some((y) => y.code === fiscalYear);
  if (!exists) {
    throw new Error(`Financial year ${fiscalYear} has not been created yet.`);
  }
  store.activeFiscalYear = fiscalYear;
  await writeFiscalYearStore(ownerId, store);
  return listFiscalYears(ownerId);
}
async function previewFiscalYearRollover(ownerId, input) {
  const [store, trial, allPatients, items] = await Promise.all([
    readFiscalYearStore(ownerId),
    trialBalance(ownerId),
    listPatients(ownerId),
    listTradeItems(ownerId)
  ]);
  const targetStartBs = `${input.targetFiscalYear.split("/")[0]}-04-01`;
  const startDateAd = input.startDateAd || defaultShrawan1AdDate(input.targetFiscalYear);
  const carriedAssets = [];
  const carriedLiabilitiesAndEquity = [];
  const resetToNilAccounts = [];
  let totalIncome = 0;
  let totalExpenses = 0;
  const rows = Array.isArray(trial?.rows) ? trial.rows : Array.isArray(trial) ? trial : [];
  for (const r of rows) {
    const ledgerId = String(r.ledgerId ?? r.id ?? "");
    const name = String(r.name ?? r.ledgerName ?? "Ledger");
    const type = String(r.type ?? r.accountType ?? "");
    const debit = num2(r.debit ?? r.totalDebit ?? 0);
    const credit = num2(r.credit ?? r.totalCredit ?? 0);
    const nature = classifyAccountNature(type);
    if (nature === "asset") {
      const closing = round2(debit - credit);
      if (closing !== 0) {
        carriedAssets.push({ ledgerId, name, type, closingBalance: closing });
      }
    } else if (nature === "liability" || nature === "equity") {
      const closing = round2(credit - debit);
      if (closing !== 0) {
        carriedLiabilitiesAndEquity.push({ ledgerId, name, type, closingBalance: closing });
      }
    } else if (nature === "income") {
      const netInc = round2(credit - debit);
      totalIncome = round2(totalIncome + netInc);
      resetToNilAccounts.push({ ledgerId, name, type, previousTotal: netInc });
    } else {
      const netExp = round2(debit - credit);
      totalExpenses = round2(totalExpenses + netExp);
      resetToNilAccounts.push({ ledgerId, name, type, previousTotal: netExp });
    }
  }
  const netProfitOrLoss = round2(totalIncome - totalExpenses);
  const openPatientDuesCount = allPatients.filter((p) => p.due > 0).length;
  const openPatientDuesTotal = round2(allPatients.reduce((s, p) => s + p.due, 0));
  const stockValueTotal = round2(
    items.reduce((s, it) => s + it.stockQty * it.purchasePrice, 0)
  );
  return {
    sourceFiscalYear: input.sourceFiscalYear,
    targetFiscalYear: input.targetFiscalYear,
    targetStartBs,
    startDateAd,
    alreadyExists: store.years.some((y) => y.code === input.targetFiscalYear),
    carriedAssets,
    carriedLiabilitiesAndEquity,
    netProfitOrLoss,
    resetToNilAccounts,
    operationalCarryover: {
      openPatientDuesCount,
      openPatientDuesTotal: input.carryReceivables === false ? 0 : openPatientDuesTotal,
      activeStockItemsCount: items.length,
      stockValueTotal: input.carryStock === false ? 0 : stockValueTotal
    }
  };
}
async function createAndTransferFiscalYear(ownerId, input) {
  const store = await readFiscalYearStore(ownerId);
  if (store.years.some((y) => y.code === input.targetFiscalYear)) {
    throw new Error(
      `Financial year ${input.targetFiscalYear} already exists. Switch to it instead of rolling over twice.`
    );
  }
  const preview = await previewFiscalYearRollover(ownerId, {
    sourceFiscalYear: input.sourceFiscalYear,
    targetFiscalYear: input.targetFiscalYear,
    startDateAd: input.startDateAd,
    carryStock: input.carryStock,
    carryReceivables: input.carryReceivables,
    closeNetProfitToEquity: input.closeNetProfitToEquity
  });
  const startDateAd = preview.startDateAd;
  const sourceIdx = store.years.findIndex((y) => y.code === input.sourceFiscalYear);
  if (sourceIdx >= 0) {
    store.years[sourceIdx] = {
      ...store.years[sourceIdx],
      status: "closed",
      endDateAd: startDateAd
    };
  }
  const existingLedgers = await listLedgers(ownerId);
  let equityLedger = existingLedgers.find((l) => {
    const t2 = String(l.type ?? "").toLowerCase();
    const n = String(l.name ?? "").toLowerCase();
    return t2.includes("equity") || n.includes("capital") || n.includes("retained");
  });
  if (!equityLedger) {
    equityLedger = await createLedger(ownerId, {
      code: "3000",
      name: "Retained Earnings & Capital",
      type: "equity",
      group: "equity",
      notes: "Auto-created for Fiscal Year rollover closing transfer"
    });
  }
  const equityLedgerId = String(equityLedger.id);
  const allLedgerRows = await db.select({ id: ledgers.id }).from(ledgers).where(eq5(ledgers.ownerId, ownerId));
  const validLedgerIds = new Set(allLedgerRows.map((l) => l.id));
  const openingLines = [];
  for (const asset of preview.carriedAssets) {
    if (!validLedgerIds.has(asset.ledgerId)) continue;
    if (asset.closingBalance > 0) {
      openingLines.push({
        ledgerId: asset.ledgerId,
        debit: str2(asset.closingBalance),
        credit: str2(0),
        memo: `Opening balance carried forward from FY ${input.sourceFiscalYear}`
      });
    } else if (asset.closingBalance < 0) {
      openingLines.push({
        ledgerId: asset.ledgerId,
        debit: str2(0),
        credit: str2(Math.abs(asset.closingBalance)),
        memo: `Opening balance carried forward from FY ${input.sourceFiscalYear}`
      });
    }
  }
  let equityRolloverAdjusted = false;
  for (const liab of preview.carriedLiabilitiesAndEquity) {
    if (!validLedgerIds.has(liab.ledgerId)) continue;
    let amount = liab.closingBalance;
    if (liab.ledgerId === equityLedgerId && (input.closeNetProfitToEquity ?? true) && preview.netProfitOrLoss !== 0) {
      amount = round2(amount + preview.netProfitOrLoss);
      equityRolloverAdjusted = true;
    }
    if (amount > 0) {
      openingLines.push({
        ledgerId: liab.ledgerId,
        debit: str2(0),
        credit: str2(amount),
        memo: `Opening balance carried forward from FY ${input.sourceFiscalYear}`
      });
    } else if (amount < 0) {
      openingLines.push({
        ledgerId: liab.ledgerId,
        debit: str2(Math.abs(amount)),
        credit: str2(0),
        memo: `Opening balance carried forward from FY ${input.sourceFiscalYear}`
      });
    }
  }
  if (validLedgerIds.has(equityLedgerId) && !equityRolloverAdjusted && (input.closeNetProfitToEquity ?? true) && preview.netProfitOrLoss !== 0) {
    if (preview.netProfitOrLoss > 0) {
      openingLines.push({
        ledgerId: equityLedgerId,
        debit: str2(0),
        credit: str2(preview.netProfitOrLoss),
        memo: `Net profit transferred from FY ${input.sourceFiscalYear}`
      });
    } else {
      openingLines.push({
        ledgerId: equityLedgerId,
        debit: str2(Math.abs(preview.netProfitOrLoss)),
        credit: str2(0),
        memo: `Net loss transferred from FY ${input.sourceFiscalYear}`
      });
    }
  }
  const rolloverVoucherId = crypto2.randomUUID();
  const entryId = crypto2.randomUUID();
  const entryNo = `JV-FY${input.targetFiscalYear.replace(/[^0-9]/g, "").slice(0, 6)}`;
  if (openingLines.length > 0) {
    await atomic((d) => [
      d.insert(journalEntries).values({
        id: entryId,
        ownerId,
        entryNo,
        entryDate: startDateAd,
        sourceType: "opening",
        sourceId: rolloverVoucherId,
        description: `Opening balances carried forward from FY ${input.sourceFiscalYear} (1 Shrawan)`
      }),
      d.insert(journalLines).values(
        openingLines.map((line) => ({
          ownerId,
          entryId,
          ledgerId: line.ledgerId,
          debit: line.debit,
          credit: line.credit,
          memo: line.memo
        }))
      )
    ]);
  }
  const newRecord = {
    code: input.targetFiscalYear,
    label: `FY ${input.targetFiscalYear} BS`,
    startBs: preview.targetStartBs,
    startDateAd,
    endDateAd: null,
    status: "open",
    rolledOverFrom: input.sourceFiscalYear,
    rolledOverAt: (/* @__PURE__ */ new Date()).toISOString(),
    notes: input.notes?.trim() || `Rolled over from FY ${input.sourceFiscalYear}`
  };
  store.years.push(newRecord);
  if (input.switchActive ?? true) {
    store.activeFiscalYear = input.targetFiscalYear;
  }
  await writeFiscalYearStore(ownerId, store);
  return {
    ok: true,
    created: newRecord,
    activeFiscalYear: store.activeFiscalYear,
    postedEntryNo: openingLines.length > 0 ? entryNo : null,
    summary: {
      assetsCarriedCount: preview.carriedAssets.length,
      liabilitiesAndEquityCarriedCount: preview.carriedLiabilitiesAndEquity.length,
      netProfitOrLossTransferred: preview.netProfitOrLoss,
      incomeAndExpensesResetCount: preview.resetToNilAccounts.length,
      openPatientDuesCarried: preview.operationalCarryover.openPatientDuesTotal,
      stockValueCarried: preview.operationalCarryover.stockValueTotal
    }
  };
}
async function getActiveFyWindow(ownerId) {
  const store = await readFiscalYearStore(ownerId);
  const active = getActiveFyRecord(store);
  return {
    activeCode: store.activeFiscalYear,
    startDateAd: active?.startDateAd ?? "2026-07-17",
    endDateAd: active?.endDateAd ?? null
  };
}
function isWithinFyWindow(dateIso, window) {
  if (!dateIso) return true;
  if (dateIso < window.startDateAd) return false;
  if (window.endDateAd && dateIso >= window.endDateAd) return false;
  return true;
}
async function getPatientPackageProgressList(ownerId, patientId, fallbackStartDate) {
  const [pkgItemRows, pkgRows, visitRows] = await Promise.all([
    db.select().from(opdPatientItems).where(
      and3(
        eq5(opdPatientItems.ownerId, ownerId),
        eq5(opdPatientItems.patientId, patientId),
        eq5(opdPatientItems.itemType, "package")
      )
    ).orderBy(asc3(opdPatientItems.createdAt)),
    db.select().from(opdPackages).where(eq5(opdPackages.ownerId, ownerId)),
    db.select().from(opdVisits).where(and3(eq5(opdVisits.ownerId, ownerId), eq5(opdVisits.patientId, patientId))).orderBy(asc3(opdVisits.visitAt))
  ]);
  const pkgById = new Map(pkgRows.map((p) => [p.id, p]));
  const visitById = new Map(visitRows.map((v) => [v.id, v]));
  const todayStr = todayISO();
  const grouped = /* @__PURE__ */ new Map();
  for (const item of pkgItemRows) {
    const pkg = item.packageId ? pkgById.get(item.packageId) : void 0;
    const baseName = (pkg?.name ?? item.itemName.replace(/\s*\(\d+d\)\s*$/i, "")).trim() || "OPD Package";
    const key = item.packageId ?? `name:${baseName.toLowerCase()}`;
    const rawSessions = pkg?.sessionsIncluded ?? parsePackageDaysFromName(item.itemName) ?? 1;
    const sessionsPerUnit = Math.max(1, Number(rawSessions) || 1);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemDays = Math.max(1, sessionsPerUnit * qty);
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        itemIds: [item.id],
        unbilledItemIds: item.billId ? [] : [item.id],
        unbilledAmount: item.billId ? 0 : num2(item.lineTotal),
        packageId: item.packageId,
        packageName: baseName,
        totalDays: itemDays,
        visitIds: [],
        createdAt: item.createdAt
      };
      grouped.set(key, entry);
    } else {
      entry.itemIds.push(item.id);
      if (num2(item.unitPrice) > 0) {
        entry.totalDays += itemDays;
      }
      if (!item.billId) {
        entry.unbilledItemIds.push(item.id);
        entry.unbilledAmount = round2(entry.unbilledAmount + num2(item.lineTotal));
      }
    }
    if (item.opdVisitId && !entry.visitIds.includes(item.opdVisitId)) {
      entry.visitIds.push(item.opdVisitId);
    }
  }
  return [...grouped.values()].map((entry) => {
    const firstVisit = entry.visitIds.length > 0 ? visitById.get(entry.visitIds[0]) : visitRows[0];
    const startDate = firstVisit?.visitAt ?? entry.createdAt ?? fallbackStartDate ?? todayStr;
    const progress = computeInclusivePackageDays({
      totalDays: entry.totalDays,
      baseCompleted: entry.visitIds.length > 0 ? 1 : 0,
      startDate,
      todayStr
    });
    return {
      ...entry,
      ...progress
    };
  });
}
async function assertCanAssignPackage(ownerId, patientId, targetPackageId, fallbackStartDate) {
  const list = await getPatientPackageProgressList(ownerId, patientId, fallbackStartDate);
  const activeIncomplete = list.find((p) => !p.isCompleted);
  if (!activeIncomplete) return;
  const isSamePackage = Boolean(activeIncomplete.packageId) && activeIncomplete.packageId === targetPackageId;
  if (isSamePackage) {
    throw new Error(
      `Package "${activeIncomplete.packageName}" is already assigned and in progress (${activeIncomplete.daysCompleted}/${activeIncomplete.totalDays} days completed, ${activeIncomplete.daysRemaining} days remaining). Log a regular OPD visit/service instead of assigning the package again.`
    );
  }
  throw new Error(
    `Cannot assign another package while "${activeIncomplete.packageName}" is still in progress (${activeIncomplete.daysCompleted}/${activeIncomplete.totalDays} days completed, ${activeIncomplete.daysRemaining} days remaining). Complete the current package first; you can still add other OPD services.`
  );
}
async function assertPackageBillingAllowed(ownerId, patientId, fallbackStartDate) {
  const list = await getPatientPackageProgressList(ownerId, patientId, fallbackStartDate);
  const incompleteWithUnbilled = list.find(
    (p) => !p.isCompleted && p.unbilledItemIds.length > 0
  );
  if (incompleteWithUnbilled) {
    throw new Error(
      `Cannot issue bill for package "${incompleteWithUnbilled.packageName}" until all ${incompleteWithUnbilled.totalDays} days are completed (${incompleteWithUnbilled.daysRemaining} days remaining). You can still issue a bill for other OPD services.`
    );
  }
}
async function getSettings(ownerId) {
  await db.insert(settings).values({ ownerId }).onConflictDoNothing();
  const [row] = await db.select().from(settings).where(eq5(settings.ownerId, ownerId)).limit(1);
  return row;
}
async function saveSettings(ownerId, input) {
  const current = await getSettings(ownerId);
  const existingNotes = current?.notes;
  const fyStore = extractFyStoreFromText(existingNotes);
  const nextNotes = fyStore ? embedFyStoreInText(existingNotes, fyStore) : existingNotes ?? null;
  const rateWithFood = input.defaultRateWithFood !== void 0 ? input.defaultRateWithFood : num2(current?.defaultRateWithFood);
  const rateWithoutFood = input.defaultRateWithoutFood !== void 0 ? input.defaultRateWithoutFood : num2(current?.defaultRateWithoutFood);
  await db.insert(settings).values({
    ownerId,
    clinicName: input.clinicName,
    currency: input.currency,
    defaultRateWithFood: str2(rateWithFood),
    defaultRateWithoutFood: str2(rateWithoutFood),
    updatedAt: /* @__PURE__ */ new Date()
  }).onConflictDoUpdate({
    target: settings.ownerId,
    set: {
      clinicName: input.clinicName,
      currency: input.currency,
      defaultRateWithFood: str2(rateWithFood),
      defaultRateWithoutFood: str2(rateWithoutFood),
      ...nextNotes !== null ? { notes: nextNotes } : {},
      updatedAt: /* @__PURE__ */ new Date()
    }
  });
  return getSettings(ownerId);
}
function resolveAdmissionRoomType(roomType, bedWard) {
  const normalized = (roomType ?? "").trim().toLowerCase();
  if (normalized === "ac" || normalized === "a/c" || normalized === "air conditioned") {
    return "ac";
  }
  if (normalized === "non_ac" || normalized === "non-ac" || normalized === "non ac") {
    return "non_ac";
  }
  const ward = (bedWard ?? "").toLowerCase();
  if (/\bnon[-\s]?ac\b/i.test(ward)) return "non_ac";
  if (/\bac\b/i.test(ward)) return "ac";
  return "non_ac";
}
async function nextPatientCode(ownerId) {
  const [row] = await db.select({ n: sql3`count(*)::int` }).from(patients).where(eq5(patients.ownerId, ownerId));
  return `PT-${String((row?.n ?? 0) + 1).padStart(4, "0")}`;
}
async function nextBillNo(ownerId) {
  const [row] = await db.select({ n: sql3`count(*)::int` }).from(bills).where(eq5(bills.ownerId, ownerId));
  return `INV-${String((row?.n ?? 0) + 1).padStart(4, "0")}`;
}
async function nextAdvanceReceiptNo(ownerId) {
  const rows = await db.select({
    receiptNo: receipts.receiptNo,
    isAdvance: receipts.isAdvance,
    billId: receipts.billId
  }).from(receipts).where(eq5(receipts.ownerId, ownerId));
  const advCount = rows.filter((r) => Boolean(r.isAdvance) || !r.billId).length;
  return `REC-${String(advCount + 1).padStart(3, "0")}`;
}
async function listPatients(ownerId, opts = {}) {
  const clauses = [eq5(patients.ownerId, ownerId)];
  if (opts.stage) clauses.push(eq5(patients.stage, opts.stage));
  const q = opts.search?.trim();
  if (q) {
    const like = `%${q}%`;
    const searchClause = or2(
      ilike(patients.fullName, like),
      ilike(patients.code, like),
      ilike(patients.phone, like),
      ilike(patients.complaint, like)
    );
    if (searchClause) clauses.push(searchClause);
  }
  const rows = await db.select().from(patients).where(and3(...clauses)).orderBy(desc3(patients.updatedAt));
  if (rows.length === 0) return [];
  const [admRows, billRows, receiptRows, opdRows] = await Promise.all([
    db.select().from(admissions).where(and3(eq5(admissions.ownerId, ownerId), eq5(admissions.status, "active"))),
    db.select().from(bills).where(eq5(bills.ownerId, ownerId)),
    db.select().from(receipts).where(eq5(receipts.ownerId, ownerId)),
    db.select().from(opdVisits).where(eq5(opdVisits.ownerId, ownerId))
  ]);
  const admByPatient = new Map(admRows.map((a) => [a.patientId, a]));
  const billed = /* @__PURE__ */ new Map();
  const paid = /* @__PURE__ */ new Map();
  const lastBill = /* @__PURE__ */ new Map();
  for (const b of billRows) {
    billed.set(b.patientId, (billed.get(b.patientId) ?? 0) + num2(b.total));
    const at = new Date(b.issuedAt).getTime();
    const prev = lastBill.get(b.patientId);
    if (!prev || at > prev.at) lastBill.set(b.patientId, { id: b.id, at });
  }
  for (const r of receiptRows) paid.set(r.patientId, (paid.get(r.patientId) ?? 0) + num2(r.amount));
  const opd = /* @__PURE__ */ new Map();
  for (const v of opdRows) opd.set(v.patientId, (opd.get(v.patientId) ?? 0) + num2(v.fee));
  const today = todayISO();
  return rows.map((p) => {
    const adm = admByPatient.get(p.id);
    const billedTotal = round2(billed.get(p.id) ?? 0);
    const paidTotal = round2(paid.get(p.id) ?? 0);
    return {
      id: p.id,
      code: p.code,
      fullName: p.fullName,
      age: p.age,
      sex: p.sex,
      phone: p.phone,
      complaint: p.complaint,
      stage: p.stage,
      registeredAt: new Date(p.registeredAt).toISOString(),
      updatedAt: new Date(p.updatedAt).toISOString(),
      admission: adm ? {
        id: adm.id,
        admittedAt: adm.admittedAt,
        roomType: resolveAdmissionRoomType(adm.roomType, adm.bedWard),
        foodIncluded: adm.foodIncluded,
        visitorFood: Boolean(adm.foodIncluded && adm.admittingNotes?.includes(VISITOR_FOOD_TAG)),
        ratePerDay: num2(adm.ratePerDay),
        foodRatePerDay: num2(adm.foodRatePerDay),
        bedWard: adm.bedWard,
        days: billingDays(adm.admittedAt, today)
      } : null,
      billedTotal,
      paidTotal,
      due: dueOf(billedTotal, paidTotal),
      lastBillId: lastBill.get(p.id)?.id ?? null,
      opdFeeTotal: round2(opd.get(p.id) ?? 0)
    };
  });
}
async function getPatient(ownerId, patientId) {
  const [row] = await db.select().from(patients).where(and3(eq5(patients.id, patientId), eq5(patients.ownerId, ownerId))).limit(1);
  return row ?? null;
}
async function getPatientDetail(ownerId, patientId) {
  const patient = await getPatient(ownerId, patientId);
  if (!patient) return null;
  const [admRows, opdRows, opdItemRows, pkgRows, billRows, receiptRows, s] = await Promise.all([
    db.select().from(admissions).where(and3(eq5(admissions.ownerId, ownerId), eq5(admissions.patientId, patientId))).orderBy(desc3(admissions.admittedAt)),
    db.select().from(opdVisits).where(and3(eq5(opdVisits.ownerId, ownerId), eq5(opdVisits.patientId, patientId))).orderBy(asc3(opdVisits.visitAt)),
    db.select().from(opdPatientItems).where(and3(eq5(opdPatientItems.ownerId, ownerId), eq5(opdPatientItems.patientId, patientId))).orderBy(asc3(opdPatientItems.createdAt)),
    db.select().from(opdPackages).where(eq5(opdPackages.ownerId, ownerId)),
    db.select().from(bills).where(and3(eq5(bills.ownerId, ownerId), eq5(bills.patientId, patientId))).orderBy(desc3(bills.issuedAt)),
    db.select().from(receipts).where(and3(eq5(receipts.ownerId, ownerId), eq5(receipts.patientId, patientId))).orderBy(desc3(receipts.receivedAt)),
    getSettings(ownerId)
  ]);
  const paidByBill = /* @__PURE__ */ new Map();
  for (const r of receiptRows) {
    if (r.billId) {
      paidByBill.set(r.billId, (paidByBill.get(r.billId) ?? 0) + num2(r.amount));
    }
  }
  const pkgById = new Map(pkgRows.map((pkg) => [pkg.id, pkg]));
  const visitById = new Map(opdRows.map((v) => [v.id, v]));
  const todayStr = todayISO();
  const packageByVisitId = /* @__PURE__ */ new Map();
  const itemsByVisitId = /* @__PURE__ */ new Map();
  const groupedPackages = /* @__PURE__ */ new Map();
  for (const item of opdItemRows) {
    const pkg = item.packageId ? pkgById.get(item.packageId) : void 0;
    const nameDaysMatch = item.itemName.match(/\((\d+)d\)\s*$/i);
    const fallbackDays = nameDaysMatch ? Math.max(1, Number(nameDaysMatch[1]) || 1) : 1;
    const baseName = (pkg?.name ?? item.itemName.replace(/\s*\(\d+d\)\s*$/i, "")).trim() || "OPD Package";
    if (item.opdVisitId) {
      const rawLabel = item.itemType === "package" ? baseName : item.itemName.trim().toLowerCase() === "opd session fee" ? "OPD Consultation" : item.itemName.replace(/\s*\(\d+d\)\s*$/i, "").trim();
      if (rawLabel) {
        const list = itemsByVisitId.get(item.opdVisitId) ?? [];
        if (!list.includes(rawLabel)) list.push(rawLabel);
        itemsByVisitId.set(item.opdVisitId, list);
      }
    }
    if (item.itemType !== "package") continue;
    const key = item.packageId ?? `name:${baseName.toLowerCase()}`;
    const rawSessions = pkg?.sessionsIncluded ?? fallbackDays;
    const sessionsPerUnit = Math.max(1, Number(rawSessions) || 1);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemDays = Math.max(1, sessionsPerUnit * qty);
    let entry = groupedPackages.get(key);
    if (!entry) {
      entry = {
        id: item.id,
        packageId: item.packageId,
        packageName: baseName,
        totalDays: itemDays,
        visitIds: [],
        createdAt: item.createdAt
      };
      groupedPackages.set(key, entry);
    } else if (num2(item.unitPrice) > 0) {
      entry.totalDays += itemDays;
    }
    if (item.opdVisitId) {
      packageByVisitId.set(item.opdVisitId, {
        packageId: item.packageId,
        packageName: baseName
      });
      if (!entry.visitIds.includes(item.opdVisitId)) {
        entry.visitIds.push(item.opdVisitId);
      }
    }
  }
  const opdPackagesSummary = [...groupedPackages.values()].map((entry) => {
    const sortedVisitIds = [...entry.visitIds].sort((a, b) => {
      const timeA = new Date(toIsoOrNow(visitById.get(a)?.visitAt)).getTime();
      const timeB = new Date(toIsoOrNow(visitById.get(b)?.visitAt)).getTime();
      return timeA - timeB;
    });
    const firstVisit = sortedVisitIds.length > 0 ? visitById.get(sortedVisitIds[0]) : opdRows[0];
    const startDate = firstVisit?.visitAt ?? entry.createdAt ?? patient.registeredAt ?? todayStr;
    const { daysCompleted, daysRemaining, isCompleted } = computeInclusivePackageDays({
      totalDays: entry.totalDays,
      baseCompleted: sortedVisitIds.length > 0 ? 1 : 0,
      startDate,
      todayStr
    });
    const visits = sortedVisitIds.map((vid, idx) => {
      const visit = visitById.get(vid);
      const visitIso = visit ? toIsoOrNow(visit.visitAt) : (/* @__PURE__ */ new Date()).toISOString();
      const completed = Math.min(entry.totalDays, Math.max(1, idx + 1));
      const remaining = Math.max(0, entry.totalDays - completed);
      return {
        visitId: vid,
        visitAt: visitIso,
        dayNumber: completed,
        daysCompleted: completed,
        daysRemaining: remaining
      };
    });
    return {
      id: entry.id,
      packageId: entry.packageId,
      packageName: entry.packageName,
      totalDays: entry.totalDays,
      daysCompleted,
      daysRemaining,
      isCompleted,
      visits
    };
  });
  const billList = billRows.map((b) => {
    const paid = round2(paidByBill.get(b.id) ?? 0);
    const total = num2(b.total);
    return {
      id: b.id,
      billNo: b.billNo,
      billType: b.billType,
      patientId: b.patientId,
      admissionId: b.admissionId,
      days: b.days,
      ratePerDay: num2(b.ratePerDay),
      roomTotal: num2(b.roomTotal),
      foodRatePerDay: num2(b.foodRatePerDay),
      foodTotal: num2(b.foodTotal),
      opdFee: num2(b.opdFee),
      packageTotal: num2(b.packageTotal),
      otherCharges: num2(b.otherCharges),
      discount: num2(b.discount),
      total,
      notes: b.notes,
      issuedAt: new Date(b.issuedAt).toISOString(),
      paid,
      due: dueOf(total, paid)
    };
  });
  const advanceReceipts = receiptRows.filter((r) => Boolean(r.isAdvance) || !r.billId).sort((a, b) => new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime());
  const recNoById = /* @__PURE__ */ new Map();
  advanceReceipts.forEach((r, idx) => {
    recNoById.set(r.id, r.receiptNo || `REC-${String(idx + 1).padStart(3, "0")}`);
  });
  return {
    patient: {
      ...patient,
      registeredAt: new Date(patient.registeredAt).toISOString(),
      updatedAt: new Date(patient.updatedAt).toISOString(),
      createdAt: new Date(patient.createdAt).toISOString()
    },
    admissions: admRows.map((a) => ({
      id: a.id,
      admittedAt: a.admittedAt,
      dischargedAt: a.dischargedAt,
      roomType: resolveAdmissionRoomType(a.roomType, a.bedWard),
      ratePerDay: num2(a.ratePerDay),
      foodIncluded: a.foodIncluded,
      visitorFood: Boolean(a.foodIncluded && a.admittingNotes?.includes(VISITOR_FOOD_TAG)),
      foodRatePerDay: num2(a.foodRatePerDay),
      bedWard: a.bedWard,
      admittingNotes: a.admittingNotes,
      status: a.status,
      days: billingDays(a.admittedAt, a.dischargedAt ?? todayISO())
    })),
    opdVisits: [...opdRows].reverse().map((v) => {
      const linkedPkg = packageByVisitId.get(v.id);
      return {
        id: v.id,
        visitAt: new Date(v.visitAt).toISOString(),
        fee: num2(v.fee),
        treatmentNotes: v.treatmentNotes,
        sessionsPlanned: v.sessionsPlanned,
        packageId: linkedPkg?.packageId ?? null,
        packageName: linkedPkg?.packageName ?? null,
        serviceNames: itemsByVisitId.get(v.id) ?? []
      };
    }),
    opdPackages: opdPackagesSummary,
    bills: billList,
    receipts: receiptRows.map((r) => ({
      id: r.id,
      receiptNo: recNoById.get(r.id) ?? r.receiptNo ?? null,
      billId: r.billId,
      isAdvance: Boolean(r.isAdvance) || !r.billId,
      amount: num2(r.amount),
      method: r.method,
      reference: r.reference,
      notes: r.notes,
      receivedAt: new Date(r.receivedAt).toISOString()
    })),
    settings: s
  };
}
async function getPackageReport(ownerId) {
  const [patientRows, pkgItemRows, pkgRows, opdRows] = await Promise.all([
    db.select().from(patients).where(eq5(patients.ownerId, ownerId)),
    db.select().from(opdPatientItems).where(and3(eq5(opdPatientItems.ownerId, ownerId), eq5(opdPatientItems.itemType, "package"))).orderBy(asc3(opdPatientItems.createdAt)),
    db.select().from(opdPackages).where(eq5(opdPackages.ownerId, ownerId)),
    db.select().from(opdVisits).where(and3(eq5(opdVisits.ownerId, ownerId))).orderBy(asc3(opdVisits.visitAt))
  ]);
  const patientById = new Map(patientRows.map((p) => [p.id, p]));
  const pkgById = new Map(pkgRows.map((pkg) => [pkg.id, pkg]));
  const visitById = new Map(opdRows.map((v) => [v.id, v]));
  const visitsByPatient = /* @__PURE__ */ new Map();
  const todayStr = todayISO();
  for (const v of opdRows) {
    const list = visitsByPatient.get(v.patientId) ?? [];
    list.push(v);
    visitsByPatient.set(v.patientId, list);
  }
  const grouped = /* @__PURE__ */ new Map();
  for (const item of pkgItemRows) {
    const patient = patientById.get(item.patientId);
    if (!patient) continue;
    const pkg = item.packageId ? pkgById.get(item.packageId) : void 0;
    const nameDaysMatch = item.itemName.match(/\((\d+)d\)\s*$/i);
    const fallbackDays = nameDaysMatch ? Math.max(1, Number(nameDaysMatch[1]) || 1) : 1;
    const baseName = (pkg?.name ?? item.itemName.replace(/\s*\(\d+d\)\s*$/i, "")).trim() || "OPD Package";
    const key = `${item.patientId}::${item.packageId ?? `name:${baseName.toLowerCase()}`}`;
    const rawSessions = pkg?.sessionsIncluded ?? fallbackDays;
    const sessionsPerUnit = Math.max(1, Number(rawSessions) || 1);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemDays = Math.max(1, sessionsPerUnit * qty);
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        patientId: item.patientId,
        packageId: item.packageId,
        packageName: baseName,
        totalDays: itemDays,
        visitIds: [],
        createdAt: item.createdAt
      };
      grouped.set(key, entry);
    } else if (num2(item.unitPrice) > 0) {
      entry.totalDays += itemDays;
    }
    if (item.opdVisitId && !entry.visitIds.includes(item.opdVisitId)) {
      entry.visitIds.push(item.opdVisitId);
    }
  }
  const rows = [...grouped.values()].map((entry) => {
    const patient = patientById.get(entry.patientId);
    const patientVisits = visitsByPatient.get(entry.patientId) ?? [];
    const sortedVisitIds = [...entry.visitIds].sort((a, b) => {
      const timeA = new Date(toIsoOrNow(visitById.get(a)?.visitAt)).getTime();
      const timeB = new Date(toIsoOrNow(visitById.get(b)?.visitAt)).getTime();
      return timeA - timeB;
    });
    const firstVisit = sortedVisitIds.length > 0 ? visitById.get(sortedVisitIds[0]) : patientVisits[0];
    const startDate = firstVisit?.visitAt ?? entry.createdAt ?? patient.registeredAt ?? todayStr;
    const { daysCompleted, daysRemaining, status } = computeInclusivePackageDays({
      totalDays: entry.totalDays,
      baseCompleted: sortedVisitIds.length > 0 ? 1 : 0,
      startDate,
      todayStr
    });
    let lastVisitAt = null;
    if (sortedVisitIds.length > 0) {
      const lastVid = sortedVisitIds[sortedVisitIds.length - 1];
      const v = visitById.get(lastVid);
      if (v?.visitAt) lastVisitAt = toIsoOrNow(v.visitAt);
    } else if (patientVisits.length > 0) {
      lastVisitAt = toIsoOrNow(patientVisits[patientVisits.length - 1].visitAt);
    }
    return {
      patientId: patient.id,
      patientCode: patient.code,
      patientName: patient.fullName,
      phone: patient.phone,
      packageId: entry.packageId,
      packageName: entry.packageName,
      totalDays: entry.totalDays,
      daysCompleted,
      daysRemaining,
      status,
      lastVisitAt
    };
  });
  rows.sort((a, b) => {
    const order = { expiring: 0, active: 1, completed: 2 };
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    return a.daysRemaining - b.daysRemaining;
  });
  return rows;
}
async function createPatient(ownerId, input) {
  const code = await nextPatientCode(ownerId);
  const [row] = await db.insert(patients).values({
    ownerId,
    code,
    fullName: input.fullName.trim(),
    age: input.age ?? null,
    sex: input.sex ?? null,
    phone: input.phone ?? null,
    address: input.address ?? null,
    complaint: input.complaint ?? null,
    notes: input.notes ?? null,
    stage: "registered"
  }).returning();
  return { ...row, registeredAt: new Date(row.registeredAt).toISOString() };
}
async function updatePatient(ownerId, patientId, input) {
  const [row] = await db.update(patients).set({ ...input, updatedAt: /* @__PURE__ */ new Date() }).where(and3(eq5(patients.id, patientId), eq5(patients.ownerId, ownerId))).returning();
  return row ?? null;
}
async function deletePatient(ownerId, patientId) {
  const patient = await getPatient(ownerId, patientId);
  if (!patient) return null;
  const [patientBills, patientReceipts] = await Promise.all([
    db.select({ id: bills.id }).from(bills).where(and3(eq5(bills.ownerId, ownerId), eq5(bills.patientId, patientId))),
    db.select({ id: receipts.id }).from(receipts).where(and3(eq5(receipts.ownerId, ownerId), eq5(receipts.patientId, patientId)))
  ]);
  for (const r of patientReceipts) {
    await deleteEntryFor(ownerId, "receipt", r.id);
  }
  for (const b of patientBills) {
    await deleteEntryFor(ownerId, "invoice", b.id);
  }
  const [, deletedRows] = await atomic((d) => [
    d.delete(opdPatientItems).where(and3(eq5(opdPatientItems.ownerId, ownerId), eq5(opdPatientItems.patientId, patientId))),
    d.delete(patients).where(and3(eq5(patients.id, patientId), eq5(patients.ownerId, ownerId))).returning()
  ]);
  return deletedRows?.[0] ?? null;
}
async function listOpdServices(ownerId) {
  return db.select().from(opdServices).where(and3(eq5(opdServices.ownerId, ownerId), eq5(opdServices.isActive, true))).orderBy(asc3(opdServices.name));
}
async function createOpdService(ownerId, input) {
  const [row] = await db.insert(opdServices).values({
    ownerId,
    name: input.name.trim(),
    description: input.description ?? null,
    rate: str2(input.rate)
  }).returning();
  return row;
}
async function updateOpdService(ownerId, serviceId, input) {
  const patch = {};
  if (input.name !== void 0) patch.name = input.name.trim();
  if (input.description !== void 0) patch.description = input.description;
  if (input.rate !== void 0) patch.rate = str2(input.rate);
  if (Object.keys(patch).length === 0) {
    const [existing] = await db.select().from(opdServices).where(and3(eq5(opdServices.id, serviceId), eq5(opdServices.ownerId, ownerId))).limit(1);
    return existing ?? null;
  }
  const [row] = await db.update(opdServices).set(patch).where(and3(eq5(opdServices.id, serviceId), eq5(opdServices.ownerId, ownerId))).returning();
  return row ?? null;
}
async function deleteOpdService(ownerId, serviceId) {
  const [row] = await db.update(opdServices).set({ isActive: false }).where(and3(eq5(opdServices.id, serviceId), eq5(opdServices.ownerId, ownerId))).returning();
  return row ?? null;
}
async function listOpdPackages(ownerId) {
  return db.select().from(opdPackages).where(and3(eq5(opdPackages.ownerId, ownerId), eq5(opdPackages.isActive, true))).orderBy(asc3(opdPackages.sessionsIncluded), asc3(opdPackages.name));
}
async function createOpdPackage(ownerId, input) {
  const [row] = await db.insert(opdPackages).values({
    ownerId,
    name: input.name.trim(),
    description: input.description ?? null,
    sessionsIncluded: Math.max(1, Math.floor(Number(input.sessionsIncluded) || 1)),
    price: str2(Math.max(0, round2(input.price)))
  }).returning();
  return row;
}
async function updateOpdPackage(ownerId, packageId, input) {
  const patch = {};
  if (input.name !== void 0) patch.name = input.name.trim();
  if (input.description !== void 0) patch.description = input.description;
  if (input.sessionsIncluded !== void 0) {
    patch.sessionsIncluded = Math.max(1, Math.floor(Number(input.sessionsIncluded) || 1));
  }
  if (input.price !== void 0) {
    patch.price = str2(Math.max(0, round2(input.price)));
  }
  if (Object.keys(patch).length === 0) {
    const [existing] = await db.select().from(opdPackages).where(and3(eq5(opdPackages.id, packageId), eq5(opdPackages.ownerId, ownerId))).limit(1);
    return existing ?? null;
  }
  const [row] = await db.update(opdPackages).set(patch).where(and3(eq5(opdPackages.id, packageId), eq5(opdPackages.ownerId, ownerId))).returning();
  return row ?? null;
}
async function deleteOpdPackage(ownerId, packageId) {
  const [row] = await db.update(opdPackages).set({ isActive: false }).where(
    and3(
      eq5(opdPackages.id, packageId),
      eq5(opdPackages.ownerId, ownerId),
      eq5(opdPackages.isActive, true)
    )
  ).returning();
  return row ?? null;
}
async function addOpdPatientItem(ownerId, input) {
  const patient = await getPatient(ownerId, input.patientId);
  if (!patient) return null;
  const qty = Math.max(1, Math.min(200, input.quantity ?? 1));
  let itemName = "OPD Item";
  let unitPrice = num2(input.customUnitPrice ?? 0);
  if (input.itemType === "package") {
    if (!input.packageId) throw new Error("Select an OPD package.");
    await assertCanAssignPackage(ownerId, input.patientId, input.packageId, patient.registeredAt);
    const [pkg] = await db.select().from(opdPackages).where(and3(eq5(opdPackages.id, input.packageId), eq5(opdPackages.ownerId, ownerId))).limit(1);
    if (!pkg) return null;
    itemName = `${pkg.name} (${pkg.sessionsIncluded}d)`;
    if (input.customUnitPrice === void 0) unitPrice = num2(pkg.price);
  } else {
    if (!input.serviceId) throw new Error("Select an OPD service.");
    const [svc] = await db.select().from(opdServices).where(and3(eq5(opdServices.id, input.serviceId), eq5(opdServices.ownerId, ownerId))).limit(1);
    if (!svc) return null;
    itemName = svc.name;
    if (input.customUnitPrice === void 0) unitPrice = num2(svc.rate);
  }
  const lineTotal = round2(unitPrice * qty);
  const [row] = await db.insert(opdPatientItems).values({
    ownerId,
    patientId: input.patientId,
    opdVisitId: input.opdVisitId ?? null,
    itemType: input.itemType,
    serviceId: input.itemType === "service" ? input.serviceId ?? null : null,
    packageId: input.itemType === "package" ? input.packageId ?? null : null,
    itemName,
    quantity: qty,
    unitPrice: str2(unitPrice),
    lineTotal: str2(lineTotal),
    billId: null
  }).returning();
  return row;
}
async function listUnbilledOpdItems(ownerId, patientId) {
  const rows = await db.select().from(opdPatientItems).where(
    and3(
      eq5(opdPatientItems.ownerId, ownerId),
      eq5(opdPatientItems.patientId, patientId),
      isNull2(opdPatientItems.billId)
    )
  ).orderBy(asc3(opdPatientItems.createdAt));
  const merged = /* @__PURE__ */ new Map();
  for (const row of rows) {
    const cleanName = row.itemName.trim().toLowerCase();
    const key = `${row.itemType}::${row.serviceId ?? cleanName}::${cleanName}`;
    const qty = Math.max(1, Number(row.quantity) || 1);
    const lineTotal = round2(num2(row.lineTotal));
    const unitPrice = num2(row.unitPrice);
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, {
        ...row,
        quantity: qty,
        unitPrice: str2(unitPrice),
        lineTotal: str2(lineTotal),
        mergedIds: [row.id]
      });
    } else {
      const nextQty = Number(existing.quantity) + qty;
      const nextLineTotal = round2(num2(existing.lineTotal) + lineTotal);
      const nextUnitPrice = nextQty > 0 ? round2(nextLineTotal / nextQty) : unitPrice;
      existing.quantity = nextQty;
      existing.unitPrice = str2(nextUnitPrice);
      existing.lineTotal = str2(nextLineTotal);
      existing.mergedIds.push(row.id);
    }
  }
  return [...merged.values()];
}
async function removeOpdPatientItem(ownerId, itemId) {
  const [target] = await db.select().from(opdPatientItems).where(and3(eq5(opdPatientItems.id, itemId), eq5(opdPatientItems.ownerId, ownerId))).limit(1);
  if (!target) return false;
  if (!target.billId) {
    await db.delete(opdPatientItems).where(
      and3(
        eq5(opdPatientItems.ownerId, ownerId),
        eq5(opdPatientItems.patientId, target.patientId),
        eq5(opdPatientItems.itemName, target.itemName),
        isNull2(opdPatientItems.billId)
      )
    );
    return true;
  }
  const [row] = await db.delete(opdPatientItems).where(and3(eq5(opdPatientItems.id, itemId), eq5(opdPatientItems.ownerId, ownerId))).returning();
  return Boolean(row);
}
async function sendToOpd(ownerId, patientId, input) {
  const patient = await getPatient(ownerId, patientId);
  if (!patient) return null;
  const [activeAdm] = await db.select({ id: admissions.id }).from(admissions).where(
    and3(
      eq5(admissions.ownerId, ownerId),
      eq5(admissions.patientId, patientId),
      eq5(admissions.status, "active")
    )
  ).limit(1);
  const isIpdContext = Boolean(input.keepInIpd || activeAdm || patient.stage === "ipd");
  const pkgProgressList = await getPatientPackageProgressList(
    ownerId,
    patientId,
    patient.registeredAt
  );
  const activeIncompletePkg = pkgProgressList.find((p) => !p.isCompleted) ?? null;
  if (input.packageId) {
    await assertCanAssignPackage(ownerId, patientId, input.packageId, patient.registeredAt);
  }
  const resolvedPackageId = input.packageId ?? activeIncompletePkg?.packageId ?? null;
  const isContinuingExistingPackage = Boolean(
    activeIncompletePkg && (!input.packageId || input.packageId === activeIncompletePkg.packageId)
  );
  let packagePrice = 0;
  let packageSessions = input.sessionsPlanned ?? null;
  let selectedPkg;
  if (resolvedPackageId) {
    const [pkg] = await db.select().from(opdPackages).where(and3(eq5(opdPackages.id, resolvedPackageId), eq5(opdPackages.ownerId, ownerId))).limit(1);
    if (!pkg) {
      throw new Error("Selected OPD package was not found.");
    }
    selectedPkg = pkg;
    packagePrice = isContinuingExistingPackage ? 0 : num2(pkg.price);
    if (packageSessions === null) packageSessions = pkg.sessionsIncluded;
  }
  const packageCharge = selectedPkg && !isContinuingExistingPackage ? round2(input.fee !== void 0 ? input.fee : packagePrice) : 0;
  const selectedServices = [];
  if (input.serviceIds && input.serviceIds.length > 0) {
    const uniqueIds = [...new Set(input.serviceIds)];
    const svcRows = await db.select().from(opdServices).where(
      and3(
        eq5(opdServices.ownerId, ownerId),
        eq5(opdServices.isActive, true),
        inArray2(opdServices.id, uniqueIds)
      )
    );
    for (const id of uniqueIds) {
      const found = svcRows.find((s) => s.id === id);
      if (found) {
        const rawQty = input.serviceTimes?.[id] ?? 1;
        const qty = Math.max(1, Math.min(200, Math.floor(Number(rawQty) || 1)));
        selectedServices.push({ svc: found, qty });
      }
    }
  }
  const servicesTotal = round2(
    selectedServices.reduce((sum, entry) => sum + num2(entry.svc.rate) * entry.qty, 0)
  );
  const totalVisitCharge = round2(packageCharge + servicesTotal);
  const [visit] = await db.insert(opdVisits).values({
    ownerId,
    patientId,
    fee: str2(totalVisitCharge),
    treatmentNotes: input.treatmentNotes ?? null,
    sessionsPlanned: packageSessions
  }).returning();
  if (selectedPkg && !isContinuingExistingPackage) {
    await addOpdPatientItem(ownerId, {
      patientId,
      opdVisitId: visit.id,
      itemType: "package",
      packageId: selectedPkg.id,
      quantity: 1,
      customUnitPrice: packageCharge
    });
  }
  for (const { svc, qty } of selectedServices) {
    await addOpdPatientItem(ownerId, {
      patientId,
      opdVisitId: visit.id,
      itemType: "service",
      serviceId: svc.id,
      quantity: qty
    });
  }
  const nextStage = isIpdContext ? "ipd" : "opd";
  if (patient.stage !== nextStage) {
    await db.update(patients).set({ stage: nextStage, updatedAt: /* @__PURE__ */ new Date() }).where(and3(eq5(patients.id, patientId), eq5(patients.ownerId, ownerId)));
  }
  return visit;
}
async function applyAdvanceReceiptsToBill(ownerId, patientId, billId, amountToApply) {
  let remainingToApply = round2(amountToApply);
  const applied = [];
  if (remainingToApply <= 0) {
    return { advanceApplied: 0, applied };
  }
  const allPatientReceipts = await db.select().from(receipts).where(and3(eq5(receipts.ownerId, ownerId), eq5(receipts.patientId, patientId))).orderBy(asc3(receipts.receivedAt), asc3(receipts.createdAt));
  const unallocated = allPatientReceipts.filter((r) => !r.billId);
  for (let i = 0; i < unallocated.length && remainingToApply > 0; i++) {
    const adv = unallocated[i];
    const advAmt = num2(adv.amount);
    if (advAmt <= 0) continue;
    const recLabel = adv.receiptNo || `REC-${String(i + 1).padStart(3, "0")}`;
    if (advAmt <= remainingToApply) {
      await db.update(receipts).set({
        billId,
        isAdvance: false,
        notes: adv.notes ? `${adv.notes} (applied to bill)` : "Advance applied to bill"
      }).where(and3(eq5(receipts.id, adv.id), eq5(receipts.ownerId, ownerId)));
      applied.push({
        id: adv.id,
        receiptNo: recLabel,
        amount: round2(advAmt),
        method: adv.method
      });
      remainingToApply = round2(remainingToApply - advAmt);
    } else {
      const usedPortion = round2(remainingToApply);
      const leftoverPortion = round2(advAmt - usedPortion);
      await db.update(receipts).set({
        billId,
        isAdvance: false,
        amount: str2(usedPortion),
        notes: adv.notes ? `${adv.notes} (partial advance applied)` : "Partial advance applied"
      }).where(and3(eq5(receipts.id, adv.id), eq5(receipts.ownerId, ownerId)));
      await db.insert(receipts).values({
        ownerId,
        billId: null,
        patientId,
        receiptNo: recLabel,
        isAdvance: true,
        amount: str2(leftoverPortion),
        method: adv.method,
        reference: adv.reference,
        notes: `Remaining advance balance from ${recLabel}`,
        receivedAt: adv.receivedAt
      });
      applied.push({
        id: adv.id,
        receiptNo: recLabel,
        amount: usedPortion,
        method: adv.method
      });
      remainingToApply = 0;
    }
  }
  return {
    advanceApplied: round2(amountToApply - remainingToApply),
    applied
  };
}
async function createOpdBill(ownerId, input) {
  const patient = await getPatient(ownerId, input.patientId);
  if (!patient) return null;
  await assertPackageBillingAllowed(ownerId, input.patientId, patient.registeredAt);
  const [visitRows, unbilledItems] = await Promise.all([
    db.select().from(opdVisits).where(and3(eq5(opdVisits.ownerId, ownerId), eq5(opdVisits.patientId, input.patientId))).orderBy(desc3(opdVisits.visitAt)),
    listUnbilledOpdItems(ownerId, input.patientId)
  ]);
  const targetVisit = (input.opdVisitId ? visitRows.find((v) => v.id === input.opdVisitId) : void 0) ?? visitRows[0];
  const hasUnbilledOpdItems = unbilledItems.length > 0;
  const hasVisitFee = Boolean(targetVisit && num2(targetVisit.fee) > 0);
  const hasExplicitFee = input.opdFee !== void 0 && round2(input.opdFee) > 0;
  if (!hasUnbilledOpdItems && !hasVisitFee && !hasExplicitFee) {
    throw new Error(
      "Add at least one OPD service or package before completing OPD and issuing a bill."
    );
  }
  const pkgItemsTotal = round2(
    unbilledItems.filter((item) => item.itemType === "package").reduce((s, item) => s + num2(item.lineTotal), 0)
  );
  const serviceItemsTotal = round2(
    unbilledItems.filter((item) => item.itemType !== "package").reduce((s, item) => s + num2(item.lineTotal), 0)
  );
  const itemsTotal = round2(pkgItemsTotal + serviceItemsTotal);
  const visitFee = targetVisit ? num2(targetVisit.fee) : 0;
  let baseOpdFee = serviceItemsTotal;
  let packageTotal = pkgItemsTotal;
  if (input.opdFee !== void 0) {
    const requested = round2(input.opdFee);
    if (itemsTotal > 0 && requested !== itemsTotal) {
      const ratio = requested / itemsTotal;
      packageTotal = round2(pkgItemsTotal * ratio);
      baseOpdFee = round2(requested - packageTotal);
    } else if (itemsTotal === 0) {
      baseOpdFee = requested;
      packageTotal = 0;
    }
  } else if (itemsTotal === 0 && visitFee > 0) {
    baseOpdFee = round2(visitFee);
    packageTotal = 0;
  }
  const combinedOpdAndPackage = round2(baseOpdFee + packageTotal);
  const otherCharges = round2(input.otherCharges ?? 0);
  const discount = round2(input.discount ?? 0);
  const totals = calcBill({
    days: 0,
    ratePerDay: 0,
    foodIncluded: false,
    foodRatePerDay: 0,
    opdFee: combinedOpdAndPackage,
    otherCharges,
    discount
  });
  const billNo = await nextBillNo(ownerId);
  const billId = crypto2.randomUUID();
  const itemIds = unbilledItems.flatMap(
    (i) => "mergedIds" in i && Array.isArray(i.mergedIds) ? i.mergedIds : [i.id]
  );
  const shouldMoveOutOfOpd = patient.stage === "opd";
  const [inserted] = await atomic((d) => [
    d.insert(bills).values({
      id: billId,
      ownerId,
      patientId: input.patientId,
      admissionId: null,
      billType: "opd",
      billNo,
      days: 0,
      ratePerDay: str2(0),
      roomTotal: str2(0),
      foodRatePerDay: str2(0),
      foodTotal: str2(0),
      opdFee: str2(baseOpdFee),
      packageTotal: str2(packageTotal),
      otherCharges: str2(otherCharges),
      discount: str2(discount),
      total: str2(totals.total),
      notes: input.notes ?? targetVisit?.treatmentNotes ?? null
    }).returning(),
    itemIds.length > 0 ? d.update(opdPatientItems).set({ billId }).where(and3(eq5(opdPatientItems.ownerId, ownerId), inArray2(opdPatientItems.id, itemIds))) : d.select({ id: patients.id }).from(patients).where(eq5(patients.id, input.patientId)),
    shouldMoveOutOfOpd ? d.update(patients).set({ stage: "discharged", updatedAt: /* @__PURE__ */ new Date() }).where(and3(eq5(patients.id, input.patientId), eq5(patients.ownerId, ownerId))) : d.select({ id: patients.id }).from(patients).where(eq5(patients.id, input.patientId))
  ]);
  const bill = inserted?.[0];
  const { advanceApplied, applied } = await applyAdvanceReceiptsToBill(
    ownerId,
    input.patientId,
    bill?.id ?? billId,
    totals.total
  );
  await postInvoice(ownerId, {
    id: bill?.id ?? billId,
    total: totals.total,
    billNo,
    patientName: patient.fullName,
    issuedAt: (/* @__PURE__ */ new Date()).toISOString()
  });
  const netDue = dueOf(totals.total, advanceApplied);
  return {
    billId: bill?.id ?? billId,
    billNo,
    total: totals.total,
    grossTotal: totals.total,
    advanceApplied,
    netDue,
    appliedReceipts: applied,
    opdFee: combinedOpdAndPackage,
    packageTotal,
    bill
  };
}
async function admitToIpd(ownerId, patientId, input) {
  const patient = await getPatient(ownerId, patientId);
  if (!patient) return null;
  const existing = await db.select().from(admissions).where(
    and3(
      eq5(admissions.ownerId, ownerId),
      eq5(admissions.patientId, patientId),
      eq5(admissions.status, "active")
    )
  ).limit(1);
  if (existing.length > 0) {
    throw new Error("This patient already has an active admission.");
  }
  const roomType = resolveAdmissionRoomType(input.roomType, input.bedWard);
  const hasVisitorFood = Boolean(input.foodIncluded && input.visitorFood);
  const rawNotes = input.admittingNotes?.trim() ?? "";
  const finalAdmittingNotes = hasVisitorFood ? rawNotes.includes(VISITOR_FOOD_TAG) ? rawNotes : [rawNotes, VISITOR_FOOD_TAG].filter(Boolean).join(" \xB7 ") : rawNotes || null;
  const [adm] = await db.insert(admissions).values({
    ownerId,
    patientId,
    admittedAt: input.admittedAt || todayISO(),
    roomType,
    ratePerDay: str2(input.ratePerDay),
    foodIncluded: input.foodIncluded,
    foodRatePerDay: str2(input.foodIncluded ? input.foodRatePerDay ?? 0 : 0),
    bedWard: input.bedWard ?? null,
    admittingNotes: finalAdmittingNotes,
    status: "active"
  }).returning();
  await db.update(patients).set({ stage: "ipd", updatedAt: /* @__PURE__ */ new Date() }).where(and3(eq5(patients.id, patientId), eq5(patients.ownerId, ownerId)));
  return adm;
}
async function dischargeAndBill(ownerId, patientId, input) {
  const patient = await getPatient(ownerId, patientId);
  if (!patient) return { error: "not_found" };
  await assertPackageBillingAllowed(ownerId, patientId, patient.registeredAt);
  const [adm] = await db.select().from(admissions).where(
    and3(
      eq5(admissions.ownerId, ownerId),
      eq5(admissions.patientId, patientId),
      eq5(admissions.status, "active")
    )
  ).limit(1);
  const [opdRows, unbilledItems] = await Promise.all([
    db.select().from(opdVisits).where(and3(eq5(opdVisits.ownerId, ownerId), eq5(opdVisits.patientId, patientId))),
    listUnbilledOpdItems(ownerId, patientId)
  ]);
  const opdTotal = round2(opdRows.reduce((s, v) => s + num2(v.fee), 0));
  const dischargedAt = input.dischargedAt || todayISO();
  const days = adm ? billingDays(adm.admittedAt, dischargedAt) : 0;
  const ratePerDay = input.ratePerDay !== void 0 ? round2(input.ratePerDay) : adm ? num2(adm.ratePerDay) : 0;
  const foodIncluded = adm ? adm.foodIncluded : false;
  const admittedWithVisitor = Boolean(
    foodIncluded && adm?.admittingNotes?.includes(VISITOR_FOOD_TAG)
  );
  const visitorFood = foodIncluded ? typeof input.visitorFood === "boolean" ? input.visitorFood : admittedWithVisitor : false;
  const foodRatePerDay = foodIncluded ? input.foodRatePerDay !== void 0 ? round2(input.foodRatePerDay) : adm ? num2(adm.foodRatePerDay) : 0 : 0;
  const opdFee = input.opdFee ?? opdTotal;
  const rawNotes = input.notes?.trim() ?? "";
  const cleanedNotes = rawNotes.replace(VISITOR_FOOD_TAG, "").trim();
  const finalBillNotes = visitorFood ? [cleanedNotes, VISITOR_FOOD_TAG].filter(Boolean).join(" ") : cleanedNotes || null;
  const totals = calcBill({
    days,
    ratePerDay,
    foodIncluded,
    foodRatePerDay,
    opdFee,
    otherCharges: input.otherCharges ?? 0,
    discount: input.discount ?? 0
  });
  const billNo = await nextBillNo(ownerId);
  const billId = crypto2.randomUUID();
  const itemIds = unbilledItems.flatMap(
    (i) => "mergedIds" in i && Array.isArray(i.mergedIds) ? i.mergedIds : [i.id]
  );
  const [, inserted] = await atomic((d) => [
    adm ? d.update(admissions).set({
      dischargedAt,
      status: "closed",
      ratePerDay: str2(ratePerDay)
    }).where(and3(eq5(admissions.id, adm.id), eq5(admissions.ownerId, ownerId))) : d.select({ id: patients.id }).from(patients).where(eq5(patients.id, patientId)),
    d.insert(bills).values({
      id: billId,
      ownerId,
      patientId,
      admissionId: adm?.id ?? null,
      billType: "ipd",
      billNo,
      days,
      ratePerDay: str2(ratePerDay),
      roomTotal: str2(totals.roomTotal),
      foodRatePerDay: str2(foodRatePerDay),
      foodTotal: str2(totals.foodTotal),
      opdFee: str2(opdFee),
      packageTotal: str2(0),
      otherCharges: str2(input.otherCharges ?? 0),
      discount: str2(input.discount ?? 0),
      total: str2(totals.total),
      notes: finalBillNotes
    }).returning(),
    itemIds.length > 0 ? d.update(opdPatientItems).set({ billId }).where(and3(eq5(opdPatientItems.ownerId, ownerId), inArray2(opdPatientItems.id, itemIds))) : d.select({ id: patients.id }).from(patients).where(eq5(patients.id, patientId)),
    d.update(patients).set({ stage: "discharged", updatedAt: /* @__PURE__ */ new Date() }).where(and3(eq5(patients.id, patientId), eq5(patients.ownerId, ownerId)))
  ]);
  const bill = inserted?.[0];
  const { advanceApplied, applied } = await applyAdvanceReceiptsToBill(
    ownerId,
    patientId,
    bill?.id ?? billId,
    totals.total
  );
  await postInvoice(ownerId, {
    id: bill?.id ?? billId,
    total: totals.total,
    billNo,
    patientName: patient.fullName,
    issuedAt: (/* @__PURE__ */ new Date()).toISOString()
  });
  const netDue = dueOf(totals.total, advanceApplied);
  return {
    billId: bill?.id ?? billId,
    billNo,
    days,
    total: totals.total,
    grossTotal: totals.total,
    advanceApplied,
    netDue,
    appliedReceipts: applied
  };
}
async function listBills(ownerId) {
  const [rows, receiptRows, patientRows] = await Promise.all([
    db.select().from(bills).where(eq5(bills.ownerId, ownerId)).orderBy(desc3(bills.issuedAt)),
    db.select().from(receipts).where(eq5(receipts.ownerId, ownerId)),
    db.select().from(patients).where(eq5(patients.ownerId, ownerId))
  ]);
  const byId = new Map(patientRows.map((p) => [p.id, p]));
  const paid = /* @__PURE__ */ new Map();
  for (const r of receiptRows) {
    if (r.billId) {
      paid.set(r.billId, (paid.get(r.billId) ?? 0) + num2(r.amount));
    }
  }
  return rows.map((b) => {
    const p = byId.get(b.patientId);
    const total = num2(b.total);
    const p2 = round2(paid.get(b.id) ?? 0);
    return {
      id: b.id,
      billNo: b.billNo,
      patientId: b.patientId,
      patientName: p?.fullName ?? "Unknown patient",
      patientCode: p?.code ?? "\u2014",
      days: b.days,
      total,
      paid: p2,
      due: dueOf(total, p2),
      issuedAt: new Date(b.issuedAt).toISOString(),
      foodIncluded: num2(b.foodTotal) > 0
    };
  });
}
async function getBill(ownerId, billId) {
  const [b] = await db.select().from(bills).where(and3(eq5(bills.id, billId), eq5(bills.ownerId, ownerId))).limit(1);
  if (!b) return null;
  const [[p], receiptRows, opdItemRows, opdVisitRows, s] = await Promise.all([
    db.select().from(patients).where(and3(eq5(patients.id, b.patientId), eq5(patients.ownerId, ownerId))).limit(1),
    db.select().from(receipts).where(and3(eq5(receipts.billId, billId), eq5(receipts.ownerId, ownerId))).orderBy(desc3(receipts.receivedAt)),
    db.select().from(opdPatientItems).where(and3(eq5(opdPatientItems.billId, billId), eq5(opdPatientItems.ownerId, ownerId))).orderBy(asc3(opdPatientItems.createdAt)),
    db.select().from(opdVisits).where(and3(eq5(opdVisits.patientId, b.patientId), eq5(opdVisits.ownerId, ownerId))).orderBy(desc3(opdVisits.visitAt)),
    getSettings(ownerId)
  ]);
  const paid = round2(receiptRows.reduce((sum, r) => sum + num2(r.amount), 0));
  const total = num2(b.total);
  const mergedMap = /* @__PURE__ */ new Map();
  for (const item of opdItemRows) {
    const cleanName = item.itemName.trim() || "Service";
    const unitPrice = num2(item.unitPrice);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const lineTotal = round2(num2(item.lineTotal));
    const key = `${item.itemType}::${cleanName.toLowerCase()}`;
    const existing = mergedMap.get(key);
    if (existing) {
      existing.quantity += qty;
      existing.lineTotal = round2(existing.lineTotal + lineTotal);
      existing.unitPrice = existing.quantity > 0 ? round2(existing.lineTotal / existing.quantity) : unitPrice;
    } else {
      mergedMap.set(key, {
        id: item.id,
        itemType: item.itemType,
        itemName: cleanName,
        quantity: qty,
        unitPrice,
        lineTotal
      });
    }
  }
  const dedupedOpdItems = [...mergedMap.values()];
  return {
    bill: {
      id: b.id,
      billNo: b.billNo,
      billType: b.billType,
      patientId: b.patientId,
      admissionId: b.admissionId,
      days: b.days,
      ratePerDay: num2(b.ratePerDay),
      roomTotal: num2(b.roomTotal),
      foodRatePerDay: num2(b.foodRatePerDay),
      foodTotal: num2(b.foodTotal),
      opdFee: num2(b.opdFee),
      packageTotal: num2(b.packageTotal),
      otherCharges: num2(b.otherCharges),
      discount: num2(b.discount),
      total,
      notes: b.notes,
      issuedAt: new Date(b.issuedAt).toISOString(),
      opdItems: dedupedOpdItems
    },
    opdVisits: opdVisitRows.map((v) => ({
      id: v.id,
      visitAt: new Date(v.visitAt).toISOString(),
      fee: num2(v.fee),
      treatmentNotes: v.treatmentNotes,
      sessionsPlanned: v.sessionsPlanned
    })),
    patient: p ? {
      id: p.id,
      code: p.code,
      fullName: p.fullName,
      age: p.age,
      sex: p.sex,
      phone: p.phone,
      address: p.address
    } : null,
    receipts: receiptRows.map((r) => ({
      id: r.id,
      receiptNo: r.receiptNo ?? null,
      amount: num2(r.amount),
      method: r.method,
      reference: r.reference,
      notes: r.notes,
      receivedAt: new Date(r.receivedAt).toISOString()
    })),
    paid,
    due: dueOf(total, paid),
    settings: s
  };
}
async function addReceipt(ownerId, input) {
  const [bill] = await db.select().from(bills).where(and3(eq5(bills.id, input.billId), eq5(bills.ownerId, ownerId))).limit(1);
  if (!bill) return null;
  const [row] = await db.insert(receipts).values({
    ownerId,
    billId: bill.id,
    patientId: bill.patientId,
    isAdvance: false,
    amount: str2(input.amount),
    method: input.method,
    reference: input.reference ?? null,
    notes: input.notes ?? null,
    receivedAt: input.receivedAt ? new Date(input.receivedAt) : /* @__PURE__ */ new Date()
  }).returning();
  const [p] = await db.select({ fullName: patients.fullName }).from(patients).where(and3(eq5(patients.id, bill.patientId), eq5(patients.ownerId, ownerId))).limit(1);
  await postReceipt(ownerId, {
    id: row.id,
    amount: num2(row.amount),
    method: row.method,
    billNo: bill.billNo,
    patientName: p?.fullName ?? "Patient",
    receivedAt: new Date(row.receivedAt).toISOString()
  });
  return row;
}
async function addAdvanceReceipt(ownerId, input) {
  const patient = await getPatient(ownerId, input.patientId);
  if (!patient) return null;
  const receiptNo = await nextAdvanceReceiptNo(ownerId);
  const receivedAtDate = input.receivedAt ? new Date(input.receivedAt) : /* @__PURE__ */ new Date();
  const [row] = await db.insert(receipts).values({
    ownerId,
    billId: null,
    patientId: input.patientId,
    receiptNo,
    isAdvance: true,
    amount: str2(input.amount),
    method: input.method,
    reference: input.reference ?? null,
    notes: input.notes?.trim() ? input.notes.trim() : "Advance payment",
    receivedAt: receivedAtDate
  }).returning();
  await postReceipt(ownerId, {
    id: row.id,
    amount: num2(row.amount),
    method: row.method,
    billNo: receiptNo,
    patientName: patient.fullName,
    receivedAt: new Date(row.receivedAt).toISOString()
  });
  return row;
}
async function removeReceipt(ownerId, receiptId) {
  const [row] = await db.delete(receipts).where(and3(eq5(receipts.id, receiptId), eq5(receipts.ownerId, ownerId))).returning();
  if (!row) return null;
  await deleteEntryFor(ownerId, "receipt", receiptId);
  return row;
}
async function listExpenses(ownerId, from, to) {
  const fyWindow = await getActiveFyWindow(ownerId);
  const clauses = [eq5(expenses.ownerId, ownerId)];
  const effectiveFrom = from && from > fyWindow.startDateAd ? from : fyWindow.startDateAd;
  clauses.push(sql3`${expenses.spentAt} >= ${effectiveFrom}`);
  if (to) {
    clauses.push(sql3`${expenses.spentAt} <= ${to}`);
  } else if (fyWindow.endDateAd) {
    clauses.push(sql3`${expenses.spentAt} < ${fyWindow.endDateAd}`);
  }
  const rows = await db.select().from(expenses).where(and3(...clauses)).orderBy(desc3(expenses.spentAt), desc3(expenses.createdAt));
  return rows.map((e) => ({
    id: e.id,
    spentAt: e.spentAt,
    category: e.category,
    description: e.description,
    amount: num2(e.amount),
    paidFrom: e.paidFrom ?? "cash",
    createdAt: new Date(e.createdAt).toISOString()
  }));
}
async function createExpense(ownerId, input) {
  const isCredit = input.paidFrom === "credit" || input.settlementType === "credit";
  const resolvedLiabilityId = input.liabilityLedgerId ?? input.payeeLedgerId ?? null;
  const storedPaidFrom = isCredit ? "credit" : input.paidFrom === "bank" ? "bank" : "cash";
  const [row] = await db.insert(expenses).values({
    ownerId,
    spentAt: input.spentAt,
    category: input.category,
    description: input.description ?? null,
    amount: str2(input.amount),
    paidFrom: storedPaidFrom
  }).returning();
  await postExpense(ownerId, {
    id: row.id,
    amount: num2(row.amount),
    category: row.category,
    description: row.description,
    spentAt: row.spentAt,
    paidFrom: storedPaidFrom,
    liabilityLedgerId: resolvedLiabilityId
  });
  return row;
}
async function removeExpense(ownerId, id) {
  const [row] = await db.delete(expenses).where(and3(eq5(expenses.id, id), eq5(expenses.ownerId, ownerId))).returning();
  if (!row) return null;
  await deleteEntryFor(ownerId, "expense", id);
  return row;
}
var monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
async function accountingSummary(ownerId) {
  const [receiptRowsAll, expenseRowsAll, billRowsAll, fyWindow] = await Promise.all([
    db.select().from(receipts).where(eq5(receipts.ownerId, ownerId)).orderBy(asc3(receipts.receivedAt)),
    db.select().from(expenses).where(eq5(expenses.ownerId, ownerId)).orderBy(asc3(expenses.spentAt)),
    db.select().from(bills).where(eq5(bills.ownerId, ownerId)),
    getActiveFyWindow(ownerId)
  ]);
  const receiptRows = receiptRowsAll.filter(
    (r) => isWithinFyWindow(toLocalDateISO2(r.receivedAt), fyWindow)
  );
  const expenseRows = expenseRowsAll.filter(
    (e) => isWithinFyWindow(toLocalDateISO2(e.spentAt), fyWindow)
  );
  const billRows = billRowsAll.filter(
    (b) => isWithinFyWindow(toLocalDateISO2(b.issuedAt), fyWindow)
  );
  const income = round2(receiptRows.reduce((s, r) => s + num2(r.amount), 0));
  const spend = round2(expenseRows.reduce((s, e) => s + num2(e.amount), 0));
  const billed = round2(billRows.reduce((s, b) => s + num2(b.total), 0));
  const totalAllBilled = round2(billRowsAll.reduce((s, b) => s + num2(b.total), 0));
  const totalAllReceipts = round2(receiptRowsAll.reduce((s, r) => s + num2(r.amount), 0));
  const byCategoryMap = /* @__PURE__ */ new Map();
  for (const e of expenseRows) {
    byCategoryMap.set(e.category, (byCategoryMap.get(e.category) ?? 0) + num2(e.amount));
  }
  const byCategory = [...byCategoryMap.entries()].map(([category, total]) => ({ category, total: round2(total) })).sort((a, b) => b.total - a.total);
  const monthly = [];
  const now = /* @__PURE__ */ new Date();
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    monthly.push({
      month: monthKey(d),
      label: d.toLocaleDateString("en-GB", { month: "short" }),
      income: 0,
      expenses: 0
    });
  }
  const index2 = new Map(monthly.map((m) => [m.month, m]));
  for (const r of receiptRows) {
    const m = index2.get(monthKey(new Date(r.receivedAt)));
    if (m) m.income = round2(m.income + num2(r.amount));
  }
  for (const e of expenseRows) {
    const m = index2.get(monthKey(/* @__PURE__ */ new Date(`${e.spentAt}T00:00:00`)));
    if (m) m.expenses = round2(m.expenses + num2(e.amount));
  }
  const today = todayISO();
  const todayIncome = round2(
    receiptRows.filter((r) => toLocalDateISO2(r.receivedAt) === today).reduce((s, r) => s + num2(r.amount), 0)
  );
  const todayExpenses = round2(
    expenseRows.filter((e) => toLocalDateISO2(e.spentAt) === today).reduce((s, e) => s + num2(e.amount), 0)
  );
  return {
    fiscalYear: fyWindow.activeCode,
    income,
    expenses: spend,
    net: round2(income - spend),
    billed,
    outstanding: dueOf(totalAllBilled, totalAllReceipts),
    byCategory,
    monthly,
    todayIncome,
    todayExpenses,
    receiptCount: receiptRows.length,
    expenseCount: expenseRows.length
  };
}
async function getClinicReport(ownerId, period = "all") {
  const [billRowsAll, receiptRowsAll, admRows, patientRows, opdItemRows, fyWindow] = await Promise.all([
    db.select().from(bills).where(eq5(bills.ownerId, ownerId)),
    db.select().from(receipts).where(eq5(receipts.ownerId, ownerId)),
    db.select().from(admissions).where(eq5(admissions.ownerId, ownerId)),
    db.select().from(patients).where(eq5(patients.ownerId, ownerId)),
    db.select().from(opdPatientItems).where(eq5(opdPatientItems.ownerId, ownerId)),
    getActiveFyWindow(ownerId)
  ]);
  const billRows = billRowsAll.filter(
    (b) => isWithinFyWindow(toLocalDateISO2(b.issuedAt), fyWindow)
  );
  const receiptRows = receiptRowsAll.filter(
    (r) => isWithinFyWindow(toLocalDateISO2(r.receivedAt), fyWindow)
  );
  const today = todayISO();
  const currentMonth = today.slice(0, 7);
  const inPeriod = (dateIso) => {
    if (!dateIso) return period === "all";
    if (period === "today") return dateIso === today;
    if (period === "month") return dateIso.startsWith(currentMonth);
    return true;
  };
  const filteredBills = billRows.filter((b) => inPeriod(toLocalDateISO2(b.issuedAt)));
  const filteredReceipts = receiptRows.filter((r) => inPeriod(toLocalDateISO2(r.receivedAt)));
  const filteredBillIds = new Set(filteredBills.map((b) => b.id));
  let totalOpdAndServices = 0;
  let packageIncome = 0;
  let foodIncome = 0;
  let roomIncome = 0;
  let otherChargesIncome = 0;
  for (const b of filteredBills) {
    totalOpdAndServices = round2(totalOpdAndServices + num2(b.opdFee));
    packageIncome = round2(packageIncome + num2(b.packageTotal));
    foodIncome = round2(foodIncome + num2(b.foodTotal));
    roomIncome = round2(roomIncome + num2(b.roomTotal));
    otherChargesIncome = round2(otherChargesIncome + num2(b.otherCharges));
  }
  const serviceTotalsMap = /* @__PURE__ */ new Map();
  let itemizedServiceSum = 0;
  for (const item of opdItemRows) {
    if (item.itemType === "package") continue;
    if (!item.billId || !filteredBillIds.has(item.billId)) continue;
    const lineTotal = num2(item.lineTotal);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const cleanName = item.itemName.trim() || "Service";
    const isConsultation = !item.serviceId && cleanName.toLowerCase() === "opd session fee";
    const mapKey = isConsultation ? "__consultation__" : cleanName.toLowerCase();
    const displayName = isConsultation ? "OPD Consultation" : cleanName;
    const existing = serviceTotalsMap.get(mapKey);
    if (existing) {
      existing.amount = round2(existing.amount + lineTotal);
      existing.count += qty;
    } else {
      serviceTotalsMap.set(mapKey, {
        key: mapKey,
        name: displayName,
        amount: round2(lineTotal),
        count: qty,
        isConsultation
      });
    }
    itemizedServiceSum = round2(itemizedServiceSum + lineTotal);
  }
  const unitemizedConsultation = round2(Math.max(0, totalOpdAndServices - itemizedServiceSum));
  if (unitemizedConsultation > 0) {
    const existingConsult = serviceTotalsMap.get("__consultation__");
    if (existingConsult) {
      existingConsult.amount = round2(existingConsult.amount + unitemizedConsultation);
    } else {
      serviceTotalsMap.set("__consultation__", {
        key: "__consultation__",
        name: "OPD Consultation",
        amount: unitemizedConsultation,
        count: 0,
        isConsultation: true
      });
    }
  }
  const serviceBreakdown = [...serviceTotalsMap.values()].filter((s) => s.amount > 0).sort((a, b) => {
    if (a.isConsultation !== b.isConsultation) return a.isConsultation ? 1 : -1;
    return b.amount - a.amount;
  });
  const billedGross = round2(
    totalOpdAndServices + packageIncome + foodIncome + roomIncome + otherChargesIncome
  );
  const discountsTotal = round2(filteredBills.reduce((s, b) => s + num2(b.discount), 0));
  const netBilledTotal = round2(filteredBills.reduce((s, b) => s + num2(b.total), 0));
  const receiptsCollected = round2(filteredReceipts.reduce((s, r) => s + num2(r.amount), 0));
  const patientById = new Map(patientRows.map((p) => [p.id, p]));
  const activeAdmissions = admRows.filter((a) => a.status === "active");
  let acWithFood = 0;
  let acWithoutFood = 0;
  let nonAcWithFood = 0;
  let nonAcWithoutFood = 0;
  const occupiedRooms = activeAdmissions.map((a) => {
    const roomType = resolveAdmissionRoomType(a.roomType, a.bedWard);
    const foodIncluded = Boolean(a.foodIncluded);
    if (roomType === "ac" && foodIncluded) acWithFood += 1;
    else if (roomType === "ac" && !foodIncluded) acWithoutFood += 1;
    else if (roomType === "non_ac" && foodIncluded) nonAcWithFood += 1;
    else nonAcWithoutFood += 1;
    const p = patientById.get(a.patientId);
    return {
      admissionId: a.id,
      patientId: a.patientId,
      patientCode: p?.code ?? "\u2014",
      patientName: p?.fullName ?? "Unknown patient",
      bedWard: a.bedWard ?? "Unassigned",
      roomType,
      foodIncluded,
      admittedAt: a.admittedAt,
      days: billingDays(a.admittedAt, today)
    };
  });
  const acTotal = acWithFood + acWithoutFood;
  const nonAcTotal = nonAcWithFood + nonAcWithoutFood;
  const withFoodTotal = acWithFood + nonAcWithFood;
  const withoutFoodTotal = acWithoutFood + nonAcWithoutFood;
  return {
    fiscalYear: fyWindow.activeCode,
    period,
    incomeSources: {
      opd: totalOpdAndServices,
      serviceBreakdown,
      package: packageIncome,
      food: foodIncome,
      room: roomIncome,
      otherCharges: otherChargesIncome,
      other: round2(roomIncome + otherChargesIncome),
      grossTotal: billedGross,
      discountsTotal,
      netBilledTotal,
      receiptsCollected,
      billCount: filteredBills.length
    },
    ipdOccupancy: {
      acWithFood,
      acWithoutFood,
      nonAcWithFood,
      nonAcWithoutFood,
      acTotal,
      nonAcTotal,
      withFoodTotal,
      withoutFoodTotal,
      totalOccupied: activeAdmissions.length,
      rooms: occupiedRooms
    }
  };
}
async function nextTradeItemSku(ownerId) {
  const [row] = await db.select({ n: sql3`count(*)::int` }).from(tradeItems).where(eq5(tradeItems.ownerId, ownerId));
  return `ITM-${String((row?.n ?? 0) + 1).padStart(4, "0")}`;
}
async function nextPurchaseNo(ownerId) {
  const [row] = await db.select({ n: sql3`count(*)::int` }).from(purchaseBills).where(eq5(purchaseBills.ownerId, ownerId));
  return `PUR-${String((row?.n ?? 0) + 1).padStart(4, "0")}`;
}
async function nextSalesNo(ownerId) {
  const [row] = await db.select({ n: sql3`count(*)::int` }).from(salesBills).where(eq5(salesBills.ownerId, ownerId));
  return `SAL-${String((row?.n ?? 0) + 1).padStart(4, "0")}`;
}
async function listTradeItems(ownerId) {
  const rows = await db.select().from(tradeItems).where(and3(eq5(tradeItems.ownerId, ownerId), eq5(tradeItems.isActive, true))).orderBy(asc3(tradeItems.name));
  return rows.map((r) => ({
    id: r.id,
    sku: r.sku,
    name: r.name,
    unit: r.unit,
    purchasePrice: num2(r.purchasePrice),
    salePrice: num2(r.salePrice),
    stockQty: r.stockQty
  }));
}
async function createTradeItem(ownerId, input) {
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error("Item name is required.");
  const sku = input.sku?.trim() || await nextTradeItemSku(ownerId);
  const openingStock = Math.max(0, Math.floor(Number(input.openingStock ?? 0) || 0));
  const [row] = await db.insert(tradeItems).values({
    ownerId,
    sku,
    name: cleanName,
    unit: (input.unit || "pcs").trim() || "pcs",
    purchasePrice: str2(Math.max(0, round2(input.purchasePrice))),
    salePrice: str2(Math.max(0, round2(input.salePrice))),
    stockQty: openingStock,
    isActive: true
  }).returning();
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    unit: row.unit,
    purchasePrice: num2(row.purchasePrice),
    salePrice: num2(row.salePrice),
    stockQty: row.stockQty
  };
}
async function updateTradeItem(ownerId, itemId, input) {
  const patch = { updatedAt: /* @__PURE__ */ new Date() };
  if (input.name !== void 0) patch.name = input.name.trim();
  if (input.unit !== void 0) patch.unit = input.unit.trim() || "pcs";
  if (input.purchasePrice !== void 0)
    patch.purchasePrice = str2(Math.max(0, round2(input.purchasePrice)));
  if (input.salePrice !== void 0) patch.salePrice = str2(Math.max(0, round2(input.salePrice)));
  const [row] = await db.update(tradeItems).set(patch).where(and3(eq5(tradeItems.id, itemId), eq5(tradeItems.ownerId, ownerId))).returning();
  return row ?? null;
}
async function createPurchaseBill(ownerId, input) {
  const supplierName = input.supplierName.trim();
  if (!supplierName) throw new Error("Supplier name is required.");
  if (!input.items || input.items.length === 0) {
    throw new Error("Add at least one item to the purchase bill.");
  }
  const catalog = await db.select().from(tradeItems).where(and3(eq5(tradeItems.ownerId, ownerId), eq5(tradeItems.isActive, true)));
  const itemById = new Map(catalog.map((c) => [c.id, c]));
  const normalizedLines = [];
  for (const line of input.items) {
    const qty = Math.floor(Number(line.quantity) || 0);
    const unitCost = round2(Number(line.unitCost) || 0);
    if (qty <= 0) throw new Error("Purchase item quantity must be at least 1.");
    if (unitCost < 0) throw new Error("Unit cost cannot be negative.");
    const item = itemById.get(line.itemId);
    if (!item) throw new Error("One of the selected items was not found.");
    normalizedLines.push({
      itemId: item.id,
      itemName: item.name,
      unit: item.unit,
      quantity: qty,
      unitCost,
      lineTotal: round2(qty * unitCost)
    });
  }
  const subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
  const discount = Math.max(0, round2(input.discount ?? 0));
  const total = Math.max(0, round2(subtotal - discount));
  const purchaseNo = await nextPurchaseNo(ownerId);
  const purchaseId = crypto2.randomUUID();
  const purchasedAt = input.purchasedAt || todayISO();
  const paymentMethod = input.paymentMethod ?? "cash";
  await atomic((d) => [
    d.insert(purchaseBills).values({
      id: purchaseId,
      ownerId,
      purchaseNo,
      supplierName,
      supplierPhone: input.supplierPhone?.trim() || null,
      supplierInvoiceNo: input.supplierInvoiceNo?.trim() || null,
      purchasedAt,
      paymentMethod,
      subtotal: str2(subtotal),
      discount: str2(discount),
      total: str2(total),
      notes: input.notes?.trim() || null
    }),
    d.insert(purchaseItems).values(
      normalizedLines.map((l) => ({
        ownerId,
        purchaseId,
        itemId: l.itemId,
        itemName: l.itemName,
        unit: l.unit,
        quantity: l.quantity,
        unitCost: str2(l.unitCost),
        lineTotal: str2(l.lineTotal)
      }))
    ),
    ...normalizedLines.map((l) => {
      const current = itemById.get(l.itemId);
      return d.update(tradeItems).set({
        stockQty: current.stockQty + l.quantity,
        purchasePrice: str2(l.unitCost),
        updatedAt: /* @__PURE__ */ new Date()
      }).where(and3(eq5(tradeItems.id, l.itemId), eq5(tradeItems.ownerId, ownerId)));
    })
  ]);
  await postPurchase(ownerId, {
    id: purchaseId,
    purchaseNo,
    supplierName,
    total,
    purchasedAt,
    paymentMethod,
    liabilityLedgerId: input.liabilityLedgerId ?? null
  });
  return {
    id: purchaseId,
    purchaseNo,
    supplierName,
    purchasedAt,
    paymentMethod,
    subtotal,
    discount,
    total,
    items: normalizedLines
  };
}
async function listPurchaseBills(ownerId) {
  const [billsRows, itemRows] = await Promise.all([
    db.select().from(purchaseBills).where(eq5(purchaseBills.ownerId, ownerId)).orderBy(desc3(purchaseBills.purchasedAt), desc3(purchaseBills.createdAt)),
    db.select().from(purchaseItems).where(eq5(purchaseItems.ownerId, ownerId))
  ]);
  const itemsByPurchase = /* @__PURE__ */ new Map();
  for (const it of itemRows) {
    const list = itemsByPurchase.get(it.purchaseId) ?? [];
    list.push(it);
    itemsByPurchase.set(it.purchaseId, list);
  }
  return billsRows.map((b) => ({
    id: b.id,
    purchaseNo: b.purchaseNo,
    supplierName: b.supplierName,
    supplierPhone: b.supplierPhone,
    supplierInvoiceNo: b.supplierInvoiceNo,
    purchasedAt: b.purchasedAt,
    paymentMethod: b.paymentMethod,
    subtotal: num2(b.subtotal),
    discount: num2(b.discount),
    total: num2(b.total),
    notes: b.notes,
    items: (itemsByPurchase.get(b.id) ?? []).map((it) => ({
      id: it.id,
      itemId: it.itemId,
      itemName: it.itemName,
      unit: it.unit,
      quantity: it.quantity,
      unitCost: num2(it.unitCost),
      lineTotal: num2(it.lineTotal)
    }))
  }));
}
async function createSalesBill(ownerId, input) {
  const customerName = input.customerName.trim();
  if (!customerName) throw new Error("Customer name is required.");
  if (!input.items || input.items.length === 0) {
    throw new Error("Add at least one item to issue a customer bill.");
  }
  const catalog = await db.select().from(tradeItems).where(and3(eq5(tradeItems.ownerId, ownerId), eq5(tradeItems.isActive, true)));
  const itemById = new Map(catalog.map((c) => [c.id, c]));
  const requestedQtyByItem = /* @__PURE__ */ new Map();
  const normalizedLines = [];
  for (const line of input.items) {
    const qty = Math.floor(Number(line.quantity) || 0);
    const unitPrice = round2(Number(line.unitPrice) || 0);
    if (qty <= 0) throw new Error("Sold item quantity must be at least 1.");
    if (unitPrice < 0) throw new Error("Sale price cannot be negative.");
    const item = itemById.get(line.itemId);
    if (!item) throw new Error("One of the selected items was not found.");
    const totalQtyForItem = (requestedQtyByItem.get(item.id) ?? 0) + qty;
    requestedQtyByItem.set(item.id, totalQtyForItem);
    if (totalQtyForItem > item.stockQty) {
      throw new Error(
        `Insufficient stock for "${item.name}" (available: ${item.stockQty} ${item.unit}, requested: ${totalQtyForItem}).`
      );
    }
    normalizedLines.push({
      itemId: item.id,
      itemName: item.name,
      unit: item.unit,
      quantity: qty,
      unitPrice,
      lineTotal: round2(qty * unitPrice)
    });
  }
  const subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
  const discount = Math.max(0, round2(input.discount ?? 0));
  const total = Math.max(0, round2(subtotal - discount));
  const paymentMethod = input.paymentMethod ?? "cash";
  const rawPaid = input.paidAmount !== void 0 ? Math.max(0, round2(input.paidAmount)) : paymentMethod === "credit" ? 0 : total;
  const paidAmount = Math.min(total, rawPaid);
  const salesNo = await nextSalesNo(ownerId);
  const salesId = crypto2.randomUUID();
  const soldAt = input.soldAt || todayISO();
  await atomic((d) => [
    d.insert(salesBills).values({
      id: salesId,
      ownerId,
      salesNo,
      customerName,
      customerPhone: input.customerPhone?.trim() || null,
      soldAt,
      paymentMethod,
      paidAmount: str2(paidAmount),
      subtotal: str2(subtotal),
      discount: str2(discount),
      total: str2(total),
      notes: input.notes?.trim() || null
    }),
    d.insert(salesItems).values(
      normalizedLines.map((l) => ({
        ownerId,
        salesId,
        itemId: l.itemId,
        itemName: l.itemName,
        unit: l.unit,
        quantity: l.quantity,
        unitPrice: str2(l.unitPrice),
        lineTotal: str2(l.lineTotal)
      }))
    ),
    ...[...requestedQtyByItem.entries()].map(([itemId, qty]) => {
      const current = itemById.get(itemId);
      return d.update(tradeItems).set({
        stockQty: Math.max(0, current.stockQty - qty),
        updatedAt: /* @__PURE__ */ new Date()
      }).where(and3(eq5(tradeItems.id, itemId), eq5(tradeItems.ownerId, ownerId)));
    })
  ]);
  await postSale(ownerId, {
    id: salesId,
    salesNo,
    customerName,
    total,
    paidAmount,
    soldAt,
    paymentMethod
  });
  return {
    id: salesId,
    salesNo,
    customerName,
    customerPhone: input.customerPhone?.trim() || null,
    soldAt,
    paymentMethod,
    subtotal,
    discount,
    total,
    paidAmount,
    dueAmount: dueOf(total, paidAmount),
    items: normalizedLines
  };
}
async function listSalesBills(ownerId) {
  const [billsRows, itemRows] = await Promise.all([
    db.select().from(salesBills).where(eq5(salesBills.ownerId, ownerId)).orderBy(desc3(salesBills.soldAt), desc3(salesBills.createdAt)),
    db.select().from(salesItems).where(eq5(salesItems.ownerId, ownerId))
  ]);
  const itemsBySale = /* @__PURE__ */ new Map();
  for (const it of itemRows) {
    const list = itemsBySale.get(it.salesId) ?? [];
    list.push(it);
    itemsBySale.set(it.salesId, list);
  }
  return billsRows.map((b) => {
    const total = num2(b.total);
    const paidAmount = num2(b.paidAmount);
    return {
      id: b.id,
      salesNo: b.salesNo,
      customerName: b.customerName,
      customerPhone: b.customerPhone,
      soldAt: b.soldAt,
      paymentMethod: b.paymentMethod,
      subtotal: num2(b.subtotal),
      discount: num2(b.discount),
      total,
      paidAmount,
      dueAmount: dueOf(total, paidAmount),
      notes: b.notes,
      items: (itemsBySale.get(b.id) ?? []).map((it) => ({
        id: it.id,
        itemId: it.itemId,
        itemName: it.itemName,
        unit: it.unit,
        quantity: it.quantity,
        unitPrice: num2(it.unitPrice),
        lineTotal: num2(it.lineTotal)
      }))
    };
  });
}
async function getDashboard(ownerId) {
  const [rows, admRows, opdVisitRows, opdItemRows, billRows, receiptsToday] = await Promise.all([
    listPatients(ownerId),
    db.select().from(admissions).where(eq5(admissions.ownerId, ownerId)),
    db.select().from(opdVisits).where(eq5(opdVisits.ownerId, ownerId)),
    db.select().from(opdPatientItems).where(eq5(opdPatientItems.ownerId, ownerId)),
    db.select().from(bills).where(eq5(bills.ownerId, ownerId)),
    db.select().from(receipts).where(eq5(receipts.ownerId, ownerId))
  ]);
  const today = todayISO();
  const bucket = (stage) => rows.filter((r) => r.stage === stage);
  const sameDay = (value) => toLocalDateISO2(value) === today;
  const patientsWithUnbilledOpd = new Set(
    opdItemRows.filter((item) => !item.billId).map((item) => item.patientId)
  );
  const patientsBilledToday = new Set(
    billRows.filter((b) => sameDay(b.issuedAt)).map((b) => b.patientId)
  );
  const activeOpdPatients = bucket("opd").filter(
    (p) => p.stage === "opd" && !(patientsBilledToday.has(p.id) && !patientsWithUnbilledOpd.has(p.id))
  );
  const activeOpdPatientIds = new Set(activeOpdPatients.map((p) => p.id));
  const todayOpdVisits = opdVisitRows.filter(
    (v) => sameDay(v.visitAt) && activeOpdPatientIds.has(v.patientId)
  );
  const opdTodayPatientIds = Array.from(new Set(todayOpdVisits.map((v) => v.patientId)));
  return {
    stages: {
      registered: bucket("registered"),
      opd: activeOpdPatients,
      ipd: bucket("ipd"),
      discharged: bucket("discharged")
    },
    stats: {
      registeredToday: rows.filter((r) => r.stage === "registered" && sameDay(r.registeredAt)).length,
      opdToday: todayOpdVisits.length,
      admittedToday: admRows.filter((a) => sameDay(a.admittedAt)).length,
      dischargedToday: admRows.filter((a) => sameDay(a.dischargedAt)).length,
      activeIpd: bucket("ipd").length,
      totalPatients: rows.length,
      totalDue: round2(rows.reduce((s, r) => s + r.due, 0)),
      receivedToday: round2(
        receiptsToday.filter((r) => sameDay(r.receivedAt)).reduce((s, r) => s + num2(r.amount), 0)
      )
    },
    opdTodayPatientIds
  };
}

// server/routers.ts
var execFileAsync = promisify(execFile);
async function pushCodeToGitHub(commitMessage) {
  const cwd = process.cwd();
  await execFileAsync("git", ["add", "-A"], { cwd });
  const { stdout: statusOut } = await execFileAsync("git", ["status", "--porcelain"], { cwd });
  const hasChanges = statusOut.trim().length > 0;
  if (hasChanges) {
    const message = commitMessage?.trim() || `chore: push to live (${(/* @__PURE__ */ new Date()).toISOString()})`;
    await execFileAsync("git", ["commit", "-m", message], { cwd });
  }
  const { stdout: branchOut } = await execFileAsync(
    "git",
    ["rev-parse", "--abbrev-ref", "HEAD"],
    { cwd }
  );
  const branch = branchOut.trim() || "main";
  const { stdout: pushOut, stderr: pushErr } = await execFileAsync(
    "git",
    ["push", "origin", branch],
    { cwd, timeout: 6e4 }
  );
  return {
    ok: true,
    pushed: true,
    branch,
    hadNewCommit: hasChanges,
    message: hasChanges ? `Committed and pushed code to ${branch}. Vercel deployment triggered.` : `Working tree already committed; pushed ${branch} to GitHub.`,
    output: (pushOut || pushErr).trim()
  };
}
var roleEnum = z.enum(["owner", "admin", "staff", "viewer"]);
var usernameSchema = z.string().trim().min(2, "Username must be at least 2 characters").max(40, "Username must be at most 40 characters").regex(/^[a-zA-Z0-9._-]+$/, "Use letters, numbers, dots, underscores, or hyphens");
function buildBaseUsername(username, email) {
  const cleanedExplicit = (username ?? "").trim().replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^[._-]+|[._-]+$/g, "");
  if (cleanedExplicit.length >= 2) {
    return cleanedExplicit.slice(0, 32);
  }
  const emailPrefix = (email ?? "").split("@")[0] ?? "user";
  const cleanedEmail = emailPrefix.trim().replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^[._-]+|[._-]+$/g, "");
  return (cleanedEmail || "user").slice(0, 28);
}
async function resolveUniqueUsername(explicitUsername, email) {
  const baseUsername = buildBaseUsername(explicitUsername, email);
  if (explicitUsername?.trim()) {
    return baseUsername;
  }
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = attempt === 0 ? baseUsername : `${baseUsername.slice(0, 25)}_${Math.floor(100 + Math.random() * 900)}`;
    const [existing] = await db.select({ id: users.id }).from(users).where(eq6(users.username, candidate)).limit(1);
    if (!existing) {
      return candidate;
    }
  }
  return `${baseUsername.slice(0, 20)}_${crypto3.randomBytes(2).toString("hex")}`;
}
async function assertNotLastOwner(userId, nextRole) {
  if (nextRole === void 0 || nextRole === "owner") return;
  const [target] = await db.select({ id: users.id, role: users.role }).from(users).where(eq6(users.id, userId)).limit(1);
  if (!target) {
    throw new TRPCError3({ code: "NOT_FOUND", message: "User not found." });
  }
  if (target.role === "owner") {
    const owners = await db.select({ id: users.id }).from(users).where(eq6(users.role, "owner"));
    if (owners.length <= 1) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "At least one Owner account must remain."
      });
    }
  }
}
var authRouter = router({
  me: publicProcedure.query(({ ctx }) => ctx.user),
  hasOwner: publicProcedure.query(async () => {
    return { hasOwner: await hasExistingOwnerOrUser() };
  }),
  signup: publicProcedure.input(
    z.object({
      username: usernameSchema.optional().or(z.literal("")),
      password: z.string().min(6, "Use at least 6 characters"),
      name: z.string().trim().max(120).optional(),
      email: z.string().trim().email().nullable().optional()
    }).refine((val) => Boolean(val.username?.trim()) || Boolean(val.email?.trim()), {
      message: "Enter a username or email address",
      path: ["username"]
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;
      const finalUsername = await resolveUniqueUsername(input.username, normalizedEmail);
      const user = await registerLocalUser(
        finalUsername,
        input.password,
        input.name,
        normalizedEmail
      );
      await authProvider().login(ctx.c, finalUsername, input.password);
      return user;
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      if (e instanceof RegistrationClosedError) {
        throw new TRPCError3({ code: "FORBIDDEN", message: e.message });
      }
      if (e instanceof UsernameTakenError) {
        throw new TRPCError3({ code: "CONFLICT", message: e.message });
      }
      if (e instanceof AuthError) {
        throw new TRPCError3({ code: "BAD_REQUEST", message: e.message });
      }
      throw e;
    }
  }),
  login: publicProcedure.input(
    z.object({
      username: z.string().trim().optional(),
      email: z.string().trim().optional(),
      password: z.string().min(1, "Enter your password")
    }).refine((val) => Boolean(val.email?.trim()) || Boolean(val.username?.trim()), {
      message: "Enter your email or username",
      path: ["username"]
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      const identifier = (input.email || input.username || "").trim();
      return await authProvider().login(ctx.c, identifier, input.password);
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      if (e instanceof AuthError) {
        throw new TRPCError3({ code: "UNAUTHORIZED", message: e.message });
      }
      throw e;
    }
  }),
  createUser: ownerProcedure.input(
    z.object({
      username: usernameSchema.optional().or(z.literal("")),
      password: z.string().min(6, "Use at least 6 characters"),
      name: z.string().trim().max(120).nullable().optional(),
      email: z.string().trim().email().nullable().optional(),
      role: roleEnum.default("viewer")
    }).refine((val) => Boolean(val.username?.trim()) || Boolean(val.email?.trim()), {
      message: "Enter a username or email address",
      path: ["username"]
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;
      const finalUsername = await resolveUniqueUsername(input.username, normalizedEmail);
      return await createUserByOwner(ctx.user.role, {
        ...input,
        username: finalUsername,
        email: normalizedEmail
      });
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      if (e instanceof UsernameTakenError) {
        throw new TRPCError3({ code: "CONFLICT", message: e.message });
      }
      if (e instanceof AuthError) {
        throw new TRPCError3({ code: "BAD_REQUEST", message: e.message });
      }
      throw e;
    }
  }),
  updateRole: ownerProcedure.input(
    z.object({
      userId: z.uuid(),
      role: roleEnum
    })
  ).mutation(async ({ ctx, input }) => {
    if (ctx.user.id === input.userId && input.role !== "owner") {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "You cannot remove your own Owner role."
      });
    }
    await assertNotLastOwner(input.userId, input.role);
    const [updated] = await db.update(users).set({ role: input.role }).where(eq6(users.id, input.userId)).returning({
      id: users.id,
      username: users.username,
      name: users.name,
      email: users.email,
      role: users.role,
      createdAt: users.createdAt
    });
    if (!updated) {
      throw new TRPCError3({ code: "NOT_FOUND", message: "User not found." });
    }
    return updated;
  }),
  updateUser: ownerProcedure.input(
    z.object({
      userId: z.uuid(),
      username: usernameSchema.optional(),
      name: z.string().trim().max(120).nullable().optional(),
      email: z.string().trim().email().nullable().optional(),
      role: roleEnum.optional(),
      newPassword: z.string().min(6, "Use at least 6 characters").optional()
    })
  ).mutation(async ({ ctx, input }) => {
    if (ctx.user.id === input.userId && input.role && input.role !== "owner") {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "You cannot remove your own Owner role."
      });
    }
    await assertNotLastOwner(input.userId, input.role);
    const normalizedEmail = input.email === void 0 ? void 0 : input.email ? input.email.trim().toLowerCase() : null;
    const patch = {};
    if (input.username !== void 0) patch.username = input.username;
    if (input.name !== void 0) patch.name = input.name;
    if (normalizedEmail !== void 0) patch.email = normalizedEmail;
    if (input.role !== void 0) patch.role = input.role;
    if (input.newPassword !== void 0) {
      patch.passwordHash = await bcryptHash2(input.newPassword, 10);
    }
    try {
      const [updated] = await db.update(users).set(patch).where(eq6(users.id, input.userId)).returning({
        id: users.id,
        username: users.username,
        name: users.name,
        email: users.email,
        role: users.role,
        createdAt: users.createdAt
      });
      if (!updated) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "User not found." });
      }
      return updated;
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      if (e instanceof Error && /unique|duplicate/i.test(e.message)) {
        throw new TRPCError3({
          code: "CONFLICT",
          message: "That username or email is already in use."
        });
      }
      throw e;
    }
  }),
  deleteUser: ownerProcedure.input(z.object({ userId: z.uuid() })).mutation(async ({ ctx, input }) => {
    if (ctx.user.id === input.userId) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "You cannot delete your own account while signed in."
      });
    }
    const [target] = await db.select({ id: users.id, role: users.role }).from(users).where(eq6(users.id, input.userId)).limit(1);
    if (!target) {
      throw new TRPCError3({ code: "NOT_FOUND", message: "User not found." });
    }
    if (target.role === "owner") {
      const owners = await db.select({ id: users.id }).from(users).where(eq6(users.role, "owner"));
      if (owners.length <= 1) {
        throw new TRPCError3({
          code: "BAD_REQUEST",
          message: "Cannot delete the last remaining Owner account."
        });
      }
    }
    try {
      await db.delete(users).where(eq6(users.id, input.userId));
      return { ok: true, id: input.userId };
    } catch (e) {
      if (e instanceof Error && /foreign key|constraint/i.test(e.message)) {
        throw new TRPCError3({
          code: "BAD_REQUEST",
          message: "This user has linked records and cannot be deleted directly. Change their role instead."
        });
      }
      throw e;
    }
  }),
  listUsers: ownerProcedure.query(async () => {
    return await db.select({
      id: users.id,
      username: users.username,
      name: users.name,
      email: users.email,
      role: users.role,
      createdAt: users.createdAt
    }).from(users).orderBy(asc4(users.createdAt));
  }),
  logout: publicProcedure.mutation(async ({ ctx }) => {
    await authProvider().logout(ctx.c);
    return { ok: true };
  }),
  changePassword: protectedProcedure.input(
    z.object({
      currentPassword: z.string().min(1, "Enter your current password"),
      newPassword: z.string().min(6, "Use at least 6 characters")
    })
  ).mutation(async ({ ctx, input }) => {
    const [row] = await db.select().from(users).where(eq6(users.id, ctx.user.id)).limit(1);
    if (!row?.passwordHash) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "This account has no password to change."
      });
    }
    const ok = await compare2(input.currentPassword, row.passwordHash);
    if (!ok) {
      throw new TRPCError3({
        code: "UNAUTHORIZED",
        message: "Your current password is not correct."
      });
    }
    if (input.currentPassword === input.newPassword) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "Choose a password different from the current one."
      });
    }
    const passwordHash = await bcryptHash2(input.newPassword, 10);
    await db.update(users).set({ passwordHash }).where(eq6(users.id, ctx.user.id));
    return { ok: true };
  })
});
var stageEnum = z.enum(["registered", "opd", "ipd", "discharged"]);
var money = z.number().min(0).max(1e8);
var isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date");
var fyCodeSchema = z.string().trim().regex(/^\d{4}\/\d{2}$/, "Use BS financial year format like 2084/85");
var patientsRouter = router({
  list: protectedProcedure.input(z.object({ stage: stageEnum.optional(), search: z.string().optional() }).optional()).query(
    ({ ctx, input }) => listPatients(ctx.clinicOwnerId, { stage: input?.stage, search: input?.search })
  ),
  get: protectedProcedure.input(z.object({ id: z.uuid() })).query(async ({ ctx, input }) => {
    const detail = await getPatientDetail(ctx.clinicOwnerId, input.id);
    if (!detail) throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
    return detail;
  }),
  create: activeMemberProcedure.input(
    z.object({
      fullName: z.string().trim().min(2, "Enter the patient's full name").max(120),
      age: z.number().int().min(0).max(130).nullable().optional(),
      sex: z.string().max(20).nullable().optional(),
      phone: z.string().trim().max(30).nullable().optional(),
      address: z.string().trim().max(300).nullable().optional(),
      complaint: z.string().trim().max(300).nullable().optional(),
      notes: z.string().trim().max(2e3).nullable().optional()
    })
  ).mutation(({ ctx, input }) => createPatient(ctx.clinicOwnerId, input)),
  update: activeMemberProcedure.input(
    z.object({
      id: z.uuid(),
      fullName: z.string().trim().min(2).max(120).optional(),
      age: z.number().int().min(0).max(130).nullable().optional(),
      sex: z.string().max(20).nullable().optional(),
      phone: z.string().trim().max(30).nullable().optional(),
      address: z.string().trim().max(300).nullable().optional(),
      complaint: z.string().trim().max(300).nullable().optional(),
      notes: z.string().trim().max(2e3).nullable().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    const { id, ...rest } = input;
    const row = await updatePatient(ctx.clinicOwnerId, id, rest);
    if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
    return row;
  }),
  delete: accountingEditorProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await deletePatient(ctx.clinicOwnerId, input.id);
      if (!deleted) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
      }
      return { ok: true, id: deleted.id };
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not delete patient."
      });
    }
  })
});
var opdRouter = router({
  send: activeMemberProcedure.input(
    z.object({
      patientId: z.uuid(),
      fee: money.optional(),
      treatmentNotes: z.string().trim().max(2e3).nullable().optional(),
      sessionsPlanned: z.number().int().min(0).max(200).nullable().optional(),
      packageId: z.uuid().nullable().optional(),
      serviceIds: z.array(z.uuid()).optional(),
      serviceTimes: z.record(z.string(), z.number().int().min(1).max(200)).optional(),
      keepInIpd: z.boolean().optional(),
      issueBillImmediately: z.boolean().default(false),
      otherCharges: money.optional(),
      discount: money.optional(),
      billNotes: z.string().trim().max(2e3).nullable().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    const normalizedInput = {
      ...input,
      fee: !input.packageId && (input.serviceIds?.length ?? 0) > 0 ? 0 : input.fee
    };
    let visit;
    try {
      visit = await sendToOpd(
        ctx.clinicOwnerId,
        normalizedInput.patientId,
        normalizedInput
      );
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not start OPD visit."
      });
    }
    if (!visit) throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
    let bill = null;
    if (normalizedInput.issueBillImmediately) {
      const visitId = typeof visit === "object" && visit !== null && "id" in visit && typeof visit.id === "string" ? visit.id : null;
      try {
        bill = await createOpdBill(ctx.clinicOwnerId, {
          patientId: normalizedInput.patientId,
          opdVisitId: visitId,
          opdFee: normalizedInput.fee,
          otherCharges: normalizedInput.otherCharges,
          discount: normalizedInput.discount,
          notes: normalizedInput.billNotes ?? normalizedInput.treatmentNotes ?? null
        });
      } catch (e) {
        if (e instanceof TRPCError3) throw e;
        throw new TRPCError3({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not issue OPD bill immediately."
        });
      }
    }
    return { visit, bill };
  }),
  listServices: protectedProcedure.query(({ ctx }) => listOpdServices(ctx.clinicOwnerId)),
  createService: accountingEditorProcedure.input(
    z.object({
      name: z.string().trim().min(2, "Enter a service name").max(120),
      description: z.string().trim().max(500).nullable().optional(),
      rate: money
    })
  ).mutation(({ ctx, input }) => createOpdService(ctx.clinicOwnerId, input)),
  updateService: ownerProcedure.input(
    z.object({
      id: z.uuid(),
      name: z.string().trim().min(2, "Enter a service name").max(120).optional(),
      description: z.string().trim().max(500).nullable().optional(),
      rate: money.optional()
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      const { id, ...rest } = input;
      const row = await updateOpdService(ctx.clinicOwnerId, id, rest);
      if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Service not found." });
      return row;
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not update service."
      });
    }
  }),
  deleteService: ownerProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await deleteOpdService(ctx.clinicOwnerId, input.id);
      if (!deleted) throw new TRPCError3({ code: "NOT_FOUND", message: "Service not found." });
      return { ok: true, id: input.id };
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not delete service."
      });
    }
  }),
  listPackages: protectedProcedure.query(({ ctx }) => listOpdPackages(ctx.clinicOwnerId)),
  createPackage: accountingEditorProcedure.input(
    z.object({
      name: z.string().trim().min(2, "Enter a package name").max(120),
      description: z.string().trim().max(500).nullable().optional(),
      sessionsIncluded: z.number().int().min(1).max(500).default(1),
      price: money
    })
  ).mutation(({ ctx, input }) => createOpdPackage(ctx.clinicOwnerId, input)),
  updatePackage: ownerProcedure.input(
    z.object({
      id: z.uuid(),
      name: z.string().trim().min(2, "Enter a package name").max(120).optional(),
      description: z.string().trim().max(500).nullable().optional(),
      sessionsIncluded: z.number().int().min(1).max(500).optional(),
      price: money.optional()
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      const { id, ...rest } = input;
      const row = await updateOpdPackage(ctx.clinicOwnerId, id, rest);
      if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Package not found." });
      return row;
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not update package."
      });
    }
  }),
  deletePackage: ownerProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await deleteOpdPackage(ctx.clinicOwnerId, input.id);
      if (!deleted) throw new TRPCError3({ code: "NOT_FOUND", message: "Package not found." });
      return { ok: true, id: input.id };
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not delete package."
      });
    }
  }),
  addItem: activeMemberProcedure.input(
    z.object({
      patientId: z.uuid(),
      opdVisitId: z.uuid().nullable().optional(),
      itemType: z.enum(["service", "package"]),
      serviceId: z.uuid().nullable().optional(),
      packageId: z.uuid().nullable().optional(),
      quantity: z.number().int().min(1).max(200).default(1),
      customUnitPrice: money.optional()
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      const row = await addOpdPatientItem(ctx.clinicOwnerId, input);
      if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Patient or item not found." });
      return row;
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not add OPD item."
      });
    }
  }),
  listUnbilledItems: protectedProcedure.input(z.object({ patientId: z.uuid() })).query(({ ctx, input }) => listUnbilledOpdItems(ctx.clinicOwnerId, input.patientId)),
  deleteItem: ownerProcedure.input(
    z.object({
      id: z.uuid().optional(),
      itemId: z.uuid().optional(),
      patientId: z.uuid().optional(),
      itemName: z.string().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    let targetId = input.id ?? input.itemId;
    if (!targetId && input.patientId && input.itemName) {
      const items = await listUnbilledOpdItems(ctx.clinicOwnerId, input.patientId);
      const match = items.find(
        (i) => i.itemName.trim().toLowerCase() === input.itemName.trim().toLowerCase()
      );
      targetId = match?.id;
    }
    if (!targetId) {
      throw new TRPCError3({ code: "BAD_REQUEST", message: "Item id is required." });
    }
    const ok = await removeOpdPatientItem(ctx.clinicOwnerId, targetId);
    if (!ok) throw new TRPCError3({ code: "NOT_FOUND", message: "OPD charge item not found." });
    return { ok: true, id: targetId };
  }),
  removeItem: ownerProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    const ok = await removeOpdPatientItem(ctx.clinicOwnerId, input.id);
    if (!ok) throw new TRPCError3({ code: "NOT_FOUND", message: "OPD charge item not found." });
    return { ok: true };
  })
});
var ipdRouter = router({
  admit: activeMemberProcedure.input(
    z.object({
      patientId: z.uuid(),
      admittedAt: isoDate.optional(),
      roomType: z.enum(["ac", "non_ac"]).optional(),
      ratePerDay: money,
      foodIncluded: z.boolean(),
      foodRatePerDay: money.optional(),
      visitorFood: z.boolean().optional(),
      bedWard: z.string().trim().max(80).nullable().optional(),
      admittingNotes: z.string().trim().max(2e3).nullable().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      const row = await admitToIpd(ctx.clinicOwnerId, input.patientId, input);
      if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
      return row;
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      if (e instanceof Error && /already has an active admission/.test(e.message)) {
        throw new TRPCError3({ code: "CONFLICT", message: e.message });
      }
      throw e;
    }
  })
});
var billsRouter = router({
  list: protectedProcedure.query(({ ctx }) => listBills(ctx.clinicOwnerId)),
  get: protectedProcedure.input(z.object({ id: z.uuid() })).query(async ({ ctx, input }) => {
    const result = await getBill(ctx.clinicOwnerId, input.id);
    if (!result) throw new TRPCError3({ code: "NOT_FOUND", message: "Bill not found." });
    const resultObj = typeof result === "object" && result !== null ? result : {};
    const billRow = resultObj.bill && typeof resultObj.bill === "object" ? resultObj.bill : {};
    const patientId = typeof billRow.patientId === "string" ? billRow.patientId : typeof resultObj.patient === "object" && resultObj.patient !== null && "id" in resultObj.patient && typeof resultObj.patient.id === "string" ? resultObj.patient.id : null;
    let opdItems = Array.isArray(billRow.opdItems) ? billRow.opdItems : Array.isArray(billRow.items) ? billRow.items : Array.isArray(resultObj.opdItems) ? resultObj.opdItems : [];
    let opdVisits2 = Array.isArray(resultObj.opdVisits) ? resultObj.opdVisits : [];
    if (patientId) {
      if (opdItems.length === 0 && typeof listUnbilledOpdItems === "function") {
        opdItems = await listUnbilledOpdItems(ctx.clinicOwnerId, patientId);
      }
      if (opdVisits2.length === 0 || opdItems.length === 0) {
        const patientDetail = await getPatientDetail(ctx.clinicOwnerId, patientId);
        const detailObj = patientDetail && typeof patientDetail === "object" ? patientDetail : null;
        if (opdVisits2.length === 0 && detailObj && Array.isArray(detailObj.opdVisits)) {
          opdVisits2 = detailObj.opdVisits;
        }
        if (opdItems.length === 0 && detailObj && Array.isArray(detailObj.opdItems)) {
          opdItems = detailObj.opdItems;
        }
      }
    }
    return {
      ...result,
      bill: {
        ...billRow,
        opdItems
      },
      opdVisits: opdVisits2
    };
  }),
  createOpdBill: activeMemberProcedure.input(
    z.object({
      patientId: z.uuid(),
      opdVisitId: z.uuid().nullable().optional(),
      opdFee: money.optional(),
      otherCharges: money.optional(),
      discount: money.optional(),
      notes: z.string().trim().max(2e3).nullable().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      const res = await createOpdBill(ctx.clinicOwnerId, input);
      if (!res) throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
      return res;
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not generate OPD bill."
      });
    }
  }),
  discharge: activeMemberProcedure.input(
    z.object({
      patientId: z.uuid(),
      dischargedAt: isoDate.optional(),
      ratePerDay: money.optional(),
      otherCharges: money.optional(),
      discount: money.optional(),
      opdFee: money.optional(),
      visitorFood: z.boolean().optional(),
      foodRatePerDay: money.optional(),
      notes: z.string().trim().max(2e3).nullable().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    const res = await dischargeAndBill(ctx.clinicOwnerId, input.patientId, input);
    if ("error" in res) throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
    return res;
  }),
  addReceipt: activeMemberProcedure.input(
    z.object({
      billId: z.uuid(),
      amount: money,
      method: z.enum(["cash", "card", "upi", "bank", "other"]),
      reference: z.string().trim().max(120).nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
      receivedAt: z.string().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    const row = await addReceipt(ctx.clinicOwnerId, input);
    if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Bill not found." });
    return row;
  }),
  addAdvanceReceipt: activeMemberProcedure.input(
    z.object({
      patientId: z.uuid(),
      amount: money,
      method: z.enum(["cash", "card", "upi", "bank", "other"]),
      reference: z.string().trim().max(120).nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
      receivedAt: z.string().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    const row = await addAdvanceReceipt(ctx.clinicOwnerId, input);
    if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
    return row;
  }),
  removeReceipt: accountingEditorProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    const row = await removeReceipt(ctx.clinicOwnerId, input.id);
    if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Receipt not found." });
    return { ok: true };
  })
});
var expensesRouter = router({
  list: protectedProcedure.input(z.object({ from: isoDate.optional(), to: isoDate.optional() }).optional()).query(({ ctx, input }) => listExpenses(ctx.clinicOwnerId, input?.from, input?.to)),
  create: activeMemberProcedure.input(
    z.object({
      spentAt: isoDate,
      category: z.string().trim().min(1).max(60),
      description: z.string().trim().max(300).nullable().optional(),
      amount: money,
      paidFrom: z.enum(["cash", "bank", "credit"]).optional(),
      settlementType: z.enum(["payment", "credit"]).optional(),
      liabilityLedgerId: z.uuid().nullable().optional(),
      payeeLedgerId: z.uuid().nullable().optional(),
      payeeName: z.string().trim().max(120).nullable().optional()
    }).refine(
      (val) => {
        const isCredit = val.paidFrom === "credit" || val.settlementType === "credit";
        return !isCredit || Boolean(val.liabilityLedgerId || val.payeeLedgerId);
      },
      {
        message: "Select a party, staff, or liability ledger for credit expenses.",
        path: ["liabilityLedgerId"]
      }
    )
  ).mutation(async ({ ctx, input }) => {
    try {
      return await createExpense(ctx.clinicOwnerId, input);
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not save expense."
      });
    }
  }),
  remove: accountingEditorProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    const row = await removeExpense(ctx.clinicOwnerId, input.id);
    if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Expense not found." });
    return { ok: true };
  }),
  summary: protectedProcedure.query(({ ctx }) => accountingSummary(ctx.clinicOwnerId))
});
var salesPurchaseRouter = router({
  listItems: protectedProcedure.query(({ ctx }) => listTradeItems(ctx.clinicOwnerId)),
  createItem: accountingEditorProcedure.input(
    z.object({
      name: z.string().trim().min(2, "Enter an item name").max(140),
      sku: z.string().trim().max(40).nullable().optional(),
      unit: z.string().trim().min(1).max(24).default("pcs"),
      purchasePrice: money.optional().default(0),
      salePrice: money.optional().default(0),
      openingStock: z.number().int().min(0).max(1e6).optional()
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      return await createTradeItem(ctx.clinicOwnerId, input);
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not create item."
      });
    }
  }),
  updateItem: accountingEditorProcedure.input(
    z.object({
      id: z.uuid(),
      name: z.string().trim().min(2).max(140).optional(),
      unit: z.string().trim().min(1).max(24).optional(),
      purchasePrice: money.optional(),
      salePrice: money.optional()
    })
  ).mutation(async ({ ctx, input }) => {
    const { id, ...rest } = input;
    const row = await updateTradeItem(ctx.clinicOwnerId, id, rest);
    if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Item not found." });
    return row;
  }),
  listPurchases: protectedProcedure.query(({ ctx }) => listPurchaseBills(ctx.clinicOwnerId)),
  createPurchase: activeMemberProcedure.input(
    z.object({
      supplierName: z.string().trim().min(2, "Enter supplier name").max(140),
      supplierPhone: z.string().trim().max(30).nullable().optional(),
      supplierInvoiceNo: z.string().trim().max(80).nullable().optional(),
      purchasedAt: isoDate.optional(),
      paymentMethod: z.enum(["cash", "bank", "credit"]).default("cash"),
      liabilityLedgerId: z.uuid().nullable().optional(),
      discount: money.optional(),
      notes: z.string().trim().max(1e3).nullable().optional(),
      items: z.array(
        z.object({
          itemId: z.uuid(),
          quantity: z.number().int().min(1).max(1e5),
          unitCost: money
        })
      ).min(1, "Add at least one item")
    }).refine(
      (val) => val.paymentMethod !== "credit" || Boolean(val.liabilityLedgerId),
      {
        message: "Select a supplier/liability ledger for credit purchases.",
        path: ["liabilityLedgerId"]
      }
    )
  ).mutation(async ({ ctx, input }) => {
    try {
      return await createPurchaseBill(ctx.clinicOwnerId, input);
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not record purchase bill."
      });
    }
  }),
  listSales: protectedProcedure.query(({ ctx }) => listSalesBills(ctx.clinicOwnerId)),
  createSale: activeMemberProcedure.input(
    z.object({
      customerName: z.string().trim().min(2, "Enter customer name").max(140),
      customerPhone: z.string().trim().max(30).nullable().optional(),
      soldAt: isoDate.optional(),
      paymentMethod: z.enum(["cash", "bank", "credit"]).default("cash"),
      paidAmount: money.optional(),
      discount: money.optional(),
      notes: z.string().trim().max(1e3).nullable().optional(),
      items: z.array(
        z.object({
          itemId: z.uuid(),
          quantity: z.number().int().min(1).max(1e5),
          unitPrice: money
        })
      ).min(1, "Add at least one item")
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      return await createSalesBill(ctx.clinicOwnerId, input);
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not issue customer sales bill."
      });
    }
  })
});
var accountingRouter = router({
  overview: protectedProcedure.query(({ ctx }) => accountingOverview(ctx.clinicOwnerId)),
  ledgers: protectedProcedure.query(({ ctx }) => listLedgers(ctx.clinicOwnerId)),
  balances: protectedProcedure.query(({ ctx }) => ledgerBalances(ctx.clinicOwnerId)),
  trial: protectedProcedure.query(({ ctx }) => trialBalance(ctx.clinicOwnerId)),
  journal: protectedProcedure.input(z.object({ limit: z.number().int().min(1).max(500).optional() }).optional()).query(({ ctx, input }) => journal(ctx.clinicOwnerId, input?.limit ?? 200)),
  statement: protectedProcedure.input(z.object({ ledgerId: z.uuid() })).query(async ({ ctx, input }) => {
    const res = await ledgerStatement(ctx.clinicOwnerId, input.ledgerId);
    if (!res) throw new TRPCError3({ code: "NOT_FOUND", message: "Ledger not found." });
    return res;
  }),
  createLedger: activeMemberProcedure.input(
    z.object({
      name: z.string().trim().min(2, "Enter a ledger name").max(100),
      type: z.string().trim().min(1, "Select or enter an account type").max(50),
      group: z.string().trim().max(60).nullable().optional(),
      openingBalance: money.optional(),
      openedAt: isoDate.optional(),
      contraAccount: z.enum(["equity", "bank", "cash"]).optional(),
      isCashBank: z.boolean().optional(),
      notes: z.string().trim().max(300).nullable().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      return await createLedger(ctx.clinicOwnerId, input);
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not create ledger."
      });
    }
  }),
  createLiability: activeMemberProcedure.input(
    z.object({
      name: z.string().trim().min(2, "Give the liability a name").max(80),
      kind: z.string().trim().min(1).max(40),
      openingBalance: money,
      openedAt: isoDate,
      account: z.enum(["cash", "bank"]),
      notes: z.string().trim().max(300).nullable().optional()
    })
  ).mutation(({ ctx, input }) => createLiability(ctx.clinicOwnerId, input)),
  settleLiability: activeMemberProcedure.input(
    z.object({
      liabilityId: z.uuid(),
      amount: money.refine((val) => val > 0, "Enter a payment amount greater than zero"),
      account: z.enum(["cash", "bank"]).default("cash"),
      paidAt: isoDate.optional(),
      notes: z.string().trim().max(300).nullable().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      return await settleLiability(ctx.clinicOwnerId, input);
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not record liability payment."
      });
    }
  }),
  transfer: activeMemberProcedure.input(
    z.object({
      from: z.enum(["cash", "bank"]),
      to: z.enum(["cash", "bank"]),
      amount: money,
      movedAt: isoDate,
      notes: z.string().trim().max(300).nullable().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      return await transferCashBank(ctx.clinicOwnerId, input);
    } catch (e) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Transfer failed."
      });
    }
  })
});
var fiscalYearRouter = router({
  list: protectedProcedure.query(({ ctx }) => listFiscalYears(ctx.clinicOwnerId)),
  previewRollover: accountingEditorProcedure.input(
    z.object({
      sourceFiscalYear: fyCodeSchema.default("2083/84"),
      targetFiscalYear: fyCodeSchema.default("2084/85"),
      startDateAd: isoDate.optional(),
      carryStock: z.boolean().optional(),
      carryReceivables: z.boolean().optional(),
      closeNetProfitToEquity: z.boolean().optional()
    })
  ).query(async ({ ctx, input }) => {
    if (input.sourceFiscalYear === input.targetFiscalYear) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "New financial year must be different from the current financial year."
      });
    }
    try {
      return await previewFiscalYearRollover(ctx.clinicOwnerId, input);
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not preview financial year rollover."
      });
    }
  }),
  createAndTransfer: accountingEditorProcedure.input(
    z.object({
      sourceFiscalYear: fyCodeSchema.default("2083/84"),
      targetFiscalYear: fyCodeSchema.default("2084/85"),
      startDateAd: isoDate.optional(),
      carryStock: z.boolean().default(true),
      carryReceivables: z.boolean().default(true),
      closeNetProfitToEquity: z.boolean().default(true),
      switchActive: z.boolean().default(true),
      notes: z.string().trim().max(500).nullable().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    if (input.sourceFiscalYear === input.targetFiscalYear) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "Target financial year must be different from the source financial year."
      });
    }
    try {
      return await createAndTransferFiscalYear(ctx.clinicOwnerId, {
        ...input,
        actorId: ctx.user.id
      });
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not create or transfer financial year."
      });
    }
  }),
  setActive: accountingEditorProcedure.input(z.object({ fiscalYear: fyCodeSchema })).mutation(async ({ ctx, input }) => {
    try {
      return await setActiveFiscalYear(ctx.clinicOwnerId, input.fiscalYear);
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: e instanceof Error ? e.message : "Could not switch financial year."
      });
    }
  })
});
var reportsRouter = router({
  packages: protectedProcedure.query(({ ctx }) => getPackageReport(ctx.clinicOwnerId)),
  clinicSummary: protectedProcedure.input(
    z.object({
      period: z.enum(["today", "month", "all"]).optional()
    }).optional()
  ).query(({ ctx, input }) => getClinicReport(ctx.clinicOwnerId, input?.period ?? "all"))
});
var settingsRouter = router({
  get: protectedProcedure.query(({ ctx }) => getSettings(ctx.clinicOwnerId)),
  save: accountingEditorProcedure.input(
    z.object({
      clinicName: z.string().trim().min(1).max(120),
      currency: z.string().trim().min(1).max(8),
      defaultRateWithFood: money.optional(),
      defaultRateWithoutFood: money.optional()
    })
  ).mutation(({ ctx, input }) => saveSettings(ctx.clinicOwnerId, input))
});
var dashboardRouter = router({
  clinic: protectedProcedure.query(async ({ ctx }) => {
    const [dash, billRows, saleRows] = await Promise.all([
      getDashboard(ctx.clinicOwnerId),
      listBills(ctx.clinicOwnerId),
      listSalesBills(ctx.clinicOwnerId)
    ]);
    const clinicBilled = billRows.reduce(
      (sum, b) => {
        const n = Number(b?.total ?? 0);
        return sum + (Number.isFinite(n) ? n : 0);
      },
      0
    );
    const tradeSold = saleRows.reduce(
      (sum, s) => {
        const n = Number(s?.total ?? 0);
        return sum + (Number.isFinite(n) ? n : 0);
      },
      0
    );
    const totalSales = Math.round((clinicBilled + tradeSold) * 100) / 100;
    return {
      ...dash,
      stats: {
        ...dash?.stats ?? {},
        totalSales
      }
    };
  })
});
var deploymentRouter = router({
  pushToLive: ownerProcedure.input(
    z.object({
      commitMessage: z.string().trim().max(200).optional()
    }).optional()
  ).mutation(async ({ input }) => {
    try {
      return await pushCodeToGitHub(input?.commitMessage);
    } catch (e) {
      const err = e;
      const detail = (err?.stderr || err?.stdout || err?.message || "Git push failed").trim();
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: detail
      });
    }
  })
});
function sanitizeBasename(name) {
  const last = name.split(/[/\\]/).pop() ?? "";
  const dot = last.lastIndexOf(".");
  const rawStem = dot > 0 ? last.slice(0, dot) : last;
  const rawExt = dot > 0 ? last.slice(dot + 1) : "";
  const stem = rawStem.replace(/[^A-Za-z0-9._-]/g, "").replace(/^\.+/, "") || "upload";
  const ext = rawExt.replace(/[^A-Za-z0-9]/g, "").slice(0, 10);
  return ext ? `${stem}.${ext}` : stem;
}
var filesRouter = router({
  uploadUrl: activeMemberProcedure.input(z.object({ name: z.string().min(1), contentType: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    const key = `${crypto3.randomUUID()}-${sanitizeBasename(input.name)}`;
    try {
      const { uploadUrl, publicPath } = await storagePutUrl(key, input.contentType, {
        ownerId: ctx.clinicOwnerId
      });
      return { key, uploadUrl, publicPath };
    } catch (e) {
      if (e instanceof StorageError && e.code === "failed") {
        throw new TRPCError3({
          code: "BAD_REQUEST",
          message: "That file type is not supported. Use an image or PDF."
        });
      }
      throw e;
    }
  }),
  commit: activeMemberProcedure.input(z.object({ key: z.string().min(1), name: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    try {
      return await storageCommit(input.key, { ownerId: ctx.clinicOwnerId, name: input.name });
    } catch (e) {
      if (e instanceof StorageError && e.code === "not_found") {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Upload not found \u2014 please retry." });
      }
      if (e instanceof StorageError && e.code === "forbidden") {
        throw new TRPCError3({ code: "FORBIDDEN", message: "That file belongs to another account." });
      }
      throw e;
    }
  }),
  list: protectedProcedure.query(({ ctx }) => storageListByOwner(ctx.clinicOwnerId)),
  remove: accountingEditorProcedure.input(z.object({ key: z.string().min(1) })).mutation(async ({ ctx, input }) => {
    try {
      return await storageDeleteOwned(ctx.clinicOwnerId, input.key);
    } catch (e) {
      if (e instanceof StorageError && e.code === "forbidden") {
        throw new TRPCError3({ code: "BAD_REQUEST", message: "Malformed file key." });
      }
      throw e;
    }
  })
});
var appRouter = router({
  auth: authRouter,
  patients: patientsRouter,
  opd: opdRouter,
  ipd: ipdRouter,
  bills: billsRouter,
  expenses: expensesRouter,
  salesPurchase: salesPurchaseRouter,
  accounting: accountingRouter,
  fiscalYear: fiscalYearRouter,
  reports: reportsRouter,
  settings: settingsRouter,
  dashboard: dashboardRouter,
  deployment: deploymentRouter,
  files: filesRouter
});

// server/_core/context.ts
async function createContext(c) {
  let user = null;
  try {
    user = await authProvider().getSession(c);
  } catch (err) {
    console.error("[context] failed to resolve session user:", err);
    user = null;
  }
  return { c, db, user };
}

// server/_core/jobs.ts
var registry = /* @__PURE__ */ new Map();
function getJob(name) {
  return registry.get(name);
}

// server/_core/serve.ts
import { serveStatic } from "@hono/node-server/serve-static";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path2 from "node:path";
var PUBLIC_DIR = "dist/public";
var REVALIDATE = "no-cache";
var IMMUTABLE = "public, max-age=31536000, immutable";
var MANIFEST = path2.join(PUBLIC_DIR, ".vite", "manifest.json");
function hashedFiles(manifest) {
  const files2 = /* @__PURE__ */ new Set();
  for (const entry of Object.values(manifest)) {
    for (const f of [entry.file, ...entry.css ?? [], ...entry.assets ?? []]) {
      if (f) files2.add(path2.join(PUBLIC_DIR, f));
    }
  }
  return files2;
}
function readHashedFiles() {
  try {
    return hashedFiles(JSON.parse(readFileSync(MANIFEST, "utf-8")));
  } catch {
    return null;
  }
}
function cacheControlFor(file, hashed) {
  if (file.endsWith(".html")) return REVALIDATE;
  if (!hashed) return void 0;
  return hashed.has(path2.normalize(file)) ? IMMUTABLE : REVALIDATE;
}
function mountClient(app2) {
  if (!env.isProd) return;
  const hashed = readHashedFiles();
  const found = /* @__PURE__ */ new WeakMap();
  const statics = serveStatic({
    root: `./${PUBLIC_DIR}`,
    onFound: (file, c) => {
      found.set(c, file);
    }
  });
  app2.use("/*", async (c, next) => {
    const res = await statics(c, next);
    const file = found.get(c);
    const cache = file && cacheControlFor(file, hashed);
    if (res && cache) res.headers.set("Cache-Control", cache);
    return res;
  });
  app2.get("*", async (c) => {
    const html = await readFile(path2.resolve(PUBLIC_DIR, "index.html"), "utf-8");
    c.header("Cache-Control", REVALIDATE);
    return c.html(html);
  });
}

// server/_core/index.ts
var execFileAsync2 = promisify2(execFile2);
var app = new Hono();
app.onError((err, c) => {
  console.error("[server] unhandled error", err);
  return c.json({ error: "Internal server error" }, 500);
});
app.get("/api/health", (c) => c.json({ ok: true }));
app.post("/api/dev/git-push", async (c) => {
  if (process.env.VERCEL || env.isProd) {
    return c.json({ error: "Only available on localhost" }, 403);
  }
  try {
    const body = await c.req.json().catch(() => ({}));
    const commitMessage = typeof body.message === "string" && body.message.trim() ? body.message.trim() : "Update clinic app from localhost";
    await execFileAsync2("git", ["add", "."]);
    try {
      await execFileAsync2("git", ["commit", "-m", commitMessage]);
    } catch (commitErr) {
      const out = `${commitErr.stdout || ""} ${commitErr.stderr || ""}`;
      if (!out.includes("nothing to commit")) {
        throw commitErr;
      }
    }
    const { stdout, stderr } = await execFileAsync2("git", ["push", "origin", "HEAD"]);
    return c.json({
      success: true,
      output: stdout || stderr || "Pushed to GitHub! Vercel is deploying..."
    });
  } catch (err) {
    return c.json(
      { success: false, error: err.stderr || err.message || "Git push failed" },
      500
    );
  }
});
var trpcHandler = trpcServer({
  router: appRouter,
  createContext: (_opts, c) => createContext(c)
});
app.use("/trpc/*", trpcHandler);
app.use("/api/trpc/*", trpcHandler);
app.all("/app-storage/*", (c) => serveAppStorage(c));
app.post("/api/_jobs/:name", async (c) => {
  const signature = c.req.header("x-platform-signature");
  if (!signature) {
    return c.text("unauthorized (job callback signature required \u2014 DESIGN \xA78.4)", 401);
  }
  const handler2 = getJob(c.req.param("name"));
  if (!handler2) return c.text("no such job", 404);
  try {
    await handler2();
    return c.json({ ok: true });
  } catch (err) {
    console.error(`[jobs] "${c.req.param("name")}" failed`, err);
    return c.text("job failed", 500);
  }
});
if (!process.env.VERCEL) {
  mountClient(app);
  const port = env.isProd ? env.port : env.apiPort;
  serve({ fetch: app.fetch, port });
  console.log(`[server] listening on :${port} (${env.isProd ? "prod" : "dev-api"})`);
}

// server/_core/vercel-entry.ts
function buildRequestUrl(req) {
  const protocol = req.headers["x-forwarded-proto"]?.split(",")[0]?.trim() || "https";
  const host = req.headers["x-forwarded-host"]?.split(",")[0]?.trim() || req.headers.host || "localhost";
  return `${protocol}://${host}${req.url || "/"}`;
}
async function readRequestBody(req) {
  if (req.method === "GET" || req.method === "HEAD") {
    return void 0;
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) return void 0;
  return new Uint8Array(Buffer.concat(chunks));
}
async function handler(req, res) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else if (typeof value === "string") {
      headers.set(key, value);
    }
  }
  const request = new Request(buildRequestUrl(req), {
    method: req.method || "GET",
    headers,
    body: await readRequestBody(req)
  });
  const response = await app.fetch(request);
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  if (response.body) {
    const arrayBuffer = await response.arrayBuffer();
    res.end(Buffer.from(arrayBuffer));
  } else {
    res.end();
  }
}
export {
  handler as default
};
