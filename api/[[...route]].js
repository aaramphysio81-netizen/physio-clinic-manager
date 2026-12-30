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
import crypto4 from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
import { promisify } from "node:util";
import pg2 from "pg";
import { z } from "zod";
import { TRPCError as TRPCError3 } from "@trpc/server";
import { compare as compare2, hash as bcryptHash3 } from "bcryptjs";
import { asc as asc4, eq as eq8 } from "drizzle-orm";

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
  passwordResetCodes: () => passwordResetCodes,
  patients: () => patients,
  provisionBillItems: () => provisionBillItems,
  provisionBills: () => provisionBills,
  purchaseBills: () => purchaseBills,
  purchaseItems: () => purchaseItems,
  purchaseReturnItems: () => purchaseReturnItems,
  purchaseReturns: () => purchaseReturns,
  receipts: () => receipts,
  salesBills: () => salesBills,
  salesItems: () => salesItems,
  salesReturnItems: () => salesReturnItems,
  salesReturns: () => salesReturns,
  settings: () => settings,
  stockAdjustments: () => stockAdjustments,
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
var passwordResetCodes = pgTable("password_reset_codes", {
  ownerId: uuid("owner_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  consumedBy: text("consumed_by")
});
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
    packageId: uuid("package_id").references(() => opdPackages.id, { onDelete: "set null" }),
    sessionNumber: integer("session_number"),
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
    openingStock: integer("opening_stock").notNull().default(0),
    purchasePrice: numeric("purchase_price", { precision: 12, scale: 2 }).notNull().default("0"),
    salePrice: numeric("sale_price", { precision: 12, scale: 2 }).notNull().default("0"),
    stockQty: integer("stock_qty").notNull().default(0),
    lowStockThreshold: integer("low_stock_threshold").notNull().default(5),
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
var purchaseReturns = pgTable(
  "purchase_returns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    returnNo: text("return_no").notNull(),
    purchaseId: uuid("purchase_id").notNull().references(() => purchaseBills.id, { onDelete: "restrict" }),
    supplierName: text("supplier_name").notNull(),
    returnedAt: date("returned_at", { mode: "string" }).notNull(),
    refundMethod: text("refund_method").notNull(),
    // cash | bank | credit
    total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("purchase_returns_owner_idx").on(t2.ownerId),
    index("purchase_returns_purchase_idx").on(t2.purchaseId),
    index("purchase_returns_date_idx").on(t2.ownerId, t2.returnedAt),
    uniqueIndex("purchase_returns_owner_no_uq").on(t2.ownerId, t2.returnNo)
  ]
);
var purchaseReturnItems = pgTable(
  "purchase_return_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    returnId: uuid("return_id").notNull().references(() => purchaseReturns.id, { onDelete: "cascade" }),
    purchaseItemId: uuid("purchase_item_id").notNull().references(() => purchaseItems.id, { onDelete: "restrict" }),
    itemId: uuid("item_id").references(() => tradeItems.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    unit: text("unit").notNull().default("pcs"),
    quantity: integer("quantity").notNull().default(1),
    unitCost: numeric("unit_cost", { precision: 12, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull().default("0")
  },
  (t2) => [
    index("purchase_return_items_owner_idx").on(t2.ownerId),
    index("purchase_return_items_return_idx").on(t2.returnId),
    index("purchase_return_items_purchase_item_idx").on(t2.purchaseItemId)
  ]
);
var salesBills = pgTable(
  "sales_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    salesNo: text("sales_no").notNull(),
    // e.g. SAL-0001
    provisionBillId: uuid("provision_bill_id"),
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
    index("sales_bills_date_idx").on(t2.ownerId, t2.soldAt),
    index("sales_bills_provision_idx").on(t2.provisionBillId)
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
var salesReturns = pgTable(
  "sales_returns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    returnNo: text("return_no").notNull(),
    salesId: uuid("sales_id").notNull().references(() => salesBills.id, { onDelete: "restrict" }),
    customerName: text("customer_name").notNull(),
    returnedAt: date("returned_at", { mode: "string" }).notNull(),
    refundMethod: text("refund_method").notNull(),
    // cash | bank | credit
    total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("sales_returns_owner_idx").on(t2.ownerId),
    index("sales_returns_sales_idx").on(t2.salesId),
    index("sales_returns_date_idx").on(t2.ownerId, t2.returnedAt),
    uniqueIndex("sales_returns_owner_no_uq").on(t2.ownerId, t2.returnNo)
  ]
);
var salesReturnItems = pgTable(
  "sales_return_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    returnId: uuid("return_id").notNull().references(() => salesReturns.id, { onDelete: "cascade" }),
    salesItemId: uuid("sales_item_id").notNull().references(() => salesItems.id, { onDelete: "restrict" }),
    itemId: uuid("item_id").references(() => tradeItems.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    unit: text("unit").notNull().default("pcs"),
    quantity: integer("quantity").notNull().default(1),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull().default("0")
  },
  (t2) => [
    index("sales_return_items_owner_idx").on(t2.ownerId),
    index("sales_return_items_return_idx").on(t2.returnId),
    index("sales_return_items_sales_item_idx").on(t2.salesItemId)
  ]
);
var provisionBills = pgTable(
  "provision_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id").references(() => patients.id, { onDelete: "set null" }),
    admissionId: uuid("admission_id").references(() => admissions.id, { onDelete: "set null" }),
    provisionNo: text("provision_no").notNull(),
    // e.g. PRV-0001
    customerCode: text("customer_code"),
    // e.g. PT-0001 or customer ID
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone"),
    provisionedAt: date("provisioned_at", { mode: "string" }).notNull(),
    paymentMethod: text("payment_method").notNull().default("cash"),
    // cash | bank | credit
    paidAmount: numeric("paid_amount", { precision: 12, scale: 2 }).notNull().default("0"),
    subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull().default("0"),
    discount: numeric("discount", { precision: 12, scale: 2 }).notNull().default("0"),
    total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    status: text("status").notNull().default("open"),
    // 'open' | 'issued'
    issuedSalesBillId: uuid("issued_sales_bill_id").references(() => salesBills.id, {
      onDelete: "set null"
    }),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("provision_bills_owner_idx").on(t2.ownerId),
    index("provision_bills_owner_status_idx").on(t2.ownerId, t2.status),
    index("provision_bills_owner_date_idx").on(t2.ownerId, t2.provisionedAt),
    index("provision_bills_patient_idx").on(t2.patientId)
  ]
);
var provisionBillItems = pgTable(
  "provision_bill_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    provisionBillId: uuid("provision_bill_id").notNull().references(() => provisionBills.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").references(() => tradeItems.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    unit: text("unit").notNull().default("pcs"),
    quantity: integer("quantity").notNull().default(1),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull().default("0")
  },
  (t2) => [
    index("provision_bill_items_owner_idx").on(t2.ownerId),
    index("provision_bill_items_provision_idx").on(t2.provisionBillId)
  ]
);
var stockAdjustments = pgTable(
  "stock_adjustments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    adjustmentType: text("adjustment_type").notNull(),
    // 'drawings' | 'sample' | 'closing_nrv'
    itemId: uuid("item_id").references(() => tradeItems.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    quantity: integer("quantity").notNull().default(0),
    costRate: numeric("cost_rate", { precision: 12, scale: 2 }).notNull().default("0"),
    nrvRate: numeric("nrv_rate", { precision: 12, scale: 2 }),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull().default("0"),
    adjustedAt: date("adjusted_at", { mode: "string" }).notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t2) => [
    index("stock_adjustments_owner_idx").on(t2.ownerId),
    index("stock_adjustments_owner_date_idx").on(t2.ownerId, t2.adjustedAt)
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
    subgroup: text("subgroup"),
    isCashBank: boolean("is_cash_bank").notNull().default(false),
    isSystem: boolean("is_system").notNull().default(false),
    isBlocked: boolean("is_blocked").notNull().default(false),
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
    // invoice | receipt | expense | liability | transfer | opening | purchase | sale | stock_adjustment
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
    return { ...shape, message: OPAQUE_SERVER_ERROR, data };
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
      message: "Only the Owner can perform this action."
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
  const seen = /* @__PURE__ */ new Set();
  for (let current = err; current && typeof current === "object" && !seen.has(current); ) {
    seen.add(current);
    const record = current;
    const parts = [record.detail, record.constraint, record.message].filter((value) => typeof value === "string").join(" ").toLowerCase();
    const paramsIncludeEmail = Array.isArray(record.params) && record.params.some(
      (value) => typeof value === "string" && value.toLowerCase() === normalizedEmail
    );
    if (parts.includes("email") || parts.includes(normalizedEmail) || paramsIncludeEmail) {
      return true;
    }
    current = record.cause;
  }
  return false;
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
  const normalizedEmail = email ? normalizeEmail(email) : cleanUsername.includes("@") ? cleanUsername : null;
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
        throw new EmailTakenError("That email is already registered.");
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
async function callStorage(op, path4, contentType) {
  if (!env.storage.presignUrl || !env.storage.token) {
    throw new StorageError(
      "App storage not configured (APP_STORAGE_PRESIGN_URL / APP_STORAGE_TOKEN).",
      "not_configured"
    );
  }
  const res = await fetch(env.storage.presignUrl, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.storage.token}` },
    body: JSON.stringify({ op, path: path4, contentType })
  });
  if (res.status === 404) throw new StorageError(`no such object: ${path4}`, "not_found");
  if (!res.ok) throw new StorageError(`storage ${op} failed: ${res.status}`, "failed");
  const body = await res.json();
  if (typeof body.path === "string" && body.path !== path4) {
    throw new StorageError(
      `storage key normalization disagrees with the platform: sent ${path4}, platform used ${body.path}`,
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

// server/services/passwordReset.ts
import crypto from "node:crypto";
import { hash as bcryptHash2 } from "bcryptjs";
import { and as and2, eq as eq4, exists, gt, isNull as isNull2, lt, sql as sql2 } from "drizzle-orm";

// server/_core/fetch.ts
async function outboundFetch(url, opts = {}) {
  const { timeoutMs = 1e4, ...init } = opts;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

// server/services/passwordReset.ts
var CODE_TTL_MS = 10 * 60 * 1e3;
var REQUEST_COOLDOWN_MS = 60 * 1e3;
var MAX_FAILED_ATTEMPTS = 5;
var genericRequestMessage = "If an Owner account matches that email, a recovery code has been sent.";
var invalidCodeMessage = "The recovery code is invalid or expired. Request a new code and try again.";
function normalizeEmail2(email) {
  return email.trim().toLowerCase();
}
function hashCode(ownerId, code) {
  return crypto.createHmac("sha256", env.jwtSecret).update(`${ownerId}:${code}`).digest("hex");
}
async function sendRecoveryCode(to, code) {
  const apiKey = env.secret("RESEND_API_KEY");
  const from = env.config("RESEND_FROM_EMAIL");
  const response = await outboundFetch("https://api.resend.com/emails", {
    method: "POST",
    timeoutMs: 1e4,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject: "Your clinic account recovery code",
      text: `Your recovery code is ${code}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`,
      html: `<p>Your clinic account recovery code is:</p><p style="font-size:24px;font-weight:700;letter-spacing:4px">${code}</p><p>This code expires in 10 minutes. If you did not request it, you can ignore this email.</p>`
    })
  });
  if (!response.ok) {
    console.error("[password-reset] Resend rejected recovery email", {
      status: response.status
    });
  }
}
async function requestOwnerPasswordReset(email) {
  const normalizedEmail = normalizeEmail2(email);
  env.secret("RESEND_API_KEY");
  env.config("RESEND_FROM_EMAIL");
  const owners = await db.select({ id: users.id, email: users.email }).from(users).where(and2(eq4(users.role, "owner"), sql2`lower(${users.email}) = ${normalizedEmail}`)).limit(2);
  const owner = owners[0];
  if (owners.length !== 1 || !owner?.email) return;
  const code = String(crypto.randomInt(1e5, 1e6));
  const now = /* @__PURE__ */ new Date();
  const [resetRow] = await db.insert(passwordResetCodes).values({
    ownerId: owner.id,
    codeHash: hashCode(owner.id, code),
    requestedAt: now,
    expiresAt: new Date(now.getTime() + CODE_TTL_MS),
    failedAttempts: 0,
    consumedBy: null
  }).onConflictDoUpdate({
    target: passwordResetCodes.ownerId,
    set: {
      codeHash: hashCode(owner.id, code),
      requestedAt: now,
      expiresAt: new Date(now.getTime() + CODE_TTL_MS),
      failedAttempts: 0,
      consumedBy: null
    },
    setWhere: lt(
      passwordResetCodes.requestedAt,
      new Date(now.getTime() - REQUEST_COOLDOWN_MS)
    )
  }).returning({ ownerId: passwordResetCodes.ownerId });
  if (!resetRow) return;
  try {
    await sendRecoveryCode(owner.email, code);
  } catch (error) {
    console.error("[password-reset] Recovery email delivery failed", {
      error: error instanceof Error ? error.name : "unknown"
    });
  }
}
async function resetOwnerPassword(email, code, newPassword) {
  const normalizedEmail = normalizeEmail2(email);
  const owners = await db.select({ id: users.id }).from(users).where(and2(eq4(users.role, "owner"), sql2`lower(${users.email}) = ${normalizedEmail}`)).limit(2);
  if (owners.length !== 1) return false;
  const owner = owners[0];
  if (!owner) return false;
  const [resetRow] = await db.select().from(passwordResetCodes).where(eq4(passwordResetCodes.ownerId, owner.id)).limit(1);
  const now = /* @__PURE__ */ new Date();
  if (!resetRow || resetRow.consumedBy !== null || resetRow.expiresAt <= now || resetRow.failedAttempts >= MAX_FAILED_ATTEMPTS || !/^[a-f0-9]{64}$/i.test(resetRow.codeHash)) {
    return false;
  }
  const submittedHash = hashCode(owner.id, code);
  const matches = crypto.timingSafeEqual(
    Buffer.from(submittedHash, "hex"),
    Buffer.from(resetRow.codeHash, "hex")
  );
  if (!matches) {
    await db.update(passwordResetCodes).set({ failedAttempts: sql2`${passwordResetCodes.failedAttempts} + 1` }).where(
      and2(
        eq4(passwordResetCodes.ownerId, owner.id),
        isNull2(passwordResetCodes.consumedBy),
        gt(passwordResetCodes.expiresAt, now),
        lt(passwordResetCodes.failedAttempts, MAX_FAILED_ATTEMPTS)
      )
    );
    return false;
  }
  const passwordHash = await bcryptHash2(newPassword, 10);
  const claimId = crypto.randomUUID();
  const [, updatedUsers] = await atomic((batch) => [
    batch.update(passwordResetCodes).set({ consumedBy: claimId }).where(
      and2(
        eq4(passwordResetCodes.ownerId, owner.id),
        eq4(passwordResetCodes.codeHash, submittedHash),
        isNull2(passwordResetCodes.consumedBy),
        gt(passwordResetCodes.expiresAt, now),
        lt(passwordResetCodes.failedAttempts, MAX_FAILED_ATTEMPTS)
      )
    ).returning({ ownerId: passwordResetCodes.ownerId }),
    batch.update(users).set({ passwordHash }).where(
      and2(
        eq4(users.id, owner.id),
        exists(
          batch.select({ ownerId: passwordResetCodes.ownerId }).from(passwordResetCodes).where(
            and2(
              eq4(passwordResetCodes.ownerId, owner.id),
              eq4(passwordResetCodes.consumedBy, claimId)
            )
          )
        )
      )
    ).returning({ id: users.id })
  ]);
  return updatedUsers.length === 1;
}

// server/db.ts
var db_exports = {};
__export(db_exports, {
  accountingOverview: () => accountingOverview,
  accountingSummary: () => accountingSummary,
  addAdvanceReceipt: () => addAdvanceReceipt,
  addOpdPatientItem: () => addOpdPatientItem,
  addReceipt: () => addReceipt,
  admitToIpd: () => admitToIpd,
  consolidateBill: () => consolidateBill,
  consolidateProvisionBills: () => consolidateProvisionBills,
  createAndTransferFiscalYear: () => createAndTransferFiscalYear,
  createExpense: () => createExpense,
  createLedger: () => createLedger,
  createLiability: () => createLiability,
  createManualVoucher: () => createManualVoucher,
  createOpdBill: () => createOpdBill,
  createOpdPackage: () => createOpdPackage,
  createOpdService: () => createOpdService,
  createPatient: () => createPatient,
  createProvisionBill: () => createProvisionBill,
  createPurchaseBill: () => createPurchaseBill,
  createPurchaseReturn: () => createPurchaseReturn,
  createSalesBill: () => createSalesBill,
  createSalesReturn: () => createSalesReturn,
  createTradeItem: () => createTradeItem,
  deleteAllVouchersInBooks: () => deleteAllVouchersInBooks2,
  deleteClinicBill: () => deleteClinicBill,
  deleteCustomerLedger: () => deleteCustomerLedger,
  deleteNilBalanceLedger: () => deleteNilBalanceLedger,
  deleteOpdPackage: () => deleteOpdPackage,
  deleteOpdService: () => deleteOpdService,
  deletePatient: () => deletePatient,
  deleteProvisionBillWithStock: () => deleteProvisionBillWithStock,
  deletePurchaseBillWithStock: () => deletePurchaseBillWithStock,
  deletePurchaseReturn: () => deletePurchaseReturn,
  deleteSalesBill: () => deleteSalesBill,
  deleteSalesReturn: () => deleteSalesReturn,
  deleteVoucherById: () => deleteVoucherById2,
  dischargeAndBill: () => dischargeAndBill,
  getBill: () => getBill,
  getClinicReport: () => getClinicReport,
  getDashboard: () => getDashboard,
  getPackageReport: () => getPackageReport,
  getPatient: () => getPatient,
  getPatientDetail: () => getPatientDetail,
  getSettings: () => getSettings,
  issueSalesBillFromProvision: () => issueSalesBillFromProvision,
  journal: () => journal,
  journalQuery: () => journal,
  ledgerBalances: () => ledgerBalances,
  ledgerStatement: () => ledgerStatement,
  listBills: () => listBills,
  listExpenses: () => listExpenses,
  listFiscalYears: () => listFiscalYears,
  listLedgers: () => listLedgers,
  listOpdPackages: () => listOpdPackages,
  listOpdServices: () => listOpdServices,
  listPatients: () => listPatients,
  listProvisionBills: () => listProvisionBills,
  listPurchaseBills: () => listPurchaseBills,
  listPurchaseReturns: () => listPurchaseReturns,
  listSalesBills: () => listSalesBills,
  listSalesReturns: () => listSalesReturns,
  listTradeItems: () => listTradeItems,
  listUnbilledOpdItems: () => listUnbilledOpdItems,
  previewFiscalYearRollover: () => previewFiscalYearRollover,
  recordCustomerReceivableReceipt: () => recordCustomerReceivableReceipt,
  removeAllExpenses: () => removeAllExpenses,
  removeExpense: () => removeExpense,
  removeOpdPatientItem: () => removeOpdPatientItem,
  removeReceipt: () => removeReceipt,
  saveSettings: () => saveSettings,
  sendToOpd: () => sendToOpd,
  setActiveFiscalYear: () => setActiveFiscalYear,
  setLedgerBlocked: () => setLedgerBlocked,
  settleLiability: () => settleLiability,
  transferCashBank: () => transferCashBank,
  trialBalance: () => trialBalance,
  updateLedger: () => updateLedger,
  updateManualVoucher: () => updateManualVoucher,
  updateOpdPackage: () => updateOpdPackage,
  updateOpdService: () => updateOpdService,
  updatePatient: () => updatePatient,
  updateProvisionBillWithStock: () => updateProvisionBillWithStock,
  updatePurchaseBillWithStock: () => updatePurchaseBillWithStock,
  updateTradeItem: () => updateTradeItem,
  updateTradeItemStock: () => updateTradeItemStock
});
import crypto3 from "node:crypto";
import { and as and5, asc as asc3, desc as desc3, eq as eq7, ilike, inArray as inArray3, isNull as isNull3, or as or2, sql as sql4 } from "drizzle-orm";

// server/read-cache.ts
var entries = /* @__PURE__ */ new Map();
var inFlight = /* @__PURE__ */ new Map();
function readCached(key, ttlMs, loader) {
  const now = Date.now();
  const hit = entries.get(key);
  if (hit && hit.expiresAt > now) return Promise.resolve(hit.value);
  if (hit) entries.delete(key);
  const pending = inFlight.get(key);
  if (pending) return pending;
  const promise = loader().then((value) => {
    entries.set(key, { value, expiresAt: Date.now() + ttlMs });
    return value;
  }).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
}
function invalidateReadCache(ownerId) {
  for (const key of entries.keys()) {
    if (key.startsWith(`${ownerId}:`) || key === ownerId) entries.delete(key);
  }
  for (const key of inFlight.keys()) {
    if (key.startsWith(`${ownerId}:`) || key === ownerId) inFlight.delete(key);
  }
}

// shared/clinic.ts
function safeNum(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
function round2(n) {
  const v = safeNum(n, 0);
  const scaled = v * 100;
  const nudged = scaled + (scaled >= 0 ? 1e-9 : -1e-9);
  return Math.round(nudged) / 100;
}
var MS_PER_DAY = 864e5;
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
function billingDays(admittedAt, dischargedAt) {
  const a = toDayUtcMs(admittedAt);
  const d = toDayUtcMs(dischargedAt);
  if (a === null || d === null) return 1;
  return Math.max(1, Math.round((d - a) / MS_PER_DAY));
}
function calcBill(input) {
  const days = Math.max(0, safeNum(input.days, 0));
  const ratePerDay = Math.max(0, safeNum(input.ratePerDay, 0));
  const foodRatePerDay = Math.max(0, safeNum(input.foodRatePerDay, 0));
  const opdFee = Math.max(0, safeNum(input.opdFee, 0));
  const otherCharges = Math.max(0, safeNum(input.otherCharges, 0));
  const discount = Math.max(0, safeNum(input.discount, 0));
  const roomTotal = round2(days * ratePerDay);
  const foodTotal = input.foodIncluded ? round2(days * foodRatePerDay) : 0;
  const subtotal = round2(roomTotal + foodTotal + opdFee + otherCharges);
  const total = round2(Math.max(0, subtotal - discount));
  return { roomTotal, foodTotal, subtotal, total };
}
function dueOf(total, paid) {
  const cleanTotal = Math.max(0, round2(safeNum(total, 0)));
  const cleanPaid = Math.max(0, round2(safeNum(paid, 0)));
  return round2(Math.max(0, cleanTotal - cleanPaid));
}
function todayISO(d = /* @__PURE__ */ new Date()) {
  const validDate = d instanceof Date && !Number.isNaN(d.getTime()) ? d : /* @__PURE__ */ new Date();
  const y = validDate.getFullYear();
  const m = String(validDate.getMonth() + 1).padStart(2, "0");
  const day = String(validDate.getDate()).padStart(2, "0");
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
function parsePackageSessionsFromName(name) {
  const match = String(name || "").match(/(\d+)\s*[- ]?\s*(?:sessions?|days?|d)\b/i);
  return match ? Number(match[1]) : 0;
}
function computePackageSessions({
  totalSessions,
  baseCompleted = 0,
  completedSessionCount
}) {
  const safeBase = Math.max(0, safeNum(baseCompleted, 0));
  const safeTotal = totalSessions > 0 ? totalSessions : Math.max(1, safeBase || 1);
  const sessionsCompleted = Math.min(
    safeTotal,
    Math.max(safeBase, Math.max(0, safeNum(completedSessionCount ?? safeBase, 0)))
  );
  const sessionsRemaining = Math.max(0, safeTotal - sessionsCompleted);
  const isCompleted = sessionsRemaining === 0;
  const status = isCompleted ? "completed" : sessionsRemaining <= 2 ? "expiring" : "active";
  return { sessionsCompleted, sessionsRemaining, isCompleted, status };
}

// shared/accounting.ts
function normalizeCustomerIdentity(name) {
  return String(name ?? "").trim().replace(/^customer\s*-\s*/i, "").replace(/\s+/g, " ").toLowerCase();
}
function uniqueCustomerNames(names) {
  return [...new Set(names.map(normalizeCustomerIdentity).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b)
  );
}
function round22(n) {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
function allocateOldestReceivables(amount, candidates) {
  const timestamp2 = (value) => {
    const parsed = value instanceof Date ? value.getTime() : new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const ordered = [...candidates].filter((candidate) => Number.isFinite(candidate.due) && candidate.due > 5e-3).sort(
    (a, b) => timestamp2(a.date) - timestamp2(b.date) || a.id.localeCompare(b.id)
  );
  const totalDue = round22(ordered.reduce((total, candidate) => total + candidate.due, 0));
  let remaining = round22(Math.max(0, amount));
  const allocations = [];
  for (const candidate of ordered) {
    if (remaining <= 5e-3) break;
    const applied = round22(Math.min(remaining, candidate.due));
    if (applied <= 0) continue;
    allocations.push({ kind: candidate.kind, id: candidate.id, amount: applied });
    remaining = round22(remaining - applied);
  }
  return { totalDue, allocations, remaining };
}
function isDebitNormal(type) {
  const normalized = (type ?? "").trim().toLowerCase();
  if (!normalized) return true;
  if (normalized.includes("prepaid") || normalized.includes("advance") || normalized.includes("receivable") || normalized.includes("debtor") || normalized.includes("stock") || normalized.includes("inventory") || normalized.includes("cash") || normalized.includes("bank")) {
    return true;
  }
  if (normalized.includes("liab") || normalized.includes("payable") || normalized.includes("loan") || normalized.includes("creditor") || normalized.includes("equity") || normalized.includes("capital") || normalized.includes("reserve") || normalized.includes("retained") || normalized.includes("income") || normalized.includes("revenue") || normalized.includes("sales")) {
    return false;
  }
  return normalized === "asset" || normalized === "expense" || normalized.includes("asset") || normalized.includes("expense") || normalized.includes("cost") || normalized.includes("purchase");
}
function isBankSubgroup(subgroup) {
  const normalized = String(subgroup ?? "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  return ["bank", "banks", "bank account", "bank accounts"].includes(normalized);
}
function isCashBankLedger(ledger) {
  return Boolean(
    ledger.isCashBank || String(ledger.type ?? "").trim().toLowerCase() === "asset" && isBankSubgroup(ledger.subgroup)
  );
}
function signedBalance(type, debit, credit) {
  const d = Number.isFinite(Number(debit)) ? Number(debit) : 0;
  const c = Number.isFinite(Number(credit)) ? Number(credit) : 0;
  return round22(isDebitNormal(type) ? d - c : c - d);
}
var DEFAULT_CHART = [
  { code: "1000", name: "Cash in Hand", type: "asset", group: "cash", isCashBank: true, isSystem: true },
  { code: "1010", name: "Bank Account", type: "asset", group: "bank", isCashBank: true, isSystem: true },
  { code: "2000", name: "Accounts Payable", type: "liability", group: "payable", isCashBank: false, isSystem: true },
  { code: "3000", name: "Owner's Equity", type: "equity", group: "equity", isCashBank: false, isSystem: true },
  { code: "4000", name: "Patient Revenue", type: "income", group: "revenue", isCashBank: false, isSystem: true },
  { code: "5000", name: "Clinic Expenses", type: "expense", group: "expense", isCashBank: false, isSystem: true },
  { code: "5010", name: "Purchases", type: "expense", group: "purchase", isCashBank: false, isSystem: true }
];
var CASH_CODE = "1000";
var BANK_CODE = "1010";
var EQUITY_CODE = "3000";
var REVENUE_CODE = "4000";
var EXPENSE_CODE = "5000";
var PURCHASE_CODE = "5010";
var BANK_METHODS = /* @__PURE__ */ new Set([
  "card",
  "pos",
  "upi",
  "bank",
  "bank_transfer",
  "mobile_banking",
  "transfer",
  "fonepay",
  "connectips",
  "esewa",
  "khalti",
  "imepay",
  "qr",
  "online",
  "cheque",
  "check",
  "neft",
  "rtgs"
]);
function accountForMethod(method) {
  const normalized = (method ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return BANK_METHODS.has(normalized) ? BANK_CODE : CASH_CODE;
}
function accountForPaidFrom(paidFrom) {
  const normalized = (paidFrom ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!normalized || normalized === "cash") return CASH_CODE;
  return BANK_METHODS.has(normalized) ? BANK_CODE : CASH_CODE;
}
function trialTotals(rows) {
  const debit = round22(
    rows.reduce((s, r) => s + (Number.isFinite(Number(r.debit)) ? Number(r.debit) : 0), 0)
  );
  const credit = round22(
    rows.reduce((s, r) => s + (Number.isFinite(Number(r.credit)) ? Number(r.credit) : 0), 0)
  );
  return { debit, credit, balanced: Math.abs(debit - credit) < 5e-3 };
}
function nonNegNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
function calculateActualClosingStock(inputs) {
  let totalClosingQty = 0;
  let totalClosingValue = 0;
  const items = inputs.map((row) => {
    const openingQty = nonNegNum(row.openingQty, 0);
    const fallbackRate = nonNegNum(row.fallbackUnitCost, 0);
    const openingRate = row.openingUnitCost !== void 0 && row.openingUnitCost !== null ? nonNegNum(row.openingUnitCost, fallbackRate) : fallbackRate;
    const openingCost = round22(openingQty * openingRate);
    const purchasedQty = nonNegNum(row.purchasedQty, 0);
    const purchasedCost = round22(nonNegNum(row.purchasedCost, 0));
    const soldQty = nonNegNum(row.soldQty, 0);
    const totalInQty = openingQty + purchasedQty;
    const totalInCost = round22(openingCost + purchasedCost);
    const rawUnitCost = totalInQty > 0 && totalInCost > 0 ? totalInCost / totalInQty : fallbackRate;
    const avgUnitCost = round22(rawUnitCost);
    const closingQty = Math.max(0, round22(totalInQty - soldQty));
    const closingValue = round22(closingQty * rawUnitCost);
    totalClosingQty = round22(totalClosingQty + closingQty);
    totalClosingValue = round22(totalClosingValue + closingValue);
    return {
      itemId: row.itemId,
      name: row.name ?? row.itemId,
      unit: row.unit ?? "pcs",
      openingQty,
      purchasedQty,
      soldQty,
      closingQty,
      avgUnitCost,
      closingValue
    };
  });
  return {
    totalClosingQty,
    totalClosingValue,
    items
  };
}

// server/customer-records.ts
import { and as and3, eq as eq5, inArray } from "drizzle-orm";
async function findPatientsByCustomerName(executor, ownerId, name) {
  const normalizedName = normalizeCustomerIdentity(name);
  if (!normalizedName) return [];
  const rows = await executor.select({ id: patients.id, code: patients.code, fullName: patients.fullName }).from(patients).where(eq5(patients.ownerId, ownerId));
  return rows.filter((patient) => normalizeCustomerIdentity(patient.fullName) === normalizedName);
}
async function customerHasHistory(executor, ownerId, name, matchingPatients, ledgerIds) {
  const patientIds = matchingPatients.map((patient) => patient.id);
  const patientCodes = new Set(matchingPatients.map((patient) => patient.code.trim().toLowerCase()));
  const normalizedName = normalizeCustomerIdentity(name);
  if (patientIds.length > 0) {
    const [patientBills, patientReceipts, patientAdmissions, patientVisits, opdItems] = await Promise.all([
      executor.select({ id: bills.id }).from(bills).where(and3(eq5(bills.ownerId, ownerId), inArray(bills.patientId, patientIds))),
      executor.select({ id: receipts.id }).from(receipts).where(and3(eq5(receipts.ownerId, ownerId), inArray(receipts.patientId, patientIds))),
      executor.select({ id: admissions.id }).from(admissions).where(and3(eq5(admissions.ownerId, ownerId), inArray(admissions.patientId, patientIds))),
      executor.select({ id: opdVisits.id }).from(opdVisits).where(and3(eq5(opdVisits.ownerId, ownerId), inArray(opdVisits.patientId, patientIds))),
      executor.select({ id: opdPatientItems.id }).from(opdPatientItems).where(
        and3(eq5(opdPatientItems.ownerId, ownerId), inArray(opdPatientItems.patientId, patientIds))
      )
    ]);
    if (patientBills.length > 0 || patientReceipts.length > 0 || patientAdmissions.length > 0 || patientVisits.length > 0 || opdItems.length > 0) {
      return true;
    }
  }
  const [provisions, sales, ledgerActivity] = await Promise.all([
    executor.select({
      id: provisionBills.id,
      patientId: provisionBills.patientId,
      customerCode: provisionBills.customerCode,
      customerName: provisionBills.customerName
    }).from(provisionBills).where(eq5(provisionBills.ownerId, ownerId)),
    executor.select({
      id: salesBills.id,
      provisionBillId: salesBills.provisionBillId,
      customerName: salesBills.customerName
    }).from(salesBills).where(eq5(salesBills.ownerId, ownerId)),
    ledgerIds.length > 0 ? executor.select({ id: journalLines.id }).from(journalLines).where(
      and3(eq5(journalLines.ownerId, ownerId), inArray(journalLines.ledgerId, ledgerIds))
    ) : Promise.resolve([])
  ]);
  const matchingProvisionIds = new Set(
    provisions.filter(
      (provision) => provision.patientId && patientIds.includes(provision.patientId) || provision.customerCode && patientCodes.has(provision.customerCode.trim().toLowerCase()) || normalizeCustomerIdentity(provision.customerName) === normalizedName
    ).map((provision) => provision.id)
  );
  return matchingProvisionIds.size > 0 || sales.some(
    (sale) => sale.provisionBillId && matchingProvisionIds.has(sale.provisionBillId) || normalizeCustomerIdentity(sale.customerName) === normalizedName
  ) || ledgerActivity.length > 0;
}

// server/ledger.ts
var ledger_exports = {};
__export(ledger_exports, {
  accountingOverview: () => accountingOverview,
  computeActualClosingStock: () => computeActualClosingStock,
  createLedger: () => createLedger,
  createLiability: () => createLiability,
  deleteAllVouchersInBooks: () => deleteAllVouchersInBooks,
  deleteCustomerLedger: () => deleteCustomerLedger,
  deleteNilBalanceLedger: () => deleteNilBalanceLedger,
  deleteVoucherById: () => deleteVoucherById,
  ensureChart: () => ensureChart,
  formatAdvanceLabel: () => formatAdvanceLabel,
  journal: () => journal,
  ledgerBalances: () => ledgerBalances,
  ledgerStatement: () => ledgerStatement,
  listLedgers: () => listLedgers,
  postEntry: () => postEntry,
  postExpense: () => postExpense,
  postInvoice: () => postInvoice,
  postPurchase: () => postPurchase,
  postPurchaseReturn: () => postPurchaseReturn,
  postReceipt: () => postReceipt,
  postSale: () => postSale,
  postSalesReturn: () => postSalesReturn,
  recordSalePayment: () => recordSalePayment,
  setLedgerBlocked: () => setLedgerBlocked,
  settleLiability: () => settleLiability,
  syncBooks: () => syncBooks,
  syncRegisteredPatientLedgers: () => syncRegisteredPatientLedgers,
  transferCashBank: () => transferCashBank,
  trialBalance: () => trialBalance,
  updateLedger: () => updateLedger
});
import crypto2 from "node:crypto";
import { and as and4, asc as asc2, desc as desc2, eq as eq6, inArray as inArray2, sql as sql3 } from "drizzle-orm";
var PURCHASE_LEDGER_CODE = "5100";
function extractPgError(err) {
  const rec = err && typeof err === "object" ? err : {};
  const cause = rec.cause && typeof rec.cause === "object" ? rec.cause : {};
  return {
    code: String(rec.code ?? cause.code ?? ""),
    constraint: String(rec.constraint ?? cause.constraint ?? ""),
    detail: String(rec.detail ?? cause.detail ?? "")
  };
}
function isUniqueViolation2(err) {
  const { code } = extractPgError(err);
  if (code === "23505") return true;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /duplicate key value violates unique constraint/i.test(msg);
}
async function withLedgerTx(exec, fn) {
  if (exec) return await fn(exec);
  const dbWithTx = db;
  if (typeof dbWithTx.transaction === "function") {
    return await dbWithTx.transaction(async (tx) => fn(tx));
  }
  return await fn(db);
}
async function acquireOwnerLock(runner, ownerId) {
  if (typeof runner.execute !== "function") return;
  const lockKey = crypto2.createHash("sha256").update(`ledger:${ownerId}`).digest().readBigInt64BE(0);
  await runner.execute(sql3`SELECT pg_advisory_xact_lock(${lockKey})`);
}
var num = (v) => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
var str = (n) => (round2(n) || 0).toFixed(2);
var normalizePartyName = (raw, fallback) => {
  const cleaned = String(raw ?? "").trim().replace(/\s+/g, " ");
  return cleaned || fallback;
};
var parseDatePartsUTC = (value) => {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      const y = Number(dateOnlyMatch[1]);
      const m = Number(dateOnlyMatch[2]);
      const d = Number(dateOnlyMatch[3]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return { y, m, d };
      }
      return null;
    }
    const isoPrefix = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[T\s]/);
    if (isoPrefix) {
      const y = Number(isoPrefix[1]);
      const m = Number(isoPrefix[2]);
      const d = Number(isoPrefix[3]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return { y, m, d };
      }
    }
  }
  const parsed = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return null;
  return {
    y: parsed.getFullYear(),
    m: parsed.getMonth() + 1,
    d: parsed.getDate()
  };
};
var toLocalDateISO = (value) => {
  const parts = parseDatePartsUTC(value);
  if (!parts) return null;
  return `${String(parts.y).padStart(4, "0")}-${String(parts.m).padStart(2, "0")}-${String(parts.d).padStart(2, "0")}`;
};
var dateISOToDisplayTimestamp = (dateIso) => {
  const clean = toLocalDateISO(dateIso) ?? todayISO();
  return `${clean}T00:00:00`;
};
var toSortTimestamp = (value) => {
  const parts = parseDatePartsUTC(value);
  if (!parts) return 0;
  return Date.UTC(parts.y, parts.m - 1, parts.d, 0, 0, 0, 0);
};
function formatAdvanceLabel(description) {
  return description.replace(/^Advance Receipt(?:\s+\S+)?\s+[—-]\s+/i, "Advance \u2014 ");
}
function extractRecNumber(raw) {
  if (!raw) return 0;
  const match = raw.match(/\bREC[-_]?0*(\d+)\b/i);
  if (!match) return 0;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
function extractJvNumber(raw) {
  if (!raw) return 0;
  const match = raw.match(/\bJV[-_]?0*(\d+)\b/i);
  if (!match) return 0;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
async function allocateNextJournalEntryNo(ownerId, runner) {
  const rows = await runner.select({ entryNo: journalEntries.entryNo }).from(journalEntries).where(eq6(journalEntries.ownerId, ownerId));
  let maxNum = 0;
  for (const r of rows) {
    const n = extractJvNumber(r.entryNo);
    if (n > maxNum) maxNum = n;
  }
  return `JV-${String(maxNum + 1).padStart(4, "0")}`;
}
async function allocateNextSalesReceiptNo(ownerId, reservedNumbers, exec) {
  const runner = exec ?? db;
  const [receiptRows, saleReceiptEntries] = await Promise.all([
    runner.select({ receiptNo: receipts.receiptNo }).from(receipts).where(eq6(receipts.ownerId, ownerId)),
    runner.select({ description: journalEntries.description }).from(journalEntries).where(
      and4(eq6(journalEntries.ownerId, ownerId), eq6(journalEntries.sourceType, "sale_receipt"))
    )
  ]);
  let maxNum = 0;
  for (const r of receiptRows) {
    const n = extractRecNumber(r.receiptNo);
    if (n > maxNum) maxNum = n;
  }
  for (const je of saleReceiptEntries) {
    const n = extractRecNumber(je.description);
    if (n > maxNum) maxNum = n;
  }
  if (reservedNumbers) {
    for (const n of reservedNumbers) {
      if (n > maxNum) maxNum = n;
    }
  }
  const nextNum = maxNum + 1;
  reservedNumbers?.add(nextNum);
  return `REC-${String(nextNum).padStart(4, "0")}`;
}
async function ensurePurchaseLedger(runner, ownerId, existingLedgers) {
  const pool = existingLedgers ?? await runner.select().from(ledgers).where(eq6(ledgers.ownerId, ownerId));
  const matched = pool.find((l) => l.code === PURCHASE_LEDGER_CODE) ?? pool.find((l) => l.group === "purchase" || /^purchases?$/i.test(l.name.trim()));
  if (matched) return matched;
  const used = new Set(pool.map((l) => l.code));
  let code = PURCHASE_LEDGER_CODE;
  if (used.has(code)) {
    let n = 5101;
    while (used.has(String(n))) n += 1;
    code = String(n);
  }
  const [created] = await runner.insert(ledgers).values({
    ownerId,
    code,
    name: "Purchases",
    type: "expense",
    group: "purchase",
    isCashBank: false,
    isSystem: true,
    notes: "Trading and stock purchase ledger"
  }).onConflictDoNothing().returning();
  const resolved = created ?? (await runner.select().from(ledgers).where(and4(eq6(ledgers.ownerId, ownerId), eq6(ledgers.code, code))).limit(1))[0];
  if (resolved && existingLedgers && !existingLedgers.some((item) => item.id === resolved.id)) {
    existingLedgers.push(resolved);
  }
  return resolved;
}
async function computeActualClosingStock(ownerId, opts, tx) {
  const runner = tx ?? db;
  const [
    itemRows,
    pBills,
    pItems,
    sBills,
    sItems,
    openProvisions,
    provItems,
    returnRows,
    returnItems,
    purchaseReturnRows,
    purchaseReturnLineRows
  ] = await Promise.all([
    runner.select().from(tradeItems).where(eq6(tradeItems.ownerId, ownerId)),
    runner.select().from(purchaseBills).where(eq6(purchaseBills.ownerId, ownerId)),
    runner.select().from(purchaseItems).where(eq6(purchaseItems.ownerId, ownerId)),
    runner.select().from(salesBills).where(eq6(salesBills.ownerId, ownerId)),
    runner.select().from(salesItems).where(eq6(salesItems.ownerId, ownerId)),
    runner.select().from(provisionBills).where(and4(eq6(provisionBills.ownerId, ownerId), eq6(provisionBills.status, "open"))),
    runner.select().from(provisionBillItems).where(eq6(provisionBillItems.ownerId, ownerId)),
    runner.select().from(salesReturns).where(eq6(salesReturns.ownerId, ownerId)),
    runner.select().from(salesReturnItems).where(eq6(salesReturnItems.ownerId, ownerId)),
    runner.select().from(purchaseReturns).where(eq6(purchaseReturns.ownerId, ownerId)),
    runner.select().from(purchaseReturnItems).where(eq6(purchaseReturnItems.ownerId, ownerId))
  ]);
  const cleanStart = opts?.startDate ? toLocalDateISO(opts.startDate) : null;
  const cleanAsOf = opts?.asOfDate ? toLocalDateISO(opts.asOfDate) : null;
  const inDateWindow = (isoDate2) => {
    if (!isoDate2) return true;
    if (cleanStart && isoDate2 < cleanStart) return false;
    if (cleanAsOf && isoDate2 > cleanAsOf) return false;
    return true;
  };
  const validPurchaseIds = new Set(
    pBills.filter((b) => inDateWindow(toLocalDateISO(b.purchasedAt))).map((b) => b.id)
  );
  const validSaleIds = new Set(
    sBills.filter((b) => inDateWindow(toLocalDateISO(b.soldAt))).map((b) => b.id)
  );
  const purchasedMap = /* @__PURE__ */ new Map();
  for (const pi of pItems) {
    if (!pi.itemId || !validPurchaseIds.has(pi.purchaseId)) continue;
    const qty = Math.max(0, num(pi.quantity));
    const unitCost = Math.max(0, num(pi.unitCost));
    const rawLineTotal = num(pi.lineTotal);
    const lineCost = round2(rawLineTotal > 0 ? rawLineTotal : qty * unitCost);
    const cur = purchasedMap.get(pi.itemId) ?? { qty: 0, cost: 0 };
    cur.qty = round2(cur.qty + qty);
    cur.cost = round2(cur.cost + lineCost);
    purchasedMap.set(pi.itemId, cur);
  }
  const validPurchaseReturnIds = new Set(
    purchaseReturnRows.filter((returned) => inDateWindow(toLocalDateISO(returned.returnedAt))).map((returned) => returned.id)
  );
  for (const returned of purchaseReturnLineRows) {
    if (!returned.itemId || !validPurchaseReturnIds.has(returned.returnId)) continue;
    const qty = Math.max(0, num(returned.quantity));
    const cost = round2(qty * Math.max(0, num(returned.unitCost)));
    const current = purchasedMap.get(returned.itemId) ?? { qty: 0, cost: 0 };
    current.qty = Math.max(0, round2(current.qty - qty));
    current.cost = Math.max(0, round2(current.cost - cost));
    purchasedMap.set(returned.itemId, current);
  }
  const soldMap = /* @__PURE__ */ new Map();
  for (const si of sItems) {
    if (!si.itemId || !validSaleIds.has(si.salesId)) continue;
    const qty = Math.max(0, num(si.quantity));
    soldMap.set(si.itemId, round2((soldMap.get(si.itemId) ?? 0) + qty));
  }
  const validReturnIds = new Set(
    returnRows.filter((r) => inDateWindow(toLocalDateISO(r.returnedAt))).map((r) => r.id)
  );
  for (const returned of returnItems) {
    if (!returned.itemId || !validReturnIds.has(returned.returnId)) continue;
    const qty = Math.max(0, num(returned.quantity));
    soldMap.set(
      returned.itemId,
      Math.max(0, round2((soldMap.get(returned.itemId) ?? 0) - qty))
    );
  }
  for (const prov of openProvisions) {
    const provDate = toLocalDateISO(prov.provisionedAt);
    if (!inDateWindow(provDate)) continue;
    const lines = provItems.filter((line) => line.provisionBillId === prov.id);
    for (const line of lines) {
      const itemId = String(line.itemId ?? line.id ?? "");
      if (!itemId) continue;
      const qty = Math.max(0, num(line.quantity));
      if (qty > 0) {
        soldMap.set(itemId, round2((soldMap.get(itemId) ?? 0) + qty));
      }
    }
  }
  const movementInputs = itemRows.map((it) => {
    const rec = it;
    const rawOpening = Number(rec.openingStock ?? rec.opening_stock ?? 0);
    const openingQty = Number.isFinite(rawOpening) && rawOpening > 0 ? rawOpening : 0;
    const baseBuyRate = Math.max(0, num(it.purchasePrice));
    const p = purchasedMap.get(it.id) ?? { qty: 0, cost: 0 };
    const soldQty = soldMap.get(it.id) ?? 0;
    return {
      itemId: it.id,
      name: it.name,
      unit: it.unit,
      openingQty,
      openingUnitCost: baseBuyRate,
      fallbackUnitCost: baseBuyRate,
      purchasedQty: p.qty,
      purchasedCost: p.cost,
      soldQty
    };
  });
  return calculateActualClosingStock(movementInputs);
}
async function deleteVoucherById(ownerId, entryId, tx) {
  const cleanId = entryId.trim();
  if (!cleanId) {
    throw new Error("Voucher ID is required.");
  }
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const [entry] = await d.select({
      id: journalEntries.id,
      sourceType: journalEntries.sourceType,
      sourceId: journalEntries.sourceId
    }).from(journalEntries).where(and4(eq6(journalEntries.id, cleanId), eq6(journalEntries.ownerId, ownerId))).limit(1);
    if (!entry) {
      throw new Error("Voucher not found.");
    }
    const entryLineRows = await d.select({
      debit: journalLines.debit,
      credit: journalLines.credit
    }).from(journalLines).where(and4(eq6(journalLines.entryId, cleanId), eq6(journalLines.ownerId, ownerId)));
    const voucherAmount = round2(
      Math.max(
        entryLineRows.reduce((s, l) => s + num(l.debit), 0),
        entryLineRows.reduce((s, l) => s + num(l.credit), 0)
      )
    );
    if (entry.sourceType === "expense" && entry.sourceId) {
      await d.delete(expenses).where(and4(eq6(expenses.id, entry.sourceId), eq6(expenses.ownerId, ownerId)));
    } else if (entry.sourceType === "receipt" && entry.sourceId) {
      await d.delete(receipts).where(and4(eq6(receipts.id, entry.sourceId), eq6(receipts.ownerId, ownerId)));
    } else if (entry.sourceType === "invoice" && entry.sourceId) {
      await d.delete(bills).where(and4(eq6(bills.id, entry.sourceId), eq6(bills.ownerId, ownerId)));
    } else if (entry.sourceType === "purchase" && entry.sourceId) {
      const [existingReturn] = await d.select({ id: purchaseReturns.id }).from(purchaseReturns).where(
        and4(
          eq6(purchaseReturns.purchaseId, entry.sourceId),
          eq6(purchaseReturns.ownerId, ownerId)
        )
      ).limit(1);
      if (existingReturn) {
        throw new Error("This purchase bill has returns recorded and can no longer be deleted.");
      }
      const pLines = await d.select({ itemId: purchaseItems.itemId, quantity: purchaseItems.quantity }).from(purchaseItems).where(
        and4(eq6(purchaseItems.purchaseId, entry.sourceId), eq6(purchaseItems.ownerId, ownerId))
      );
      const qtyByItem = /* @__PURE__ */ new Map();
      for (const l of pLines) {
        if (!l.itemId) continue;
        const q = round2(Math.max(0, num(l.quantity)));
        if (q > 0) qtyByItem.set(l.itemId, round2((qtyByItem.get(l.itemId) ?? 0) + q));
      }
      const itemIds = [...qtyByItem.keys()];
      const catalog = itemIds.length > 0 ? await d.select({ id: tradeItems.id, stockQty: tradeItems.stockQty }).from(tradeItems).where(and4(eq6(tradeItems.ownerId, ownerId), inArray2(tradeItems.id, itemIds))) : [];
      const stockById = new Map(catalog.map((c) => [c.id, num(c.stockQty)]));
      await d.delete(purchaseItems).where(
        and4(eq6(purchaseItems.purchaseId, entry.sourceId), eq6(purchaseItems.ownerId, ownerId))
      );
      await d.delete(purchaseBills).where(and4(eq6(purchaseBills.id, entry.sourceId), eq6(purchaseBills.ownerId, ownerId)));
      for (const [itemId, q] of qtyByItem.entries()) {
        const cur = stockById.get(itemId);
        if (cur !== void 0) {
          await d.update(tradeItems).set({ stockQty: round2(Math.max(0, cur - q)), updatedAt: /* @__PURE__ */ new Date() }).where(and4(eq6(tradeItems.id, itemId), eq6(tradeItems.ownerId, ownerId)));
        }
      }
    } else if (entry.sourceType === "sale" && entry.sourceId) {
      const [sale] = await d.select({ id: salesBills.id, provisionBillId: salesBills.provisionBillId }).from(salesBills).where(and4(eq6(salesBills.id, entry.sourceId), eq6(salesBills.ownerId, ownerId))).limit(1);
      const sLines = sale ? await d.select({ itemId: salesItems.itemId, quantity: salesItems.quantity }).from(salesItems).where(and4(eq6(salesItems.salesId, sale.id), eq6(salesItems.ownerId, ownerId))) : [];
      const restoreByItem = /* @__PURE__ */ new Map();
      for (const l of sLines) {
        if (!l.itemId) continue;
        const q = round2(Math.max(0, num(l.quantity)));
        if (q > 0) restoreByItem.set(l.itemId, round2((restoreByItem.get(l.itemId) ?? 0) + q));
      }
      const itemIds = [...restoreByItem.keys()];
      const catalog = itemIds.length > 0 ? await d.select({ id: tradeItems.id, stockQty: tradeItems.stockQty }).from(tradeItems).where(and4(eq6(tradeItems.ownerId, ownerId), inArray2(tradeItems.id, itemIds))) : [];
      const stockById = new Map(catalog.map((c) => [c.id, num(c.stockQty)]));
      if (sale) {
        await d.delete(salesItems).where(and4(eq6(salesItems.salesId, sale.id), eq6(salesItems.ownerId, ownerId)));
        await d.delete(salesBills).where(and4(eq6(salesBills.id, sale.id), eq6(salesBills.ownerId, ownerId)));
        if (sale.provisionBillId) {
          await d.update(provisionBills).set({
            status: "open",
            issuedSalesBillId: null,
            issuedAt: null,
            updatedAt: /* @__PURE__ */ new Date()
          }).where(
            and4(
              eq6(provisionBills.id, sale.provisionBillId),
              eq6(provisionBills.ownerId, ownerId)
            )
          );
        }
        for (const [itemId, q] of restoreByItem.entries()) {
          const cur = stockById.get(itemId);
          if (cur !== void 0) {
            await d.update(tradeItems).set({ stockQty: round2(cur + q), updatedAt: /* @__PURE__ */ new Date() }).where(and4(eq6(tradeItems.id, itemId), eq6(tradeItems.ownerId, ownerId)));
          }
        }
      }
    } else if (entry.sourceType === "sales_return" && entry.sourceId) {
      const [salesReturn] = await d.select({ id: salesReturns.id }).from(salesReturns).where(
        and4(
          eq6(salesReturns.id, entry.sourceId),
          eq6(salesReturns.ownerId, ownerId)
        )
      ).limit(1);
      if (salesReturn) {
        const returnLines = await d.select({ itemId: salesReturnItems.itemId, quantity: salesReturnItems.quantity }).from(salesReturnItems).where(
          and4(
            eq6(salesReturnItems.returnId, salesReturn.id),
            eq6(salesReturnItems.ownerId, ownerId)
          )
        );
        const qtyByItem = /* @__PURE__ */ new Map();
        for (const line of returnLines) {
          if (!line.itemId) continue;
          const quantity = Math.max(0, num(line.quantity));
          if (quantity > 0) {
            qtyByItem.set(
              line.itemId,
              round2((qtyByItem.get(line.itemId) ?? 0) + quantity)
            );
          }
        }
        const itemIds = [...qtyByItem.keys()];
        const catalog = itemIds.length > 0 ? await d.select({ id: tradeItems.id, stockQty: tradeItems.stockQty }).from(tradeItems).where(and4(eq6(tradeItems.ownerId, ownerId), inArray2(tradeItems.id, itemIds))) : [];
        const stockById = new Map(catalog.map((item) => [item.id, num(item.stockQty)]));
        for (const [itemId, quantity] of qtyByItem.entries()) {
          const current = stockById.get(itemId);
          if (current !== void 0) {
            await d.update(tradeItems).set({ stockQty: round2(Math.max(0, current - quantity)), updatedAt: /* @__PURE__ */ new Date() }).where(and4(eq6(tradeItems.id, itemId), eq6(tradeItems.ownerId, ownerId)));
          }
        }
        await d.delete(salesReturnItems).where(
          and4(
            eq6(salesReturnItems.returnId, salesReturn.id),
            eq6(salesReturnItems.ownerId, ownerId)
          )
        );
        await d.delete(salesReturns).where(and4(eq6(salesReturns.id, salesReturn.id), eq6(salesReturns.ownerId, ownerId)));
      }
    } else if (entry.sourceType === "purchase_return" && entry.sourceId) {
      const [purchaseReturn] = await d.select({ id: purchaseReturns.id }).from(purchaseReturns).where(
        and4(
          eq6(purchaseReturns.id, entry.sourceId),
          eq6(purchaseReturns.ownerId, ownerId)
        )
      ).limit(1);
      if (purchaseReturn) {
        const returnLines = await d.select({ itemId: purchaseReturnItems.itemId, quantity: purchaseReturnItems.quantity }).from(purchaseReturnItems).where(
          and4(
            eq6(purchaseReturnItems.returnId, purchaseReturn.id),
            eq6(purchaseReturnItems.ownerId, ownerId)
          )
        );
        const qtyByItem = /* @__PURE__ */ new Map();
        for (const line of returnLines) {
          if (!line.itemId) continue;
          const quantity = Math.max(0, num(line.quantity));
          if (quantity > 0) {
            qtyByItem.set(
              line.itemId,
              round2((qtyByItem.get(line.itemId) ?? 0) + quantity)
            );
          }
        }
        const itemIds = [...qtyByItem.keys()];
        const catalog = itemIds.length > 0 ? await d.select({ id: tradeItems.id, stockQty: tradeItems.stockQty }).from(tradeItems).where(and4(eq6(tradeItems.ownerId, ownerId), inArray2(tradeItems.id, itemIds))) : [];
        const stockById = new Map(catalog.map((item) => [item.id, num(item.stockQty)]));
        for (const [itemId, quantity] of qtyByItem.entries()) {
          const current = stockById.get(itemId);
          if (current !== void 0) {
            await d.update(tradeItems).set({ stockQty: round2(current + quantity), updatedAt: /* @__PURE__ */ new Date() }).where(and4(eq6(tradeItems.id, itemId), eq6(tradeItems.ownerId, ownerId)));
          }
        }
        await d.delete(purchaseReturnItems).where(
          and4(
            eq6(purchaseReturnItems.returnId, purchaseReturn.id),
            eq6(purchaseReturnItems.ownerId, ownerId)
          )
        );
        await d.delete(purchaseReturns).where(and4(eq6(purchaseReturns.id, purchaseReturn.id), eq6(purchaseReturns.ownerId, ownerId)));
      }
    } else if (entry.sourceType === "sale_receipt" && entry.sourceId) {
      const saleId = entry.sourceId.split(":")[0]?.trim();
      if (saleId && voucherAmount > 0) {
        const [sale] = await d.select({ id: salesBills.id, total: salesBills.total, paidAmount: salesBills.paidAmount }).from(salesBills).where(and4(eq6(salesBills.id, saleId), eq6(salesBills.ownerId, ownerId))).limit(1);
        if (sale) {
          const currentPaid = round2(Math.max(0, num(sale.paidAmount)));
          const nextPaid = round2(Math.max(0, currentPaid - voucherAmount));
          await d.update(salesBills).set({ paidAmount: str(nextPaid) }).where(and4(eq6(salesBills.id, sale.id), eq6(salesBills.ownerId, ownerId)));
        }
      }
    }
    await d.delete(journalLines).where(and4(eq6(journalLines.entryId, cleanId), eq6(journalLines.ownerId, ownerId)));
    await d.delete(journalEntries).where(and4(eq6(journalEntries.id, cleanId), eq6(journalEntries.ownerId, ownerId)));
    return { deletedId: cleanId };
  });
}
async function deleteAllVouchersInBooks(ownerId, tx) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const existing = await d.select({ id: journalEntries.id }).from(journalEntries).where(eq6(journalEntries.ownerId, ownerId));
    const deletedCount = existing.length;
    if (deletedCount === 0) {
      return { deletedCount: 0 };
    }
    await d.delete(journalLines).where(eq6(journalLines.ownerId, ownerId));
    await d.delete(journalEntries).where(eq6(journalEntries.ownerId, ownerId));
    return { deletedCount };
  });
}
async function ensureChart(ownerId, tx) {
  const runner = tx ?? db;
  await runner.insert(ledgers).values(DEFAULT_CHART.map((a) => ({ ownerId, ...a }))).onConflictDoNothing();
  await ensurePurchaseLedger(runner, ownerId);
}
async function listLedgers(ownerId, tx) {
  await syncRegisteredPatientLedgers(ownerId, tx);
  const runner = tx ?? db;
  const rows = await runner.select().from(ledgers).where(eq6(ledgers.ownerId, ownerId)).orderBy(asc2(ledgers.code));
  return rows.map((l) => ({
    id: l.id,
    code: l.code,
    name: l.name,
    type: l.type,
    group: l.group,
    subgroup: l.subgroup,
    isCashBank: isCashBankLedger(l),
    isSystem: l.isSystem,
    isBlocked: l.isBlocked
  }));
}
async function updateLedger(ownerId, ledgerId, input, tx) {
  const cleanId = ledgerId.trim();
  if (!cleanId) throw new Error("Ledger ID is required.");
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const [existing] = await d.select({
      id: ledgers.id,
      name: ledgers.name,
      type: ledgers.type,
      group: ledgers.group,
      notes: ledgers.notes,
      isCashBank: ledgers.isCashBank,
      isSystem: ledgers.isSystem
    }).from(ledgers).where(and4(eq6(ledgers.id, cleanId), eq6(ledgers.ownerId, ownerId))).limit(1);
    if (!existing) throw new Error("Ledger not found.");
    if (input.type.trim().toLowerCase() !== existing.type) {
      if (existing.isSystem || existing.isCashBank || existing.group === "customer" || existing.group === "supplier") {
        throw new Error("The account type of system, cash/bank, patient, or supplier ledgers cannot be changed.");
      }
      const [activity] = await d.select({ id: journalLines.id }).from(journalLines).where(and4(eq6(journalLines.ownerId, ownerId), eq6(journalLines.ledgerId, cleanId))).limit(1);
      if (activity) {
        throw new Error("The account type cannot be changed after this ledger has accounting history.");
      }
    }
    const partyName = existing.name.replace(/^(customer|supplier)\s*-\s*/i, "").trim();
    const partyNotes = existing.notes ?? (existing.group === "customer" ? `Customer/patient ledger for ${partyName}` : existing.group === "supplier" ? `Supplier payable ledger for ${partyName}` : null);
    const resolvedSubgroup = input.subgroup?.trim() || null;
    const [ledger] = await d.update(ledgers).set({
      name: input.name.trim(),
      type: input.type.trim().toLowerCase(),
      subgroup: resolvedSubgroup,
      isCashBank: isCashBankLedger({
        type: existing.type,
        subgroup: resolvedSubgroup,
        isCashBank: existing.isCashBank
      }),
      ...partyNotes ? { notes: partyNotes } : {}
    }).where(and4(eq6(ledgers.id, cleanId), eq6(ledgers.ownerId, ownerId))).returning({
      id: ledgers.id,
      name: ledgers.name,
      type: ledgers.type,
      subgroup: ledgers.subgroup
    });
    return ledger;
  });
}
async function setLedgerBlocked(ownerId, ledgerId, isBlocked, tx) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const [ledger] = await d.update(ledgers).set({ isBlocked }).where(and4(eq6(ledgers.id, ledgerId), eq6(ledgers.ownerId, ownerId))).returning({ id: ledgers.id, isBlocked: ledgers.isBlocked });
    if (!ledger) {
      throw new Error("Ledger not found.");
    }
    return ledger;
  });
}
async function deleteCustomerLedger(ownerId, ledgerId, tx) {
  const cleanId = ledgerId.trim();
  if (!cleanId) {
    throw new Error("Customer ledger ID is required.");
  }
  const deleted = await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const [ledger] = await d.select({
      id: ledgers.id,
      name: ledgers.name,
      type: ledgers.type,
      group: ledgers.group,
      isSystem: ledgers.isSystem
    }).from(ledgers).where(and4(eq6(ledgers.id, cleanId), eq6(ledgers.ownerId, ownerId))).limit(1);
    if (!ledger) return null;
    if (ledger.isSystem || ledger.type !== "asset" || ledger.group !== "customer" && !/^customer\s*-/i.test(ledger.name)) {
      throw new Error("Only registered customer ledgers can be deleted.");
    }
    const identity = normalizeCustomerIdentity(ledger.name);
    const matchingLedgers = await d.select({
      id: ledgers.id,
      name: ledgers.name,
      group: ledgers.group,
      isSystem: ledgers.isSystem
    }).from(ledgers).where(eq6(ledgers.ownerId, ownerId));
    const ledgerIds = matchingLedgers.filter(
      (candidate) => !candidate.isSystem && (candidate.group?.trim().toLowerCase() === "customer" || /^customer\s*-/i.test(candidate.name)) && normalizeCustomerIdentity(candidate.name) === identity
    ).map((candidate) => candidate.id);
    const matchingPatients = await findPatientsByCustomerName(d, ownerId, ledger.name);
    if (await customerHasHistory(d, ownerId, ledger.name, matchingPatients, ledgerIds)) {
      throw new Error(
        `Cannot delete "${ledger.name}" because linked clinical or financial history exists. The customer and ledger were kept to preserve those records.`
      );
    }
    if (matchingPatients.length > 0) {
      await d.delete(patients).where(
        and4(
          eq6(patients.ownerId, ownerId),
          inArray2(
            patients.id,
            matchingPatients.map((patient) => patient.id)
          )
        )
      );
    }
    const [deleted2] = await d.delete(ledgers).where(and4(eq6(ledgers.ownerId, ownerId), inArray2(ledgers.id, ledgerIds))).returning({ id: ledgers.id, name: ledgers.name });
    return deleted2 ? { id: ledger.id, name: ledger.name } : null;
  });
  if (deleted && !tx) invalidateReadCache(ownerId);
  return deleted;
}
async function deleteNilBalanceLedger(ownerId, ledgerId, tx) {
  const cleanId = ledgerId.trim();
  if (!cleanId) throw new Error("Ledger ID is required.");
  const deleted = await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const [ledger] = await d.select({
      id: ledgers.id,
      name: ledgers.name,
      type: ledgers.type,
      group: ledgers.group,
      isSystem: ledgers.isSystem,
      debit: sql3`coalesce(sum(${journalLines.debit}), 0)`,
      credit: sql3`coalesce(sum(${journalLines.credit}), 0)`,
      activityCount: sql3`count(${journalLines.id})`
    }).from(ledgers).leftJoin(journalLines, eq6(journalLines.ledgerId, ledgers.id)).where(and4(eq6(ledgers.id, cleanId), eq6(ledgers.ownerId, ownerId))).groupBy(ledgers.id).limit(1);
    if (!ledger) return null;
    if (ledger.group?.trim().toLowerCase() === "customer" || /^customer\s*-/i.test(ledger.name)) {
      return await deleteCustomerLedger(ownerId, cleanId, d);
    }
    if (ledger.isSystem) throw new Error("System ledgers cannot be deleted.");
    const balance = round2(
      signedBalance(ledger.type, num(ledger.debit), num(ledger.credit))
    );
    if (Math.abs(balance) >= 5e-3) {
      throw new Error("Only ledgers with a nil balance can be deleted.");
    }
    if (Number(ledger.activityCount) > 0) {
      throw new Error(
        "This ledger has posted accounting history. Block it instead to preserve voucher and report history."
      );
    }
    const [deleted2] = await d.delete(ledgers).where(and4(eq6(ledgers.id, cleanId), eq6(ledgers.ownerId, ownerId))).returning({ id: ledgers.id, name: ledgers.name });
    return deleted2 ?? null;
  });
  if (deleted && !tx) invalidateReadCache(ownerId);
  return deleted;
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
function cacheLedgerRecord(cache, rec) {
  if (!cache) return;
  const clean = rec.name.trim().replace(/\s+/g, " ").toLowerCase();
  cache.set(clean, rec);
  cache.set(clean.replace(/^customer\s*-\s*/i, ""), rec);
  cache.set(clean.replace(/^supplier\s*-\s*/i, ""), rec);
}
async function resolvePartyLedgerInternal(d, ownerId, partyName, ctx) {
  const cleanName = normalizePartyName(partyName, "Customer");
  const prefixedName = `Customer - ${cleanName}`;
  const prefixedTarget = prefixedName.toLowerCase();
  const plainTarget = cleanName.toLowerCase();
  if (ctx?.cache?.has(prefixedTarget)) {
    return ctx.cache.get(prefixedTarget);
  }
  if (ctx?.cache?.has(plainTarget)) {
    return ctx.cache.get(plainTarget);
  }
  const ledgerPool = ctx?.allLedgers ?? await d.select().from(ledgers).where(eq6(ledgers.ownerId, ownerId));
  const matched = ledgerPool.find((l) => l.name.trim().replace(/\s+/g, " ").toLowerCase() === prefixedTarget) ?? ledgerPool.find(
    (l) => l.group?.trim().toLowerCase() === "customer" && l.name.trim().replace(/\s+/g, " ").toLowerCase() === plainTarget
  ) ?? ledgerPool.find((l) => l.notes === `Customer/patient ledger for ${cleanName}`);
  if (matched) {
    cacheLedgerRecord(ctx?.cache, matched);
    return matched;
  }
  const used = ctx?.usedCodes ?? new Set(ledgerPool.map((r) => r.code));
  let n = 1001;
  while (used.has(String(n))) n += 1;
  const code = String(n);
  used.add(code);
  const [created] = await d.insert(ledgers).values({
    ownerId,
    code,
    name: prefixedName,
    type: "asset",
    group: "customer",
    subgroup: "Patients",
    isCashBank: false,
    isSystem: false,
    notes: `Customer/patient ledger for ${cleanName}`
  }).onConflictDoNothing().returning();
  const resolved = created ?? (await d.select().from(ledgers).where(and4(eq6(ledgers.ownerId, ownerId), eq6(ledgers.code, code))).limit(1))[0] ?? (await d.select().from(ledgers).where(and4(eq6(ledgers.ownerId, ownerId), eq6(ledgers.name, prefixedName))).limit(1))[0] ?? ledgerPool[0];
  if (resolved) {
    if (ctx?.allLedgers && !ctx.allLedgers.some((item) => item.id === resolved.id)) {
      ctx.allLedgers.push(resolved);
    }
    cacheLedgerRecord(ctx?.cache, resolved);
  }
  return resolved;
}
async function resolveSupplierLedgerInternal(d, ownerId, supplierName, ctx) {
  const cleanName = normalizePartyName(supplierName, "Supplier");
  const prefixedName = `Supplier - ${cleanName}`;
  const prefixedTarget = prefixedName.toLowerCase();
  const plainTarget = cleanName.toLowerCase();
  if (ctx?.cache?.has(prefixedTarget)) {
    return ctx.cache.get(prefixedTarget);
  }
  if (ctx?.cache?.has(plainTarget)) {
    return ctx.cache.get(plainTarget);
  }
  const ledgerPool = ctx?.allLedgers ?? await d.select().from(ledgers).where(eq6(ledgers.ownerId, ownerId));
  const matched = ledgerPool.find((l) => l.name.trim().replace(/\s+/g, " ").toLowerCase() === prefixedTarget) ?? ledgerPool.find(
    (l) => l.type === "liability" && l.name.trim().replace(/\s+/g, " ").toLowerCase() === plainTarget
  ) ?? ledgerPool.find((l) => l.notes === `Supplier payable ledger for ${cleanName}`);
  if (matched) {
    cacheLedgerRecord(ctx?.cache, matched);
    return matched;
  }
  const used = ctx?.usedCodes ?? new Set(ledgerPool.map((r) => r.code));
  let n = 2001;
  while (used.has(String(n))) n += 1;
  const code = String(n);
  used.add(code);
  const [created] = await d.insert(ledgers).values({
    ownerId,
    code,
    name: prefixedName,
    type: "liability",
    group: "supplier",
    subgroup: "Suppliers",
    isCashBank: false,
    isSystem: false,
    notes: `Supplier payable ledger for ${cleanName}`
  }).onConflictDoNothing().returning();
  const resolved = created ?? (await d.select().from(ledgers).where(and4(eq6(ledgers.ownerId, ownerId), eq6(ledgers.code, code))).limit(1))[0] ?? (await d.select().from(ledgers).where(and4(eq6(ledgers.ownerId, ownerId), eq6(ledgers.name, prefixedName))).limit(1))[0] ?? ledgerPool[0];
  if (resolved) {
    if (ctx?.allLedgers && !ctx.allLedgers.some((item) => item.id === resolved.id)) {
      ctx.allLedgers.push(resolved);
    }
    cacheLedgerRecord(ctx?.cache, resolved);
  }
  return resolved;
}
async function ensurePartyLedger(ownerId, partyName, tx) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);
    return await resolvePartyLedgerInternal(d, ownerId, partyName);
  });
}
async function syncRegisteredPatientLedgers(ownerId, tx) {
  await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);
    const [patientRows, allLedgers] = await Promise.all([
      d.select({ fullName: patients.fullName }).from(patients).where(eq6(patients.ownerId, ownerId)),
      d.select().from(ledgers).where(eq6(ledgers.ownerId, ownerId))
    ]);
    const knownCustomerNames = new Set(
      allLedgers.filter(
        (ledger) => ledger.group?.trim().toLowerCase() === "customer" || /^customer\s*-/i.test(ledger.name) || /^customer\/patient ledger for\s+/i.test(ledger.notes ?? "")
      ).map((ledger) => {
        const noteName = ledger.notes?.match(/^customer\/patient ledger for\s+(.+)$/i)?.[1];
        return normalizeCustomerIdentity(noteName ?? ledger.name);
      }).filter(Boolean)
    );
    const context = {
      allLedgers,
      usedCodes: new Set(allLedgers.map((ledger) => ledger.code)),
      cache: /* @__PURE__ */ new Map()
    };
    for (const patient of patientRows) {
      const identity = normalizeCustomerIdentity(patient.fullName);
      if (!identity || knownCustomerNames.has(identity)) continue;
      await resolvePartyLedgerInternal(d, ownerId, patient.fullName, context);
      knownCustomerNames.add(identity);
    }
  });
}
async function ensureSupplierLedger(ownerId, supplierName, tx) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);
    return await resolveSupplierLedgerInternal(d, ownerId, supplierName);
  });
}
async function createLedger(ownerId, input, tx) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);
    const normalizedType = input.type.trim().toLowerCase();
    const { start, defaultGroup } = defaultCodeRangeForType(normalizedType);
    const existingCodes = await d.select({ code: ledgers.code }).from(ledgers).where(eq6(ledgers.ownerId, ownerId));
    const used = new Set(existingCodes.map((r) => r.code));
    let code = input.code?.trim() || "";
    if (!code || used.has(code)) {
      let n = start;
      while (used.has(String(n))) n += 1;
      code = String(n);
    }
    const resolvedSubgroup = input.subgroup?.trim() || null;
    const isCashBank = isCashBankLedger({
      type: normalizedType,
      subgroup: resolvedSubgroup,
      isCashBank: input.isCashBank ?? (normalizedType === "asset" && /cash|bank/i.test(input.name))
    });
    const resolvedGroup = input.group?.trim() || (isCashBankLedger({ type: normalizedType, subgroup: resolvedSubgroup }) ? "bank" : isCashBank ? "cash_bank" : defaultGroup);
    const [row] = await d.insert(ledgers).values({
      ownerId,
      code,
      name: input.name.trim(),
      type: normalizedType,
      group: resolvedGroup,
      subgroup: resolvedSubgroup,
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
      await postEntry(
        ownerId,
        {
          entryDate,
          description: `Opening balance \u2014 ${row.name} (${code})`,
          sourceType: "opening",
          sourceId: row.id,
          lines
        },
        d
      );
    }
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      type: row.type,
      group: row.group,
      subgroup: row.subgroup,
      isCashBank: row.isCashBank,
      isSystem: row.isSystem,
      isBlocked: row.isBlocked
    };
  });
}
async function postEntry(ownerId, input, tx) {
  const lines = input.lines.map((l) => ({ ...l, debit: round2(l.debit ?? 0), credit: round2(l.credit ?? 0) })).filter((l) => l.debit > 0 || l.credit > 0);
  if (lines.length === 0) return null;
  const totalDebit = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(totalDebit - totalCredit) > 5e-3) {
    throw new Error(
      `Unbalanced journal entry: debits ${totalDebit} vs credits ${totalCredit}.`
    );
  }
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);
    const existing = await d.select({ id: journalEntries.id }).from(journalEntries).where(
      and4(
        eq6(journalEntries.ownerId, ownerId),
        eq6(journalEntries.sourceType, input.sourceType),
        eq6(journalEntries.sourceId, input.sourceId)
      )
    ).limit(1);
    if (existing.length > 0) return existing[0].id;
    const codes = [...new Set(lines.map((l) => l.code))];
    const ledgerRows = await d.select({ id: ledgers.id, code: ledgers.code }).from(ledgers).where(and4(eq6(ledgers.ownerId, ownerId), inArray2(ledgers.code, codes)));
    const byCode = new Map(ledgerRows.map((l) => [l.code, l.id]));
    for (const c of codes) {
      if (!byCode.has(c)) throw new Error(`Ledger ${c} is missing from the chart of accounts.`);
    }
    const entryId = crypto2.randomUUID();
    const safeDate = toLocalDateISO(input.entryDate) ?? todayISO();
    let insertedEntryId = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const entryNo = await allocateNextJournalEntryNo(ownerId, d);
      try {
        const [inserted] = await d.insert(journalEntries).values({
          id: entryId,
          ownerId,
          entryNo,
          entryDate: safeDate,
          description: input.description,
          sourceType: input.sourceType,
          sourceId: input.sourceId
        }).onConflictDoNothing().returning({ id: journalEntries.id });
        if (inserted) {
          insertedEntryId = inserted.id;
          break;
        }
        const raceExisting = await d.select({ id: journalEntries.id }).from(journalEntries).where(
          and4(
            eq6(journalEntries.ownerId, ownerId),
            eq6(journalEntries.sourceType, input.sourceType),
            eq6(journalEntries.sourceId, input.sourceId)
          )
        ).limit(1);
        if (raceExisting.length > 0) {
          return raceExisting[0].id;
        }
      } catch (err) {
        if (isUniqueViolation2(err) && attempt < 4) {
          continue;
        }
        throw err;
      }
    }
    if (!insertedEntryId) {
      return null;
    }
    await d.insert(journalLines).values(
      lines.map((l) => ({
        ownerId,
        entryId: insertedEntryId,
        ledgerId: byCode.get(l.code),
        debit: str(l.debit),
        credit: str(l.credit),
        memo: l.memo ?? null
      }))
    );
    return insertedEntryId;
  });
}
async function replaceJournalEntryForSource(ownerId, sourceType, sourceId, tx) {
  await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const existing = await d.select({ id: journalEntries.id }).from(journalEntries).where(
      and4(
        eq6(journalEntries.ownerId, ownerId),
        eq6(journalEntries.sourceType, sourceType),
        eq6(journalEntries.sourceId, sourceId)
      )
    );
    if (existing.length === 0) return;
    const ids = existing.map((e) => e.id);
    await d.delete(journalLines).where(and4(eq6(journalLines.ownerId, ownerId), inArray2(journalLines.entryId, ids)));
    await d.delete(journalEntries).where(and4(eq6(journalEntries.ownerId, ownerId), inArray2(journalEntries.id, ids)));
  });
}
async function postInvoice(ownerId, bill, tx) {
  const amount = round2(bill.total);
  if (amount <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    const partyLedger = await ensurePartyLedger(ownerId, bill.patientName, d);
    const entryDate = toLocalDateISO(bill.issuedAt) ?? todayISO();
    return postEntry(
      ownerId,
      {
        entryDate,
        description: `Invoice ${bill.billNo} \u2014 ${bill.patientName}`,
        sourceType: "invoice",
        sourceId: bill.id,
        lines: [
          { code: partyLedger.code, debit: amount, memo: `${bill.billNo} \u2014 ${bill.patientName}` },
          { code: REVENUE_CODE, credit: amount, memo: bill.billNo }
        ]
      },
      d
    );
  });
}
async function postReceipt(ownerId, receipt, tx) {
  const amount = round2(receipt.amount);
  if (amount <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    const partyLedger = await ensurePartyLedger(ownerId, receipt.patientName, d);
    const description = receipt.description ?? (receipt.isAdvance ? `Advance \u2014 ${receipt.patientName}` : `Receipt (${receipt.billNo}) \u2014 ${receipt.patientName}`);
    const entryDate = toLocalDateISO(receipt.receivedAt) ?? todayISO();
    return postEntry(
      ownerId,
      {
        entryDate,
        description,
        sourceType: "receipt",
        sourceId: receipt.id,
        lines: [
          { code: accountForMethod(receipt.method), debit: amount, memo: receipt.method },
          { code: partyLedger.code, credit: amount, memo: receipt.patientName }
        ]
      },
      d
    );
  });
}
async function postExpense(ownerId, expense, tx) {
  const amount = round2(expense.amount);
  if (amount <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    await ensureChart(ownerId, d);
    let debitCode = EXPENSE_CODE;
    if (expense.expenseLedgerId) {
      const [expenseLedger] = await d.select({
        code: ledgers.code,
        type: ledgers.type,
        isBlocked: ledgers.isBlocked
      }).from(ledgers).where(and4(eq6(ledgers.id, expense.expenseLedgerId), eq6(ledgers.ownerId, ownerId))).limit(1);
      if (!expenseLedger) {
        throw new Error("Selected expense ledger was not found.");
      }
      if (expenseLedger.type !== "expense") {
        throw new Error("Expense ledger must be under Expenses.");
      }
      if (expenseLedger.isBlocked) {
        throw new Error("This expense ledger is blocked.");
      }
      debitCode = expenseLedger.code;
    }
    const isCredit = expense.paidFrom === "credit";
    let creditCode;
    let payeeLabel = null;
    if (isCredit) {
      if (!expense.liabilityLedgerId) {
        throw new Error("Select a party, staff, or liability ledger for credit expenses.");
      }
      const [targetLedger] = await d.select({
        id: ledgers.id,
        code: ledgers.code,
        name: ledgers.name,
        type: ledgers.type,
        isBlocked: ledgers.isBlocked
      }).from(ledgers).where(and4(eq6(ledgers.id, expense.liabilityLedgerId), eq6(ledgers.ownerId, ownerId))).limit(1);
      if (!targetLedger) {
        throw new Error("Selected liability ledger was not found.");
      }
      if (targetLedger.type !== "liability") {
        throw new Error("Credit expense payee must be a ledger under Liability.");
      }
      if (targetLedger.isBlocked) {
        throw new Error("This liability ledger is blocked.");
      }
      creditCode = targetLedger.code;
      payeeLabel = `${targetLedger.name} (${targetLedger.code})`;
    } else {
      creditCode = accountForPaidFrom(expense.paidFrom);
    }
    const baseDesc = `Expense \u2014 ${expense.category}${expense.description ? `: ${expense.description}` : ""}`;
    const description = isCredit && payeeLabel && !baseDesc.includes(payeeLabel) ? `${baseDesc} [Payable to: ${payeeLabel}]` : baseDesc;
    return postEntry(
      ownerId,
      {
        entryDate: toLocalDateISO(expense.spentAt) ?? todayISO(),
        description,
        sourceType: "expense",
        sourceId: expense.id,
        lines: [
          { code: debitCode, debit: amount, memo: expense.category },
          { code: creditCode, credit: amount, memo: payeeLabel ?? expense.category }
        ]
      },
      d
    );
  });
}
async function postPurchase(ownerId, purchase, tx) {
  const amount = round2(purchase.total);
  if (amount <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    await ensureChart(ownerId, d);
    const isCredit = purchase.paymentMethod === "credit";
    let creditCode;
    let payeeLabel = null;
    if (isCredit) {
      let targetLedger;
      if (purchase.liabilityLedgerId) {
        const [found] = await d.select({
          id: ledgers.id,
          code: ledgers.code,
          name: ledgers.name,
          type: ledgers.type
        }).from(ledgers).where(and4(eq6(ledgers.id, purchase.liabilityLedgerId), eq6(ledgers.ownerId, ownerId))).limit(1);
        if (!found) {
          throw new Error("Selected supplier liability ledger was not found.");
        }
        if (found.type !== "liability") {
          throw new Error("Credit purchase supplier must be a ledger under Liability.");
        }
        targetLedger = found;
      } else {
        const ensured = await ensureSupplierLedger(ownerId, purchase.supplierName, d);
        targetLedger = {
          id: ensured.id,
          code: ensured.code,
          name: ensured.name,
          type: ensured.type
        };
      }
      creditCode = targetLedger.code;
      payeeLabel = `${targetLedger.name} (${targetLedger.code})`;
    } else {
      creditCode = accountForPaidFrom(purchase.paymentMethod);
    }
    const purchaseLedger = await ensurePurchaseLedger(d, ownerId);
    return postEntry(
      ownerId,
      {
        entryDate: toLocalDateISO(purchase.purchasedAt) ?? todayISO(),
        description: `Purchase ${purchase.purchaseNo} \u2014 ${purchase.supplierName}${payeeLabel ? ` [Payable: ${payeeLabel}]` : ""}`,
        sourceType: "purchase",
        sourceId: purchase.id,
        lines: [
          { code: purchaseLedger.code, debit: amount, memo: `Purchase ${purchase.purchaseNo}` },
          { code: creditCode, credit: amount, memo: purchase.supplierName }
        ]
      },
      d
    );
  });
}
async function postPurchaseReturn(ownerId, purchaseReturn, tx) {
  const total = round2(purchaseReturn.total);
  if (total <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    let debitCode = accountForMethod(purchaseReturn.refundMethod);
    if (purchaseReturn.refundMethod === "credit") {
      const sourceEntries = await d.select({ id: journalEntries.id }).from(journalEntries).where(
        and4(
          eq6(journalEntries.ownerId, ownerId),
          eq6(journalEntries.sourceType, "purchase"),
          eq6(journalEntries.sourceId, purchaseReturn.purchaseId)
        )
      ).limit(1);
      const creditedLines = sourceEntries.length ? await d.select({
        ledgerId: journalLines.ledgerId,
        credit: journalLines.credit
      }).from(journalLines).where(
        and4(
          eq6(journalLines.ownerId, ownerId),
          eq6(journalLines.entryId, sourceEntries[0].id)
        )
      ) : [];
      const payableLine = creditedLines.find((line) => num(line.credit) > 0);
      const [originalLedger] = payableLine?.ledgerId ? await d.select({ code: ledgers.code, type: ledgers.type }).from(ledgers).where(and4(eq6(ledgers.id, payableLine.ledgerId), eq6(ledgers.ownerId, ownerId))).limit(1) : [];
      debitCode = originalLedger?.type === "liability" ? originalLedger.code : (await ensureSupplierLedger(ownerId, purchaseReturn.supplierName, d)).code;
    }
    const purchaseLedger = await ensurePurchaseLedger(d, ownerId);
    return await postEntry(
      ownerId,
      {
        entryDate: toLocalDateISO(purchaseReturn.returnedAt) ?? todayISO(),
        description: `Purchase Return ${purchaseReturn.returnNo} (${purchaseReturn.purchaseNo}) \u2014 ${purchaseReturn.supplierName}`,
        sourceType: "purchase_return",
        sourceId: purchaseReturn.id,
        lines: [
          {
            code: debitCode,
            debit: total,
            memo: purchaseReturn.refundMethod === "credit" ? `Reduce supplier balance \u2014 ${purchaseReturn.supplierName}` : `Refund received by ${purchaseReturn.refundMethod}`
          },
          {
            code: purchaseLedger.code,
            credit: total,
            memo: `${purchaseReturn.returnNo} \u2014 ${purchaseReturn.purchaseNo}`
          }
        ]
      },
      d
    );
  });
}
async function postSale(ownerId, sale, tx) {
  const total = round2(sale.total);
  if (total <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const customerLedger = await ensurePartyLedger(ownerId, sale.customerName, d);
    const entryDate = toLocalDateISO(sale.soldAt) ?? todayISO();
    const paid = round2(Math.min(total, Math.max(0, round2(sale.paidAmount))));
    const saleEntryId = await postEntry(
      ownerId,
      {
        entryDate,
        description: `Sales Bill ${sale.salesNo} \u2014 ${sale.customerName}`,
        sourceType: "sale",
        sourceId: sale.id,
        lines: [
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
        ]
      },
      d
    );
    if (paid > 0) {
      const resolvedMethod = sale.paymentMethod === "credit" ? sale.paidMethod ?? "cash" : sale.paymentMethod;
      const methodCode = accountForMethod(resolvedMethod);
      const receiptNo = sale.receiptNo && extractRecNumber(sale.receiptNo) > 0 ? `REC-${String(extractRecNumber(sale.receiptNo)).padStart(4, "0")}` : await allocateNextSalesReceiptNo(ownerId, sale.reservedReceiptNumbers, d);
      await postEntry(
        ownerId,
        {
          entryDate,
          description: `Receipt ${receiptNo} (${sale.salesNo}) \u2014 ${sale.customerName}`,
          sourceType: "sale_receipt",
          sourceId: sale.id,
          lines: [
            {
              code: methodCode,
              debit: paid,
              memo: `${receiptNo} \xB7 ${resolvedMethod}`
            },
            {
              code: customerLedger.code,
              credit: paid,
              memo: `${receiptNo} \xB7 ${sale.salesNo} \u2014 ${sale.customerName}`
            }
          ]
        },
        d
      );
    }
    return saleEntryId;
  });
}
async function postSalesReturn(ownerId, salesReturn, tx) {
  const total = round2(salesReturn.total);
  if (total <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const paymentCode = salesReturn.refundMethod === "credit" ? (await ensurePartyLedger(ownerId, salesReturn.customerName, d)).code : accountForMethod(salesReturn.refundMethod);
    return await postEntry(
      ownerId,
      {
        entryDate: toLocalDateISO(salesReturn.returnedAt) ?? todayISO(),
        description: `Sales Return ${salesReturn.returnNo} (${salesReturn.salesNo}) \u2014 ${salesReturn.customerName}`,
        sourceType: "sales_return",
        sourceId: salesReturn.id,
        lines: [
          {
            code: REVENUE_CODE,
            debit: total,
            memo: `${salesReturn.returnNo} \u2014 ${salesReturn.salesNo}`
          },
          {
            code: paymentCode,
            credit: total,
            memo: salesReturn.refundMethod === "credit" ? `Reduce customer balance \u2014 ${salesReturn.customerName}` : `Refund by ${salesReturn.refundMethod}`
          }
        ]
      },
      d
    );
  });
}
async function recordSalePayment(ownerId, input, tx) {
  const amount = round2(Number(input.amount) || 0);
  if (amount <= 0) {
    throw new Error("Receipt amount must be greater than zero.");
  }
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const [sale] = await d.select().from(salesBills).where(and4(eq6(salesBills.id, input.salesId), eq6(salesBills.ownerId, ownerId))).limit(1);
    if (!sale) {
      throw new Error("Sales bill not found.");
    }
    const total = round2(num(sale.total));
    const currentPaid = round2(Math.min(total, Math.max(0, num(sale.paidAmount))));
    const remainingDue = dueOf(total, currentPaid);
    if (remainingDue <= 0) {
      throw new Error("This sales bill has no remaining due.");
    }
    if (amount > remainingDue + 5e-3) {
      throw new Error(`Receipt amount (${amount}) exceeds remaining due (${remainingDue}).`);
    }
    const appliedAmount = round2(Math.min(remainingDue, amount));
    const nextPaid = round2(currentPaid + appliedAmount);
    const nextDue = dueOf(total, nextPaid);
    const [updatedSale] = await d.update(salesBills).set({
      paidAmount: str(nextPaid)
    }).where(
      and4(
        eq6(salesBills.id, sale.id),
        eq6(salesBills.ownerId, ownerId),
        sql3`coalesce(${salesBills.paidAmount}::numeric, 0) + ${appliedAmount} <= coalesce(${salesBills.total}::numeric, 0) + 0.005`
      )
    ).returning({ id: salesBills.id });
    if (!updatedSale) {
      throw new Error("Concurrent payment modified this sales bill; please retry.");
    }
    const customerLedger = await ensurePartyLedger(ownerId, sale.customerName, d);
    const resolvedMethod = input.method?.trim() || (sale.paymentMethod === "credit" ? "cash" : sale.paymentMethod || "cash");
    const methodCode = accountForMethod(resolvedMethod);
    await ensureChart(ownerId, d);
    const ledgerRows = await d.select({ id: ledgers.id, code: ledgers.code }).from(ledgers).where(
      and4(
        eq6(ledgers.ownerId, ownerId),
        inArray2(ledgers.code, [methodCode, customerLedger.code])
      )
    );
    const byCode = new Map(ledgerRows.map((l) => [l.code, l.id]));
    if (!byCode.has(methodCode)) {
      throw new Error(`Ledger ${methodCode} is missing from the chart of accounts.`);
    }
    if (!byCode.has(customerLedger.code)) {
      throw new Error(`Ledger ${customerLedger.code} is missing from the chart of accounts.`);
    }
    const receiptNo = await allocateNextSalesReceiptNo(ownerId, void 0, d);
    const entryDate = toLocalDateISO(input.paidAt) ?? todayISO();
    const paymentEventId = `${sale.id}:${crypto2.randomUUID()}`;
    const entryId = crypto2.randomUUID();
    const cleanNotes = input.notes?.trim();
    const description = `Receipt ${receiptNo} (${sale.salesNo}) \u2014 ${sale.customerName}${cleanNotes ? `: ${cleanNotes}` : ""}`;
    let insertedEntryId = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const entryNo = await allocateNextJournalEntryNo(ownerId, d);
      try {
        const [inserted] = await d.insert(journalEntries).values({
          id: entryId,
          ownerId,
          entryNo,
          entryDate,
          description,
          sourceType: "sale_receipt",
          sourceId: paymentEventId
        }).returning({ id: journalEntries.id });
        insertedEntryId = inserted?.id ?? entryId;
        break;
      } catch (err) {
        if (isUniqueViolation2(err) && attempt < 4) {
          continue;
        }
        throw err;
      }
    }
    await d.insert(journalLines).values([
      {
        ownerId,
        entryId: insertedEntryId,
        ledgerId: byCode.get(methodCode),
        debit: str(appliedAmount),
        credit: str(0),
        memo: `${receiptNo} \xB7 ${resolvedMethod}`
      },
      {
        ownerId,
        entryId: insertedEntryId,
        ledgerId: byCode.get(customerLedger.code),
        debit: str(0),
        credit: str(appliedAmount),
        memo: `${receiptNo} \xB7 ${sale.salesNo} \u2014 ${sale.customerName}`
      }
    ]);
    return {
      id: sale.id,
      salesNo: sale.salesNo,
      receiptNo,
      entryId: insertedEntryId,
      total,
      paidAmount: nextPaid,
      dueAmount: nextDue
    };
  });
}
async function createLiability(ownerId, input, tx) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);
    const existing = await d.select({ code: ledgers.code }).from(ledgers).where(eq6(ledgers.ownerId, ownerId));
    const used = new Set(existing.map((r) => r.code));
    let n = 2001;
    while (used.has(String(n))) n += 1;
    const code = String(n);
    const [row] = await d.insert(ledgers).values({
      ownerId,
      code,
      name: input.name,
      type: "liability",
      group: "payable",
      subgroup: /supplier|vendor/i.test(input.kind) ? "Suppliers" : null,
      isCashBank: false,
      isSystem: false,
      notes: input.notes ?? input.kind
    }).returning();
    const amount = round2(input.openingBalance);
    if (amount > 0) {
      await postEntry(
        ownerId,
        {
          entryDate: toLocalDateISO(input.openedAt) ?? todayISO(),
          description: `Liability opened \u2014 ${input.name} (${input.kind})`,
          sourceType: "liability",
          sourceId: row.id,
          lines: [
            { code: accountForPaidFrom(input.account), debit: amount, memo: input.kind },
            { code, credit: amount, memo: input.name }
          ]
        },
        d
      );
    }
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      type: "liability",
      group: row.group,
      isBlocked: row.isBlocked
    };
  });
}
async function settleLiability(ownerId, input, tx) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);
    const amount = round2(input.amount);
    if (amount <= 0) {
      throw new Error("Enter a payment amount greater than zero.");
    }
    const [target] = await d.select().from(ledgers).where(and4(eq6(ledgers.id, input.liabilityId), eq6(ledgers.ownerId, ownerId))).limit(1);
    if (!target) {
      throw new Error("Liability ledger not found.");
    }
    if (target.type !== "liability") {
      throw new Error("Selected ledger is not a liability account.");
    }
    if (target.isBlocked) {
      throw new Error("This liability ledger is blocked.");
    }
    const entryDate = toLocalDateISO(input.paidAt) ?? todayISO();
    const creditCode = accountForPaidFrom(input.account);
    const paymentId = crypto2.randomUUID();
    await postEntry(
      ownerId,
      {
        entryDate,
        description: `Liability payment \u2014 ${target.name} (${input.account})${input.notes ? `: ${input.notes.trim()}` : ""}`,
        sourceType: "liability",
        sourceId: paymentId,
        lines: [
          { code: target.code, debit: amount, memo: `Paid via ${input.account}` },
          { code: creditCode, credit: amount, memo: `To ${target.name}` }
        ]
      },
      d
    );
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
  });
}
async function transferCashBank(ownerId, input, tx) {
  if (input.from === input.to) throw new Error("Choose two different accounts to transfer between.");
  const amount = round2(input.amount);
  if (amount <= 0) throw new Error("Enter an amount greater than zero.");
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);
    const resolveAccount = async (value) => {
      const normalized = value.trim().toLowerCase();
      if (normalized === "cash" || normalized === "bank") {
        const code = accountForPaidFrom(normalized);
        const [ledger2] = await d.select({ code: ledgers.code, name: ledgers.name }).from(ledgers).where(and4(eq6(ledgers.ownerId, ownerId), eq6(ledgers.code, code))).limit(1);
        if (!ledger2) throw new Error("The selected cash/bank account was not found.");
        return ledger2;
      }
      const [ledger] = await d.select({ code: ledgers.code, name: ledgers.name, type: ledgers.type, subgroup: ledgers.subgroup, isCashBank: ledgers.isCashBank }).from(ledgers).where(and4(eq6(ledgers.ownerId, ownerId), eq6(ledgers.id, value))).limit(1);
      if (!ledger || !isCashBankLedger(ledger)) {
        throw new Error("The selected account is not a cash or bank ledger.");
      }
      return ledger;
    };
    const fromAccount = await resolveAccount(input.from);
    const toAccount = await resolveAccount(input.to);
    const id = crypto2.randomUUID();
    await postEntry(
      ownerId,
      {
        entryDate: toLocalDateISO(input.movedAt) ?? todayISO(),
        description: `Transfer ${fromAccount.name} \u2192 ${toAccount.name}${input.notes ? `: ${input.notes}` : ""}`,
        sourceType: "transfer",
        sourceId: id,
        lines: [
          { code: toAccount.code, debit: amount, memo: `from ${fromAccount.name}` },
          { code: fromAccount.code, credit: amount, memo: `to ${toAccount.name}` }
        ]
      },
      d
    );
    return { ok: true, id };
  });
}
async function syncBooks(ownerId, tx) {
  const errors = [];
  await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);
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
      d.select().from(bills).where(eq6(bills.ownerId, ownerId)),
      d.select().from(receipts).where(eq6(receipts.ownerId, ownerId)),
      d.select().from(expenses).where(eq6(expenses.ownerId, ownerId)),
      d.select().from(purchaseBills).where(eq6(purchaseBills.ownerId, ownerId)),
      d.select().from(salesBills).where(eq6(salesBills.ownerId, ownerId)),
      d.select().from(ledgers).where(eq6(ledgers.ownerId, ownerId)),
      d.select({
        id: journalEntries.id,
        sourceType: journalEntries.sourceType,
        sourceId: journalEntries.sourceId,
        description: journalEntries.description
      }).from(journalEntries).where(eq6(journalEntries.ownerId, ownerId)),
      d.select({ id: patients.id, fullName: patients.fullName }).from(patients).where(eq6(patients.ownerId, ownerId))
    ]);
    const purchaseLedger = await ensurePurchaseLedger(d, ownerId, allLedgers);
    const entryIds = existingEntries.map((e) => e.id);
    const existingLines = entryIds.length > 0 ? await d.select({
      entryId: journalLines.entryId,
      ledgerId: journalLines.ledgerId
    }).from(journalLines).where(
      and4(
        eq6(journalLines.ownerId, ownerId),
        inArray2(journalLines.entryId, entryIds)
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
    const reservedReceiptNumbers = /* @__PURE__ */ new Set();
    for (const r of receiptRows) {
      const n = extractRecNumber(r.receiptNo);
      if (n > 0) reservedReceiptNumbers.add(n);
    }
    for (const e of existingEntries) {
      const n = extractRecNumber(e.description);
      if (n > 0) reservedReceiptNumbers.add(n);
      const key = `${e.sourceType}:${e.sourceId}`;
      const list = entriesBySource.get(key) ?? [];
      list.push({ id: e.id, description: e.description });
      entriesBySource.set(key, list);
    }
    const partyCtx = {
      allLedgers,
      usedCodes,
      cache: /* @__PURE__ */ new Map()
    };
    const supplierCtx = {
      allLedgers,
      usedCodes,
      cache: /* @__PURE__ */ new Map()
    };
    for (const l of allLedgers) {
      cacheLedgerRecord(partyCtx.cache, l);
      cacheLedgerRecord(supplierCtx.cache, l);
    }
    const getOrCreatePartyLedger = (partyName) => resolvePartyLedgerInternal(d, ownerId, partyName, partyCtx);
    const getOrCreateSupplierLedger = (supplierName) => resolveSupplierLedgerInternal(d, ownerId, supplierName, supplierCtx);
    const entryTargetsParty = async (sourceType, sourceId, partyLedgerId) => {
      const eList = entriesBySource.get(`${sourceType}:${sourceId}`);
      if (!eList || eList.length === 0) return false;
      for (const item of eList) {
        if (ledgersInEntry.get(item.id)?.has(partyLedgerId)) {
          return true;
        }
      }
      await replaceJournalEntryForSource(ownerId, sourceType, sourceId, d);
      entriesBySource.delete(`${sourceType}:${sourceId}`);
      return false;
    };
    const nameOf = new Map(patientRows.map((p) => [p.id, p.fullName]));
    const billById = new Map(billRows.map((b) => [b.id, b]));
    for (const b of billRows) {
      const patientName = normalizePartyName(nameOf.get(b.patientId), "Patient");
      try {
        const partyLedger = await getOrCreatePartyLedger(patientName);
        if (await entryTargetsParty("invoice", b.id, partyLedger.id)) continue;
        await postInvoice(
          ownerId,
          {
            id: b.id,
            total: num(b.total),
            billNo: b.billNo,
            patientName,
            issuedAt: toLocalDateISO(b.issuedAt) ?? todayISO()
          },
          d
        );
      } catch (err) {
        const msg = `invoice ${b.id}: ${err instanceof Error ? err.message : String(err)}`;
        errors.push(msg);
        console.error(`[syncBooks] skipped ${msg}`);
      }
    }
    for (const r of receiptRows) {
      const patientName = normalizePartyName(nameOf.get(r.patientId), "Patient");
      const bill = r.billId ? billById.get(r.billId) : void 0;
      try {
        const partyLedger = await getOrCreatePartyLedger(patientName);
        if (await entryTargetsParty("receipt", r.id, partyLedger.id)) continue;
        await postReceipt(
          ownerId,
          {
            id: r.id,
            amount: num(r.amount),
            method: r.method,
            billNo: r.receiptNo || bill?.billNo || "\u2014",
            patientName,
            receivedAt: toLocalDateISO(r.receivedAt) ?? todayISO(),
            isAdvance: r.isAdvance
          },
          d
        );
      } catch (err) {
        const msg = `receipt ${r.id}: ${err instanceof Error ? err.message : String(err)}`;
        errors.push(msg);
        console.error(`[syncBooks] skipped ${msg}`);
      }
    }
    for (const e of expenseRows) {
      if (entriesBySource.has(`expense:${e.id}`)) continue;
      const expRec = e;
      const liabilityLedgerId = typeof expRec.liabilityLedgerId === "string" ? expRec.liabilityLedgerId : typeof expRec.liability_ledger_id === "string" ? expRec.liability_ledger_id : null;
      if (e.paidFrom === "credit" && !liabilityLedgerId) {
        errors.push(`expense ${e.id}: credit expense missing liability ledger`);
        continue;
      }
      try {
        await postExpense(
          ownerId,
          {
            id: e.id,
            amount: num(e.amount),
            category: e.category,
            description: e.description,
            spentAt: toLocalDateISO(e.spentAt) ?? todayISO(),
            paidFrom: e.paidFrom ?? "cash",
            liabilityLedgerId
          },
          d
        );
      } catch (err) {
        const msg = `expense ${e.id}: ${err instanceof Error ? err.message : String(err)}`;
        errors.push(msg);
        console.error(`[syncBooks] skipped ${msg}`);
      }
    }
    for (const p of purchaseRows) {
      try {
        const eList = entriesBySource.get(`purchase:${p.id}`) ?? [];
        const hasPurchaseLedgerLine = Boolean(purchaseLedger) && eList.some((item) => ledgersInEntry.get(item.id)?.has(purchaseLedger.id));
        if (p.paymentMethod === "credit") {
          const supplierLedger = await getOrCreateSupplierLedger(p.supplierName);
          const hasSupplierLine = Boolean(supplierLedger) && eList.some((item) => ledgersInEntry.get(item.id)?.has(supplierLedger.id));
          if (hasSupplierLine && hasPurchaseLedgerLine) continue;
          if (eList.length > 0) {
            await replaceJournalEntryForSource(ownerId, "purchase", p.id, d);
            entriesBySource.delete(`purchase:${p.id}`);
          }
          await postPurchase(
            ownerId,
            {
              id: p.id,
              purchaseNo: p.purchaseNo,
              supplierName: p.supplierName,
              total: num(p.total),
              purchasedAt: toLocalDateISO(p.purchasedAt) ?? todayISO(),
              paymentMethod: "credit",
              liabilityLedgerId: supplierLedger?.id ?? null
            },
            d
          );
          continue;
        }
        if (eList.length > 0 && !hasPurchaseLedgerLine) {
          await replaceJournalEntryForSource(ownerId, "purchase", p.id, d);
          entriesBySource.delete(`purchase:${p.id}`);
        }
        if (entriesBySource.has(`purchase:${p.id}`)) continue;
        await postPurchase(
          ownerId,
          {
            id: p.id,
            purchaseNo: p.purchaseNo,
            supplierName: p.supplierName,
            total: num(p.total),
            purchasedAt: toLocalDateISO(p.purchasedAt) ?? todayISO(),
            paymentMethod: p.paymentMethod ?? "cash"
          },
          d
        );
      } catch (err) {
        const msg = `purchase ${p.id}: ${err instanceof Error ? err.message : String(err)}`;
        errors.push(msg);
        console.error(`[syncBooks] skipped ${msg}`);
      }
    }
    for (const s of saleRows) {
      try {
        const partyLedger = await getOrCreatePartyLedger(s.customerName);
        const hasSaleEntry = await entryTargetsParty("sale", s.id, partyLedger.id);
        const needsReceiptEntry = round2(num(s.paidAmount)) > 0;
        const existingRecEntry = entriesBySource.get(`sale_receipt:${s.id}`)?.[0];
        const existingRecNo = existingRecEntry ? extractRecNumber(existingRecEntry.description) : 0;
        const hasReceiptEntry = !needsReceiptEntry || await entryTargetsParty("sale_receipt", s.id, partyLedger.id);
        if (hasSaleEntry && hasReceiptEntry) continue;
        if (hasSaleEntry && !hasReceiptEntry) {
          await replaceJournalEntryForSource(ownerId, "sale", s.id, d);
          entriesBySource.delete(`sale:${s.id}`);
        }
        await postSale(
          ownerId,
          {
            id: s.id,
            salesNo: s.salesNo,
            customerName: s.customerName,
            total: num(s.total),
            paidAmount: num(s.paidAmount),
            soldAt: toLocalDateISO(s.soldAt) ?? todayISO(),
            paymentMethod: s.paymentMethod,
            receiptNo: existingRecNo > 0 ? `REC-${String(existingRecNo).padStart(4, "0")}` : void 0,
            reservedReceiptNumbers
          },
          d
        );
      } catch (err) {
        const msg = `sale ${s.id}: ${err instanceof Error ? err.message : String(err)}`;
        errors.push(msg);
        console.error(`[syncBooks] skipped ${msg}`);
      }
    }
    const legacyAr = allLedgers.find(
      (l) => l.code === "1100" && l.name === "Accounts Receivable"
    );
    if (legacyAr) {
      const isReferenced = existingLines.some((l) => l.ledgerId === legacyAr.id);
      if (!isReferenced) {
        await d.delete(ledgers).where(and4(eq6(ledgers.id, legacyAr.id), eq6(ledgers.ownerId, ownerId)));
      }
    }
  });
  return { ok: errors.length === 0, errors };
}
async function ledgerBalances(ownerId, tx, opts) {
  if (!opts?.skipSync) {
    await syncBooks(ownerId, tx);
    await syncRegisteredPatientLedgers(ownerId, tx);
  }
  const runner = tx ?? db;
  const rows = await runner.select({
    id: ledgers.id,
    code: ledgers.code,
    name: ledgers.name,
    type: ledgers.type,
    group: ledgers.group,
    subgroup: ledgers.subgroup,
    isCashBank: ledgers.isCashBank,
    isSystem: ledgers.isSystem,
    isBlocked: ledgers.isBlocked,
    debit: sql3`coalesce(sum(${journalLines.debit}), 0)`,
    credit: sql3`coalesce(sum(${journalLines.credit}), 0)`,
    activityCount: sql3`count(${journalLines.id})`
  }).from(ledgers).leftJoin(journalLines, eq6(journalLines.ledgerId, ledgers.id)).where(eq6(ledgers.ownerId, ownerId)).groupBy(ledgers.id).orderBy(asc2(ledgers.code));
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
      subgroup: r.subgroup,
      isCashBank: isCashBankLedger(r),
      isSystem: r.isSystem,
      isBlocked: r.isBlocked,
      debit,
      credit,
      activityCount: Number(r.activityCount),
      balance: round2(signedBalance(type, debit, credit))
    };
  });
}
async function trialBalance(ownerId, tx, opts) {
  const rows = await ledgerBalances(ownerId, tx, opts);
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
async function journal(ownerId, limit = 200, tx) {
  const runner = tx ?? db;
  const entries2 = await runner.select().from(journalEntries).where(eq6(journalEntries.ownerId, ownerId)).orderBy(
    desc2(journalEntries.entryDate),
    desc2(journalEntries.entryNo),
    desc2(journalEntries.createdAt)
  ).limit(limit);
  if (entries2.length === 0) return [];
  const lines = await runner.select({
    entryId: journalLines.entryId,
    debit: journalLines.debit,
    credit: journalLines.credit,
    memo: journalLines.memo,
    code: ledgers.code,
    name: ledgers.name
  }).from(journalLines).innerJoin(ledgers, eq6(ledgers.id, journalLines.ledgerId)).where(
    and4(
      eq6(journalLines.ownerId, ownerId),
      inArray2(
        journalLines.entryId,
        entries2.map((e) => e.id)
      )
    )
  ).orderBy(asc2(ledgers.code));
  const byEntry = /* @__PURE__ */ new Map();
  for (const l of lines) {
    const list = byEntry.get(l.entryId) ?? [];
    list.push(l);
    byEntry.set(l.entryId, list);
  }
  return entries2.map((e) => ({
    id: e.id,
    entryNo: e.entryNo,
    entryDate: e.entryDate,
    description: formatAdvanceLabel(e.description),
    sourceType: e.sourceType,
    sourceId: e.sourceId,
    lines: (byEntry.get(e.id) ?? []).map((l) => ({
      code: l.code,
      name: l.name,
      debit: round2(num(l.debit)),
      credit: round2(num(l.credit)),
      memo: l.memo
    }))
  }));
}
async function ledgerStatement(ownerId, ledgerId, tx) {
  const runner = tx ?? db;
  const [ledger] = await runner.select().from(ledgers).where(and4(eq6(ledgers.id, ledgerId), eq6(ledgers.ownerId, ownerId))).limit(1);
  if (!ledger) return null;
  const rows = await runner.select({
    id: journalLines.id,
    entryId: journalLines.entryId,
    debit: journalLines.debit,
    credit: journalLines.credit,
    memo: journalLines.memo,
    entryDate: journalEntries.entryDate,
    entryNo: journalEntries.entryNo,
    description: journalEntries.description
  }).from(journalLines).innerJoin(journalEntries, eq6(journalEntries.id, journalLines.entryId)).where(and4(eq6(journalLines.ownerId, ownerId), eq6(journalLines.ledgerId, ledgerId))).orderBy(
    asc2(journalEntries.entryDate),
    asc2(journalEntries.entryNo),
    asc2(journalEntries.createdAt)
  );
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
async function accountingOverview(ownerId, tx, opts) {
  const runner = tx ?? db;
  const [
    balances,
    billRows,
    saleRowsRaw,
    receiptRows,
    expenseRows,
    purchaseRows,
    patientRows,
    actualClosingStock
  ] = await Promise.all([
    ledgerBalances(ownerId, tx, opts),
    runner.select().from(bills).where(eq6(bills.ownerId, ownerId)).orderBy(desc2(bills.issuedAt)),
    runner.select().from(salesBills).where(eq6(salesBills.ownerId, ownerId)).orderBy(desc2(salesBills.soldAt)),
    runner.select().from(receipts).where(eq6(receipts.ownerId, ownerId)),
    runner.select().from(expenses).where(eq6(expenses.ownerId, ownerId)).orderBy(desc2(expenses.spentAt), desc2(expenses.createdAt)),
    runner.select().from(purchaseBills).where(eq6(purchaseBills.ownerId, ownerId)).orderBy(desc2(purchaseBills.purchasedAt), desc2(purchaseBills.createdAt)),
    runner.select({
      id: patients.id,
      fullName: patients.fullName,
      code: patients.code,
      phone: patients.phone
    }).from(patients).where(eq6(patients.ownerId, ownerId)),
    computeActualClosingStock(ownerId, void 0, tx)
  ]);
  const patientById = new Map(patientRows.map((p) => [p.id, p]));
  const paidByBill = /* @__PURE__ */ new Map();
  for (const r of receiptRows) {
    if (r.billId) {
      paidByBill.set(r.billId, round2((paidByBill.get(r.billId) ?? 0) + num(r.amount)));
    }
  }
  const clinicSalesRows = billRows.map((b) => {
    const p = patientById.get(b.patientId);
    const paid = round2(paidByBill.get(b.id) ?? 0);
    const total = round2(num(b.total));
    const dateIso = toLocalDateISO(b.issuedAt) ?? todayISO();
    return {
      id: b.id,
      billNo: b.billNo,
      patientId: b.patientId,
      patientName: p?.fullName ?? "Unknown patient",
      patientCode: p?.code ?? "\u2014",
      phone: p?.phone ?? null,
      issuedAt: dateISOToDisplayTimestamp(dateIso),
      sortTs: toSortTimestamp(b.issuedAt),
      total,
      paid,
      due: dueOf(total, paid)
    };
  });
  const tradeSalesRows = saleRowsRaw.map((s) => {
    const total = round2(num(s.total));
    const paid = round2(Math.min(total, num(s.paidAmount)));
    const dateIso = toLocalDateISO(s.soldAt) ?? todayISO();
    return {
      id: s.id,
      billNo: s.salesNo,
      patientId: `trade:${normalizePartyName(s.customerName, "customer").toLowerCase()}`,
      patientName: normalizePartyName(s.customerName, "Customer"),
      patientCode: "SALE",
      phone: s.customerPhone ?? null,
      issuedAt: dateISOToDisplayTimestamp(dateIso),
      sortTs: toSortTimestamp(s.soldAt),
      total,
      paid,
      due: dueOf(total, paid)
    };
  });
  const salesRows = [...clinicSalesRows, ...tradeSalesRows].sort((a, b) => b.sortTs - a.sortTs).map(({ sortTs: _sortTs, ...rest }) => rest);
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
    amount: round2(num(e.amount)),
    paidFrom: e.paidFrom ?? "cash"
  }));
  const totalExpenses = round2(expenseList.reduce((s, e) => s + e.amount, 0));
  const supplierLedgersByName = /* @__PURE__ */ new Map();
  for (const b of balances) {
    if (b.type !== "liability") continue;
    const normalized = b.name.trim().replace(/\s+/g, " ").toLowerCase();
    const stripped = normalized.replace(/^supplier\s*-\s*/i, "");
    supplierLedgersByName.set(normalized, b);
    supplierLedgersByName.set(stripped, b);
  }
  const supplierBillsTotal = round2(
    purchaseRows.reduce((s, p) => s + round2(num(p.total)), 0)
  );
  const remainingBalanceBySupplierLedgerId = /* @__PURE__ */ new Map();
  for (const b of balances) {
    if (b.type === "liability" && b.balance > 5e-3) {
      remainingBalanceBySupplierLedgerId.set(b.id, round2(b.balance));
    }
  }
  const creditPurchasesChronological = [...purchaseRows].filter((p) => p.paymentMethod === "credit").sort((a, b) => toSortTimestamp(a.purchasedAt) - toSortTimestamp(b.purchasedAt));
  let suppliersDue = 0;
  let unpaidSupplierBillCount = 0;
  for (const p of creditPurchasesChronological) {
    const billTotal = round2(num(p.total));
    if (billTotal <= 0) continue;
    const cleanName = normalizePartyName(p.supplierName, "Supplier").toLowerCase();
    const matchedLedger = supplierLedgersByName.get(`supplier - ${cleanName}`) ?? supplierLedgersByName.get(cleanName);
    if (!matchedLedger) {
      suppliersDue = round2(suppliersDue + billTotal);
      unpaidSupplierBillCount += 1;
      continue;
    }
    const rem = remainingBalanceBySupplierLedgerId.get(matchedLedger.id) ?? 0;
    if (rem > 5e-3) {
      const allocatedDue = round2(Math.min(billTotal, rem));
      suppliersDue = round2(suppliersDue + allocatedDue);
      remainingBalanceBySupplierLedgerId.set(matchedLedger.id, round2(rem - allocatedDue));
      unpaidSupplierBillCount += 1;
    }
  }
  const payableRows = balances.filter((b) => b.type === "liability").map((b) => ({
    ledgerId: b.id,
    code: b.code,
    name: b.name,
    group: b.group,
    balance: b.balance,
    isSystem: b.isSystem
  })).filter((b) => Math.abs(b.balance) > 5e-3);
  const liabilitiesBalanceTotal = round2(payableRows.reduce((s, b) => s + b.balance, 0));
  const totalPayable = round2(liabilitiesBalanceTotal);
  const cashBankLedgers = balances.filter((b) => b.isCashBank);
  const cashBankIds = cashBankLedgers.map((b) => b.id);
  const cashBankBalance = round2(cashBankLedgers.reduce((s, b) => s + b.balance, 0));
  let cashBankMovements = [];
  if (cashBankIds.length > 0) {
    const rows = await runner.select({
      id: journalLines.id,
      entryId: journalLines.entryId,
      debit: journalLines.debit,
      credit: journalLines.credit,
      ledgerName: ledgers.name,
      entryNo: journalEntries.entryNo,
      entryDate: journalEntries.entryDate,
      description: journalEntries.description
    }).from(journalLines).innerJoin(journalEntries, eq6(journalEntries.id, journalLines.entryId)).innerJoin(ledgers, eq6(ledgers.id, journalLines.ledgerId)).where(
      and4(eq6(journalLines.ownerId, ownerId), inArray2(journalLines.ledgerId, cashBankIds))
    ).orderBy(
      desc2(journalEntries.entryDate),
      desc2(journalEntries.entryNo),
      desc2(journalEntries.createdAt)
    ).limit(300);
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
    saleRowsRaw.filter((s) => toLocalDateISO(s.soldAt) === today).reduce((s, item) => s + round2(Math.min(num(item.total), num(item.paidAmount))), 0)
  );
  const todayIncome = round2(todayReceiptIncome + todayTradeSaleIncome);
  const todayExpenses = round2(
    expenseList.filter((e) => toLocalDateISO(e.spentAt) === today).reduce((s, e) => s + e.amount, 0)
  );
  const customerNames = uniqueCustomerNames([
    ...patientRows.map((patient) => patient.fullName),
    ...balances.filter(
      (balance) => balance.group?.trim().toLowerCase() === "customer" || /^customer\s*-/i.test(balance.name)
    ).map((balance) => balance.name)
  ]);
  return {
    figures: {
      sales,
      receivable,
      totalExpenses,
      totalPayable,
      suppliersTotal: supplierBillsTotal,
      suppliersDue,
      cashBankBalance,
      closingStockValue: actualClosingStock.totalClosingValue,
      closingStockQty: actualClosingStock.totalClosingQty
    },
    actualClosingStock,
    salesRows,
    receivableRows,
    expenseList,
    payableRows,
    uniqueCustomerCount: customerNames.length,
    suppliersSummary: {
      totalAmount: supplierBillsTotal,
      dueAmount: suppliersDue,
      unpaidCount: unpaidSupplierBillCount,
      billCount: purchaseRows.length
    },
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
      suppliers: purchaseRows.length,
      unpaidSuppliers: unpaidSupplierBillCount,
      movements: cashBankMovements.length
    }
  };
}

// server/db.ts
var VALID_STAGES = ["registered", "opd", "ipd", "discharged"];
function normalizeStage(rawStage, hasActiveAdmission, opts) {
  if (hasActiveAdmission) return "ipd";
  const candidate = String(rawStage ?? "").trim().toLowerCase();
  if (candidate === "opd" && (opts?.hasOpdBill || opts?.hasAnyBill) && opts?.hasUnbilledOpd === false) {
    return "discharged";
  }
  if (VALID_STAGES.includes(candidate)) {
    return candidate;
  }
  return "registered";
}
function isMissingColumnError(err) {
  if (!err || typeof err !== "object") return false;
  const e = err;
  const code = String(e.code ?? e.cause?.code ?? "");
  if (code === "42703") return true;
  const msg = String(e.message ?? e.cause?.message ?? "").toLowerCase();
  return msg.includes("column") && msg.includes("does not exist");
}
async function assertNotAdmittedForOpdPackage(ownerId, patientId, currentStage, runner = db) {
  const [activeAdm] = await runner.select({ id: admissions.id }).from(admissions).where(
    and5(
      eq7(admissions.ownerId, ownerId),
      eq7(admissions.patientId, patientId),
      eq7(admissions.status, "active")
    )
  ).limit(1);
  if (activeAdm || String(currentStage ?? "").trim().toLowerCase() === "ipd") {
    throw new Error(
      "Cannot register an OPD package while the patient is admitted in IPD. Discharge the patient first or add individual services instead."
    );
  }
}
async function assertNoActiveOpdPackageForAdmission(ownerId, patientId, fallbackStartDate, runner = db) {
  const pkgList = await getPatientPackageProgressList(
    ownerId,
    patientId,
    fallbackStartDate,
    runner
  );
  const activeIncomplete = pkgList.find((p) => !p.isCompleted);
  if (activeIncomplete) {
    throw new Error(
      `Cannot admit patient to IPD while OPD package "${activeIncomplete.packageName}" is still in progress (${activeIncomplete.sessionsCompleted}/${activeIncomplete.totalSessions} sessions completed, ${activeIncomplete.sessionsRemaining} sessions remaining). Complete the current OPD package first.`
    );
  }
}
async function acquireOwnerLock2(runner, ownerId) {
  if (typeof runner.execute !== "function") return;
  const digest = crypto3.createHash("sha256").update(`db:${ownerId}`).digest();
  if (!Buffer.isBuffer(digest) || digest.length < 8) return;
  const keyA = digest.readInt32BE(0);
  const keyB = digest.readInt32BE(4);
  await runner.execute(sql4`SELECT pg_advisory_xact_lock(${keyA}, ${keyB})`);
}
async function runTx(fn, ownerId) {
  const dbWithTx = db;
  if (typeof dbWithTx.transaction === "function") {
    const result2 = await dbWithTx.transaction(async (tx) => {
      if (ownerId) {
        await acquireOwnerLock2(tx, ownerId);
      }
      return await fn(tx);
    });
    if (ownerId) invalidateReadCache(ownerId);
    return result2;
  }
  const result = await fn(db);
  if (ownerId) invalidateReadCache(ownerId);
  return result;
}
async function lockCatalogAndAdjustStockWith(tx, ownerId, deltasByItemId, opts) {
  const targetIds = [...deltasByItemId.keys()];
  const catalog = targetIds.length > 0 ? await tx.select({
    id: tradeItems.id,
    ownerId: tradeItems.ownerId,
    sku: tradeItems.sku,
    name: tradeItems.name,
    unit: tradeItems.unit,
    purchasePrice: tradeItems.purchasePrice,
    salePrice: tradeItems.salePrice,
    stockQty: tradeItems.stockQty,
    isActive: tradeItems.isActive
  }).from(tradeItems).where(
    and5(
      eq7(tradeItems.ownerId, ownerId),
      ...opts?.allowInactive ? [] : [eq7(tradeItems.isActive, true)],
      inArray3(tradeItems.id, targetIds)
    )
  ).for("update") : [];
  const itemById = new Map(catalog.map((c) => [c.id, c]));
  for (const [itemId, delta] of deltasByItemId.entries()) {
    const current = itemById.get(itemId);
    if (!current) {
      throw new Error("One of the selected items was not found.");
    }
    if (delta < 0) {
      const deductQty = Math.abs(delta);
      if (opts?.enforceNonNegativeOnDeduct !== false && current.stockQty < deductQty) {
        throw new Error(
          `Insufficient stock for "${current.name}" (available: ${current.stockQty} ${current.unit}, requested: ${deductQty}).`
        );
      }
      const [updated] = await tx.update(tradeItems).set({
        stockQty: sql4`GREATEST(0, ${tradeItems.stockQty} - ${deductQty})`,
        updatedAt: /* @__PURE__ */ new Date()
      }).where(
        and5(
          eq7(tradeItems.id, itemId),
          eq7(tradeItems.ownerId, ownerId),
          ...opts?.enforceNonNegativeOnDeduct !== false ? [sql4`${tradeItems.stockQty} >= ${deductQty}`] : []
        )
      ).returning({ stockQty: tradeItems.stockQty });
      if (!updated) {
        throw new Error(
          `Insufficient stock for "${current.name}" (available: ${current.stockQty} ${current.unit}, requested: ${deductQty}).`
        );
      }
      itemById.set(itemId, { ...current, stockQty: updated.stockQty });
    } else if (delta > 0) {
      const [updated] = await tx.update(tradeItems).set({
        stockQty: sql4`${tradeItems.stockQty} + ${delta}`,
        updatedAt: /* @__PURE__ */ new Date()
      }).where(and5(eq7(tradeItems.id, itemId), eq7(tradeItems.ownerId, ownerId))).returning({ stockQty: tradeItems.stockQty });
      if (!updated) {
        throw new Error(`Failed to update stock for "${current.name}".`);
      }
      itemById.set(itemId, { ...current, stockQty: updated.stockQty });
    }
  }
  return itemById;
}
function extractPrefixedSeqNumber(raw, prefix) {
  if (!raw) return 0;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = raw.match(new RegExp(`\\b${escaped}[-_]?0*(\\d+)\\b`, "i"));
  if (!match) return 0;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
function allocateNextFormattedCode(values, prefix, padWidth, extraReserved) {
  let maxNum = 0;
  for (const raw of values) {
    const n = extractPrefixedSeqNumber(raw, prefix);
    if (n > maxNum) maxNum = n;
  }
  if (extraReserved) {
    for (const n of extraReserved) {
      if (n > maxNum) maxNum = n;
    }
  }
  const nextNum = maxNum + 1;
  extraReserved?.add(nextNum);
  return `${prefix}-${String(nextNum).padStart(padWidth, "0")}`;
}
function isCreditNormalLedgerType(typeRaw) {
  const t2 = String(typeRaw ?? "").trim().toLowerCase();
  return t2.includes("liab") || t2.includes("payable") || t2.includes("loan") || t2.includes("creditor") || t2.includes("equity") || t2.includes("capital") || t2.includes("reserve") || t2.includes("retained") || t2.includes("income") || t2.includes("revenue") || t2.includes("sales");
}
async function recalculateLedgerBalancesWith(exec, ownerId, ledgerIds) {
  const ledgerRows = await exec.select().from(ledgers).where(
    and5(
      ...ownerId ? [eq7(ledgers.ownerId, ownerId)] : [],
      ...ledgerIds && ledgerIds.length > 0 ? [inArray3(ledgers.id, ledgerIds)] : []
    )
  );
  if (ledgerRows.length === 0) return;
  const targetIds = ledgerRows.map((l) => l.id);
  const lineRows = await exec.select().from(journalLines).where(
    and5(
      ...ownerId ? [eq7(journalLines.ownerId, ownerId)] : [],
      inArray3(journalLines.ledgerId, targetIds)
    )
  );
  const totalsByLedger = /* @__PURE__ */ new Map();
  for (const line of lineRows) {
    const prev = totalsByLedger.get(line.ledgerId) ?? { debit: 0, credit: 0 };
    prev.debit = round2(prev.debit + num2(line.debit));
    prev.credit = round2(prev.credit + num2(line.credit));
    totalsByLedger.set(line.ledgerId, prev);
  }
  for (const ledger of ledgerRows) {
    const totals = totalsByLedger.get(ledger.id) ?? { debit: 0, credit: 0 };
    const creditNormal = isCreditNormalLedgerType(ledger.type);
    const nextBalance = creditNormal ? round2(totals.credit - totals.debit) : round2(totals.debit - totals.credit);
    const ledgerRecord = ledger;
    const patch = {};
    if ("balance" in ledgerRecord) patch.balance = str2(nextBalance);
    if ("debitTotal" in ledgerRecord) patch.debitTotal = str2(totals.debit);
    if ("creditTotal" in ledgerRecord) patch.creditTotal = str2(totals.credit);
    if (Object.keys(patch).length > 0) {
      await exec.update(ledgers).set(patch).where(eq7(ledgers.id, ledger.id));
    }
  }
}
function validateManualVoucherLedgers(kind, lines, ledgerRows) {
  const byId = new Map(ledgerRows.map((ledger) => [ledger.id, ledger]));
  const isSystemManaged = (ledger) => {
    const code = ledger.code.trim().toUpperCase();
    const name = ledger.name.trim().toLowerCase();
    const group = String(ledger.group ?? "").trim().toLowerCase();
    return code === REVENUE_CODE || code === EXPENSE_CODE || code === PURCHASE_CODE || name === "patient revenue" || name === "clinic expenses" || name === "purchases" || group === "purchase";
  };
  for (const line of lines) {
    const ledger = byId.get(line.ledgerId);
    if (!ledger) throw new Error("Selected ledger was not found.");
    const ledgerIsCashBank = isCashBankLedger(ledger);
    if (ledger.isBlocked) throw new Error(`Ledger "${ledger.name}" is blocked.`);
    if (kind !== "payment" && isSystemManaged(ledger)) {
      throw new Error(
        `Ledger "${ledger.name}" is system-managed and cannot be used in a manual voucher.`
      );
    }
    const debit = Math.max(0, line.debit);
    const credit = Math.max(0, line.credit);
    if (debit > 0 && credit > 0) throw new Error("A voucher line cannot have both debit and credit.");
    if (kind === "payment") {
      if (debit > 0 && ledgerIsCashBank) {
        throw new Error("Payment: Cash and Bank ledgers cannot be debited.");
      }
      if (credit > 0 && !ledgerIsCashBank) {
        throw new Error("Payment: credit only Cash or Bank.");
      }
    } else if (kind === "receipt") {
      if (debit > 0 && !ledgerIsCashBank) {
        throw new Error("Receipt: debit only Cash or Bank.");
      }
      if (credit > 0 && ledgerIsCashBank) {
        throw new Error("Receipt: credit customer, supplier, income, or other ledger; not Cash or Bank.");
      }
    } else if (kind === "contra") {
      if (!ledgerIsCashBank) {
        throw new Error("Contra: only Cash or Bank ledgers are allowed.");
      }
    } else if (kind === "journal") {
      if (ledgerIsCashBank) {
        throw new Error("Journal: Cash and Bank ledgers are not allowed.");
      }
    }
  }
  if (kind === "contra") {
    const cashBankIds = lines.filter((line) => line.debit > 0).map((line) => line.ledgerId);
    const creditIds = lines.filter((line) => line.credit > 0).map((line) => line.ledgerId);
    if (cashBankIds.some((id) => creditIds.includes(id))) {
      throw new Error("Contra: select different source and destination Cash/Bank ledgers.");
    }
  }
  return byId;
}
async function createManualVoucher(ownerId, input) {
  const ledgerIds = input.lines.map((line) => line.ledgerId);
  if (ledgerIds.length < 2) throw new Error("Add at least two ledger lines.");
  if (new Set(ledgerIds).size !== ledgerIds.length) {
    throw new Error("Use a different ledger for each debit and credit line.");
  }
  const totalDebit = round2(input.lines.reduce((sum, line) => sum + Math.max(0, line.debit), 0));
  const totalCredit = round2(input.lines.reduce((sum, line) => sum + Math.max(0, line.credit), 0));
  if (Math.abs(totalDebit - totalCredit) > 5e-3) {
    throw new Error(`Unbalanced journal entry: debits ${totalDebit} vs credits ${totalCredit}.`);
  }
  return await runTx(async (tx) => {
    const ledgerRows = await tx.select({
      id: ledgers.id,
      code: ledgers.code,
      type: ledgers.type,
      group: ledgers.group,
      subgroup: ledgers.subgroup,
      name: ledgers.name,
      isCashBank: ledgers.isCashBank,
      isBlocked: ledgers.isBlocked
    }).from(ledgers).where(and5(eq7(ledgers.ownerId, ownerId), inArray3(ledgers.id, ledgerIds)));
    const byId = validateManualVoucherLedgers(input.kind, input.lines, ledgerRows);
    const entryId = crypto3.randomUUID();
    const postedId = await postEntry(
      ownerId,
      {
        entryDate: input.entryDate,
        description: input.description,
        sourceType: "manual",
        sourceId: `manual:${input.kind}:${entryId}`,
        lines: input.lines.map((line) => ({
          code: byId.get(line.ledgerId).code,
          debit: round2(line.debit),
          credit: round2(line.credit),
          memo: line.memo ?? null
        }))
      },
      tx
    );
    await recalculateLedgerBalancesWith(tx, ownerId);
    return { id: postedId, ok: true };
  }, ownerId);
}
async function updateManualVoucher(ownerId, input) {
  if (input.lines.length < 2) throw new Error("Add at least two ledger lines.");
  const ledgerIds = input.lines.map((line) => line.ledgerId);
  if (new Set(ledgerIds).size !== ledgerIds.length) {
    throw new Error("Use a different ledger for each debit and credit line.");
  }
  const totalDebit = round2(input.lines.reduce((sum, line) => sum + Math.max(0, line.debit), 0));
  const totalCredit = round2(input.lines.reduce((sum, line) => sum + Math.max(0, line.credit), 0));
  if (Math.abs(totalDebit - totalCredit) > 5e-3) {
    throw new Error(`Unbalanced journal entry: debits ${totalDebit} vs credits ${totalCredit}.`);
  }
  return await runTx(async (tx) => {
    const [entry] = await tx.select({ id: journalEntries.id, sourceType: journalEntries.sourceType, sourceId: journalEntries.sourceId }).from(journalEntries).where(and5(eq7(journalEntries.ownerId, ownerId), eq7(journalEntries.id, input.id))).limit(1);
    if (!entry) throw new Error("Voucher not found.");
    if (entry.sourceType !== "manual") {
      throw new Error("Only manually created vouchers can be edited.");
    }
    const existingKind = String(entry.sourceId ?? "").match(
      /^manual:(payment|receipt|contra|journal):/
    )?.[1];
    if (existingKind && existingKind !== input.kind) {
      throw new Error("Voucher type cannot be changed during edit.");
    }
    const ledgerRows = await tx.select({
      id: ledgers.id,
      code: ledgers.code,
      type: ledgers.type,
      group: ledgers.group,
      subgroup: ledgers.subgroup,
      name: ledgers.name,
      isCashBank: ledgers.isCashBank,
      isBlocked: ledgers.isBlocked
    }).from(ledgers).where(and5(eq7(ledgers.ownerId, ownerId), inArray3(ledgers.id, ledgerIds)));
    validateManualVoucherLedgers(input.kind, input.lines, ledgerRows);
    await tx.update(journalEntries).set({
      entryDate: input.entryDate,
      description: input.description,
      sourceId: String(entry.sourceId ?? "").startsWith("manual:") ? String(entry.sourceId).replace(
        /^manual:(payment|receipt|contra|journal):/,
        `manual:${input.kind}:`
      ) : `manual:${input.kind}:${entry.id}`
    }).where(and5(eq7(journalEntries.ownerId, ownerId), eq7(journalEntries.id, input.id)));
    await tx.delete(journalLines).where(and5(eq7(journalLines.ownerId, ownerId), eq7(journalLines.entryId, input.id)));
    await tx.insert(journalLines).values(
      input.lines.map((line) => ({
        ownerId,
        entryId: input.id,
        ledgerId: line.ledgerId,
        debit: str2(round2(line.debit)),
        credit: str2(round2(line.credit)),
        memo: line.memo?.trim() || null
      }))
    );
    await recalculateLedgerBalancesWith(tx, ownerId);
    return { id: input.id, ok: true };
  }, ownerId);
}
async function deleteVoucherById2(ownerIdOrVoucherId, maybeVoucherId) {
  const ownerId = maybeVoucherId ? ownerIdOrVoucherId : void 0;
  const voucherId = String(maybeVoucherId ?? ownerIdOrVoucherId ?? "").trim();
  if (!voucherId) {
    throw new Error("Voucher ID is required.");
  }
  return await runTx(async (tx) => {
    const affectedLines = await tx.select({ ledgerId: journalLines.ledgerId }).from(journalLines).where(
      and5(
        ...ownerId ? [eq7(journalLines.ownerId, ownerId)] : [],
        eq7(journalLines.entryId, voucherId)
      )
    );
    const affectedLedgerIds = Array.from(
      new Set(affectedLines.map((l) => l.ledgerId).filter((id) => Boolean(id)))
    );
    const result = await deleteVoucherById(ownerId ?? "", voucherId, tx);
    await recalculateLedgerBalancesWith(tx, ownerId, affectedLedgerIds);
    return result;
  }, ownerId);
}
async function deleteAllVouchersInBooks2(ownerId) {
  return await runTx(async (tx) => {
    const result = await deleteAllVouchersInBooks(ownerId ?? "", tx);
    await recalculateLedgerBalancesWith(tx, ownerId);
    return result;
  }, ownerId);
}
var VISITOR_FOOD_TAG = "[VISITOR_FOOD]";
var FY_STORE_MARKER_PREFIX = "<!--FY_STORE:";
var FY_STORE_MARKER_SUFFIX = ":FY_STORE-->";
var num2 = (v) => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
var str2 = (n) => (round2(n) || 0).toFixed(2);
var toDateInput = (value) => {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
};
var toIsoOrNow = (value) => {
  const parsed = toDateInput(value);
  return parsed ? parsed.toISOString() : (/* @__PURE__ */ new Date()).toISOString();
};
var toLocalDateISO2 = (value) => {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    const dateOnlyMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})$/);
    if (dateOnlyMatch) return dateOnlyMatch[1];
  }
  const parsed = toDateInput(value);
  if (!parsed) return null;
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};
async function deleteEntryForWith(exec, ownerId, sourceType, sourceId) {
  const rows = await exec.select({ id: journalEntries.id }).from(journalEntries).where(
    and5(
      eq7(journalEntries.ownerId, ownerId),
      eq7(journalEntries.sourceType, sourceType),
      eq7(journalEntries.sourceId, sourceId)
    )
  );
  if (rows.length === 0) return;
  const ids = rows.map((r) => r.id);
  const affectedLines = await exec.select({ ledgerId: journalLines.ledgerId }).from(journalLines).where(and5(eq7(journalLines.ownerId, ownerId), inArray3(journalLines.entryId, ids)));
  const affectedLedgerIds = Array.from(
    new Set(affectedLines.map((l) => l.ledgerId).filter((id) => Boolean(id)))
  );
  await exec.delete(journalLines).where(and5(eq7(journalLines.ownerId, ownerId), inArray3(journalLines.entryId, ids)));
  await exec.delete(journalEntries).where(and5(eq7(journalEntries.ownerId, ownerId), inArray3(journalEntries.id, ids)));
  await recalculateLedgerBalancesWith(exec, ownerId, affectedLedgerIds);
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
async function readFiscalYearStoreWith(exec, ownerId) {
  await exec.insert(settings).values({ ownerId }).onConflictDoNothing();
  const [row] = await exec.select().from(settings).where(eq7(settings.ownerId, ownerId)).limit(1);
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
  await writeFiscalYearStoreWith(exec, ownerId, initialStore);
  return initialStore;
}
async function readFiscalYearStore(ownerId) {
  return readFiscalYearStoreWith(db, ownerId);
}
async function writeFiscalYearStoreWith(exec, ownerId, store) {
  await exec.insert(settings).values({ ownerId }).onConflictDoNothing();
  const [row] = await exec.select().from(settings).where(eq7(settings.ownerId, ownerId)).limit(1);
  const existingNotes = row?.notes;
  const nextNotes = embedFyStoreInText(existingNotes, store);
  await exec.update(settings).set({
    notes: nextNotes,
    updatedAt: /* @__PURE__ */ new Date()
  }).where(eq7(settings.ownerId, ownerId));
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
  return await runTx(async (tx) => {
    const store = await readFiscalYearStoreWith(tx, ownerId);
    const exists2 = store.years.some((y) => y.code === fiscalYear);
    if (!exists2) {
      throw new Error(`Financial year ${fiscalYear} has not been created yet.`);
    }
    store.activeFiscalYear = fiscalYear;
    await writeFiscalYearStoreWith(tx, ownerId, store);
    return {
      activeFiscalYear: store.activeFiscalYear,
      activeRecord: getActiveFyRecord(store) ?? null,
      years: store.years.map((y) => ({
        ...y,
        isActive: y.code === store.activeFiscalYear
      }))
    };
  }, ownerId);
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
  const preview = await previewFiscalYearRollover(ownerId, {
    sourceFiscalYear: input.sourceFiscalYear,
    targetFiscalYear: input.targetFiscalYear,
    startDateAd: input.startDateAd,
    carryStock: input.carryStock,
    carryReceivables: input.carryReceivables,
    closeNetProfitToEquity: input.closeNetProfitToEquity
  });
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
  const startDateAd = preview.startDateAd;
  const equityLedgerId = String(equityLedger.id);
  const rolloverVoucherId = crypto3.randomUUID();
  const entryId = crypto3.randomUUID();
  const entryNo = `JV-FY${input.targetFiscalYear.replace(/[^0-9]/g, "").slice(0, 6)}`;
  return await runTx(async (tx) => {
    const store = await readFiscalYearStoreWith(tx, ownerId);
    if (store.years.some((y) => y.code === input.targetFiscalYear)) {
      throw new Error(
        `Financial year ${input.targetFiscalYear} already exists. Switch to it instead of rolling over twice.`
      );
    }
    const nextStore = {
      activeFiscalYear: store.activeFiscalYear,
      years: store.years.map((y) => ({ ...y }))
    };
    const sourceIdx = nextStore.years.findIndex((y) => y.code === input.sourceFiscalYear);
    if (sourceIdx >= 0) {
      nextStore.years[sourceIdx] = {
        ...nextStore.years[sourceIdx],
        status: "closed",
        endDateAd: startDateAd
      };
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
    nextStore.years.push(newRecord);
    if (input.switchActive ?? true) {
      nextStore.activeFiscalYear = input.targetFiscalYear;
    }
    const allLedgerRows = await tx.select({ id: ledgers.id }).from(ledgers).where(eq7(ledgers.ownerId, ownerId));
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
    if (openingLines.length > 0) {
      await tx.insert(journalEntries).values({
        id: entryId,
        ownerId,
        entryNo,
        entryDate: startDateAd,
        sourceType: "opening",
        sourceId: rolloverVoucherId,
        description: `Opening balances carried forward from FY ${input.sourceFiscalYear} (1 Shrawan)`
      });
      await tx.insert(journalLines).values(
        openingLines.map((line) => ({
          ownerId,
          entryId,
          ledgerId: line.ledgerId,
          debit: line.debit,
          credit: line.credit,
          memo: line.memo
        }))
      );
      await recalculateLedgerBalancesWith(
        tx,
        ownerId,
        openingLines.map((l) => l.ledgerId)
      );
    }
    await writeFiscalYearStoreWith(tx, ownerId, nextStore);
    const postedEntryNo = openingLines.length > 0 ? entryNo : null;
    return {
      ok: true,
      created: newRecord,
      activeFiscalYear: nextStore.activeFiscalYear,
      postedEntryNo,
      summary: {
        assetsCarriedCount: preview.carriedAssets.length,
        liabilitiesAndEquityCarriedCount: preview.carriedLiabilitiesAndEquity.length,
        netProfitOrLossTransferred: preview.netProfitOrLoss,
        incomeAndExpensesResetCount: preview.resetToNilAccounts.length,
        openPatientDuesCarried: preview.operationalCarryover.openPatientDuesTotal,
        stockValueCarried: preview.operationalCarryover.stockValueTotal
      }
    };
  }, ownerId);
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
async function getPatientPackageProgressList(ownerId, patientId, fallbackStartDate, runner = db) {
  const [pkgItemRows, pkgRows, visitRows, serviceItemRows] = await Promise.all([
    runner.select().from(opdPatientItems).where(
      and5(
        eq7(opdPatientItems.ownerId, ownerId),
        eq7(opdPatientItems.patientId, patientId),
        eq7(opdPatientItems.itemType, "package")
      )
    ).orderBy(asc3(opdPatientItems.createdAt)),
    runner.select().from(opdPackages).where(eq7(opdPackages.ownerId, ownerId)),
    runner.select().from(opdVisits).where(and5(eq7(opdVisits.ownerId, ownerId), eq7(opdVisits.patientId, patientId))).orderBy(asc3(opdVisits.visitAt)),
    runner.select().from(opdPatientItems).where(
      and5(
        eq7(opdPatientItems.ownerId, ownerId),
        eq7(opdPatientItems.patientId, patientId),
        eq7(opdPatientItems.itemType, "service")
      )
    )
  ]);
  const pkgById = new Map(pkgRows.map((p) => [p.id, p]));
  const visitById = new Map(visitRows.map((v) => [v.id, v]));
  const serviceVisitIds = new Set(
    serviceItemRows.map((item) => item.opdVisitId).filter((id) => Boolean(id))
  );
  const grouped = /* @__PURE__ */ new Map();
  for (const item of pkgItemRows) {
    const pkg = item.packageId ? pkgById.get(item.packageId) : void 0;
    const baseName = (pkg?.name ?? item.itemName.replace(/\s*\(\d+d\)\s*$/i, "")).trim() || "OPD Package";
    const key = item.packageId ?? `name:${baseName.toLowerCase()}`;
    const rawSessions = pkg?.sessionsIncluded ?? parsePackageSessionsFromName(item.itemName) ?? 1;
    const sessionsPerUnit = Math.max(1, Number(rawSessions) || 1);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemSessions = Math.max(1, sessionsPerUnit * qty);
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        itemIds: [item.id],
        unbilledItemIds: item.billId ? [] : [item.id],
        unbilledAmount: item.billId ? 0 : num2(item.lineTotal),
        packageId: item.packageId,
        packageName: baseName,
        totalSessions: itemSessions,
        visitIds: [],
        createdAt: item.createdAt
      };
      grouped.set(key, entry);
    } else {
      entry.itemIds.push(item.id);
      if (num2(item.unitPrice) > 0) {
        entry.totalSessions += itemSessions;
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
    const startDate = firstVisit?.visitAt ?? entry.createdAt ?? fallbackStartDate ?? todayISO();
    const startMs = toDateInput(startDate)?.getTime() ?? null;
    const completedSessionCount = new Set(
      visitRows.filter((visit) => {
        if (visit.sessionNumber != null) {
          return entry.packageId != null && visit.packageId === entry.packageId;
        }
        if (visit.packageId != null || !serviceVisitIds.has(visit.id)) return false;
        const visitMs = toDateInput(visit.visitAt)?.getTime() ?? null;
        return visitMs !== null && (startMs === null || visitMs >= startMs);
      }).map((visit) => visit.id)
    ).size;
    const progress = computePackageSessions({
      totalSessions: entry.totalSessions,
      completedSessionCount
    });
    return {
      ...entry,
      ...progress
    };
  });
}
async function assertCanAssignPackage(ownerId, patientId, targetPackageId, fallbackStartDate, runner = db) {
  const list = await getPatientPackageProgressList(
    ownerId,
    patientId,
    fallbackStartDate,
    runner
  );
  const activeIncomplete = list.find((p) => !p.isCompleted);
  if (!activeIncomplete) return;
  const isSamePackage = Boolean(activeIncomplete.packageId) && activeIncomplete.packageId === targetPackageId;
  if (isSamePackage) {
    throw new Error(
      `Package "${activeIncomplete.packageName}" is already assigned and in progress (${activeIncomplete.sessionsCompleted}/${activeIncomplete.totalSessions} sessions completed, ${activeIncomplete.sessionsRemaining} sessions remaining). Complete the current session instead of assigning the package again.`
    );
  }
  throw new Error(
    `Cannot assign another package while "${activeIncomplete.packageName}" is still in progress (${activeIncomplete.sessionsCompleted}/${activeIncomplete.totalSessions} sessions completed, ${activeIncomplete.sessionsRemaining} sessions remaining). Complete the current package first; you can still add other OPD services.`
  );
}
async function assertPackageBillingAllowed(ownerId, patientId, fallbackStartDate, runner = db) {
  const list = await getPatientPackageProgressList(
    ownerId,
    patientId,
    fallbackStartDate,
    runner
  );
  const incompleteWithUnbilled = list.find(
    (p) => !p.isCompleted && p.unbilledItemIds.length > 0
  );
  if (incompleteWithUnbilled) {
    throw new Error(
      `Cannot issue bill for package "${incompleteWithUnbilled.packageName}" until all ${incompleteWithUnbilled.totalSessions} sessions are completed (${incompleteWithUnbilled.sessionsRemaining} sessions remaining). You can still issue a bill for other OPD services.`
    );
  }
}
async function getSettings(ownerId) {
  return readCached(`${ownerId}:settings`, 6e4, async () => {
    await db.insert(settings).values({ ownerId }).onConflictDoNothing();
    const [row] = await db.select().from(settings).where(eq7(settings.ownerId, ownerId)).limit(1);
    return row;
  });
}
async function saveSettings(ownerId, input) {
  const updated = await runTx(async (tx) => {
    await tx.insert(settings).values({ ownerId }).onConflictDoNothing();
    const [current] = await tx.select().from(settings).where(eq7(settings.ownerId, ownerId)).limit(1);
    const existingNotes = current?.notes;
    const fyStore = extractFyStoreFromText(existingNotes);
    const nextNotes = fyStore ? embedFyStoreInText(existingNotes, fyStore) : existingNotes ?? null;
    const rateWithFood = input.defaultRateWithFood !== void 0 ? Math.max(0, round2(input.defaultRateWithFood)) : num2(current?.defaultRateWithFood);
    const rateWithoutFood = input.defaultRateWithoutFood !== void 0 ? Math.max(0, round2(input.defaultRateWithoutFood)) : num2(current?.defaultRateWithoutFood);
    await tx.insert(settings).values({
      ownerId,
      clinicName: input.clinicName.trim() || "Clinic",
      currency: input.currency.trim() || "NPR",
      defaultRateWithFood: str2(rateWithFood),
      defaultRateWithoutFood: str2(rateWithoutFood),
      updatedAt: /* @__PURE__ */ new Date()
    }).onConflictDoUpdate({
      target: settings.ownerId,
      set: {
        clinicName: input.clinicName.trim() || "Clinic",
        currency: input.currency.trim() || "NPR",
        defaultRateWithFood: str2(rateWithFood),
        defaultRateWithoutFood: str2(rateWithoutFood),
        ...nextNotes !== null ? { notes: nextNotes } : {},
        updatedAt: /* @__PURE__ */ new Date()
      }
    });
    const [updated2] = await tx.select().from(settings).where(eq7(settings.ownerId, ownerId)).limit(1);
    return updated2;
  }, ownerId);
  invalidateReadCache(ownerId);
  return updated;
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
async function allocateNextPatientCode(ownerId, runner) {
  const rows = await runner.select({ code: patients.code }).from(patients).where(eq7(patients.ownerId, ownerId));
  return allocateNextFormattedCode(
    rows.map((r) => r.code),
    "PT",
    4
  );
}
async function allocateNextBillNo(ownerId, runner) {
  const rows = await runner.select({ billNo: bills.billNo }).from(bills).where(eq7(bills.ownerId, ownerId));
  return allocateNextFormattedCode(
    rows.map((r) => r.billNo),
    "INV",
    4
  );
}
async function allocateNextAdvanceReceiptNo(ownerId, runner) {
  const rows = await runner.select({
    receiptNo: receipts.receiptNo,
    isAdvance: receipts.isAdvance,
    billId: receipts.billId
  }).from(receipts).where(eq7(receipts.ownerId, ownerId));
  const advanceReceiptNos = rows.filter((r) => Boolean(r.isAdvance) || !r.billId).map((r) => r.receiptNo);
  return allocateNextFormattedCode(advanceReceiptNos, "REC", 3);
}
async function listUnbilledOpdItemsWith(exec, ownerId, patientId) {
  const rows = await exec.select().from(opdPatientItems).where(
    and5(
      eq7(opdPatientItems.ownerId, ownerId),
      eq7(opdPatientItems.patientId, patientId),
      isNull3(opdPatientItems.billId)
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
async function listPatients(ownerId, opts = {}) {
  const cacheKey = `${ownerId}:patients:${opts.stage ?? "all"}:${opts.search?.trim() ?? ""}`;
  return readCached(cacheKey, 15e3, () => listPatientsUncached(ownerId, opts));
}
async function listPatientsUncached(ownerId, opts = {}) {
  const clauses = [eq7(patients.ownerId, ownerId)];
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
  const rows = await db.select().from(patients).where(and5(...clauses)).orderBy(desc3(patients.updatedAt));
  if (rows.length === 0) return [];
  const [admRows, billRows, receiptRows, opdRows, opdItemRows] = await Promise.all([
    db.select().from(admissions).where(and5(eq7(admissions.ownerId, ownerId), eq7(admissions.status, "active"))),
    db.select().from(bills).where(eq7(bills.ownerId, ownerId)),
    db.select().from(receipts).where(eq7(receipts.ownerId, ownerId)),
    db.select().from(opdVisits).where(eq7(opdVisits.ownerId, ownerId)),
    db.select({
      patientId: opdPatientItems.patientId,
      billId: opdPatientItems.billId
    }).from(opdPatientItems).where(eq7(opdPatientItems.ownerId, ownerId))
  ]);
  const admByPatient = new Map(admRows.map((a) => [a.patientId, a]));
  const unbilledOpdPatients = new Set(
    opdItemRows.filter((i) => !i.billId).map((i) => i.patientId)
  );
  const opdBilledPatients = new Set(
    billRows.filter((b) => b.billType === "opd").map((b) => b.patientId)
  );
  const billed = /* @__PURE__ */ new Map();
  const paid = /* @__PURE__ */ new Map();
  const lastBill = /* @__PURE__ */ new Map();
  for (const b of billRows) {
    billed.set(b.patientId, round2((billed.get(b.patientId) ?? 0) + num2(b.total)));
    const at = toDateInput(b.issuedAt)?.getTime() ?? 0;
    const prev = lastBill.get(b.patientId);
    if (!prev || at > prev.at) lastBill.set(b.patientId, { id: b.id, at });
  }
  for (const r of receiptRows) {
    paid.set(r.patientId, round2((paid.get(r.patientId) ?? 0) + num2(r.amount)));
  }
  const opd = /* @__PURE__ */ new Map();
  for (const v of opdRows) {
    opd.set(v.patientId, round2((opd.get(v.patientId) ?? 0) + num2(v.fee)));
  }
  const today = todayISO();
  const mapped = rows.map((p) => {
    const adm = admByPatient.get(p.id);
    const billedTotal = round2(billed.get(p.id) ?? 0);
    const paidTotal = round2(paid.get(p.id) ?? 0);
    const effectiveStage = normalizeStage(p.stage, Boolean(adm), {
      hasUnbilledOpd: unbilledOpdPatients.has(p.id),
      hasOpdBill: opdBilledPatients.has(p.id),
      hasAnyBill: billedTotal > 0
    });
    return {
      id: p.id,
      code: p.code,
      fullName: p.fullName,
      age: p.age,
      sex: p.sex,
      phone: p.phone,
      complaint: p.complaint,
      stage: effectiveStage,
      registeredAt: toIsoOrNow(p.registeredAt),
      updatedAt: toIsoOrNow(p.updatedAt),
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
  if (opts.stage) {
    return mapped.filter((p) => p.stage === opts.stage);
  }
  return mapped;
}
async function getPatient(ownerId, patientId) {
  const [row] = await db.select().from(patients).where(and5(eq7(patients.id, patientId), eq7(patients.ownerId, ownerId))).limit(1);
  return row ?? null;
}
async function getPatientDetail(ownerId, patientId) {
  const patient = await getPatient(ownerId, patientId);
  if (!patient) return null;
  const [admRows, opdRows, opdItemRows, pkgRows, billRows, receiptRows, s] = await Promise.all([
    db.select().from(admissions).where(and5(eq7(admissions.ownerId, ownerId), eq7(admissions.patientId, patientId))).orderBy(desc3(admissions.admittedAt)),
    db.select().from(opdVisits).where(and5(eq7(opdVisits.ownerId, ownerId), eq7(opdVisits.patientId, patientId))).orderBy(asc3(opdVisits.visitAt)),
    db.select().from(opdPatientItems).where(and5(eq7(opdPatientItems.ownerId, ownerId), eq7(opdPatientItems.patientId, patientId))).orderBy(asc3(opdPatientItems.createdAt)),
    db.select().from(opdPackages).where(eq7(opdPackages.ownerId, ownerId)),
    db.select().from(bills).where(and5(eq7(bills.ownerId, ownerId), eq7(bills.patientId, patientId))).orderBy(desc3(bills.issuedAt)),
    db.select().from(receipts).where(and5(eq7(receipts.ownerId, ownerId), eq7(receipts.patientId, patientId))).orderBy(desc3(receipts.receivedAt)),
    getSettings(ownerId)
  ]);
  const hasActiveAdmission = admRows.some((a) => a.status === "active");
  const hasUnbilledOpd = opdItemRows.some((item) => !item.billId);
  const hasOpdBill = billRows.some((b) => b.billType === "opd");
  const hasAnyBill = billRows.some((b) => num2(b.total) > 0);
  const hasAnyOpdOrPackageBill = billRows.some(
    (b) => b.billType === "opd" || num2(b.packageTotal) > 0 || num2(b.total) > 0
  );
  const effectiveStage = normalizeStage(patient.stage, hasActiveAdmission, {
    hasUnbilledOpd,
    hasOpdBill,
    hasAnyBill
  });
  if (patient.stage !== effectiveStage) {
    await db.update(patients).set({ stage: effectiveStage, updatedAt: /* @__PURE__ */ new Date() }).where(and5(eq7(patients.id, patient.id), eq7(patients.ownerId, ownerId)));
  }
  const paidByBill = /* @__PURE__ */ new Map();
  for (const r of receiptRows) {
    if (r.billId) {
      paidByBill.set(r.billId, round2((paidByBill.get(r.billId) ?? 0) + num2(r.amount)));
    }
  }
  const pkgById = new Map(pkgRows.map((pkg) => [pkg.id, pkg]));
  const visitById = new Map(opdRows.map((v) => [v.id, v]));
  const packageByVisitId = /* @__PURE__ */ new Map();
  const itemsByVisitId = /* @__PURE__ */ new Map();
  const visitsWithServices = /* @__PURE__ */ new Set();
  const groupedPackages = /* @__PURE__ */ new Map();
  for (const item of opdItemRows) {
    const pkg = item.packageId ? pkgById.get(item.packageId) : void 0;
    const fallbackSessions = parsePackageSessionsFromName(item.itemName) || 1;
    const baseName = (pkg?.name ?? item.itemName.replace(/\s*\(\s*\d+\s*(?:d|sessions?)\s*\)\s*$/i, "")).trim() || "OPD Package";
    if (item.opdVisitId) {
      if (item.itemType === "service") {
        visitsWithServices.add(item.opdVisitId);
      }
      const rawLabel = item.itemType === "package" ? baseName : item.itemName.trim().toLowerCase() === "opd session fee" ? "OPD Consultation" : item.itemName.replace(/\s*\(\s*\d+\s*(?:d|sessions?)\s*\)\s*$/i, "").trim();
      if (rawLabel) {
        const list = itemsByVisitId.get(item.opdVisitId) ?? [];
        if (!list.includes(rawLabel)) list.push(rawLabel);
        itemsByVisitId.set(item.opdVisitId, list);
      }
    }
    if (item.itemType !== "package") continue;
    const key = item.packageId ?? `name:${baseName.toLowerCase()}`;
    const rawSessions = pkg?.sessionsIncluded ?? fallbackSessions;
    const sessionsPerUnit = Math.max(1, Number(rawSessions) || 1);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemSessions = Math.max(1, sessionsPerUnit * qty);
    let entry = groupedPackages.get(key);
    if (!entry) {
      entry = {
        id: item.id,
        packageId: item.packageId,
        packageName: baseName,
        totalSessions: itemSessions,
        visitIds: [],
        createdAt: item.createdAt,
        billedItemIds: item.billId ? [item.billId] : [],
        hasBilledItem: Boolean(item.billId)
      };
      groupedPackages.set(key, entry);
    } else {
      if (num2(item.unitPrice) > 0) {
        entry.totalSessions += itemSessions;
      }
      if (item.billId) {
        entry.hasBilledItem = true;
        if (!entry.billedItemIds.includes(item.billId)) {
          entry.billedItemIds.push(item.billId);
        }
      }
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
    const firstVisit = entry.visitIds.length > 0 ? visitById.get(entry.visitIds[0]) : opdRows[0];
    const startDate = firstVisit?.visitAt ?? entry.createdAt ?? patient.registeredAt ?? todayISO();
    const startMs = toDateInput(startDate)?.getTime() ?? null;
    const sessionVisits = opdRows.filter((visit) => {
      if (visit.sessionNumber != null) {
        return entry.packageId != null && visit.packageId === entry.packageId;
      }
      if (visit.packageId != null || !visitsWithServices.has(visit.id)) return false;
      const visitMs = toDateInput(visit.visitAt)?.getTime() ?? null;
      return visitMs !== null && (startMs === null || visitMs >= startMs);
    }).sort((a, b) => a.visitAt.getTime() - b.visitAt.getTime());
    const completedSessions = Math.min(entry.totalSessions, sessionVisits.length);
    const sessionsRemaining = Math.max(0, entry.totalSessions - completedSessions);
    const allSessionsCompleted = sessionsRemaining === 0;
    const hasBillIssued = entry.hasBilledItem || hasAnyOpdOrPackageBill;
    const isFullyCompleted = allSessionsCompleted && hasBillIssued;
    const visits = sessionVisits.map((visit, idx) => {
      const completed = Math.min(entry.totalSessions, Math.max(1, visit.sessionNumber ?? idx + 1));
      const remaining = Math.max(0, entry.totalSessions - completed);
      return {
        visitId: visit.id,
        visitAt: toIsoOrNow(visit.visitAt),
        sessionNumber: completed,
        sessionsCompleted: completed,
        sessionsRemaining: remaining
      };
    });
    return {
      id: entry.id,
      packageId: entry.packageId,
      packageName: entry.packageName,
      totalSessions: entry.totalSessions,
      sessionsCompleted: completedSessions,
      sessionsRemaining,
      allSessionsCompleted,
      isCompleted: isFullyCompleted,
      hasBillIssued,
      billId: entry.billedItemIds[0] ?? null,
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
      issuedAt: toIsoOrNow(b.issuedAt),
      paid,
      due: dueOf(total, paid)
    };
  });
  const advanceReceipts = receiptRows.filter((r) => Boolean(r.isAdvance) || !r.billId).sort((a, b) => (toDateInput(a.receivedAt)?.getTime() ?? 0) - (toDateInput(b.receivedAt)?.getTime() ?? 0));
  const recNoById = /* @__PURE__ */ new Map();
  advanceReceipts.forEach((r, idx) => {
    recNoById.set(r.id, r.receiptNo || `REC-${String(idx + 1).padStart(3, "0")}`);
  });
  return {
    patient: {
      ...patient,
      stage: effectiveStage,
      registeredAt: toIsoOrNow(patient.registeredAt),
      updatedAt: toIsoOrNow(patient.updatedAt),
      createdAt: toIsoOrNow(patient.createdAt)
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
        visitAt: toIsoOrNow(v.visitAt),
        fee: num2(v.fee),
        treatmentNotes: v.treatmentNotes,
        sessionsPlanned: v.sessionsPlanned,
        packageId: v.packageId ?? linkedPkg?.packageId ?? null,
        sessionNumber: v.sessionNumber,
        packageName: linkedPkg?.packageName ?? null,
        serviceNames: itemsByVisitId.get(v.id) ?? [],
        hasServices: visitsWithServices.has(v.id)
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
      receivedAt: toIsoOrNow(r.receivedAt)
    })),
    settings: s
  };
}
async function getPackageReport(ownerId) {
  const [patientRows, pkgItemRows, pkgRows, opdRows, billRows, serviceItemRows] = await Promise.all([
    db.select().from(patients).where(eq7(patients.ownerId, ownerId)),
    db.select().from(opdPatientItems).where(
      and5(eq7(opdPatientItems.ownerId, ownerId), eq7(opdPatientItems.itemType, "package"))
    ).orderBy(asc3(opdPatientItems.createdAt)),
    db.select().from(opdPackages).where(eq7(opdPackages.ownerId, ownerId)),
    db.select().from(opdVisits).where(and5(eq7(opdVisits.ownerId, ownerId))).orderBy(asc3(opdVisits.visitAt)),
    db.select().from(bills).where(eq7(bills.ownerId, ownerId)),
    db.select().from(opdPatientItems).where(
      and5(eq7(opdPatientItems.ownerId, ownerId), eq7(opdPatientItems.itemType, "service"))
    )
  ]);
  const patientById = new Map(patientRows.map((p) => [p.id, p]));
  const pkgById = new Map(pkgRows.map((pkg) => [pkg.id, pkg]));
  const visitById = new Map(opdRows.map((v) => [v.id, v]));
  const visitsByPatient = /* @__PURE__ */ new Map();
  const todayStr = todayISO();
  const patientsWithOpdOrPackageBill = new Set(
    billRows.filter((b) => b.billType === "opd" || num2(b.packageTotal) > 0 || num2(b.total) > 0).map((b) => b.patientId)
  );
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
    const fallbackSessions = parsePackageSessionsFromName(item.itemName) || 1;
    const baseName = (pkg?.name ?? item.itemName.replace(/\s*\(\s*\d+\s*(?:d|sessions?)\s*\)\s*$/i, "")).trim() || "OPD Package";
    const key = `${item.patientId}::${item.packageId ?? `name:${baseName.toLowerCase()}`}`;
    const rawSessions = pkg?.sessionsIncluded ?? fallbackSessions;
    const sessionsPerUnit = Math.max(1, Number(rawSessions) || 1);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemSessions = Math.max(1, sessionsPerUnit * qty);
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        patientId: item.patientId,
        packageId: item.packageId,
        packageName: baseName,
        totalSessions: itemSessions,
        visitIds: [],
        createdAt: item.createdAt,
        billedItemIds: item.billId ? [item.billId] : [],
        hasBilledItem: Boolean(item.billId)
      };
      grouped.set(key, entry);
    } else {
      if (num2(item.unitPrice) > 0) {
        entry.totalSessions += itemSessions;
      }
      if (item.billId) {
        entry.hasBilledItem = true;
        if (!entry.billedItemIds.includes(item.billId)) {
          entry.billedItemIds.push(item.billId);
        }
      }
    }
    if (item.opdVisitId && !entry.visitIds.includes(item.opdVisitId)) {
      entry.visitIds.push(item.opdVisitId);
    }
  }
  const rows = [...grouped.values()].map((entry) => {
    const patient = patientById.get(entry.patientId);
    const patientVisits = visitsByPatient.get(entry.patientId) ?? [];
    const sortedVisitIds = [...entry.visitIds].sort((a, b) => {
      const timeA = toDateInput(visitById.get(a)?.visitAt)?.getTime() ?? 0;
      const timeB = toDateInput(visitById.get(b)?.visitAt)?.getTime() ?? 0;
      return timeA - timeB;
    });
    const firstVisit = sortedVisitIds.length > 0 ? visitById.get(sortedVisitIds[0]) : patientVisits[0];
    const startDate = firstVisit?.visitAt ?? entry.createdAt ?? patient.registeredAt ?? todayStr;
    const startMs = toDateInput(startDate)?.getTime() ?? null;
    const serviceVisitIds = new Set(
      serviceItemRows.filter((item) => item.patientId === entry.patientId && item.opdVisitId).map((item) => item.opdVisitId)
    );
    const completedSessionVisits = patientVisits.filter((visit) => {
      if (visit.sessionNumber != null) {
        return entry.packageId != null && visit.packageId === entry.packageId;
      }
      if (visit.packageId != null || !serviceVisitIds.has(visit.id)) return false;
      const visitMs = toDateInput(visit.visitAt)?.getTime() ?? null;
      return visitMs !== null && (startMs === null || visitMs >= startMs);
    });
    const progress = computePackageSessions({
      totalSessions: entry.totalSessions,
      completedSessionCount: completedSessionVisits.length
    });
    const sessionsCompleted = progress.sessionsCompleted;
    const sessionsRemaining = progress.sessionsRemaining;
    const computedStatus = progress.status;
    const hasBillIssued = entry.hasBilledItem || patientsWithOpdOrPackageBill.has(entry.patientId);
    const status = computedStatus === "completed" && hasBillIssued ? "completed" : computedStatus === "completed" && !hasBillIssued ? "expiring" : computedStatus;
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
      totalSessions: entry.totalSessions,
      sessionsCompleted,
      sessionsRemaining,
      status,
      hasBillIssued,
      billId: entry.billedItemIds[0] ?? null,
      lastVisitAt
    };
  });
  rows.sort((a, b) => {
    const order = { expiring: 0, active: 1, completed: 2 };
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    return a.sessionsRemaining - b.sessionsRemaining;
  });
  return rows;
}
async function createPatient(ownerId, input) {
  const cleanName = input.fullName.trim();
  if (!cleanName) throw new Error("Patient full name is required.");
  return await runTx(async (tx) => {
    const code = await allocateNextPatientCode(ownerId, tx);
    const [row] = await tx.insert(patients).values({
      ownerId,
      code,
      fullName: cleanName,
      age: input.age ?? null,
      sex: input.sex ?? null,
      phone: input.phone ?? null,
      address: input.address ?? null,
      complaint: input.complaint ?? null,
      notes: input.notes ?? null,
      stage: "registered"
    }).returning();
    await syncRegisteredPatientLedgers(ownerId, tx);
    return { ...row, registeredAt: toIsoOrNow(row.registeredAt) };
  }, ownerId);
}
async function updatePatient(ownerId, patientId, input) {
  const patch = { updatedAt: /* @__PURE__ */ new Date() };
  if (input.fullName !== void 0) {
    const trimmed = input.fullName.trim();
    if (!trimmed) throw new Error("Patient full name cannot be empty.");
    patch.fullName = trimmed;
  }
  if (input.age !== void 0) patch.age = input.age;
  if (input.sex !== void 0) patch.sex = input.sex;
  if (input.phone !== void 0) patch.phone = input.phone;
  if (input.address !== void 0) patch.address = input.address;
  if (input.complaint !== void 0) patch.complaint = input.complaint;
  if (input.notes !== void 0) patch.notes = input.notes;
  const [row] = await db.update(patients).set(patch).where(and5(eq7(patients.id, patientId), eq7(patients.ownerId, ownerId))).returning();
  return row ?? null;
}
async function deletePatient(ownerId, patientId) {
  return await runTx(async (tx) => {
    const [patient] = await tx.select({ id: patients.id, fullName: patients.fullName }).from(patients).where(and5(eq7(patients.id, patientId), eq7(patients.ownerId, ownerId))).limit(1);
    if (!patient) return null;
    const matchingPatients = await findPatientsByCustomerName(tx, ownerId, patient.fullName);
    const customerLedgers = await tx.select({
      id: ledgers.id,
      name: ledgers.name,
      group: ledgers.group,
      isSystem: ledgers.isSystem
    }).from(ledgers).where(eq7(ledgers.ownerId, ownerId));
    const matchingLedgers = customerLedgers.filter(
      (ledger) => !ledger.isSystem && (ledger.group?.trim().toLowerCase() === "customer" || /^customer\s*-/i.test(ledger.name)) && normalizeCustomerIdentity(ledger.name) === normalizeCustomerIdentity(patient.fullName)
    );
    const ledgerIds = matchingLedgers.map((ledger) => ledger.id);
    if (await customerHasHistory(tx, ownerId, patient.fullName, matchingPatients, ledgerIds)) {
      throw new Error(
        `Cannot delete "${patient.fullName}" because linked clinical or financial history exists. The customer and ledger were kept to preserve those records.`
      );
    }
    if (ledgerIds.length > 0) {
      await tx.delete(ledgers).where(and5(eq7(ledgers.ownerId, ownerId), inArray3(ledgers.id, ledgerIds)));
    }
    if (matchingPatients.length > 0) {
      await tx.delete(patients).where(and5(eq7(patients.ownerId, ownerId), inArray3(patients.id, matchingPatients.map((p) => p.id))));
    }
    return patient;
  }, ownerId);
}
async function listOpdServices(ownerId) {
  return db.select().from(opdServices).where(and5(eq7(opdServices.ownerId, ownerId), eq7(opdServices.isActive, true))).orderBy(asc3(opdServices.name));
}
async function createOpdService(ownerId, input) {
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error("Service name is required.");
  const [row] = await db.insert(opdServices).values({
    ownerId,
    name: cleanName,
    description: input.description ?? null,
    rate: str2(Math.max(0, round2(input.rate)))
  }).returning();
  return row;
}
async function updateOpdService(ownerId, serviceId, input) {
  const patch = {};
  if (input.name !== void 0) {
    const cleanName = input.name.trim();
    if (!cleanName) throw new Error("Service name cannot be empty.");
    patch.name = cleanName;
  }
  if (input.description !== void 0) patch.description = input.description;
  if (input.rate !== void 0) patch.rate = str2(Math.max(0, round2(input.rate)));
  if (Object.keys(patch).length === 0) {
    const [existing] = await db.select().from(opdServices).where(and5(eq7(opdServices.id, serviceId), eq7(opdServices.ownerId, ownerId))).limit(1);
    return existing ?? null;
  }
  const [row] = await db.update(opdServices).set(patch).where(and5(eq7(opdServices.id, serviceId), eq7(opdServices.ownerId, ownerId))).returning();
  return row ?? null;
}
async function deleteOpdService(ownerId, serviceId) {
  const [row] = await db.update(opdServices).set({ isActive: false }).where(and5(eq7(opdServices.id, serviceId), eq7(opdServices.ownerId, ownerId))).returning();
  return row ?? null;
}
async function listOpdPackages(ownerId) {
  return db.select().from(opdPackages).where(and5(eq7(opdPackages.ownerId, ownerId), eq7(opdPackages.isActive, true))).orderBy(asc3(opdPackages.sessionsIncluded), asc3(opdPackages.name));
}
async function createOpdPackage(ownerId, input) {
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error("Package name is required.");
  const [row] = await db.insert(opdPackages).values({
    ownerId,
    name: cleanName,
    description: input.description ?? null,
    sessionsIncluded: Math.max(1, Math.floor(Number(input.sessionsIncluded) || 1)),
    price: str2(Math.max(0, round2(input.price)))
  }).returning();
  return row;
}
async function updateOpdPackage(ownerId, packageId, input) {
  const patch = {};
  if (input.name !== void 0) {
    const cleanName = input.name.trim();
    if (!cleanName) throw new Error("Package name cannot be empty.");
    patch.name = cleanName;
  }
  if (input.description !== void 0) patch.description = input.description;
  if (input.sessionsIncluded !== void 0) {
    patch.sessionsIncluded = Math.max(1, Math.floor(Number(input.sessionsIncluded) || 1));
  }
  if (input.price !== void 0) {
    patch.price = str2(Math.max(0, round2(input.price)));
  }
  if (Object.keys(patch).length === 0) {
    const [existing] = await db.select().from(opdPackages).where(and5(eq7(opdPackages.id, packageId), eq7(opdPackages.ownerId, ownerId))).limit(1);
    return existing ?? null;
  }
  const [row] = await db.update(opdPackages).set(patch).where(and5(eq7(opdPackages.id, packageId), eq7(opdPackages.ownerId, ownerId))).returning();
  return row ?? null;
}
async function deleteOpdPackage(ownerId, packageId) {
  const [row] = await db.update(opdPackages).set({ isActive: false }).where(
    and5(
      eq7(opdPackages.id, packageId),
      eq7(opdPackages.ownerId, ownerId),
      eq7(opdPackages.isActive, true)
    )
  ).returning();
  return row ?? null;
}
async function addOpdPatientItem(ownerId, input) {
  return await runTx(async (tx) => {
    const [patient] = await tx.select().from(patients).where(and5(eq7(patients.id, input.patientId), eq7(patients.ownerId, ownerId))).for("update").limit(1);
    if (!patient) return null;
    const qty = Math.max(1, Math.min(200, Math.floor(Number(input.quantity) || 1)));
    let itemName = "OPD Item";
    let unitPrice = Math.max(0, round2(num2(input.customUnitPrice ?? 0)));
    if (input.itemType === "package") {
      if (!input.packageId) throw new Error("Select an OPD package.");
      await assertNotAdmittedForOpdPackage(ownerId, input.patientId, patient.stage, tx);
      await assertCanAssignPackage(
        ownerId,
        input.patientId,
        input.packageId,
        patient.registeredAt,
        tx
      );
      const [pkg] = await tx.select().from(opdPackages).where(and5(eq7(opdPackages.id, input.packageId), eq7(opdPackages.ownerId, ownerId))).limit(1);
      if (!pkg) return null;
      itemName = `${pkg.name} (${pkg.sessionsIncluded} sessions)`;
      if (input.customUnitPrice === void 0) unitPrice = num2(pkg.price);
    } else {
      if (!input.serviceId) throw new Error("Select an OPD service.");
      const [svc] = await tx.select().from(opdServices).where(and5(eq7(opdServices.id, input.serviceId), eq7(opdServices.ownerId, ownerId))).limit(1);
      if (!svc) return null;
      itemName = svc.name;
      if (input.customUnitPrice === void 0) unitPrice = num2(svc.rate);
    }
    const lineTotal = round2(unitPrice * qty);
    const [row] = await tx.insert(opdPatientItems).values({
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
  }, ownerId);
}
async function listUnbilledOpdItems(ownerId, patientId) {
  return listUnbilledOpdItemsWith(db, ownerId, patientId);
}
async function removeOpdPatientItem(ownerId, itemId) {
  return await runTx(async (tx) => {
    const [target] = await tx.select().from(opdPatientItems).where(and5(eq7(opdPatientItems.id, itemId), eq7(opdPatientItems.ownerId, ownerId))).limit(1);
    if (!target) return false;
    if (!target.billId) {
      await tx.delete(opdPatientItems).where(
        and5(
          eq7(opdPatientItems.ownerId, ownerId),
          eq7(opdPatientItems.patientId, target.patientId),
          eq7(opdPatientItems.itemName, target.itemName),
          isNull3(opdPatientItems.billId)
        )
      );
      return true;
    }
    const [row] = await tx.delete(opdPatientItems).where(and5(eq7(opdPatientItems.id, itemId), eq7(opdPatientItems.ownerId, ownerId))).returning();
    return Boolean(row);
  }, ownerId);
}
async function sendToOpd(ownerId, patientId, input) {
  return await runTx(async (tx) => {
    const [patient] = await tx.select().from(patients).where(and5(eq7(patients.id, patientId), eq7(patients.ownerId, ownerId))).for("update").limit(1);
    if (!patient) return null;
    const [activeAdm] = await tx.select({ id: admissions.id }).from(admissions).where(
      and5(
        eq7(admissions.ownerId, ownerId),
        eq7(admissions.patientId, patientId),
        eq7(admissions.status, "active")
      )
    ).limit(1);
    const currentStage = normalizeStage(patient.stage, Boolean(activeAdm));
    const isIpdContext = Boolean(input.keepInIpd || activeAdm || currentStage === "ipd");
    if (input.packageId) {
      await assertNotAdmittedForOpdPackage(ownerId, patientId, patient.stage, tx);
    }
    const pkgProgressList = await getPatientPackageProgressList(
      ownerId,
      patientId,
      patient.registeredAt,
      tx
    );
    const activeIncompletePkg = pkgProgressList.find((p) => !p.isCompleted) ?? null;
    if (input.completeSession && isIpdContext) {
      throw new Error("OPD package sessions cannot be completed while the patient is admitted in IPD.");
    }
    if (input.completeSession && !activeIncompletePkg) {
      throw new Error("There is no active OPD package session to complete.");
    }
    if (input.packageId) {
      await assertCanAssignPackage(
        ownerId,
        patientId,
        input.packageId,
        patient.registeredAt,
        tx
      );
    }
    const resolvedPackageId = isIpdContext ? null : input.packageId ?? activeIncompletePkg?.packageId ?? null;
    const completedSessionNumber = input.completeSession ? (activeIncompletePkg?.sessionsCompleted ?? 0) + 1 : null;
    if (input.completeSession && activeIncompletePkg && completedSessionNumber !== null && completedSessionNumber > activeIncompletePkg.totalSessions) {
      throw new Error("All sessions in this OPD package have already been completed.");
    }
    const isContinuingExistingPackage = Boolean(
      !isIpdContext && activeIncompletePkg && (!input.packageId || input.packageId === activeIncompletePkg.packageId)
    );
    let packagePrice = 0;
    let packageSessions = input.sessionsPlanned ?? null;
    let selectedPkg;
    if (resolvedPackageId) {
      const [pkg] = await tx.select().from(opdPackages).where(and5(eq7(opdPackages.id, resolvedPackageId), eq7(opdPackages.ownerId, ownerId))).limit(1);
      if (!pkg) {
        throw new Error("Selected OPD package was not found.");
      }
      selectedPkg = pkg;
      packagePrice = isContinuingExistingPackage ? 0 : num2(pkg.price);
      if (packageSessions === null) packageSessions = pkg.sessionsIncluded;
    }
    const packageCharge = selectedPkg && !isContinuingExistingPackage ? Math.max(0, round2(input.fee !== void 0 ? input.fee : packagePrice)) : 0;
    const selectedServices = [];
    if (input.serviceIds && input.serviceIds.length > 0) {
      const uniqueIds = [...new Set(input.serviceIds)];
      const svcRows = await tx.select().from(opdServices).where(
        and5(
          eq7(opdServices.ownerId, ownerId),
          eq7(opdServices.isActive, true),
          inArray3(opdServices.id, uniqueIds)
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
      selectedServices.reduce(
        (sum, entry) => sum + round2(
          Math.max(0, round2(num2(input.serviceRates?.[entry.svc.id] ?? entry.svc.rate))) * entry.qty
        ),
        0
      )
    );
    const totalVisitCharge = round2(packageCharge + servicesTotal);
    const nextStage = isIpdContext ? "ipd" : "opd";
    const [visit] = await tx.insert(opdVisits).values({
      ownerId,
      patientId,
      visitAt: input.entryDate ? /* @__PURE__ */ new Date(`${input.entryDate}T12:00:00`) : void 0,
      fee: str2(totalVisitCharge),
      treatmentNotes: input.treatmentNotes ?? null,
      sessionsPlanned: packageSessions,
      packageId: resolvedPackageId,
      sessionNumber: completedSessionNumber
    }).returning();
    if (selectedPkg && !isContinuingExistingPackage) {
      await tx.insert(opdPatientItems).values({
        ownerId,
        patientId,
        opdVisitId: visit.id,
        itemType: "package",
        serviceId: null,
        packageId: selectedPkg.id,
        itemName: `${selectedPkg.name} (${selectedPkg.sessionsIncluded} sessions)`,
        quantity: 1,
        unitPrice: str2(packageCharge),
        lineTotal: str2(packageCharge),
        billId: null
      });
    }
    for (const { svc, qty } of selectedServices) {
      const unitPrice = Math.max(
        0,
        round2(num2(input.serviceRates?.[svc.id] ?? svc.rate))
      );
      await tx.insert(opdPatientItems).values({
        ownerId,
        patientId,
        opdVisitId: visit.id,
        itemType: "service",
        serviceId: svc.id,
        packageId: null,
        itemName: svc.name,
        quantity: qty,
        unitPrice: str2(unitPrice),
        lineTotal: str2(round2(unitPrice * qty)),
        billId: null
      });
    }
    if (patient.stage !== nextStage) {
      await tx.update(patients).set({ stage: nextStage, updatedAt: /* @__PURE__ */ new Date() }).where(and5(eq7(patients.id, patientId), eq7(patients.ownerId, ownerId)));
    }
    return {
      ...visit,
      stage: nextStage,
      patientStage: nextStage
    };
  }, ownerId);
}
async function applyAdvanceReceiptsToBillWith(exec, ownerId, patientId, billId, amountToApply) {
  let remainingToApply = round2(amountToApply);
  const applied = [];
  if (remainingToApply <= 0) {
    return { advanceApplied: 0, applied };
  }
  const allPatientReceipts = await exec.select().from(receipts).where(and5(eq7(receipts.ownerId, ownerId), eq7(receipts.patientId, patientId))).orderBy(asc3(receipts.receivedAt), asc3(receipts.createdAt)).for("update");
  const unallocated = allPatientReceipts.filter((r) => !r.billId);
  for (let i = 0; i < unallocated.length && remainingToApply > 0; i++) {
    const adv = unallocated[i];
    const advAmt = round2(num2(adv.amount));
    if (advAmt <= 0) continue;
    const recLabel = adv.receiptNo || `REC-${String(i + 1).padStart(3, "0")}`;
    if (advAmt <= remainingToApply) {
      const [claimed] = await exec.update(receipts).set({
        billId,
        isAdvance: false,
        notes: adv.notes ? `${adv.notes} (applied to bill)` : "Advance applied to bill"
      }).where(
        and5(
          eq7(receipts.id, adv.id),
          eq7(receipts.ownerId, ownerId),
          isNull3(receipts.billId)
        )
      ).returning({ id: receipts.id });
      if (!claimed) continue;
      applied.push({
        id: adv.id,
        receiptNo: recLabel,
        amount: advAmt,
        method: adv.method
      });
      remainingToApply = round2(remainingToApply - advAmt);
    } else {
      const usedPortion = remainingToApply;
      const leftoverPortion = round2(advAmt - usedPortion);
      const [claimed] = await exec.update(receipts).set({
        billId,
        isAdvance: false,
        amount: str2(usedPortion),
        notes: adv.notes ? `${adv.notes} (partial advance applied)` : "Partial advance applied"
      }).where(
        and5(
          eq7(receipts.id, adv.id),
          eq7(receipts.ownerId, ownerId),
          isNull3(receipts.billId)
        )
      ).returning({ id: receipts.id });
      if (!claimed) continue;
      await exec.insert(receipts).values({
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
  return await runTx(async (tx) => {
    const [patient] = await tx.select().from(patients).where(and5(eq7(patients.id, input.patientId), eq7(patients.ownerId, ownerId))).for("update").limit(1);
    if (!patient) return null;
    await assertPackageBillingAllowed(
      ownerId,
      input.patientId,
      patient.registeredAt,
      tx
    );
    const [activeAdm] = await tx.select({ id: admissions.id }).from(admissions).where(
      and5(
        eq7(admissions.ownerId, ownerId),
        eq7(admissions.patientId, input.patientId),
        eq7(admissions.status, "active")
      )
    ).limit(1);
    const [visitRows, unbilledItems] = await Promise.all([
      tx.select().from(opdVisits).where(and5(eq7(opdVisits.ownerId, ownerId), eq7(opdVisits.patientId, input.patientId))).orderBy(desc3(opdVisits.visitAt)),
      listUnbilledOpdItemsWith(tx, ownerId, input.patientId)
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
      const requested = Math.max(0, round2(input.opdFee));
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
    const otherCharges = Math.max(0, round2(input.otherCharges ?? 0));
    const discount = Math.max(0, round2(input.discount ?? 0));
    const totals = calcBill({
      days: 0,
      ratePerDay: 0,
      foodIncluded: false,
      foodRatePerDay: 0,
      opdFee: combinedOpdAndPackage,
      otherCharges,
      discount
    });
    const billNo = await allocateNextBillNo(ownerId, tx);
    const billId = crypto3.randomUUID();
    const issuedAt = (/* @__PURE__ */ new Date()).toISOString();
    const itemIds = unbilledItems.flatMap(
      (i) => "mergedIds" in i && Array.isArray(i.mergedIds) ? i.mergedIds : [i.id]
    );
    const currentStage = normalizeStage(patient.stage, Boolean(activeAdm));
    const shouldMoveToDischarged = !activeAdm && currentStage !== "ipd";
    const resultingStage = shouldMoveToDischarged ? "discharged" : currentStage;
    const [insertedBill] = await tx.insert(bills).values({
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
    }).returning();
    if (itemIds.length > 0) {
      await tx.update(opdPatientItems).set({ billId: insertedBill.id }).where(
        and5(
          eq7(opdPatientItems.ownerId, ownerId),
          inArray3(opdPatientItems.id, itemIds),
          isNull3(opdPatientItems.billId)
        )
      );
    }
    if (shouldMoveToDischarged && patient.stage !== resultingStage) {
      await tx.update(patients).set({ stage: resultingStage, updatedAt: /* @__PURE__ */ new Date() }).where(and5(eq7(patients.id, input.patientId), eq7(patients.ownerId, ownerId)));
    }
    const adv = await applyAdvanceReceiptsToBillWith(
      tx,
      ownerId,
      input.patientId,
      insertedBill.id,
      totals.total
    );
    await postInvoice(
      ownerId,
      {
        id: insertedBill.id,
        total: totals.total,
        billNo,
        patientName: patient.fullName,
        issuedAt
      },
      tx
    );
    const netDue = dueOf(totals.total, adv.advanceApplied);
    return {
      billId: insertedBill.id,
      billNo,
      total: totals.total,
      grossTotal: totals.total,
      advanceApplied: adv.advanceApplied,
      netDue,
      appliedReceipts: adv.applied,
      opdFee: combinedOpdAndPackage,
      packageTotal,
      stage: resultingStage,
      patientStage: resultingStage,
      bill: insertedBill
    };
  }, ownerId);
}
async function admitToIpd(ownerId, patientId, input) {
  return await runTx(async (tx) => {
    const [patient] = await tx.select().from(patients).where(and5(eq7(patients.id, patientId), eq7(patients.ownerId, ownerId))).for("update").limit(1);
    if (!patient) return null;
    await assertNoActiveOpdPackageForAdmission(
      ownerId,
      patientId,
      patient.registeredAt,
      tx
    );
    const existing = await tx.select().from(admissions).where(
      and5(
        eq7(admissions.ownerId, ownerId),
        eq7(admissions.patientId, patientId),
        eq7(admissions.status, "active")
      )
    ).for("update").limit(1);
    if (existing.length > 0) {
      throw new Error("This patient already has an active admission.");
    }
    const roomType = resolveAdmissionRoomType(input.roomType, input.bedWard);
    const hasVisitorFood = Boolean(input.foodIncluded && input.visitorFood);
    const rawNotes = input.admittingNotes?.trim() ?? "";
    const finalAdmittingNotes = hasVisitorFood ? rawNotes.includes(VISITOR_FOOD_TAG) ? rawNotes : [rawNotes, VISITOR_FOOD_TAG].filter(Boolean).join(" \xB7 ") : rawNotes || null;
    const [adm] = await tx.insert(admissions).values({
      ownerId,
      patientId,
      admittedAt: input.admittedAt || todayISO(),
      roomType,
      ratePerDay: str2(Math.max(0, round2(input.ratePerDay))),
      foodIncluded: input.foodIncluded,
      foodRatePerDay: str2(
        input.foodIncluded ? Math.max(0, round2(input.foodRatePerDay ?? 0)) : 0
      ),
      bedWard: input.bedWard ?? null,
      admittingNotes: finalAdmittingNotes,
      status: "active"
    }).returning();
    await tx.update(patients).set({ stage: "ipd", updatedAt: /* @__PURE__ */ new Date() }).where(and5(eq7(patients.id, patientId), eq7(patients.ownerId, ownerId)));
    return adm;
  }, ownerId);
}
async function dischargeAndBill(ownerId, patientId, input) {
  return await runTx(async (tx) => {
    const [patient] = await tx.select().from(patients).where(and5(eq7(patients.id, patientId), eq7(patients.ownerId, ownerId))).for("update").limit(1);
    if (!patient) return { error: "not_found" };
    await assertPackageBillingAllowed(
      ownerId,
      patientId,
      patient.registeredAt,
      tx
    );
    const [adm] = await tx.select().from(admissions).where(
      and5(
        eq7(admissions.ownerId, ownerId),
        eq7(admissions.patientId, patientId),
        eq7(admissions.status, "active")
      )
    ).for("update").limit(1);
    const dischargedAt = input.dischargedAt || todayISO();
    if (adm) {
      const [closedAdm] = await tx.update(admissions).set({
        dischargedAt,
        status: "closed",
        ratePerDay: str2(
          Math.max(
            0,
            round2(input.ratePerDay !== void 0 ? input.ratePerDay : num2(adm.ratePerDay))
          )
        )
      }).where(
        and5(
          eq7(admissions.id, adm.id),
          eq7(admissions.ownerId, ownerId),
          eq7(admissions.status, "active")
        )
      ).returning({ id: admissions.id });
      if (!closedAdm) {
        throw new Error("This admission was already discharged concurrently.");
      }
    }
    const [opdRows, unbilledItems] = await Promise.all([
      tx.select().from(opdVisits).where(and5(eq7(opdVisits.ownerId, ownerId), eq7(opdVisits.patientId, patientId))),
      listUnbilledOpdItemsWith(tx, ownerId, patientId)
    ]);
    const unbilledItemsTotal = round2(
      unbilledItems.reduce((s, item) => s + num2(item.lineTotal), 0)
    );
    const opdVisitTotal = round2(opdRows.reduce((s, v) => s + num2(v.fee), 0));
    const derivedOpdTotal = unbilledItemsTotal > 0 ? unbilledItemsTotal : opdVisitTotal;
    const days = adm ? billingDays(adm.admittedAt, dischargedAt) : 0;
    const ratePerDay = Math.max(
      0,
      round2(
        input.ratePerDay !== void 0 ? input.ratePerDay : adm ? num2(adm.ratePerDay) : 0
      )
    );
    const foodIncluded = adm ? adm.foodIncluded : false;
    const admittedWithVisitor = Boolean(
      foodIncluded && adm?.admittingNotes?.includes(VISITOR_FOOD_TAG)
    );
    const visitorFood = foodIncluded ? typeof input.visitorFood === "boolean" ? input.visitorFood : admittedWithVisitor : false;
    const foodRatePerDay = foodIncluded ? Math.max(
      0,
      round2(
        input.foodRatePerDay !== void 0 ? input.foodRatePerDay : adm ? num2(adm.foodRatePerDay) : 0
      )
    ) : 0;
    const opdFee = Math.max(
      0,
      round2(input.opdFee !== void 0 ? input.opdFee : derivedOpdTotal)
    );
    const otherCharges = Math.max(0, round2(input.otherCharges ?? 0));
    const discount = Math.max(0, round2(input.discount ?? 0));
    const rawNotes = input.notes?.trim() ?? "";
    const cleanedNotes = rawNotes.replace(VISITOR_FOOD_TAG, "").trim();
    const finalBillNotes = visitorFood ? [cleanedNotes, VISITOR_FOOD_TAG].filter(Boolean).join(" ") : cleanedNotes || null;
    const totals = calcBill({
      days,
      ratePerDay,
      foodIncluded,
      foodRatePerDay,
      opdFee,
      otherCharges,
      discount
    });
    const billNo = await allocateNextBillNo(ownerId, tx);
    const billId = crypto3.randomUUID();
    const issuedAt = (/* @__PURE__ */ new Date()).toISOString();
    const itemIds = unbilledItems.flatMap(
      (i) => "mergedIds" in i && Array.isArray(i.mergedIds) ? i.mergedIds : [i.id]
    );
    const [insertedBill] = await tx.insert(bills).values({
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
      otherCharges: str2(otherCharges),
      discount: str2(discount),
      total: str2(totals.total),
      notes: finalBillNotes
    }).returning();
    if (itemIds.length > 0) {
      await tx.update(opdPatientItems).set({ billId: insertedBill.id }).where(
        and5(
          eq7(opdPatientItems.ownerId, ownerId),
          inArray3(opdPatientItems.id, itemIds),
          isNull3(opdPatientItems.billId)
        )
      );
    }
    await tx.update(patients).set({ stage: "discharged", updatedAt: /* @__PURE__ */ new Date() }).where(and5(eq7(patients.id, patientId), eq7(patients.ownerId, ownerId)));
    const adv = await applyAdvanceReceiptsToBillWith(
      tx,
      ownerId,
      patientId,
      insertedBill.id,
      totals.total
    );
    await postInvoice(
      ownerId,
      {
        id: insertedBill.id,
        total: totals.total,
        billNo,
        patientName: patient.fullName,
        issuedAt
      },
      tx
    );
    const netDue = dueOf(totals.total, adv.advanceApplied);
    return {
      billId,
      billNo,
      days,
      total: totals.total,
      grossTotal: totals.total,
      advanceApplied: adv.advanceApplied,
      netDue,
      appliedReceipts: adv.applied
    };
  }, ownerId);
}
async function listBills(ownerId) {
  const [rows, receiptRows, patientRows] = await Promise.all([
    db.select().from(bills).where(eq7(bills.ownerId, ownerId)).orderBy(desc3(bills.issuedAt)),
    db.select().from(receipts).where(eq7(receipts.ownerId, ownerId)),
    db.select().from(patients).where(eq7(patients.ownerId, ownerId))
  ]);
  const byId = new Map(patientRows.map((p) => [p.id, p]));
  const paid = /* @__PURE__ */ new Map();
  for (const r of receiptRows) {
    if (r.billId) {
      paid.set(r.billId, round2((paid.get(r.billId) ?? 0) + num2(r.amount)));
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
      issuedAt: toIsoOrNow(b.issuedAt),
      foodIncluded: num2(b.foodTotal) > 0
    };
  });
}
async function getBill(ownerId, billId) {
  const [b] = await db.select().from(bills).where(and5(eq7(bills.id, billId), eq7(bills.ownerId, ownerId))).limit(1);
  if (!b) return null;
  const [[p], receiptRows, opdItemRows, opdVisitRows, s] = await Promise.all([
    db.select().from(patients).where(and5(eq7(patients.id, b.patientId), eq7(patients.ownerId, ownerId))).limit(1),
    db.select().from(receipts).where(and5(eq7(receipts.billId, billId), eq7(receipts.ownerId, ownerId))).orderBy(desc3(receipts.receivedAt)),
    db.select().from(opdPatientItems).where(and5(eq7(opdPatientItems.billId, billId), eq7(opdPatientItems.ownerId, ownerId))).orderBy(asc3(opdPatientItems.createdAt)),
    db.select().from(opdVisits).where(and5(eq7(opdVisits.patientId, b.patientId), eq7(opdVisits.ownerId, ownerId))).orderBy(desc3(opdVisits.visitAt)),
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
      issuedAt: toIsoOrNow(b.issuedAt),
      opdItems: dedupedOpdItems
    },
    opdVisits: opdVisitRows.map((v) => ({
      id: v.id,
      visitAt: toIsoOrNow(v.visitAt),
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
      receivedAt: toIsoOrNow(r.receivedAt)
    })),
    paid,
    due: dueOf(total, paid),
    settings: s
  };
}
async function deleteClinicBill(ownerId, billId) {
  const cleanId = billId.trim();
  if (!cleanId) return null;
  return await runTx(async (tx) => {
    const [bill] = await tx.select({ id: bills.id, billNo: bills.billNo }).from(bills).where(and5(eq7(bills.id, cleanId), eq7(bills.ownerId, ownerId))).for("update").limit(1);
    if (!bill) return null;
    const linkedReceipts = await tx.select({ id: receipts.id }).from(receipts).where(and5(eq7(receipts.billId, bill.id), eq7(receipts.ownerId, ownerId))).for("update");
    await deleteEntryForWith(tx, ownerId, "invoice", bill.id);
    await tx.update(opdPatientItems).set({ billId: null }).where(
      and5(
        eq7(opdPatientItems.ownerId, ownerId),
        eq7(opdPatientItems.billId, bill.id)
      )
    );
    if (linkedReceipts.length > 0) {
      await tx.update(receipts).set({ billId: null, isAdvance: true }).where(
        and5(
          eq7(receipts.ownerId, ownerId),
          eq7(receipts.billId, bill.id)
        )
      );
    }
    const [deleted] = await tx.delete(bills).where(and5(eq7(bills.id, bill.id), eq7(bills.ownerId, ownerId))).returning({ id: bills.id, billNo: bills.billNo });
    return deleted ?? null;
  }, ownerId);
}
async function addReceipt(ownerId, input, tx) {
  const receiptAmount = round2(Number(input.amount) || 0);
  if (receiptAmount <= 0) {
    throw new Error("Receipt amount must be greater than zero.");
  }
  const addReceiptInTransaction = async (tx2) => {
    const [bill] = await tx2.select().from(bills).where(and5(eq7(bills.id, input.billId), eq7(bills.ownerId, ownerId))).for("update").limit(1);
    if (!bill) return null;
    const existingBillReceipts = await tx2.select({ amount: receipts.amount }).from(receipts).where(and5(eq7(receipts.billId, bill.id), eq7(receipts.ownerId, ownerId)));
    const totalBill = round2(num2(bill.total));
    const currentPaid = round2(existingBillReceipts.reduce((s, r) => s + num2(r.amount), 0));
    const remainingDue = dueOf(totalBill, currentPaid);
    if (remainingDue <= 0) {
      throw new Error("This bill has no remaining due.");
    }
    if (receiptAmount > remainingDue + 5e-3) {
      throw new Error(`Receipt amount (${receiptAmount}) exceeds remaining due (${remainingDue}).`);
    }
    const [row] = await tx2.insert(receipts).values({
      ownerId,
      billId: bill.id,
      patientId: bill.patientId,
      isAdvance: false,
      amount: str2(receiptAmount),
      method: input.method,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      receivedAt: input.receivedAt ? new Date(input.receivedAt) : /* @__PURE__ */ new Date()
    }).returning();
    const [p] = await tx2.select({ fullName: patients.fullName }).from(patients).where(and5(eq7(patients.id, bill.patientId), eq7(patients.ownerId, ownerId))).limit(1);
    await postReceipt(
      ownerId,
      {
        id: row.id,
        amount: num2(row.amount),
        method: row.method,
        billNo: bill.billNo,
        patientName: p?.fullName ?? "Patient",
        receivedAt: toIsoOrNow(row.receivedAt)
      },
      tx2
    );
    return row;
  };
  return tx ? await addReceiptInTransaction(tx) : await runTx(addReceiptInTransaction, ownerId);
}
async function recordCustomerReceivableReceipt(ownerId, input) {
  const receiptAmount = round2(Number(input.amount) || 0);
  if (receiptAmount <= 0) {
    throw new Error("Receipt amount must be greater than zero.");
  }
  const customerName = input.customerName.trim();
  if (!customerName) {
    throw new Error("Customer name is required.");
  }
  return await runTx(async (tx) => {
    const clinicBills = input.patientId ? await tx.select().from(bills).where(and5(eq7(bills.ownerId, ownerId), eq7(bills.patientId, input.patientId))).for("update") : [];
    const clinicBillIds = clinicBills.map((bill) => bill.id);
    const clinicReceipts = clinicBillIds.length > 0 ? await tx.select({ billId: receipts.billId, amount: receipts.amount }).from(receipts).where(
      and5(
        eq7(receipts.ownerId, ownerId),
        inArray3(receipts.billId, clinicBillIds)
      )
    ) : [];
    const paidByClinicBill = /* @__PURE__ */ new Map();
    for (const receipt of clinicReceipts) {
      if (!receipt.billId) continue;
      paidByClinicBill.set(
        receipt.billId,
        round2((paidByClinicBill.get(receipt.billId) ?? 0) + num2(receipt.amount))
      );
    }
    const saleMatchConditions = [
      sql4`lower(trim(${salesBills.customerName})) = ${customerName.toLowerCase()}`
    ];
    const customerPhone = input.customerPhone?.trim().toLowerCase();
    if (customerPhone) {
      saleMatchConditions.push(
        sql4`lower(trim(coalesce(${salesBills.customerPhone}, ''))) = ${customerPhone}`
      );
    }
    const saleMatch = or2(...saleMatchConditions);
    if (!saleMatch) {
      throw new Error("Could not identify customer sales bills.");
    }
    const customerSales = await tx.select().from(salesBills).where(and5(eq7(salesBills.ownerId, ownerId), saleMatch)).for("update");
    const allocations = [];
    for (const bill of clinicBills) {
      const due = dueOf(num2(bill.total), paidByClinicBill.get(bill.id) ?? 0);
      if (due > 5e-3) {
        allocations.push({ kind: "clinic", id: bill.id, date: bill.issuedAt, due });
      }
    }
    for (const sale of customerSales) {
      const due = dueOf(num2(sale.total), num2(sale.paidAmount));
      if (due > 5e-3) {
        allocations.push({ kind: "sales", id: sale.id, date: sale.soldAt, due });
      }
    }
    const allocationPlan = allocateOldestReceivables(receiptAmount, allocations);
    if (allocationPlan.totalDue <= 0) {
      throw new Error("This customer has no remaining due.");
    }
    if (allocationPlan.remaining > 5e-3) {
      throw new Error(
        `Receipt amount (${receiptAmount}) exceeds outstanding due (${allocationPlan.totalDue}).`
      );
    }
    const applied = [];
    for (const allocation of allocationPlan.allocations) {
      const { kind, id, amount } = allocation;
      if (kind === "clinic") {
        const row = await addReceipt(
          ownerId,
          {
            billId: id,
            amount,
            method: input.account,
            notes: input.notes,
            receivedAt: input.paidAt
          },
          tx
        );
        if (!row) {
          throw new Error("Clinic bill not found while applying receipt.");
        }
      } else {
        await recordSalePayment(
          ownerId,
          {
            salesId: id,
            amount,
            method: input.account,
            paidAt: input.paidAt,
            notes: input.notes
          },
          tx
        );
      }
      applied.push({ kind, id, amount });
    }
    return { amount: receiptAmount, allocations: applied };
  }, ownerId);
}
async function addAdvanceReceipt(ownerId, input) {
  const receiptAmount = round2(Number(input.amount) || 0);
  if (receiptAmount <= 0) {
    throw new Error("Advance receipt amount must be greater than zero.");
  }
  return await runTx(async (tx) => {
    const [patient] = await tx.select().from(patients).where(and5(eq7(patients.id, input.patientId), eq7(patients.ownerId, ownerId))).for("update").limit(1);
    if (!patient) return null;
    const receiptNo = await allocateNextAdvanceReceiptNo(ownerId, tx);
    const receivedAtDate = input.receivedAt ? new Date(input.receivedAt) : /* @__PURE__ */ new Date();
    const [row] = await tx.insert(receipts).values({
      ownerId,
      billId: null,
      patientId: input.patientId,
      receiptNo,
      isAdvance: true,
      amount: str2(receiptAmount),
      method: input.method,
      reference: input.reference ?? null,
      notes: input.notes?.trim() ? input.notes.trim() : "Advance payment",
      receivedAt: receivedAtDate
    }).returning();
    await postReceipt(
      ownerId,
      {
        id: row.id,
        amount: num2(row.amount),
        method: row.method,
        billNo: receiptNo,
        patientName: patient.fullName,
        receivedAt: toIsoOrNow(row.receivedAt)
      },
      tx
    );
    return row;
  }, ownerId);
}
async function removeReceipt(ownerId, receiptId) {
  return await runTx(async (tx) => {
    const [row] = await tx.delete(receipts).where(and5(eq7(receipts.id, receiptId), eq7(receipts.ownerId, ownerId))).returning();
    if (!row) return null;
    await deleteEntryForWith(tx, ownerId, "receipt", receiptId);
    return row;
  }, ownerId);
}
async function listExpenses(ownerId, from, to) {
  const fyWindow = await getActiveFyWindow(ownerId);
  const clauses = [eq7(expenses.ownerId, ownerId)];
  const effectiveFrom = from && from > fyWindow.startDateAd ? from : fyWindow.startDateAd;
  clauses.push(sql4`${expenses.spentAt} >= ${effectiveFrom}`);
  if (to) {
    clauses.push(sql4`${expenses.spentAt} <= ${to}`);
  } else if (fyWindow.endDateAd) {
    clauses.push(sql4`${expenses.spentAt} < ${fyWindow.endDateAd}`);
  }
  const rows = await db.select().from(expenses).where(and5(...clauses)).orderBy(desc3(expenses.spentAt), desc3(expenses.createdAt));
  return rows.map((e) => ({
    id: e.id,
    spentAt: e.spentAt,
    category: e.category,
    description: e.description,
    amount: num2(e.amount),
    paidFrom: e.paidFrom ?? "cash",
    createdAt: toIsoOrNow(e.createdAt)
  }));
}
async function createExpense(ownerId, input) {
  const amount = round2(Number(input.amount) || 0);
  if (amount <= 0) {
    throw new Error("Expense amount must be greater than zero.");
  }
  const isCredit = input.paidFrom === "credit" || input.settlementType === "credit";
  const resolvedLiabilityId = input.liabilityLedgerId ?? input.payeeLedgerId ?? null;
  const storedPaidFrom = isCredit ? "credit" : input.paidFrom === "bank" ? "bank" : "cash";
  return await runTx(async (tx) => {
    const [row] = await tx.insert(expenses).values({
      ownerId,
      spentAt: input.spentAt || todayISO(),
      category: input.category.trim() || "General",
      description: input.description ?? null,
      amount: str2(amount),
      paidFrom: storedPaidFrom
    }).returning();
    await postExpense(
      ownerId,
      {
        id: row.id,
        amount: num2(row.amount),
        category: row.category,
        description: row.description,
        spentAt: row.spentAt,
        paidFrom: storedPaidFrom,
        expenseLedgerId: input.expenseLedgerId ?? null,
        liabilityLedgerId: resolvedLiabilityId
      },
      tx
    );
    return row;
  }, ownerId);
}
async function removeExpense(ownerId, id) {
  return await runTx(async (tx) => {
    const [row] = await tx.delete(expenses).where(and5(eq7(expenses.id, id), eq7(expenses.ownerId, ownerId))).returning();
    if (!row) return null;
    await deleteEntryForWith(tx, ownerId, "expense", id);
    return row;
  }, ownerId);
}
async function removeAllExpenses(ownerId, opts) {
  const fyWindow = opts?.allFiscalYears ? null : await getActiveFyWindow(ownerId);
  return await runTx(async (tx) => {
    const clauses = [eq7(expenses.ownerId, ownerId)];
    if (fyWindow) {
      const effectiveFrom = opts?.from && opts.from > fyWindow.startDateAd ? opts.from : fyWindow.startDateAd;
      clauses.push(sql4`${expenses.spentAt} >= ${effectiveFrom}`);
      if (opts?.to) {
        clauses.push(sql4`${expenses.spentAt} <= ${opts.to}`);
      } else if (fyWindow.endDateAd) {
        clauses.push(sql4`${expenses.spentAt} < ${fyWindow.endDateAd}`);
      }
    } else {
      if (opts?.from) clauses.push(sql4`${expenses.spentAt} >= ${opts.from}`);
      if (opts?.to) clauses.push(sql4`${expenses.spentAt} <= ${opts.to}`);
    }
    const deletedRows = await tx.delete(expenses).where(and5(...clauses)).returning({ id: expenses.id, amount: expenses.amount });
    for (const row of deletedRows) {
      await deleteEntryForWith(tx, ownerId, "expense", row.id);
    }
    const totalRemoved = round2(deletedRows.reduce((sum, r) => sum + num2(r.amount), 0));
    return {
      ok: true,
      deletedCount: deletedRows.length,
      deletedIds: deletedRows.map((r) => r.id),
      totalRemoved
    };
  }, ownerId);
}
var monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
async function accountingSummary(ownerId) {
  const [receiptRowsAll, expenseRowsAll, billRowsAll, fyWindow] = await Promise.all([
    db.select().from(receipts).where(eq7(receipts.ownerId, ownerId)).orderBy(asc3(receipts.receivedAt)),
    db.select().from(expenses).where(eq7(expenses.ownerId, ownerId)).orderBy(asc3(expenses.spentAt)),
    db.select().from(bills).where(eq7(bills.ownerId, ownerId)),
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
    byCategoryMap.set(e.category, round2((byCategoryMap.get(e.category) ?? 0) + num2(e.amount)));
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
    const parsed = toDateInput(r.receivedAt);
    const m = parsed ? index2.get(monthKey(parsed)) : void 0;
    if (m) m.income = round2(m.income + num2(r.amount));
  }
  for (const e of expenseRows) {
    const parsed = toDateInput(`${e.spentAt}T00:00:00`);
    const m = parsed ? index2.get(monthKey(parsed)) : void 0;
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
    db.select().from(bills).where(eq7(bills.ownerId, ownerId)),
    db.select().from(receipts).where(eq7(receipts.ownerId, ownerId)),
    db.select().from(admissions).where(eq7(admissions.ownerId, ownerId)),
    db.select().from(patients).where(eq7(patients.ownerId, ownerId)),
    db.select().from(opdPatientItems).where(eq7(opdPatientItems.ownerId, ownerId)),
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
async function allocateNextTradeItemSku(ownerId, runner) {
  const rows = await runner.select({ sku: tradeItems.sku }).from(tradeItems).where(eq7(tradeItems.ownerId, ownerId));
  return allocateNextFormattedCode(
    rows.map((r) => r.sku),
    "ITM",
    4
  );
}
async function allocateNextPurchaseNo(ownerId, runner) {
  const rows = await runner.select({ purchaseNo: purchaseBills.purchaseNo }).from(purchaseBills).where(eq7(purchaseBills.ownerId, ownerId));
  return allocateNextFormattedCode(
    rows.map((r) => r.purchaseNo),
    "PUR",
    4
  );
}
async function allocateNextSalesNo(ownerId, runner, reservedNumbers) {
  const rows = await runner.select({ salesNo: salesBills.salesNo }).from(salesBills).where(eq7(salesBills.ownerId, ownerId));
  return allocateNextFormattedCode(
    rows.map((r) => r.salesNo),
    "SAL",
    4,
    reservedNumbers
  );
}
async function allocateNextProvisionNo(ownerId, runner) {
  const rows = await runner.select({ provisionNo: provisionBills.provisionNo }).from(provisionBills).where(eq7(provisionBills.ownerId, ownerId));
  return allocateNextFormattedCode(
    rows.map((r) => r.provisionNo),
    "PRV",
    4
  );
}
function parseFiniteNumber(value) {
  if (value === void 0 || value === null || value === "") return void 0;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}
function readStoredOpeningStock(row, fallbackStock) {
  const raw = row.openingStock ?? row.opening_stock;
  const parsed = parseFiniteNumber(raw);
  if (parsed !== void 0 && Number.isFinite(parsed) && parsed >= 0) {
    return Math.max(0, Math.floor(parsed));
  }
  return Math.max(0, Math.floor(fallbackStock));
}
function formatTradeItemRow(r) {
  const stockQty = Math.max(0, Math.floor(num2(r.stockQty)));
  const openingStock = readStoredOpeningStock(r, stockQty);
  const rawThreshold = r.lowStockThreshold ?? r.low_stock_threshold ?? r.reorderLevel;
  const parsedThreshold = parseFiniteNumber(rawThreshold);
  const lowStockThreshold = parsedThreshold !== void 0 && Number.isFinite(parsedThreshold) && parsedThreshold >= 0 ? Math.max(0, Math.floor(parsedThreshold)) : 0;
  const buyRate = num2(r.purchasePrice ?? r.purchase_price ?? 0);
  const sellPrice = num2(r.salePrice ?? r.sale_price ?? 0);
  return {
    id: String(r.id ?? ""),
    sku: r.sku ?? null,
    name: String(r.name ?? ""),
    unit: String(r.unit ?? "pcs"),
    openingStock,
    purchasePrice: buyRate,
    buyRate,
    salePrice: sellPrice,
    sellPrice,
    stockQty,
    currentStock: stockQty,
    lowStockThreshold,
    notes: typeof r.notes === "string" ? r.notes : null
  };
}
async function selectTradeItemsSafe(runner, ownerId, extraWhere) {
  const baseWhere = extraWhere ? and5(eq7(tradeItems.ownerId, ownerId), eq7(tradeItems.isActive, true), extraWhere) : and5(eq7(tradeItems.ownerId, ownerId), eq7(tradeItems.isActive, true));
  try {
    return await runner.select().from(tradeItems).where(baseWhere).orderBy(asc3(tradeItems.name));
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
    return await runner.select({
      id: tradeItems.id,
      ownerId: tradeItems.ownerId,
      sku: tradeItems.sku,
      name: tradeItems.name,
      unit: tradeItems.unit,
      purchasePrice: tradeItems.purchasePrice,
      salePrice: tradeItems.salePrice,
      stockQty: tradeItems.stockQty,
      isActive: tradeItems.isActive,
      createdAt: tradeItems.createdAt,
      updatedAt: tradeItems.updatedAt
    }).from(tradeItems).where(baseWhere).orderBy(asc3(tradeItems.name));
  }
}
async function listTradeItems(ownerId) {
  const rows = await selectTradeItemsSafe(db, ownerId);
  return rows.map(formatTradeItemRow);
}
async function createTradeItem(ownerId, input) {
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error("Item name is required.");
  const openingStock = Math.max(0, Math.floor(Number(input.openingStock ?? 0) || 0));
  return await runTx(async (tx) => {
    const sku = input.sku?.trim() || await allocateNextTradeItemSku(ownerId, tx);
    const baseValues = {
      ownerId,
      sku,
      name: cleanName,
      unit: (input.unit || "pcs").trim() || "pcs",
      purchasePrice: str2(Math.max(0, round2(input.purchasePrice))),
      salePrice: str2(Math.max(0, round2(input.salePrice))),
      stockQty: openingStock,
      isActive: true
    };
    try {
      const [row] = await tx.insert(tradeItems).values({
        ...baseValues,
        openingStock
      }).returning();
      return formatTradeItemRow(row);
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      const [row] = await tx.insert(tradeItems).values(baseValues).returning({
        id: tradeItems.id,
        ownerId: tradeItems.ownerId,
        sku: tradeItems.sku,
        name: tradeItems.name,
        unit: tradeItems.unit,
        purchasePrice: tradeItems.purchasePrice,
        salePrice: tradeItems.salePrice,
        stockQty: tradeItems.stockQty,
        isActive: tradeItems.isActive,
        createdAt: tradeItems.createdAt,
        updatedAt: tradeItems.updatedAt
      });
      return formatTradeItemRow(row);
    }
  }, ownerId);
}
async function updateTradeItem(ownerId, itemId, input) {
  const trimmedId = String(itemId ?? "").trim();
  if (!trimmedId) {
    throw new Error("Item ID is required.");
  }
  return await runTx(async (tx) => {
    const [existing] = await tx.select({
      id: tradeItems.id,
      ownerId: tradeItems.ownerId,
      sku: tradeItems.sku,
      name: tradeItems.name,
      unit: tradeItems.unit,
      purchasePrice: tradeItems.purchasePrice,
      salePrice: tradeItems.salePrice,
      stockQty: tradeItems.stockQty,
      isActive: tradeItems.isActive
    }).from(tradeItems).where(and5(eq7(tradeItems.id, trimmedId), eq7(tradeItems.ownerId, ownerId))).for("update").limit(1);
    if (!existing) return null;
    const patch = { updatedAt: /* @__PURE__ */ new Date() };
    let hasFieldChange = false;
    if (input.name !== void 0) {
      const cleanName = String(input.name).trim();
      if (!cleanName) throw new Error("Item name cannot be empty.");
      patch.name = cleanName;
      hasFieldChange = true;
    }
    if (input.unit !== void 0) {
      patch.unit = String(input.unit).trim() || "pcs";
      hasFieldChange = true;
    }
    const rawBuyRate = input.purchasePrice !== void 0 ? input.purchasePrice : input.buyRate;
    if (rawBuyRate !== void 0) {
      const parsedBuy = parseFiniteNumber(rawBuyRate);
      if (parsedBuy === void 0 || !Number.isFinite(parsedBuy) || parsedBuy < 0) {
        throw new Error("Enter a valid non-negative purchase rate.");
      }
      patch.purchasePrice = str2(Math.max(0, round2(parsedBuy)));
      hasFieldChange = true;
    }
    const rawSalePrice = input.salePrice !== void 0 ? input.salePrice : input.sellPrice;
    if (rawSalePrice !== void 0) {
      const parsedSale = parseFiniteNumber(rawSalePrice);
      if (parsedSale === void 0 || !Number.isFinite(parsedSale) || parsedSale < 0) {
        throw new Error("Enter a valid non-negative sale price.");
      }
      patch.salePrice = str2(Math.max(0, round2(parsedSale)));
      hasFieldChange = true;
    }
    if (input.openingStock !== void 0) {
      const parsedOpening = parseFiniteNumber(input.openingStock);
      if (parsedOpening === void 0 || !Number.isFinite(parsedOpening) || parsedOpening < 0) {
        throw new Error("Enter a valid non-negative opening stock quantity.");
      }
      patch.openingStock = Math.max(0, Math.floor(parsedOpening));
      hasFieldChange = true;
    }
    const rawStock = input.currentStock !== void 0 ? input.currentStock : input.stockQty !== void 0 ? input.stockQty : input.stock;
    if (rawStock !== void 0) {
      const parsedStock = parseFiniteNumber(rawStock);
      if (parsedStock === void 0 || !Number.isFinite(parsedStock) || parsedStock < 0) {
        throw new Error("Enter a valid non-negative stock quantity.");
      }
      patch.stockQty = Math.max(0, Math.floor(parsedStock));
      hasFieldChange = true;
    }
    if (input.lowStockThreshold !== void 0) {
      const parsedThreshold = parseFiniteNumber(input.lowStockThreshold);
      if (parsedThreshold === void 0 || !Number.isFinite(parsedThreshold) || parsedThreshold < 0) {
        throw new Error("Enter a valid non-negative low stock threshold.");
      }
      patch.lowStockThreshold = Math.max(0, Math.floor(parsedThreshold));
      hasFieldChange = true;
    }
    if (input.notes !== void 0) {
      patch.notes = input.notes;
      hasFieldChange = true;
    }
    if (!hasFieldChange) {
      return formatTradeItemRow(existing);
    }
    try {
      const [row] = await tx.update(tradeItems).set(patch).where(and5(eq7(tradeItems.id, trimmedId), eq7(tradeItems.ownerId, ownerId))).returning();
      return row ? formatTradeItemRow(row) : null;
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      const corePatch = { updatedAt: /* @__PURE__ */ new Date() };
      if (typeof patch.name === "string") corePatch.name = patch.name;
      if (typeof patch.unit === "string") corePatch.unit = patch.unit;
      if (typeof patch.purchasePrice === "string") corePatch.purchasePrice = patch.purchasePrice;
      if (typeof patch.salePrice === "string") corePatch.salePrice = patch.salePrice;
      if (typeof patch.stockQty === "number") corePatch.stockQty = patch.stockQty;
      const [row] = await tx.update(tradeItems).set(corePatch).where(and5(eq7(tradeItems.id, trimmedId), eq7(tradeItems.ownerId, ownerId))).returning({
        id: tradeItems.id,
        ownerId: tradeItems.ownerId,
        sku: tradeItems.sku,
        name: tradeItems.name,
        unit: tradeItems.unit,
        purchasePrice: tradeItems.purchasePrice,
        salePrice: tradeItems.salePrice,
        stockQty: tradeItems.stockQty,
        isActive: tradeItems.isActive
      });
      if (!row) return null;
      return formatTradeItemRow({
        ...row,
        openingStock: patch.openingStock ?? row.stockQty,
        lowStockThreshold: patch.lowStockThreshold ?? 0,
        notes: patch.notes ?? null
      });
    }
  }, ownerId);
}
async function updateTradeItemStock(ownerId, itemId, input) {
  const rawStock = input.currentStock !== void 0 ? input.currentStock : input.stockQty !== void 0 ? input.stockQty : input.stock;
  const parsedStock = parseFiniteNumber(rawStock);
  if (parsedStock === void 0 || !Number.isFinite(parsedStock) || parsedStock < 0) {
    throw new Error("Enter a valid non-negative stock quantity.");
  }
  return await updateTradeItem(ownerId, itemId, {
    currentStock: Math.floor(parsedStock),
    openingStock: input.openingStock,
    lowStockThreshold: input.lowStockThreshold,
    purchasePrice: input.buyRate !== void 0 ? input.buyRate : input.purchasePrice,
    notes: input.notes
  });
}
async function createPurchaseBill(ownerId, input) {
  const supplierName = input.supplierName.trim();
  if (!supplierName) throw new Error("Supplier name is required.");
  if (!input.items || input.items.length === 0) {
    throw new Error("Add at least one item to the purchase bill.");
  }
  const purchaseId = crypto3.randomUUID();
  const purchasedAt = input.purchasedAt || todayISO();
  const paymentMethod = input.paymentMethod ?? "cash";
  const discount = Math.max(0, round2(input.discount ?? 0));
  const { purchaseNo, subtotal, total, normalizedLines } = await runTx(async (tx) => {
    const qtyDeltaByItem = /* @__PURE__ */ new Map();
    const rawLines = [];
    for (const line of input.items) {
      const qty = Math.floor(Number(line.quantity) || 0);
      const unitCost = round2(Number(line.unitCost) || 0);
      if (qty <= 0) throw new Error("Purchase item quantity must be at least 1.");
      if (unitCost < 0) throw new Error("Unit cost cannot be negative.");
      rawLines.push({ itemId: line.itemId, quantity: qty, unitCost });
      qtyDeltaByItem.set(line.itemId, (qtyDeltaByItem.get(line.itemId) ?? 0) + qty);
    }
    const itemById = await lockCatalogAndAdjustStockWith(tx, ownerId, qtyDeltaByItem, {
      enforceNonNegativeOnDeduct: false
    });
    const lines = rawLines.map((line) => {
      const item = itemById.get(line.itemId);
      return {
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        quantity: line.quantity,
        unitCost: line.unitCost,
        lineTotal: round2(line.quantity * line.unitCost)
      };
    });
    for (const line of lines) {
      await tx.update(tradeItems).set({
        purchasePrice: str2(line.unitCost),
        updatedAt: /* @__PURE__ */ new Date()
      }).where(and5(eq7(tradeItems.id, line.itemId), eq7(tradeItems.ownerId, ownerId)));
    }
    const generatedPurchaseNo = await allocateNextPurchaseNo(ownerId, tx);
    const sub = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
    if (discount > sub) {
      throw new Error("Discount cannot exceed purchase subtotal.");
    }
    const tot = Math.max(0, round2(sub - discount));
    await tx.insert(purchaseBills).values({
      id: purchaseId,
      ownerId,
      purchaseNo: generatedPurchaseNo,
      supplierName,
      supplierPhone: input.supplierPhone?.trim() || null,
      supplierInvoiceNo: input.supplierInvoiceNo?.trim() || null,
      purchasedAt,
      paymentMethod,
      subtotal: str2(sub),
      discount: str2(discount),
      total: str2(tot),
      notes: input.notes?.trim() || null
    });
    await tx.insert(purchaseItems).values(
      lines.map((l) => ({
        ownerId,
        purchaseId,
        itemId: l.itemId,
        itemName: l.itemName,
        unit: l.unit,
        quantity: l.quantity,
        unitCost: str2(l.unitCost),
        lineTotal: str2(l.lineTotal)
      }))
    );
    await postPurchase(
      ownerId,
      {
        id: purchaseId,
        purchaseNo: generatedPurchaseNo,
        supplierName,
        total: tot,
        purchasedAt,
        paymentMethod,
        liabilityLedgerId: input.liabilityLedgerId ?? null
      },
      tx
    );
    return {
      purchaseNo: generatedPurchaseNo,
      subtotal: sub,
      total: tot,
      normalizedLines: lines
    };
  }, ownerId);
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
async function updatePurchaseBillWithStock(ownerId, input) {
  const targetId = String(input.purchaseId ?? "").trim();
  if (!targetId) {
    throw new Error("Purchase bill ID is required.");
  }
  return await runTx(async (tx) => {
    const [existing] = await tx.select().from(purchaseBills).where(and5(eq7(purchaseBills.id, targetId), eq7(purchaseBills.ownerId, ownerId))).for("update").limit(1);
    if (!existing) return null;
    const recordedReturns = await tx.select({ id: purchaseReturns.id }).from(purchaseReturns).where(and5(eq7(purchaseReturns.purchaseId, targetId), eq7(purchaseReturns.ownerId, ownerId))).limit(1);
    if (recordedReturns.length > 0) {
      throw new Error("This purchase bill has returns recorded and can no longer be edited.");
    }
    const existingItems = await tx.select().from(purchaseItems).where(and5(eq7(purchaseItems.purchaseId, targetId), eq7(purchaseItems.ownerId, ownerId)));
    let subtotal = round2(num2(existing.subtotal));
    let normalizedLines = existingItems.map((it) => ({
      id: it.id,
      itemId: it.itemId,
      itemName: it.itemName,
      unit: it.unit,
      quantity: it.quantity,
      unitCost: num2(it.unitCost),
      lineTotal: num2(it.lineTotal)
    }));
    if (input.items) {
      if (input.items.length === 0) {
        throw new Error("Add at least one item to the purchase bill.");
      }
      const oldQtyByItem = /* @__PURE__ */ new Map();
      for (const oldItem of existingItems) {
        if (!oldItem.itemId) continue;
        const qty = Math.max(0, Math.floor(Number(oldItem.quantity) || 0));
        if (qty > 0) {
          oldQtyByItem.set(oldItem.itemId, (oldQtyByItem.get(oldItem.itemId) ?? 0) + qty);
        }
      }
      const newQtyByItem = /* @__PURE__ */ new Map();
      const rawLines = [];
      for (const line of input.items) {
        const qty = Math.floor(Number(line.quantity) || 0);
        const unitCost = round2(Number(line.unitCost) || 0);
        if (qty <= 0) throw new Error("Purchase item quantity must be at least 1.");
        if (unitCost < 0) throw new Error("Unit cost cannot be negative.");
        rawLines.push({ itemId: line.itemId, quantity: qty, unitCost });
        newQtyByItem.set(line.itemId, (newQtyByItem.get(line.itemId) ?? 0) + qty);
      }
      const allItemIds = /* @__PURE__ */ new Set([...oldQtyByItem.keys(), ...newQtyByItem.keys()]);
      const deltasByItem = /* @__PURE__ */ new Map();
      for (const itemId of allItemIds) {
        const delta = (newQtyByItem.get(itemId) ?? 0) - (oldQtyByItem.get(itemId) ?? 0);
        if (delta !== 0) {
          deltasByItem.set(itemId, delta);
        }
      }
      const itemById = await lockCatalogAndAdjustStockWith(tx, ownerId, deltasByItem, {
        enforceNonNegativeOnDeduct: true
      });
      normalizedLines = rawLines.map((line) => {
        const catalogItem = itemById.get(line.itemId);
        const oldMatch = existingItems.find((e) => e.itemId === line.itemId);
        const itemName = catalogItem?.name ?? oldMatch?.itemName ?? "Item";
        const unit = catalogItem?.unit ?? oldMatch?.unit ?? "pcs";
        return {
          id: crypto3.randomUUID(),
          itemId: line.itemId,
          itemName,
          unit,
          quantity: line.quantity,
          unitCost: line.unitCost,
          lineTotal: round2(line.quantity * line.unitCost)
        };
      });
      for (const line of normalizedLines) {
        if (!line.itemId) continue;
        await tx.update(tradeItems).set({
          purchasePrice: str2(line.unitCost),
          updatedAt: /* @__PURE__ */ new Date()
        }).where(and5(eq7(tradeItems.id, line.itemId), eq7(tradeItems.ownerId, ownerId)));
      }
      await tx.delete(purchaseItems).where(and5(eq7(purchaseItems.purchaseId, targetId), eq7(purchaseItems.ownerId, ownerId)));
      await tx.insert(purchaseItems).values(
        normalizedLines.map((l) => ({
          id: l.id,
          ownerId,
          purchaseId: targetId,
          itemId: l.itemId,
          itemName: l.itemName,
          unit: l.unit,
          quantity: l.quantity,
          unitCost: str2(l.unitCost),
          lineTotal: str2(l.lineTotal)
        }))
      );
      subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
    }
    const nextSupplierName = input.supplierName !== void 0 ? input.supplierName.trim() : existing.supplierName;
    if (!nextSupplierName) {
      throw new Error("Supplier name is required.");
    }
    const nextDiscount = input.discount !== void 0 ? Math.max(0, round2(input.discount)) : Math.max(0, round2(num2(existing.discount)));
    if (nextDiscount > subtotal) {
      throw new Error("Discount cannot exceed purchase subtotal.");
    }
    const nextTotal = Math.max(0, round2(subtotal - nextDiscount));
    const nextPaymentMethod = input.paymentMethod ?? (existing.paymentMethod === "bank" || existing.paymentMethod === "credit" ? existing.paymentMethod : "cash");
    const nextPurchasedAt = input.purchasedAt || existing.purchasedAt;
    const nextSupplierPhone = input.supplierPhone !== void 0 ? input.supplierPhone?.trim() || null : existing.supplierPhone;
    const nextSupplierInvoiceNo = input.supplierInvoiceNo !== void 0 ? input.supplierInvoiceNo?.trim() || null : existing.supplierInvoiceNo;
    const nextNotes = input.notes !== void 0 ? input.notes?.trim() || null : existing.notes;
    const [updated] = await tx.update(purchaseBills).set({
      supplierName: nextSupplierName,
      supplierPhone: nextSupplierPhone,
      supplierInvoiceNo: nextSupplierInvoiceNo,
      purchasedAt: nextPurchasedAt,
      paymentMethod: nextPaymentMethod,
      subtotal: str2(subtotal),
      discount: str2(nextDiscount),
      total: str2(nextTotal),
      notes: nextNotes
    }).where(and5(eq7(purchaseBills.id, targetId), eq7(purchaseBills.ownerId, ownerId))).returning();
    if (!updated) return null;
    await deleteEntryForWith(tx, ownerId, "purchase", targetId);
    await postPurchase(
      ownerId,
      {
        id: targetId,
        purchaseNo: updated.purchaseNo,
        supplierName: nextSupplierName,
        total: nextTotal,
        purchasedAt: nextPurchasedAt,
        paymentMethod: nextPaymentMethod,
        liabilityLedgerId: input.liabilityLedgerId ?? null
      },
      tx
    );
    return {
      id: updated.id,
      purchaseNo: updated.purchaseNo,
      supplierName: nextSupplierName,
      supplierPhone: nextSupplierPhone,
      supplierInvoiceNo: nextSupplierInvoiceNo,
      purchasedAt: nextPurchasedAt,
      paymentMethod: nextPaymentMethod,
      subtotal,
      discount: nextDiscount,
      total: nextTotal,
      notes: nextNotes,
      items: normalizedLines
    };
  }, ownerId);
}
async function deletePurchaseBillWithStock(ownerId, purchaseId) {
  const targetId = String(purchaseId ?? "").trim();
  if (!targetId) {
    throw new Error("Purchase bill ID is required.");
  }
  return await runTx(async (tx) => {
    const [existing] = await tx.select().from(purchaseBills).where(and5(eq7(purchaseBills.id, targetId), eq7(purchaseBills.ownerId, ownerId))).for("update").limit(1);
    if (!existing) return null;
    const recordedReturns = await tx.select({ id: purchaseReturns.id }).from(purchaseReturns).where(and5(eq7(purchaseReturns.purchaseId, targetId), eq7(purchaseReturns.ownerId, ownerId))).limit(1);
    if (recordedReturns.length > 0) {
      throw new Error("This purchase bill has returns recorded and can no longer be deleted.");
    }
    const lineRows = await tx.select().from(purchaseItems).where(and5(eq7(purchaseItems.purchaseId, targetId), eq7(purchaseItems.ownerId, ownerId)));
    const deductQtyByItem = /* @__PURE__ */ new Map();
    for (const line of lineRows) {
      if (!line.itemId) continue;
      const qty = Math.max(0, Math.floor(Number(line.quantity) || 0));
      if (qty > 0) {
        deductQtyByItem.set(line.itemId, -(Math.abs(deductQtyByItem.get(line.itemId) ?? 0) + qty));
      }
    }
    if (deductQtyByItem.size > 0) {
      await lockCatalogAndAdjustStockWith(tx, ownerId, deductQtyByItem, {
        enforceNonNegativeOnDeduct: true
      });
    }
    await tx.delete(purchaseItems).where(and5(eq7(purchaseItems.purchaseId, targetId), eq7(purchaseItems.ownerId, ownerId)));
    const [deleted] = await tx.delete(purchaseBills).where(and5(eq7(purchaseBills.id, targetId), eq7(purchaseBills.ownerId, ownerId))).returning();
    if (!deleted) return null;
    await deleteEntryForWith(tx, ownerId, "purchase", targetId);
    return deleted;
  }, ownerId);
}
async function listPurchaseBills(ownerId) {
  const [billsRows, itemRows, returnRows, returnItemRows] = await Promise.all([
    db.select().from(purchaseBills).where(eq7(purchaseBills.ownerId, ownerId)).orderBy(desc3(purchaseBills.purchasedAt), desc3(purchaseBills.createdAt)),
    db.select().from(purchaseItems).where(eq7(purchaseItems.ownerId, ownerId)),
    db.select().from(purchaseReturns).where(eq7(purchaseReturns.ownerId, ownerId)),
    db.select().from(purchaseReturnItems).where(eq7(purchaseReturnItems.ownerId, ownerId))
  ]);
  const itemsByPurchase = /* @__PURE__ */ new Map();
  for (const it of itemRows) {
    const list = itemsByPurchase.get(it.purchaseId) ?? [];
    list.push(it);
    itemsByPurchase.set(it.purchaseId, list);
  }
  const returnedQtyByPurchaseItem = /* @__PURE__ */ new Map();
  for (const item of returnItemRows) {
    returnedQtyByPurchaseItem.set(
      item.purchaseItemId,
      (returnedQtyByPurchaseItem.get(item.purchaseItemId) ?? 0) + item.quantity
    );
  }
  const returnedTotalByPurchase = /* @__PURE__ */ new Map();
  const purchaseIdsWithReturns = /* @__PURE__ */ new Set();
  for (const returned of returnRows) {
    purchaseIdsWithReturns.add(returned.purchaseId);
    returnedTotalByPurchase.set(
      returned.purchaseId,
      round2((returnedTotalByPurchase.get(returned.purchaseId) ?? 0) + num2(returned.total))
    );
  }
  return billsRows.map((b) => {
    const returnedAmount = returnedTotalByPurchase.get(b.id) ?? 0;
    return {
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
      returnedAmount,
      hasReturns: purchaseIdsWithReturns.has(b.id),
      notes: b.notes,
      items: (itemsByPurchase.get(b.id) ?? []).map((it) => ({
        id: it.id,
        itemId: it.itemId,
        itemName: it.itemName,
        unit: it.unit,
        quantity: it.quantity,
        returnedQuantity: returnedQtyByPurchaseItem.get(it.id) ?? 0,
        unitCost: num2(it.unitCost),
        lineTotal: num2(it.lineTotal)
      }))
    };
  });
}
async function createPurchaseReturn(ownerId, input) {
  if (input.items.length === 0) throw new Error("Select at least one item to return.");
  const returnId = crypto3.randomUUID();
  const returnedAt = input.returnedAt || todayISO();
  return await runTx(async (tx) => {
    const [purchase] = await tx.select().from(purchaseBills).where(and5(eq7(purchaseBills.id, input.purchaseId), eq7(purchaseBills.ownerId, ownerId))).for("update").limit(1);
    if (!purchase) throw new Error("Purchase bill not found.");
    if (returnedAt < purchase.purchasedAt) {
      throw new Error("Return date cannot be before the original purchase bill.");
    }
    const originalItems = await tx.select().from(purchaseItems).where(and5(eq7(purchaseItems.purchaseId, purchase.id), eq7(purchaseItems.ownerId, ownerId)));
    const priorReturns = await tx.select({ id: purchaseReturns.id, total: purchaseReturns.total }).from(purchaseReturns).where(and5(eq7(purchaseReturns.purchaseId, purchase.id), eq7(purchaseReturns.ownerId, ownerId)));
    const priorReturnItems = priorReturns.length > 0 ? await tx.select({
      purchaseItemId: purchaseReturnItems.purchaseItemId,
      quantity: purchaseReturnItems.quantity
    }).from(purchaseReturnItems).where(
      and5(
        eq7(purchaseReturnItems.ownerId, ownerId),
        inArray3(
          purchaseReturnItems.returnId,
          priorReturns.map((row) => row.id)
        )
      )
    ) : [];
    const returnedQtyByPurchaseItem = /* @__PURE__ */ new Map();
    for (const returned of priorReturnItems) {
      returnedQtyByPurchaseItem.set(
        returned.purchaseItemId,
        (returnedQtyByPurchaseItem.get(returned.purchaseItemId) ?? 0) + returned.quantity
      );
    }
    const itemById = new Map(originalItems.map((item) => [item.id, item]));
    const requestedIds = /* @__PURE__ */ new Set();
    const selected = input.items.map((requested) => {
      if (requestedIds.has(requested.purchaseItemId)) {
        throw new Error("An invoice item can only be selected once per return.");
      }
      requestedIds.add(requested.purchaseItemId);
      const original = itemById.get(requested.purchaseItemId);
      if (!original) throw new Error("A selected item does not belong to this purchase bill.");
      if (!original.itemId) {
        throw new Error(`"${original.itemName}" is no longer linked to inventory and cannot be returned.`);
      }
      const quantity = Math.floor(Number(requested.quantity) || 0);
      const remaining = original.quantity - (returnedQtyByPurchaseItem.get(original.id) ?? 0);
      if (quantity <= 0 || quantity > remaining) {
        throw new Error(
          `Return quantity for "${original.itemName}" must be between 1 and ${Math.max(0, remaining)}.`
        );
      }
      return { original, quantity, unitCost: num2(original.unitCost) };
    });
    const returnedGross = round2(
      selected.reduce((sum, line) => sum + line.quantity * line.unitCost, 0)
    );
    const subtotal = num2(purchase.subtotal);
    const purchaseTotal = num2(purchase.total);
    const alreadyReturned = round2(priorReturns.reduce((sum, row) => sum + num2(row.total), 0));
    const returnTotal = subtotal > 0 ? Math.min(
      round2(Math.max(0, purchaseTotal - alreadyReturned)),
      round2(returnedGross * purchaseTotal / subtotal)
    ) : 0;
    let remainingReturnTotal = returnTotal;
    let remainingGross = returnedGross;
    const lineTotals = selected.map((line, index2) => {
      if (index2 === selected.length - 1) return remainingReturnTotal;
      const gross = line.quantity * line.unitCost;
      const amount = remainingGross > 0 ? Math.min(remainingReturnTotal, round2(remainingReturnTotal * gross / remainingGross)) : 0;
      remainingReturnTotal = round2(remainingReturnTotal - amount);
      remainingGross = round2(remainingGross - gross);
      return amount;
    });
    const qtyDeltas = /* @__PURE__ */ new Map();
    for (const { original, quantity } of selected) {
      const itemId = original.itemId;
      qtyDeltas.set(itemId, (qtyDeltas.get(itemId) ?? 0) - quantity);
    }
    await lockCatalogAndAdjustStockWith(tx, ownerId, qtyDeltas, {
      allowInactive: true,
      enforceNonNegativeOnDeduct: true
    });
    const returnRows = await tx.select({ returnNo: purchaseReturns.returnNo }).from(purchaseReturns).where(eq7(purchaseReturns.ownerId, ownerId));
    const returnNo = allocateNextFormattedCode(
      returnRows.map((row) => row.returnNo),
      "PR",
      4
    );
    const refundMethod = purchase.paymentMethod === "credit" ? "credit" : purchase.paymentMethod === "bank" ? "bank" : "cash";
    await tx.insert(purchaseReturns).values({
      id: returnId,
      ownerId,
      returnNo,
      purchaseId: purchase.id,
      supplierName: purchase.supplierName,
      returnedAt,
      refundMethod,
      total: str2(returnTotal),
      notes: `Return against ${purchase.purchaseNo}`
    });
    await tx.insert(purchaseReturnItems).values(
      selected.map(({ original, quantity }, index2) => ({
        ownerId,
        returnId,
        purchaseItemId: original.id,
        itemId: original.itemId,
        itemName: original.itemName,
        unit: original.unit,
        quantity,
        unitCost: str2(num2(original.unitCost)),
        lineTotal: str2(lineTotals[index2] ?? 0)
      }))
    );
    await postPurchaseReturn(
      ownerId,
      {
        id: returnId,
        returnNo,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        supplierName: purchase.supplierName,
        total: returnTotal,
        returnedAt,
        refundMethod
      },
      tx
    );
    return {
      id: returnId,
      returnNo,
      purchaseId: purchase.id,
      purchaseNo: purchase.purchaseNo,
      supplierName: purchase.supplierName,
      returnedAt,
      refundMethod,
      total: returnTotal,
      items: selected.map(({ original, quantity }, index2) => ({
        purchaseItemId: original.id,
        itemName: original.itemName,
        quantity,
        lineTotal: lineTotals[index2] ?? 0
      }))
    };
  }, ownerId);
}
async function deletePurchaseReturn(ownerId, returnId) {
  const cleanId = returnId.trim();
  if (!cleanId) return null;
  return await runTx(async (tx) => {
    const [existing] = await tx.select({ purchaseId: purchaseReturns.purchaseId }).from(purchaseReturns).where(and5(eq7(purchaseReturns.id, cleanId), eq7(purchaseReturns.ownerId, ownerId))).limit(1);
    if (!existing) return null;
    const [purchase] = await tx.select({ id: purchaseBills.id }).from(purchaseBills).where(
      and5(
        eq7(purchaseBills.id, existing.purchaseId),
        eq7(purchaseBills.ownerId, ownerId)
      )
    ).for("update").limit(1);
    if (!purchase) return null;
    const [returned] = await tx.select({ id: purchaseReturns.id, returnNo: purchaseReturns.returnNo }).from(purchaseReturns).where(and5(eq7(purchaseReturns.id, cleanId), eq7(purchaseReturns.ownerId, ownerId))).for("update").limit(1);
    if (!returned) return null;
    const returnedItems = await tx.select({
      itemId: purchaseReturnItems.itemId,
      quantity: purchaseReturnItems.quantity
    }).from(purchaseReturnItems).where(
      and5(
        eq7(purchaseReturnItems.ownerId, ownerId),
        eq7(purchaseReturnItems.returnId, returned.id)
      )
    ).orderBy(asc3(purchaseReturnItems.id)).for("update");
    const stockDeltas = /* @__PURE__ */ new Map();
    for (const item of returnedItems) {
      if (!item.itemId) continue;
      stockDeltas.set(
        item.itemId,
        (stockDeltas.get(item.itemId) ?? 0) + Math.max(0, Math.floor(Number(item.quantity) || 0))
      );
    }
    await lockCatalogAndAdjustStockWith(tx, ownerId, stockDeltas, { allowInactive: true });
    await deleteEntryForWith(tx, ownerId, "purchase_return", returned.id);
    await tx.delete(purchaseReturnItems).where(
      and5(
        eq7(purchaseReturnItems.ownerId, ownerId),
        eq7(purchaseReturnItems.returnId, returned.id)
      )
    );
    const [deleted] = await tx.delete(purchaseReturns).where(and5(eq7(purchaseReturns.id, returned.id), eq7(purchaseReturns.ownerId, ownerId))).returning({ id: purchaseReturns.id, returnNo: purchaseReturns.returnNo });
    return deleted ?? null;
  }, ownerId);
}
async function listPurchaseReturns(ownerId) {
  const [returnRows, purchaseRows, returnItemRows] = await Promise.all([
    db.select().from(purchaseReturns).where(eq7(purchaseReturns.ownerId, ownerId)).orderBy(desc3(purchaseReturns.returnedAt), desc3(purchaseReturns.createdAt)),
    db.select({ id: purchaseBills.id, purchaseNo: purchaseBills.purchaseNo }).from(purchaseBills).where(eq7(purchaseBills.ownerId, ownerId)),
    db.select({
      returnId: purchaseReturnItems.returnId,
      itemName: purchaseReturnItems.itemName,
      unit: purchaseReturnItems.unit,
      quantity: purchaseReturnItems.quantity
    }).from(purchaseReturnItems).where(eq7(purchaseReturnItems.ownerId, ownerId))
  ]);
  const purchaseNoById = new Map(purchaseRows.map((purchase) => [purchase.id, purchase.purchaseNo]));
  const itemsByReturnId = /* @__PURE__ */ new Map();
  for (const item of returnItemRows) {
    const items = itemsByReturnId.get(item.returnId) ?? [];
    items.push(item);
    itemsByReturnId.set(item.returnId, items);
  }
  return returnRows.map((returned) => ({
    id: returned.id,
    returnNo: returned.returnNo,
    purchaseId: returned.purchaseId,
    purchaseNo: purchaseNoById.get(returned.purchaseId) ?? "",
    supplierName: returned.supplierName,
    returnedAt: returned.returnedAt,
    purchasedAt: returned.returnedAt,
    refundMethod: returned.refundMethod,
    total: num2(returned.total),
    subtotal: num2(returned.total),
    entryKind: "return",
    notes: returned.notes,
    items: itemsByReturnId.get(returned.id) ?? []
  }));
}
async function createSalesBill(ownerId, input) {
  const customerName = input.customerName.trim();
  if (!customerName) throw new Error("Customer name is required.");
  if (!input.items || input.items.length === 0) {
    throw new Error("Add at least one item to issue a customer bill.");
  }
  const shouldDeductStock = input.deductStock ?? true;
  const salesId = crypto3.randomUUID();
  const soldAt = input.soldAt || todayISO();
  const paymentMethod = input.paymentMethod ?? "cash";
  const discount = Math.max(0, round2(input.discount ?? 0));
  const { salesNo, subtotal, total, paidAmount, normalizedLines } = await runTx(async (tx) => {
    const requestedQtyByItem = /* @__PURE__ */ new Map();
    const rawLines = [];
    for (const line of input.items) {
      const qty = Math.floor(Number(line.quantity) || 0);
      const unitPrice = round2(Number(line.unitPrice) || 0);
      if (qty <= 0) throw new Error("Sold item quantity must be at least 1.");
      if (unitPrice < 0) throw new Error("Sale price cannot be negative.");
      rawLines.push({ itemId: line.itemId, quantity: qty, unitPrice });
      requestedQtyByItem.set(line.itemId, (requestedQtyByItem.get(line.itemId) ?? 0) + qty);
    }
    const deltas = /* @__PURE__ */ new Map();
    if (shouldDeductStock) {
      for (const [itemId, qty] of requestedQtyByItem.entries()) {
        deltas.set(itemId, -qty);
      }
    }
    const itemById = await lockCatalogAndAdjustStockWith(tx, ownerId, deltas, {
      enforceNonNegativeOnDeduct: shouldDeductStock
    });
    const lines = rawLines.map((line) => {
      const item = itemById.get(line.itemId);
      return {
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        lineTotal: round2(line.quantity * line.unitPrice)
      };
    });
    const generatedSalesNo = await allocateNextSalesNo(ownerId, tx);
    const sub = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
    const tot = Math.max(0, round2(sub - discount));
    const rawPaid = input.paidAmount !== void 0 ? Math.max(0, round2(input.paidAmount)) : paymentMethod === "credit" ? 0 : tot;
    const paid = Math.min(tot, rawPaid);
    await tx.insert(salesBills).values({
      id: salesId,
      ownerId,
      salesNo: generatedSalesNo,
      provisionBillId: input.provisionBillId ?? null,
      customerName,
      customerPhone: input.customerPhone?.trim() || null,
      soldAt,
      paymentMethod,
      paidAmount: str2(paid),
      subtotal: str2(sub),
      discount: str2(discount),
      total: str2(tot),
      notes: input.notes?.trim() || null
    });
    await tx.insert(salesItems).values(
      lines.map((l) => ({
        ownerId,
        salesId,
        itemId: l.itemId,
        itemName: l.itemName,
        unit: l.unit,
        quantity: l.quantity,
        unitPrice: str2(l.unitPrice),
        lineTotal: str2(l.lineTotal)
      }))
    );
    await postSale(
      ownerId,
      {
        id: salesId,
        salesNo: generatedSalesNo,
        customerName,
        total: tot,
        paidAmount: paid,
        soldAt,
        paymentMethod
      },
      tx
    );
    return {
      salesNo: generatedSalesNo,
      subtotal: sub,
      total: tot,
      paidAmount: paid,
      normalizedLines: lines
    };
  }, ownerId);
  return {
    id: salesId,
    salesNo,
    provisionBillId: input.provisionBillId ?? null,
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
async function createProvisionBill(ownerId, input) {
  const customerName = input.customerName.trim();
  if (!customerName) throw new Error("Customer or patient name is required.");
  if (!input.items || input.items.length === 0) {
    throw new Error("Add at least one item to transfer to a provision bill.");
  }
  const provisionId = crypto3.randomUUID();
  const provisionedAt = input.provisionedAt || todayISO();
  const paymentMethod = input.paymentMethod ?? "cash";
  const discount = Math.max(0, round2(input.discount ?? 0));
  return await runTx(async (tx) => {
    const requestedQtyByItem = /* @__PURE__ */ new Map();
    const rawLines = [];
    for (const line of input.items) {
      const qty = Math.floor(Number(line.quantity) || 0);
      const unitPrice = round2(Number(line.unitPrice) || 0);
      if (qty <= 0) throw new Error("Item quantity must be at least 1.");
      if (unitPrice < 0) throw new Error("Price cannot be negative.");
      rawLines.push({ itemId: line.itemId, quantity: qty, unitPrice });
      requestedQtyByItem.set(line.itemId, (requestedQtyByItem.get(line.itemId) ?? 0) + qty);
    }
    const deltas = /* @__PURE__ */ new Map();
    for (const [itemId, qty] of requestedQtyByItem.entries()) {
      deltas.set(itemId, -qty);
    }
    const itemById = await lockCatalogAndAdjustStockWith(tx, ownerId, deltas, {
      enforceNonNegativeOnDeduct: true
    });
    const resolvedPatientId = input.patientId ?? null;
    let resolvedAdmissionId = input.admissionId ?? null;
    let resolvedCustomerCode = input.customerCode?.trim() || null;
    if (resolvedPatientId) {
      const [p] = await tx.select().from(patients).where(and5(eq7(patients.id, resolvedPatientId), eq7(patients.ownerId, ownerId))).limit(1);
      if (p && !resolvedCustomerCode) {
        resolvedCustomerCode = p.code;
      }
      if (!resolvedAdmissionId) {
        const [activeAdm] = await tx.select({ id: admissions.id }).from(admissions).where(
          and5(
            eq7(admissions.ownerId, ownerId),
            eq7(admissions.patientId, resolvedPatientId),
            eq7(admissions.status, "active")
          )
        ).limit(1);
        if (activeAdm) resolvedAdmissionId = activeAdm.id;
      }
    }
    const normalizedLines = rawLines.map((line) => {
      const item = itemById.get(line.itemId);
      return {
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        lineTotal: round2(line.quantity * line.unitPrice)
      };
    });
    const provisionNo = await allocateNextProvisionNo(ownerId, tx);
    const subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
    const total = Math.max(0, round2(subtotal - discount));
    const paidAmount = Math.min(total, Math.max(0, round2(input.paidAmount ?? 0)));
    await tx.insert(provisionBills).values({
      id: provisionId,
      ownerId,
      patientId: resolvedPatientId,
      admissionId: resolvedAdmissionId,
      provisionNo,
      customerCode: resolvedCustomerCode,
      customerName,
      customerPhone: input.customerPhone?.trim() || null,
      provisionedAt,
      paymentMethod,
      paidAmount: str2(paidAmount),
      subtotal: str2(subtotal),
      discount: str2(discount),
      total: str2(total),
      notes: input.notes?.trim() || null,
      status: "open"
    });
    await tx.insert(provisionBillItems).values(
      normalizedLines.map((l) => ({
        ownerId,
        provisionBillId: provisionId,
        itemId: l.itemId,
        itemName: l.itemName,
        unit: l.unit,
        quantity: l.quantity,
        unitPrice: str2(l.unitPrice),
        lineTotal: str2(l.lineTotal)
      }))
    );
    return {
      id: provisionId,
      provisionNo,
      patientId: resolvedPatientId,
      admissionId: resolvedAdmissionId,
      customerCode: resolvedCustomerCode,
      customerName,
      customerPhone: input.customerPhone?.trim() || null,
      provisionedAt,
      paymentMethod,
      subtotal,
      discount,
      total,
      paidAmount,
      status: "open",
      items: normalizedLines
    };
  }, ownerId);
}
async function updateProvisionBillWithStock(ownerId, input) {
  const targetId = String(input.provisionBillId ?? "").trim();
  if (!targetId) {
    throw new Error("Provision bill ID is required.");
  }
  return await runTx(async (tx) => {
    const [existing] = await tx.select().from(provisionBills).where(and5(eq7(provisionBills.id, targetId), eq7(provisionBills.ownerId, ownerId))).for("update").limit(1);
    if (!existing) return null;
    if (existing.status === "issued" || existing.issuedSalesBillId) {
      throw new Error(
        `Provision bill ${existing.provisionNo} has already been issued or consolidated and cannot be edited.`
      );
    }
    const existingItems = await tx.select().from(provisionBillItems).where(
      and5(
        eq7(provisionBillItems.provisionBillId, targetId),
        eq7(provisionBillItems.ownerId, ownerId)
      )
    );
    let subtotal = round2(num2(existing.subtotal));
    let normalizedLines = existingItems.map((it) => ({
      id: it.id,
      itemId: it.itemId,
      itemName: it.itemName,
      unit: it.unit,
      quantity: it.quantity,
      unitPrice: num2(it.unitPrice),
      lineTotal: num2(it.lineTotal)
    }));
    if (input.items) {
      if (input.items.length === 0) {
        throw new Error("Add at least one item to the provision bill.");
      }
      const oldQtyByItem = /* @__PURE__ */ new Map();
      for (const oldItem of existingItems) {
        if (!oldItem.itemId) continue;
        const qty = Math.max(0, Math.floor(Number(oldItem.quantity) || 0));
        if (qty > 0) {
          oldQtyByItem.set(oldItem.itemId, (oldQtyByItem.get(oldItem.itemId) ?? 0) + qty);
        }
      }
      const newQtyByItem = /* @__PURE__ */ new Map();
      const rawLines = [];
      for (const line of input.items) {
        const qty = Math.floor(Number(line.quantity) || 0);
        const unitPrice = round2(Number(line.unitPrice) || 0);
        if (qty <= 0) throw new Error("Item quantity must be at least 1.");
        if (unitPrice < 0) throw new Error("Price cannot be negative.");
        rawLines.push({ itemId: line.itemId, quantity: qty, unitPrice });
        newQtyByItem.set(line.itemId, (newQtyByItem.get(line.itemId) ?? 0) + qty);
      }
      const allItemIds = /* @__PURE__ */ new Set([...oldQtyByItem.keys(), ...newQtyByItem.keys()]);
      const deltasByItem = /* @__PURE__ */ new Map();
      for (const itemId of allItemIds) {
        const delta = (oldQtyByItem.get(itemId) ?? 0) - (newQtyByItem.get(itemId) ?? 0);
        if (delta !== 0) {
          deltasByItem.set(itemId, delta);
        }
      }
      const itemById = await lockCatalogAndAdjustStockWith(tx, ownerId, deltasByItem, {
        enforceNonNegativeOnDeduct: true
      });
      normalizedLines = rawLines.map((line) => {
        const catalogItem = itemById.get(line.itemId);
        const oldMatch = existingItems.find((e) => e.itemId === line.itemId);
        const itemName = catalogItem?.name ?? oldMatch?.itemName ?? "Item";
        const unit = catalogItem?.unit ?? oldMatch?.unit ?? "pcs";
        return {
          id: crypto3.randomUUID(),
          itemId: line.itemId,
          itemName,
          unit,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          lineTotal: round2(line.quantity * line.unitPrice)
        };
      });
      await tx.delete(provisionBillItems).where(
        and5(
          eq7(provisionBillItems.provisionBillId, targetId),
          eq7(provisionBillItems.ownerId, ownerId)
        )
      );
      await tx.insert(provisionBillItems).values(
        normalizedLines.map((l) => ({
          id: l.id,
          ownerId,
          provisionBillId: targetId,
          itemId: l.itemId,
          itemName: l.itemName,
          unit: l.unit,
          quantity: l.quantity,
          unitPrice: str2(l.unitPrice),
          lineTotal: str2(l.lineTotal)
        }))
      );
      subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
    }
    const nextCustomerName = input.customerName !== void 0 ? input.customerName.trim() : existing.customerName;
    if (!nextCustomerName) {
      throw new Error("Customer or patient name is required.");
    }
    const nextDiscount = input.discount !== void 0 ? Math.max(0, round2(input.discount)) : Math.max(0, round2(num2(existing.discount)));
    const nextTotal = Math.max(0, round2(subtotal - nextDiscount));
    const rawPaid = input.paidAmount !== void 0 ? Math.max(0, round2(input.paidAmount)) : Math.max(0, round2(num2(existing.paidAmount)));
    const nextPaidAmount = Math.min(nextTotal, rawPaid);
    const nextPaymentMethod = input.paymentMethod ?? existing.paymentMethod;
    const nextProvisionedAt = input.provisionedAt || existing.provisionedAt;
    const nextCustomerPhone = input.customerPhone !== void 0 ? input.customerPhone?.trim() || null : existing.customerPhone;
    const nextNotes = input.notes !== void 0 ? input.notes?.trim() || null : existing.notes;
    const [updated] = await tx.update(provisionBills).set({
      customerName: nextCustomerName,
      customerPhone: nextCustomerPhone,
      provisionedAt: nextProvisionedAt,
      paymentMethod: nextPaymentMethod,
      paidAmount: str2(nextPaidAmount),
      subtotal: str2(subtotal),
      discount: str2(nextDiscount),
      total: str2(nextTotal),
      notes: nextNotes,
      updatedAt: /* @__PURE__ */ new Date()
    }).where(and5(eq7(provisionBills.id, targetId), eq7(provisionBills.ownerId, ownerId))).returning();
    if (!updated) return null;
    return {
      id: updated.id,
      provisionNo: updated.provisionNo,
      patientId: updated.patientId,
      admissionId: updated.admissionId,
      customerCode: updated.customerCode,
      customerName: updated.customerName,
      customerPhone: updated.customerPhone,
      provisionedAt: updated.provisionedAt,
      paymentMethod: updated.paymentMethod,
      subtotal,
      discount: nextDiscount,
      total: nextTotal,
      paidAmount: nextPaidAmount,
      dueAmount: dueOf(nextTotal, nextPaidAmount),
      notes: updated.notes,
      status: updated.status === "issued" ? "issued" : "open",
      items: normalizedLines
    };
  }, ownerId);
}
async function deleteProvisionBillWithStock(ownerId, provisionBillId) {
  const targetId = String(provisionBillId ?? "").trim();
  if (!targetId) {
    throw new Error("Provision bill ID is required.");
  }
  return await runTx(async (tx) => {
    const [existing] = await tx.select().from(provisionBills).where(and5(eq7(provisionBills.id, targetId), eq7(provisionBills.ownerId, ownerId))).for("update").limit(1);
    if (!existing) return null;
    if (existing.status === "issued" || existing.issuedSalesBillId) {
      throw new Error(
        `Provision bill ${existing.provisionNo} has already been issued or consolidated into a sales bill. Delete the sales bill first if you need to reverse it.`
      );
    }
    const lineRows = await tx.select().from(provisionBillItems).where(
      and5(
        eq7(provisionBillItems.provisionBillId, targetId),
        eq7(provisionBillItems.ownerId, ownerId)
      )
    );
    const restoreQtyByItem = /* @__PURE__ */ new Map();
    for (const line of lineRows) {
      if (!line.itemId) continue;
      const qty = Math.max(0, Math.floor(Number(line.quantity) || 0));
      if (qty > 0) {
        restoreQtyByItem.set(line.itemId, (restoreQtyByItem.get(line.itemId) ?? 0) + qty);
      }
    }
    await tx.delete(provisionBillItems).where(
      and5(
        eq7(provisionBillItems.provisionBillId, targetId),
        eq7(provisionBillItems.ownerId, ownerId)
      )
    );
    const [deleted] = await tx.delete(provisionBills).where(and5(eq7(provisionBills.id, targetId), eq7(provisionBills.ownerId, ownerId))).returning();
    if (!deleted) return null;
    if (restoreQtyByItem.size > 0) {
      await lockCatalogAndAdjustStockWith(tx, ownerId, restoreQtyByItem, {
        enforceNonNegativeOnDeduct: false
      });
    }
    return deleted;
  }, ownerId);
}
async function listProvisionBills(ownerId, opts) {
  const isStaff = opts?.role === "staff";
  const [rows, itemRows] = await Promise.all([
    db.select().from(provisionBills).where(
      and5(
        eq7(provisionBills.ownerId, ownerId),
        ...isStaff ? [
          eq7(provisionBills.status, "open"),
          isNull3(provisionBills.issuedSalesBillId)
        ] : []
      )
    ).orderBy(desc3(provisionBills.provisionedAt), desc3(provisionBills.createdAt)),
    db.select().from(provisionBillItems).where(eq7(provisionBillItems.ownerId, ownerId))
  ]);
  const visibleIds = new Set(rows.map((r) => r.id));
  const itemsByProvision = /* @__PURE__ */ new Map();
  for (const it of itemRows) {
    if (!visibleIds.has(it.provisionBillId)) continue;
    const list = itemsByProvision.get(it.provisionBillId) ?? [];
    list.push(it);
    itemsByProvision.set(it.provisionBillId, list);
  }
  return rows.map((b) => {
    const total = num2(b.total);
    const paidAmount = num2(b.paidAmount);
    return {
      id: b.id,
      provisionNo: b.provisionNo,
      patientId: b.patientId,
      admissionId: b.admissionId,
      customerCode: b.customerCode,
      customerName: b.customerName,
      customerPhone: b.customerPhone,
      provisionedAt: b.provisionedAt,
      paymentMethod: b.paymentMethod,
      subtotal: num2(b.subtotal),
      discount: num2(b.discount),
      total,
      paidAmount,
      dueAmount: dueOf(total, paidAmount),
      notes: b.notes,
      status: b.status === "issued" ? "issued" : "open",
      issuedSalesBillId: b.issuedSalesBillId,
      issuedAt: b.issuedAt ? toIsoOrNow(b.issuedAt) : null,
      items: (itemsByProvision.get(b.id) ?? []).map((it) => ({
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
async function issueSalesBillFromProvision(ownerId, input) {
  const salesId = crypto3.randomUUID();
  const soldAt = input.soldAt || todayISO();
  return await runTx(async (tx) => {
    const [prov] = await tx.select().from(provisionBills).where(and5(eq7(provisionBills.id, input.provisionBillId), eq7(provisionBills.ownerId, ownerId))).for("update").limit(1);
    if (!prov) {
      throw new Error("Provision bill not found.");
    }
    if (prov.status === "issued" || prov.issuedSalesBillId) {
      throw new Error("Sales bill has already been issued for this provision bill.");
    }
    const provItems = await tx.select().from(provisionBillItems).where(
      and5(
        eq7(provisionBillItems.provisionBillId, prov.id),
        eq7(provisionBillItems.ownerId, ownerId)
      )
    );
    const normalizedLines = provItems.map((it) => {
      const qty = Math.max(1, Number(it.quantity) || 1);
      const unitPrice = Math.max(0, round2(num2(it.unitPrice)));
      const lineTotal = round2(num2(it.lineTotal) || qty * unitPrice);
      return {
        itemId: it.itemId,
        itemName: it.itemName,
        unit: it.unit,
        quantity: qty,
        unitPrice,
        lineTotal
      };
    });
    if (normalizedLines.length === 0) {
      throw new Error("Provision bill has no items to issue.");
    }
    const salesNo = await allocateNextSalesNo(ownerId, tx);
    const subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
    const discount = Math.max(0, round2(num2(prov.discount)));
    const total = Math.max(0, round2(subtotal - discount));
    const paymentMethod = input.paymentMethod ?? (prov.paymentMethod === "bank" || prov.paymentMethod === "credit" ? prov.paymentMethod : "cash");
    const rawPaid = input.paidAmount !== void 0 ? Math.max(0, round2(input.paidAmount)) : paymentMethod === "credit" ? 0 : total;
    const paidAmount = Math.min(total, rawPaid);
    const notes = prov.notes ? `${prov.notes} (From ${prov.provisionNo})` : `Issued from provision bill ${prov.provisionNo}`;
    await tx.insert(salesBills).values({
      id: salesId,
      ownerId,
      salesNo,
      provisionBillId: prov.id,
      customerName: prov.customerName,
      customerPhone: prov.customerPhone ?? null,
      soldAt,
      paymentMethod,
      paidAmount: str2(paidAmount),
      subtotal: str2(subtotal),
      discount: str2(discount),
      total: str2(total),
      notes
    });
    await tx.insert(salesItems).values(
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
    );
    const [updatedProv] = await tx.update(provisionBills).set({
      status: "issued",
      issuedSalesBillId: salesId,
      issuedAt: /* @__PURE__ */ new Date(),
      updatedAt: /* @__PURE__ */ new Date()
    }).where(
      and5(
        eq7(provisionBills.id, prov.id),
        eq7(provisionBills.ownerId, ownerId),
        eq7(provisionBills.status, "open")
      )
    ).returning({ id: provisionBills.id });
    if (!updatedProv) {
      throw new Error("Provision bill was already issued concurrently.");
    }
    const salesBillPayload = {
      id: salesId,
      salesNo,
      provisionBillId: prov.id,
      customerName: prov.customerName,
      customerPhone: prov.customerPhone ?? null,
      soldAt,
      paymentMethod,
      subtotal,
      discount,
      total,
      paidAmount,
      dueAmount: dueOf(total, paidAmount),
      notes,
      items: normalizedLines
    };
    await postSale(
      ownerId,
      {
        id: salesBillPayload.id,
        salesNo: salesBillPayload.salesNo,
        customerName: salesBillPayload.customerName,
        total: salesBillPayload.total,
        paidAmount: salesBillPayload.paidAmount,
        soldAt: salesBillPayload.soldAt,
        paymentMethod: salesBillPayload.paymentMethod
      },
      tx
    );
    return {
      provisionBillId: prov.id,
      provisionNo: prov.provisionNo,
      salesBill: salesBillPayload
    };
  }, ownerId);
}
var CONSOLIDATED_TAG_PREFIX = "[CONSOLIDATED_PROVISIONS:";
var CONSOLIDATED_TAG_SUFFIX = "]";
function buildConsolidatedNotes(provisionNos, provisionIds, customNotes) {
  const marker = `${CONSOLIDATED_TAG_PREFIX}${provisionIds.join(",")}${CONSOLIDATED_TAG_SUFFIX}`;
  const base = customNotes?.trim() || `Consolidated from provision bills ${provisionNos.join(", ")}`;
  return base.includes(CONSOLIDATED_TAG_PREFIX) ? base : `${base} ${marker}`;
}
function extractConsolidatedProvisionIds(notes) {
  if (!notes) return [];
  const start = notes.indexOf(CONSOLIDATED_TAG_PREFIX);
  if (start < 0) return [];
  const end = notes.indexOf(CONSOLIDATED_TAG_SUFFIX, start + CONSOLIDATED_TAG_PREFIX.length);
  if (end < 0) return [];
  return notes.slice(start + CONSOLIDATED_TAG_PREFIX.length, end).split(",").map((s) => s.trim()).filter(Boolean);
}
async function consolidateBill(ownerId, input) {
  const uniqueIds = Array.from(
    new Set((input.provisionBillIds ?? []).map((id) => String(id).trim()).filter(Boolean))
  );
  if (uniqueIds.length === 0) {
    throw new Error("Select at least one open provision bill to consolidate.");
  }
  const salesId = crypto3.randomUUID();
  const soldAt = input.soldAt || todayISO();
  return await runTx(async (tx) => {
    const [provs, allProvItems] = await Promise.all([
      tx.select().from(provisionBills).where(and5(eq7(provisionBills.ownerId, ownerId), inArray3(provisionBills.id, uniqueIds))).for("update"),
      tx.select().from(provisionBillItems).where(
        and5(
          eq7(provisionBillItems.ownerId, ownerId),
          inArray3(provisionBillItems.provisionBillId, uniqueIds)
        )
      )
    ]);
    const provById = new Map(provs.map((p) => [p.id, p]));
    const orderedProvs = uniqueIds.map((id) => provById.get(id)).filter((p) => Boolean(p));
    if (orderedProvs.length !== uniqueIds.length) {
      throw new Error("One or more selected provision bills could not be found.");
    }
    for (const p of orderedProvs) {
      if (p.status === "issued" || p.issuedSalesBillId) {
        throw new Error(
          `Provision bill ${p.provisionNo} has already been issued or consolidated into a sales bill.`
        );
      }
    }
    const mergedLinesMap = /* @__PURE__ */ new Map();
    for (const it of allProvItems) {
      const qty = Math.max(1, Math.floor(Number(it.quantity) || 1));
      const unitPrice = Math.max(0, round2(num2(it.unitPrice)));
      const lineTotal = round2(num2(it.lineTotal) || qty * unitPrice);
      const key = `${it.itemId ?? "custom"}::${it.itemName.trim().toLowerCase()}::${it.unit.trim().toLowerCase()}::${unitPrice.toFixed(2)}`;
      const existing = mergedLinesMap.get(key);
      if (existing) {
        existing.quantity += qty;
        existing.lineTotal = round2(existing.lineTotal + lineTotal);
      } else {
        mergedLinesMap.set(key, {
          itemId: it.itemId ?? null,
          itemName: it.itemName,
          unit: it.unit || "pcs",
          quantity: qty,
          lineTotal
        });
      }
    }
    const normalizedLines = [...mergedLinesMap.values()].map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      unit: l.unit,
      quantity: l.quantity,
      unitPrice: l.quantity > 0 ? round2(l.lineTotal / l.quantity) : 0,
      lineTotal: l.lineTotal
    }));
    if (normalizedLines.length === 0) {
      throw new Error("Selected provision bills have no items to consolidate.");
    }
    const primaryProv = orderedProvs[0];
    const customerName = (input.customerName?.trim() || primaryProv.customerName || "").trim();
    if (!customerName) {
      throw new Error("Customer name is required to issue a consolidated sales bill.");
    }
    const customerPhone = input.customerPhone?.trim() || orderedProvs.find((p) => Boolean(p.customerPhone?.trim()))?.customerPhone?.trim() || null;
    const salesNo = await allocateNextSalesNo(ownerId, tx);
    const subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
    const provisionDiscounts = round2(
      orderedProvs.reduce((s, p) => s + Math.max(0, round2(num2(p.discount))), 0)
    );
    const discount = input.discount !== void 0 ? Math.max(0, round2(input.discount)) : provisionDiscounts;
    const total = Math.max(0, round2(subtotal - discount));
    const paymentMethod = input.paymentMethod ?? (primaryProv.paymentMethod === "bank" || primaryProv.paymentMethod === "credit" ? primaryProv.paymentMethod : "cash");
    const priorPaid = round2(
      orderedProvs.reduce((s, p) => s + Math.max(0, round2(num2(p.paidAmount))), 0)
    );
    const rawPaid = input.paidAmount !== void 0 ? Math.max(0, round2(input.paidAmount)) : paymentMethod === "credit" ? Math.min(total, priorPaid) : total;
    const paidAmount = Math.min(total, rawPaid);
    const provisionNos = orderedProvs.map((p) => p.provisionNo);
    const notes = buildConsolidatedNotes(provisionNos, uniqueIds, input.notes);
    await tx.insert(salesBills).values({
      id: salesId,
      ownerId,
      salesNo,
      provisionBillId: uniqueIds.length === 1 ? primaryProv.id : null,
      customerName,
      customerPhone,
      soldAt,
      paymentMethod,
      paidAmount: str2(paidAmount),
      subtotal: str2(subtotal),
      discount: str2(discount),
      total: str2(total),
      notes
    });
    await tx.insert(salesItems).values(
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
    );
    const updatedProvs = await tx.update(provisionBills).set({
      status: "issued",
      issuedSalesBillId: salesId,
      issuedAt: /* @__PURE__ */ new Date(),
      updatedAt: /* @__PURE__ */ new Date()
    }).where(
      and5(
        eq7(provisionBills.ownerId, ownerId),
        inArray3(provisionBills.id, uniqueIds),
        eq7(provisionBills.status, "open")
      )
    ).returning({ id: provisionBills.id });
    if (updatedProvs.length !== uniqueIds.length) {
      throw new Error(
        "One or more selected provision bills were already consolidated or issued concurrently."
      );
    }
    const consolidatedResult = {
      id: salesId,
      salesNo,
      provisionBillIds: uniqueIds,
      provisionNos,
      consolidatedCount: uniqueIds.length,
      customerName,
      customerPhone,
      soldAt,
      paymentMethod,
      subtotal,
      discount,
      total,
      paidAmount,
      dueAmount: dueOf(total, paidAmount),
      notes,
      items: normalizedLines
    };
    await postSale(
      ownerId,
      {
        id: consolidatedResult.id,
        salesNo: consolidatedResult.salesNo,
        customerName: consolidatedResult.customerName,
        total: consolidatedResult.total,
        paidAmount: consolidatedResult.paidAmount,
        soldAt: consolidatedResult.soldAt,
        paymentMethod: consolidatedResult.paymentMethod
      },
      tx
    );
    return consolidatedResult;
  }, ownerId);
}
var consolidateProvisionBills = consolidateBill;
async function createSalesReturn(ownerId, input) {
  if (input.items.length === 0) throw new Error("Select at least one item to return.");
  const returnId = crypto3.randomUUID();
  const returnedAt = input.returnedAt || todayISO();
  return await runTx(async (tx) => {
    const [sale] = await tx.select().from(salesBills).where(and5(eq7(salesBills.id, input.salesId), eq7(salesBills.ownerId, ownerId))).for("update").limit(1);
    if (!sale) throw new Error("Sales bill not found.");
    if (returnedAt < sale.soldAt) {
      throw new Error("Return date cannot be before the original sales bill.");
    }
    const originalItems = await tx.select().from(salesItems).where(and5(eq7(salesItems.salesId, sale.id), eq7(salesItems.ownerId, ownerId)));
    const priorReturns = await tx.select({ id: salesReturns.id, total: salesReturns.total }).from(salesReturns).where(and5(eq7(salesReturns.salesId, sale.id), eq7(salesReturns.ownerId, ownerId)));
    const priorReturnItems = priorReturns.length > 0 ? await tx.select({
      salesItemId: salesReturnItems.salesItemId,
      quantity: salesReturnItems.quantity
    }).from(salesReturnItems).where(
      and5(
        eq7(salesReturnItems.ownerId, ownerId),
        inArray3(
          salesReturnItems.returnId,
          priorReturns.map((r) => r.id)
        )
      )
    ) : [];
    const returnedQtyBySaleItem = /* @__PURE__ */ new Map();
    for (const returned of priorReturnItems) {
      returnedQtyBySaleItem.set(
        returned.salesItemId,
        (returnedQtyBySaleItem.get(returned.salesItemId) ?? 0) + returned.quantity
      );
    }
    const saleItemById = new Map(originalItems.map((item) => [item.id, item]));
    const requestedIds = /* @__PURE__ */ new Set();
    const selected = input.items.map((requested) => {
      if (requestedIds.has(requested.salesItemId)) {
        throw new Error("An invoice item can only be selected once per return.");
      }
      requestedIds.add(requested.salesItemId);
      const original = saleItemById.get(requested.salesItemId);
      if (!original) throw new Error("A selected item does not belong to this sales bill.");
      if (!original.itemId) {
        throw new Error(`"${original.itemName}" is no longer linked to inventory and cannot be returned.`);
      }
      const quantity = Math.floor(Number(requested.quantity) || 0);
      const remaining = original.quantity - (returnedQtyBySaleItem.get(original.id) ?? 0);
      if (quantity <= 0 || quantity > remaining) {
        throw new Error(
          `Return quantity for "${original.itemName}" must be between 1 and ${Math.max(0, remaining)}.`
        );
      }
      return { original, quantity, unitPrice: num2(original.unitPrice) };
    });
    const returnedGross = round2(
      selected.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
    );
    const subtotal = num2(sale.subtotal);
    const saleTotal = num2(sale.total);
    const alreadyReturned = round2(priorReturns.reduce((sum, row) => sum + num2(row.total), 0));
    const returnTotal = subtotal > 0 ? Math.min(
      round2(Math.max(0, saleTotal - alreadyReturned)),
      round2(returnedGross * saleTotal / subtotal)
    ) : 0;
    let remainingReturnTotal = returnTotal;
    let remainingGross = returnedGross;
    const lineTotals = selected.map((line, index2) => {
      if (index2 === selected.length - 1) return remainingReturnTotal;
      const gross = line.quantity * line.unitPrice;
      const amount = remainingGross > 0 ? Math.min(remainingReturnTotal, round2(remainingReturnTotal * gross / remainingGross)) : 0;
      remainingReturnTotal = round2(remainingReturnTotal - amount);
      remainingGross = round2(remainingGross - gross);
      return amount;
    });
    const qtyDeltas = /* @__PURE__ */ new Map();
    for (const { original, quantity } of selected) {
      const itemId = original.itemId;
      qtyDeltas.set(itemId, (qtyDeltas.get(itemId) ?? 0) + quantity);
    }
    await lockCatalogAndAdjustStockWith(tx, ownerId, qtyDeltas, { allowInactive: true });
    const returnRows = await tx.select({ returnNo: salesReturns.returnNo }).from(salesReturns).where(eq7(salesReturns.ownerId, ownerId));
    const returnNo = allocateNextFormattedCode(
      returnRows.map((row) => row.returnNo.replace(/^RET[-_]?/i, "SR-")),
      "SR",
      3
    );
    const refundMethod = sale.paymentMethod === "credit" ? "credit" : sale.paymentMethod === "bank" ? "bank" : "cash";
    await tx.insert(salesReturns).values({
      id: returnId,
      ownerId,
      returnNo,
      salesId: sale.id,
      customerName: sale.customerName,
      returnedAt,
      refundMethod,
      total: str2(returnTotal),
      notes: input.notes?.trim() || `Return against ${sale.salesNo}`
    });
    await tx.insert(salesReturnItems).values(
      selected.map(({ original, quantity }, index2) => ({
        ownerId,
        returnId,
        salesItemId: original.id,
        itemId: original.itemId,
        itemName: original.itemName,
        unit: original.unit,
        quantity,
        unitPrice: str2(num2(original.unitPrice)),
        lineTotal: str2(lineTotals[index2] ?? 0)
      }))
    );
    await postSalesReturn(
      ownerId,
      {
        id: returnId,
        returnNo,
        salesNo: sale.salesNo,
        customerName: sale.customerName,
        total: returnTotal,
        returnedAt,
        refundMethod
      },
      tx
    );
    return {
      id: returnId,
      returnNo,
      salesId: sale.id,
      salesNo: sale.salesNo,
      customerName: sale.customerName,
      returnedAt,
      refundMethod,
      total: returnTotal,
      items: selected.map(({ original, quantity }, index2) => ({
        salesItemId: original.id,
        itemName: original.itemName,
        quantity,
        lineTotal: lineTotals[index2] ?? 0
      }))
    };
  }, ownerId);
}
async function deleteSalesReturn(ownerId, returnId) {
  const cleanId = returnId.trim();
  if (!cleanId) return null;
  return await runTx(async (tx) => {
    const [existing] = await tx.select({ salesId: salesReturns.salesId }).from(salesReturns).where(and5(eq7(salesReturns.id, cleanId), eq7(salesReturns.ownerId, ownerId))).limit(1);
    if (!existing) return null;
    const [sale] = await tx.select({ id: salesBills.id }).from(salesBills).where(and5(eq7(salesBills.id, existing.salesId), eq7(salesBills.ownerId, ownerId))).for("update").limit(1);
    if (!sale) return null;
    const [returned] = await tx.select({ id: salesReturns.id, returnNo: salesReturns.returnNo }).from(salesReturns).where(and5(eq7(salesReturns.id, cleanId), eq7(salesReturns.ownerId, ownerId))).for("update").limit(1);
    if (!returned) return null;
    const returnedItems = await tx.select({
      itemId: salesReturnItems.itemId,
      quantity: salesReturnItems.quantity
    }).from(salesReturnItems).where(
      and5(
        eq7(salesReturnItems.ownerId, ownerId),
        eq7(salesReturnItems.returnId, returned.id)
      )
    ).orderBy(asc3(salesReturnItems.id)).for("update");
    const stockDeltas = /* @__PURE__ */ new Map();
    for (const item of returnedItems) {
      if (!item.itemId) continue;
      stockDeltas.set(
        item.itemId,
        (stockDeltas.get(item.itemId) ?? 0) - Math.max(0, Math.floor(Number(item.quantity) || 0))
      );
    }
    await lockCatalogAndAdjustStockWith(tx, ownerId, stockDeltas, {
      allowInactive: true,
      enforceNonNegativeOnDeduct: true
    });
    await deleteEntryForWith(tx, ownerId, "sales_return", returned.id);
    await tx.delete(salesReturnItems).where(
      and5(
        eq7(salesReturnItems.ownerId, ownerId),
        eq7(salesReturnItems.returnId, returned.id)
      )
    );
    const [deleted] = await tx.delete(salesReturns).where(and5(eq7(salesReturns.id, returned.id), eq7(salesReturns.ownerId, ownerId))).returning({ id: salesReturns.id, returnNo: salesReturns.returnNo });
    return deleted ?? null;
  }, ownerId);
}
async function listSalesBills(ownerId) {
  const [billsRows, itemRows, returnRows, returnItemRows] = await Promise.all([
    db.select().from(salesBills).where(eq7(salesBills.ownerId, ownerId)).orderBy(desc3(salesBills.soldAt), desc3(salesBills.createdAt)),
    db.select().from(salesItems).where(eq7(salesItems.ownerId, ownerId)),
    db.select().from(salesReturns).where(eq7(salesReturns.ownerId, ownerId)),
    db.select().from(salesReturnItems).where(eq7(salesReturnItems.ownerId, ownerId))
  ]);
  const itemsBySale = /* @__PURE__ */ new Map();
  for (const it of itemRows) {
    const list = itemsBySale.get(it.salesId) ?? [];
    list.push(it);
    itemsBySale.set(it.salesId, list);
  }
  const returnItemsBySalesItem = /* @__PURE__ */ new Map();
  for (const item of returnItemRows) {
    returnItemsBySalesItem.set(
      item.salesItemId,
      (returnItemsBySalesItem.get(item.salesItemId) ?? 0) + item.quantity
    );
  }
  const returnTotalsBySale = /* @__PURE__ */ new Map();
  for (const returned of returnRows) {
    returnTotalsBySale.set(
      returned.salesId,
      round2((returnTotalsBySale.get(returned.salesId) ?? 0) + num2(returned.total))
    );
  }
  return billsRows.map((b) => {
    const total = num2(b.total);
    const paidAmount = num2(b.paidAmount);
    const returnedAmount = returnTotalsBySale.get(b.id) ?? 0;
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
      dueAmount: dueOf(Math.max(0, total - returnedAmount), paidAmount),
      returnedAmount,
      notes: b.notes,
      items: (itemsBySale.get(b.id) ?? []).map((it) => ({
        id: it.id,
        itemId: it.itemId,
        itemName: it.itemName,
        unit: it.unit,
        quantity: it.quantity,
        returnedQuantity: returnItemsBySalesItem.get(it.id) ?? 0,
        unitPrice: num2(it.unitPrice),
        lineTotal: num2(it.lineTotal)
      }))
    };
  });
}
async function listSalesReturns(ownerId) {
  const [returnRows, saleRows, returnItemRows] = await Promise.all([
    db.select().from(salesReturns).where(eq7(salesReturns.ownerId, ownerId)).orderBy(desc3(salesReturns.returnedAt), desc3(salesReturns.createdAt)),
    db.select({ id: salesBills.id, salesNo: salesBills.salesNo }).from(salesBills).where(eq7(salesBills.ownerId, ownerId)),
    db.select({
      returnId: salesReturnItems.returnId,
      itemName: salesReturnItems.itemName,
      unit: salesReturnItems.unit,
      quantity: salesReturnItems.quantity
    }).from(salesReturnItems).where(eq7(salesReturnItems.ownerId, ownerId))
  ]);
  const salesNoById = new Map(saleRows.map((sale) => [sale.id, sale.salesNo]));
  const itemsByReturnId = /* @__PURE__ */ new Map();
  for (const item of returnItemRows) {
    const items = itemsByReturnId.get(item.returnId) ?? [];
    items.push(item);
    itemsByReturnId.set(item.returnId, items);
  }
  return returnRows.map((returned) => ({
    id: returned.id,
    returnNo: returned.returnNo,
    salesId: returned.salesId,
    salesNo: salesNoById.get(returned.salesId) ?? "",
    customerName: returned.customerName,
    returnedAt: returned.returnedAt,
    soldAt: returned.returnedAt,
    refundMethod: returned.refundMethod,
    total: num2(returned.total),
    subtotal: num2(returned.total),
    entryKind: "return",
    notes: returned.notes,
    items: itemsByReturnId.get(returned.id) ?? []
  }));
}
async function deleteSalesBill(ownerId, salesId) {
  const trimmedId = salesId?.trim();
  if (!trimmedId) return null;
  return await runTx(async (tx) => {
    const [sale] = await tx.select().from(salesBills).where(
      and5(
        eq7(salesBills.ownerId, ownerId),
        or2(eq7(salesBills.id, trimmedId), eq7(salesBills.salesNo, trimmedId))
      )
    ).for("update").limit(1);
    if (!sale) return null;
    const existingReturns = await tx.select({ id: salesReturns.id }).from(salesReturns).where(and5(eq7(salesReturns.salesId, sale.id), eq7(salesReturns.ownerId, ownerId))).limit(1);
    if (existingReturns.length > 0) {
      throw new Error("This sales bill has returns recorded and can no longer be deleted.");
    }
    const linkedProvisionIds = Array.from(
      /* @__PURE__ */ new Set([
        ...sale.provisionBillId ? [sale.provisionBillId] : [],
        ...extractConsolidatedProvisionIds(sale.notes)
      ])
    );
    const shouldRestoreStock = linkedProvisionIds.length === 0;
    await deleteEntryForWith(tx, ownerId, "sale", sale.id);
    await deleteEntryForWith(tx, ownerId, "sale_receipt", sale.id);
    const restoreQtyByItem = /* @__PURE__ */ new Map();
    if (shouldRestoreStock) {
      const saleLineItems = await tx.select().from(salesItems).where(and5(eq7(salesItems.salesId, sale.id), eq7(salesItems.ownerId, ownerId)));
      for (const item of saleLineItems) {
        if (!item.itemId) continue;
        const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
        if (qty > 0) {
          restoreQtyByItem.set(item.itemId, (restoreQtyByItem.get(item.itemId) ?? 0) + qty);
        }
      }
    }
    await tx.delete(salesItems).where(and5(eq7(salesItems.salesId, sale.id), eq7(salesItems.ownerId, ownerId)));
    const [deletedSale] = await tx.delete(salesBills).where(and5(eq7(salesBills.id, sale.id), eq7(salesBills.ownerId, ownerId))).returning();
    if (linkedProvisionIds.length > 0) {
      await tx.update(provisionBills).set({
        status: "open",
        issuedSalesBillId: null,
        issuedAt: null,
        updatedAt: /* @__PURE__ */ new Date()
      }).where(
        and5(
          eq7(provisionBills.ownerId, ownerId),
          inArray3(provisionBills.id, linkedProvisionIds)
        )
      );
    }
    if (restoreQtyByItem.size > 0) {
      await lockCatalogAndAdjustStockWith(tx, ownerId, restoreQtyByItem, {
        enforceNonNegativeOnDeduct: false
      });
    }
    return deletedSale ?? null;
  }, ownerId);
}
async function getDashboard(ownerId) {
  return readCached(`${ownerId}:dashboard`, 15e3, () => getDashboardUncached(ownerId));
}
async function getDashboardUncached(ownerId) {
  const [rows, admRows, opdVisitRows, opdItemRows, billRows, receiptsToday] = await Promise.all([
    listPatients(ownerId),
    db.select().from(admissions).where(eq7(admissions.ownerId, ownerId)),
    db.select().from(opdVisits).where(eq7(opdVisits.ownerId, ownerId)),
    db.select().from(opdPatientItems).where(eq7(opdPatientItems.ownerId, ownerId)),
    db.select().from(bills).where(eq7(bills.ownerId, ownerId)),
    db.select().from(receipts).where(eq7(receipts.ownerId, ownerId))
  ]);
  const today = todayISO();
  const bucket = (stage) => rows.filter((r) => r.stage === stage);
  const sameDay = (value) => toLocalDateISO2(value) === today;
  const patientsWithUnbilledOpd = new Set(
    opdItemRows.filter((item) => !item.billId).map((item) => item.patientId)
  );
  const patientsBilledEver = new Set(
    billRows.filter((b) => num2(b.total) > 0).map((b) => b.patientId)
  );
  const activeOpdPatients = bucket("opd").filter(
    (p) => p.stage === "opd" && !(patientsBilledEver.has(p.id) && !patientsWithUnbilledOpd.has(p.id))
  );
  const activeOpdPatientIds = new Set(activeOpdPatients.map((p) => p.id));
  const todayOpdVisits = opdVisitRows.filter(
    (v) => sameDay(v.visitAt) && activeOpdPatientIds.has(v.patientId)
  );
  const opdTodayPatientIds = activeOpdPatients.map((p) => p.id);
  const totalSales = round2(billRows.reduce((s, b) => s + num2(b.total), 0));
  return {
    stages: {
      registered: bucket("registered"),
      opd: activeOpdPatients,
      ipd: bucket("ipd"),
      discharged: bucket("discharged")
    },
    stats: {
      registeredToday: rows.filter((r) => r.stage === "registered" && sameDay(r.registeredAt)).length,
      opdToday: activeOpdPatients.length,
      admittedToday: admRows.filter((a) => sameDay(a.admittedAt)).length,
      dischargedToday: admRows.filter((a) => sameDay(a.dischargedAt)).length,
      activeIpd: bucket("ipd").length,
      totalPatients: rows.length,
      totalSales,
      totalDue: round2(rows.reduce((s, r) => s + r.due, 0)),
      receivedToday: round2(
        receiptsToday.filter((r) => sameDay(r.receivedAt)).reduce((s, r) => s + num2(r.amount), 0)
      )
    },
    opdTodayPatientIds,
    todayOpdActivitiesCount: todayOpdVisits.length
  };
}

// server/routers.ts
var { Pool } = pg2;
var execFileAsync = promisify(execFile);
var IDEMPOTENCY_TTL_MS = 10 * 60 * 1e3;
var IDEMPOTENCY_MAX_ENTRIES = 2e3;
var idempotencyCache = /* @__PURE__ */ new Map();
function pruneExpiredIdempotencyEntries(now) {
  if (idempotencyCache.size < 200) return;
  for (const [key, entry] of idempotencyCache.entries()) {
    if (entry.expiresAt <= now && !entry.inFlight) {
      idempotencyCache.delete(key);
    }
  }
  if (idempotencyCache.size > IDEMPOTENCY_MAX_ENTRIES) {
    const excess = idempotencyCache.size - IDEMPOTENCY_MAX_ENTRIES;
    let removed = 0;
    for (const [key, entry] of idempotencyCache.entries()) {
      if (!entry.inFlight) {
        idempotencyCache.delete(key);
        removed += 1;
        if (removed >= excess) break;
      }
    }
  }
}
async function runIdempotent(scopeKey, idempotencyKey, fn) {
  const cleanKey = idempotencyKey?.trim();
  if (!cleanKey) {
    return await fn();
  }
  const now = Date.now();
  pruneExpiredIdempotencyEntries(now);
  const cacheKey = `${scopeKey}:${cleanKey}`;
  const existing = idempotencyCache.get(cacheKey);
  if (existing && existing.expiresAt > now) {
    if (existing.inFlight) {
      return await existing.inFlight;
    }
    if ("value" in existing) {
      return existing.value;
    }
  }
  const promise = (async () => {
    try {
      const result = await fn();
      idempotencyCache.set(cacheKey, {
        expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
        value: result
      });
      return result;
    } catch (err) {
      idempotencyCache.delete(cacheKey);
      throw err;
    }
  })();
  idempotencyCache.set(cacheKey, {
    expiresAt: now + IDEMPOTENCY_TTL_MS,
    inFlight: promise
  });
  return await promise;
}
function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}
function normalizePhoneDigits(raw) {
  const digits = String(raw ?? "").replace(/\D+/g, "");
  if (!digits) return "";
  if (digits.startsWith("977") && digits.length > 10) {
    return digits.slice(3);
  }
  return digits;
}
function extractPatientRows(raw) {
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.patients)) {
    return raw.patients;
  }
  if (Array.isArray(raw?.items)) {
    return raw.items;
  }
  return [];
}
function computeSupplierDueSummary(purchaseRows) {
  const list = Array.isArray(purchaseRows) ? purchaseRows : [];
  const dueBySupplier = /* @__PURE__ */ new Map();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw;
    const partyKey = String(row.supplierName ?? "").trim().toLowerCase() || "unknown";
    const kind = String(row.entryKind ?? row.type ?? "purchase").toLowerCase();
    if (kind.includes("return")) {
      if (String(row.refundMethod ?? "").toLowerCase() === "credit") {
        const returned = Math.max(0, Number(row.total ?? row.subtotal ?? 0) || 0);
        dueBySupplier.set(
          partyKey,
          roundMoney((dueBySupplier.get(partyKey) ?? 0) - returned)
        );
      }
      continue;
    }
    const explicitDue = row.due ?? row.balanceDue ?? row.dueAmount ?? row.amountDue ?? row.payable ?? null;
    let itemDue = 0;
    if (explicitDue !== null && explicitDue !== void 0 && explicitDue !== "") {
      itemDue = Math.max(0, Number(explicitDue) || 0);
    } else {
      const total = Number(row.total ?? row.grandTotal ?? row.amount ?? row.subtotal ?? 0) || 0;
      const paid = Number(
        row.paid ?? row.paidTotal ?? row.paidAmount ?? row.amountPaid ?? row.received ?? 0
      ) || 0;
      itemDue = Math.max(0, total - paid);
    }
    dueBySupplier.set(
      partyKey,
      roundMoney((dueBySupplier.get(partyKey) ?? 0) + roundMoney(itemDue))
    );
  }
  const positiveDues = [...dueBySupplier.values()].map((due) => Math.max(0, due));
  return {
    suppliersDueTotal: roundMoney(positiveDues.reduce((sum, due) => sum + due, 0)),
    unpaidSupplierCount: positiveDues.filter((due) => due > 0).length
  };
}
function computeClosingStockSummary(itemRows) {
  const list = Array.isArray(itemRows) ? itemRows : [];
  let stockValue = 0;
  let stockUnits = 0;
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw;
    const qty = Math.max(
      0,
      Number(row.stockQty ?? row.currentStock ?? row.stock ?? 0) || 0
    );
    const rate = Math.max(
      0,
      Number(row.purchasePrice ?? row.buyRate ?? row.costPrice ?? row.unitCost ?? 0) || 0
    );
    stockUnits += qty;
    stockValue = roundMoney(stockValue + qty * rate);
  }
  return {
    closingStockValue: stockValue,
    closingStockUnits: stockUnits
  };
}
function buildFinancialStatements(params) {
  const {
    fromDate,
    toDate,
    trialRows,
    journalRows,
    itemRows,
    purchaseRows,
    salesRows,
    expenseRows,
    closingStockOverride
  } = params;
  const auditFlags = [];
  const items = Array.isArray(itemRows) ? itemRows : [];
  const purchases = Array.isArray(purchaseRows) ? purchaseRows : [];
  const sales = Array.isArray(salesRows) ? salesRows : [];
  const expensesList = Array.isArray(expenseRows) ? expenseRows : [];
  const trials = Array.isArray(trialRows) ? trialRows : [];
  const journals = Array.isArray(journalRows) ? journalRows : [];
  const inPeriod = (rawDate) => {
    const s = String(rawDate ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return true;
    return s >= fromDate && s <= toDate;
  };
  const upToToDate = (rawDate) => {
    const s = String(rawDate ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return true;
    return s <= toDate;
  };
  let openingStock = 0;
  let computedClosingStockAtCost = 0;
  for (const item of items) {
    const buyRate = Math.max(
      0,
      Number(item.purchasePrice ?? item.buyRate ?? item.costPrice ?? item.unitCost ?? 0) || 0
    );
    const openQty = Math.max(
      0,
      Number(item.openingStock ?? item.opening_stock ?? 0) || 0
    );
    const liveQty = Math.max(
      0,
      Number(item.stockQty ?? item.currentStock ?? item.stock ?? 0) || 0
    );
    openingStock = roundMoney(openingStock + openQty * buyRate);
    computedClosingStockAtCost = roundMoney(computedClosingStockAtCost + liveQty * buyRate);
  }
  let grossPurchases = 0;
  let purchaseReturns2 = 0;
  let purchaseDiscounts = 0;
  let directExpenses = 0;
  const directExpenseMap = /* @__PURE__ */ new Map();
  for (const p of purchases) {
    if (!inPeriod(p.purchasedAt ?? p.date ?? p.createdAt)) continue;
    const kind = String(p.entryKind ?? p.type ?? "purchase").toLowerCase();
    const sub = roundMoney(Number(p.subtotal ?? p.total ?? 0) || 0);
    const disc = roundMoney(Number(p.discount ?? 0) || 0);
    const freight = roundMoney(Number(p.freightIn ?? p.directExpense ?? 0) || 0);
    if (kind.includes("return")) {
      purchaseReturns2 = roundMoney(
        purchaseReturns2 + (sub > 0 ? sub : Math.abs(Number(p.total) || 0))
      );
    } else {
      grossPurchases = roundMoney(grossPurchases + sub);
      purchaseDiscounts = roundMoney(purchaseDiscounts + disc);
    }
    if (freight > 0) {
      directExpenses = roundMoney(directExpenses + freight);
      directExpenseMap.set(
        "Freight Inwards",
        roundMoney((directExpenseMap.get("Freight Inwards") ?? 0) + freight)
      );
    }
  }
  let grossSales = 0;
  let salesReturns2 = 0;
  let salesDiscounts = 0;
  for (const s of sales) {
    if (!inPeriod(s.soldAt ?? s.date ?? s.createdAt)) continue;
    const kind = String(s.entryKind ?? s.type ?? "sale").toLowerCase();
    const sub = roundMoney(Number(s.subtotal ?? s.total ?? 0) || 0);
    const disc = roundMoney(Number(s.discount ?? 0) || 0);
    if (kind.includes("return")) {
      salesReturns2 = roundMoney(
        salesReturns2 + (sub > 0 ? sub : Math.abs(Number(s.total) || 0))
      );
    } else {
      grossSales = roundMoney(grossSales + sub);
      salesDiscounts = roundMoney(salesDiscounts + disc);
    }
  }
  let drawingsAtCost = 0;
  let freeSamplesAtCost = 0;
  let operatingExpensesTotal = 0;
  let nonOperatingExpensesTotal = 0;
  let otherIncomeTotal = 0;
  const operatingExpenseMap = /* @__PURE__ */ new Map();
  for (const exp of expensesList) {
    if (!inPeriod(exp.spentAt ?? exp.date ?? exp.createdAt)) continue;
    const cat = String(exp.category ?? "General Expense").trim();
    const catLower = cat.toLowerCase();
    const amt = roundMoney(Number(exp.amount ?? 0) || 0);
    if (amt <= 0) continue;
    if (catLower.includes("freight") || catLower.includes("carriage") || catLower.includes("customs") || catLower.includes("direct")) {
      directExpenses = roundMoney(directExpenses + amt);
      directExpenseMap.set(cat, roundMoney((directExpenseMap.get(cat) ?? 0) + amt));
    } else if (catLower.includes("drawing")) {
      drawingsAtCost = roundMoney(drawingsAtCost + amt);
    } else if (catLower.includes("sample") || catLower.includes("promotional")) {
      freeSamplesAtCost = roundMoney(freeSamplesAtCost + amt);
      operatingExpensesTotal = roundMoney(operatingExpensesTotal + amt);
      operatingExpenseMap.set(cat, roundMoney((operatingExpenseMap.get(cat) ?? 0) + amt));
    } else if (catLower.includes("interest") || catLower.includes("loan") || catLower.includes("bank charge")) {
      nonOperatingExpensesTotal = roundMoney(nonOperatingExpensesTotal + amt);
    } else {
      operatingExpensesTotal = roundMoney(operatingExpensesTotal + amt);
      operatingExpenseMap.set(cat, roundMoney((operatingExpenseMap.get(cat) ?? 0) + amt));
    }
  }
  for (const je of journals) {
    if (!inPeriod(je.entryDate ?? je.date ?? je.createdAt)) continue;
    const srcType = String(je.sourceType ?? "").toLowerCase();
    const desc4 = String(je.description ?? "").toLowerCase();
    const lines = Array.isArray(je.lines) ? je.lines : [];
    if (srcType === "stock_adjustment" || desc4.includes("drawing") || desc4.includes("sample")) {
      for (const ln of lines) {
        const debit = roundMoney(Number(ln.debit ?? 0) || 0);
        const ledgerName = String(ln.ledgerName ?? ln.name ?? "").toLowerCase();
        if (debit > 0 && (ledgerName.includes("drawing") || desc4.includes("drawing"))) {
          drawingsAtCost = roundMoney(drawingsAtCost + debit);
        } else if (debit > 0 && (ledgerName.includes("sample") || desc4.includes("sample"))) {
          freeSamplesAtCost = roundMoney(freeSamplesAtCost + debit);
        }
      }
    }
  }
  const closingStock = closingStockOverride !== void 0 ? roundMoney(Math.max(0, closingStockOverride)) : computedClosingStockAtCost;
  const netSales = roundMoney(grossSales - salesReturns2 - salesDiscounts);
  const netPurchases = roundMoney(
    Math.max(
      0,
      grossPurchases - purchaseReturns2 - purchaseDiscounts - drawingsAtCost - freeSamplesAtCost
    )
  );
  const cogs = roundMoney(openingStock + netPurchases + directExpenses - closingStock);
  const grossProfit = roundMoney(netSales - cogs);
  const currentAssets = [];
  const fixedAssets = [];
  const currentLiabilities = [];
  const longTermLiabilities = [];
  const equityLines = [];
  let hasClosingStockInTrial = false;
  let trialClosingStockSum = 0;
  for (const row of trials) {
    const code = String(row.code ?? "");
    const name = String(row.name ?? row.ledgerName ?? "Account");
    const type = String(row.type ?? "").toLowerCase();
    const group = String(row.group ?? "").toLowerCase();
    const debit = roundMoney(Number(row.debit ?? row.totalDebit ?? 0) || 0);
    const credit = roundMoney(Number(row.credit ?? row.totalCredit ?? 0) || 0);
    const netDebit = roundMoney(debit - credit);
    if (type === "income" || type === "revenue") {
      const netCredit = roundMoney(credit - debit);
      if (netCredit > 0 && !name.toLowerCase().includes("sales") && !name.toLowerCase().includes("patient revenue")) {
        otherIncomeTotal = roundMoney(otherIncomeTotal + netCredit);
      }
      continue;
    }
    const isClosingStockRow = group.includes("closing") || name.toLowerCase().includes("closing stock") || name.toLowerCase().includes("closing inventory");
    if (isClosingStockRow) {
      hasClosingStockInTrial = true;
      trialClosingStockSum = roundMoney(trialClosingStockSum + Math.max(0, netDebit));
      continue;
    }
    if (type === "asset") {
      if (group.includes("fixed") || name.toLowerCase().includes("equipment") || name.toLowerCase().includes("vehicle") || name.toLowerCase().includes("building") || name.toLowerCase().includes("furniture")) {
        if (netDebit !== 0) fixedAssets.push({ code, name, amount: netDebit });
      } else if (netDebit !== 0) {
        currentAssets.push({ code, name, amount: netDebit });
      }
    } else if (type === "liability") {
      const netCredit = roundMoney(-netDebit);
      if (group.includes("long") || name.toLowerCase().includes("loan")) {
        if (netCredit !== 0) longTermLiabilities.push({ code, name, amount: netCredit });
      } else if (netCredit !== 0) {
        currentLiabilities.push({ code, name, amount: netCredit });
      }
    } else if (type === "equity") {
      const netCredit = roundMoney(-netDebit);
      if (netCredit !== 0) {
        equityLines.push({ code, name, amount: netCredit });
      }
    }
  }
  const netProfit = roundMoney(
    grossProfit + otherIncomeTotal - operatingExpensesTotal - nonOperatingExpensesTotal
  );
  const effectiveClosingStock = hasClosingStockInTrial ? roundMoney(trialClosingStockSum > 0 ? trialClosingStockSum : closingStock) : closingStock;
  if (hasClosingStockInTrial && closingStockOverride !== void 0 && roundMoney(trialClosingStockSum) !== closingStock) {
    auditFlags.push(
      `Closing stock override (${closingStock}) applied without duplicating trial balance inventory (${trialClosingStockSum}).`
    );
  }
  currentAssets.push({
    code: "AST-STK",
    name: "Closing Stock (Lower of Cost or NRV)",
    amount: effectiveClosingStock,
    isClosingStock: true
  });
  const openingCapital = roundMoney(equityLines.reduce((s, l) => s + l.amount, 0));
  const closingEquity = roundMoney(openingCapital + netProfit - drawingsAtCost);
  const totalCurrentAssets = roundMoney(currentAssets.reduce((s, a) => s + a.amount, 0));
  const totalFixedAssets = roundMoney(fixedAssets.reduce((s, a) => s + a.amount, 0));
  const totalAssets = roundMoney(totalCurrentAssets + totalFixedAssets);
  const totalCurrentLiabilities = roundMoney(
    currentLiabilities.reduce((s, l) => s + l.amount, 0)
  );
  const totalLongTermLiabilities = roundMoney(
    longTermLiabilities.reduce((s, l) => s + l.amount, 0)
  );
  const totalLiabilities = roundMoney(totalCurrentLiabilities + totalLongTermLiabilities);
  const totalLiabilitiesAndEquity = roundMoney(totalLiabilities + closingEquity);
  const discrepancy = roundMoney(totalAssets - totalLiabilitiesAndEquity);
  return {
    period: { fromDate, toDate },
    profitAndLoss: {
      grossSales,
      salesReturns: salesReturns2,
      salesDiscounts,
      netSales,
      openingStock,
      grossPurchases,
      purchaseReturns: purchaseReturns2,
      purchaseDiscounts,
      drawingsAtCost,
      freeSamplesAtCost,
      netPurchases,
      directExpenses,
      directExpenseLines: Array.from(directExpenseMap.entries()).map(([name, amount]) => ({
        name,
        amount
      })),
      closingStock,
      cogs,
      grossProfit,
      otherIncome: otherIncomeTotal,
      operatingExpenses: operatingExpensesTotal,
      operatingExpenseLines: Array.from(operatingExpenseMap.entries()).map(([name, amount]) => ({
        name,
        amount
      })),
      nonOperatingExpenses: nonOperatingExpensesTotal,
      netProfit
    },
    balanceSheet: {
      asOfDate: toDate,
      currentAssets,
      fixedAssets,
      totalCurrentAssets,
      totalFixedAssets,
      totalAssets,
      currentLiabilities,
      longTermLiabilities,
      totalCurrentLiabilities,
      totalLongTermLiabilities,
      totalLiabilities,
      equityLines,
      openingCapital,
      netProfitForPeriod: netProfit,
      lessDrawings: drawingsAtCost,
      closingEquity,
      totalLiabilitiesAndEquity,
      discrepancy,
      isBalanced: Math.abs(discrepancy) <= 0.01
    },
    auditFlags,
    filteredCounts: {
      purchasesInRange: purchases.filter((r) => inPeriod(r.purchasedAt ?? r.date ?? r.createdAt)).length,
      salesInRange: sales.filter((r) => inPeriod(r.soldAt ?? r.date ?? r.createdAt)).length,
      expensesInRange: expensesList.filter((r) => inPeriod(r.spentAt ?? r.date ?? r.createdAt)).length,
      asOfRangeValid: upToToDate(toDate)
    }
  };
}
async function runFullBooksSync(clinicOwnerId) {
  const ledgerHelpers = ledger_exports;
  const dbHelpers = db_exports;
  const syncBooksFn = typeof ledgerHelpers.syncBooks === "function" ? ledgerHelpers.syncBooks : typeof dbHelpers.syncBooks === "function" ? dbHelpers.syncBooks : null;
  if (syncBooksFn) {
    const res = await syncBooksFn(clinicOwnerId);
    return {
      ok: true,
      synced: true,
      syncedAt: (/* @__PURE__ */ new Date()).toISOString(),
      result: res
    };
  }
  return {
    ok: true,
    synced: false,
    syncedAt: (/* @__PURE__ */ new Date()).toISOString(),
    message: "No standalone syncBooks helper found; active vouchers are posted on write."
  };
}
async function syncAccountingAfterStockChange(clinicOwnerId, payload) {
  const ledgerHelpers = ledger_exports;
  const dbHelpers = db_exports;
  const syncFn = typeof ledgerHelpers.syncStockAndPurchaseAccounting === "function" ? ledgerHelpers.syncStockAndPurchaseAccounting : typeof ledgerHelpers.syncJournalForSource === "function" ? ledgerHelpers.syncJournalForSource : typeof dbHelpers.syncStockAndPurchaseAccounting === "function" ? dbHelpers.syncStockAndPurchaseAccounting : typeof dbHelpers.syncJournalForSource === "function" ? dbHelpers.syncJournalForSource : null;
  if (typeof syncFn === "function") {
    await syncFn(clinicOwnerId, payload);
  }
}
async function persistItemStockUpdate(clinicOwnerId, input) {
  const dbHelpers = db_exports;
  const patch = {
    stockQty: input.currentStock,
    currentStock: input.currentStock
  };
  if (typeof input.openingStock === "number" && Number.isFinite(input.openingStock)) {
    const openingInt = Math.max(0, Math.round(input.openingStock));
    patch.openingStock = openingInt;
    patch.opening_stock = openingInt;
  }
  if (typeof input.lowStockThreshold === "number" && Number.isFinite(input.lowStockThreshold)) {
    const thresholdInt = Math.max(0, Math.round(input.lowStockThreshold));
    patch.lowStockThreshold = thresholdInt;
    patch.low_stock_threshold = thresholdInt;
    patch.reorderLevel = thresholdInt;
  }
  if (typeof input.buyRate === "number" && Number.isFinite(input.buyRate)) {
    patch.purchasePrice = roundMoney(input.buyRate);
    patch.buyRate = roundMoney(input.buyRate);
  }
  if (input.notes !== void 0) {
    patch.notes = input.notes;
  }
  let updated;
  if (typeof dbHelpers.updateTradeItemStock === "function") {
    updated = await dbHelpers.updateTradeItemStock(clinicOwnerId, input.itemId, patch);
  } else if (typeof dbHelpers.updateStock === "function") {
    updated = await dbHelpers.updateStock(clinicOwnerId, { itemId: input.itemId, ...patch });
  } else if (typeof updateTradeItem === "function") {
    updated = await updateTradeItem(
      clinicOwnerId,
      input.itemId,
      patch
    );
  } else {
    throw new TRPCError3({
      code: "INTERNAL_SERVER_ERROR",
      message: "No item update helper found in server/db."
    });
  }
  if (updated) {
    await syncAccountingAfterStockChange(clinicOwnerId, {
      sourceType: input.sourceType ?? "stock_adjustment",
      sourceId: input.sourceId ?? input.itemId,
      date: input.date,
      amount: typeof input.buyRate === "number" ? roundMoney(input.currentStock * input.buyRate) : void 0,
      paymentMethod: input.paymentMethod,
      liabilityLedgerId: input.liabilityLedgerId,
      notes: input.notes ?? null
    });
  }
  return updated;
}
async function applyPurchaseCreateWired(clinicOwnerId, input) {
  const dbHelpers = db_exports;
  const created = typeof dbHelpers.createPurchaseBillWithStock === "function" ? await dbHelpers.createPurchaseBillWithStock(clinicOwnerId, input) : await createPurchaseBill(clinicOwnerId, input);
  const createdObj = created && typeof created === "object" ? created : {};
  const billId = typeof createdObj.id === "string" ? createdObj.id : typeof createdObj.purchaseId === "string" ? createdObj.purchaseId : void 0;
  const subtotal = roundMoney(
    input.items.reduce((sum, line) => sum + line.quantity * roundMoney(line.unitCost), 0)
  );
  const netTotal = roundMoney(subtotal - input.discount);
  await syncAccountingAfterStockChange(clinicOwnerId, {
    sourceType: "purchase",
    sourceId: billId,
    date: input.purchasedAt,
    amount: netTotal,
    paymentMethod: input.paymentMethod,
    liabilityLedgerId: input.liabilityLedgerId ?? null,
    notes: input.notes ?? null
  });
  return created;
}
async function applyPurchaseUpdateWired(clinicOwnerId, input) {
  const dbHelpers = db_exports;
  const updateFn = typeof dbHelpers.updatePurchaseBillWithStock === "function" ? dbHelpers.updatePurchaseBillWithStock : typeof dbHelpers.updatePurchaseBill === "function" ? dbHelpers.updatePurchaseBill : null;
  if (!updateFn) {
    throw new TRPCError3({
      code: "BAD_REQUEST",
      message: "Purchase bill update is not yet implemented in server/db.ts. Add updatePurchaseBillWithStock(ownerId, input) to roll back old stock/ledger effects and apply updated purchase items."
    });
  }
  const updated = await updateFn(clinicOwnerId, input);
  if (!updated) {
    throw new TRPCError3({ code: "NOT_FOUND", message: "Purchase bill not found." });
  }
  const updatedObj = typeof updated === "object" && updated !== null ? updated : {};
  const computedTotal = typeof updatedObj.total === "number" || typeof updatedObj.total === "string" ? roundMoney(Number(updatedObj.total) || 0) : input.items ? roundMoney(
    input.items.reduce((sum, l) => sum + l.quantity * roundMoney(l.unitCost), 0) - roundMoney(input.discount ?? 0)
  ) : void 0;
  await syncAccountingAfterStockChange(clinicOwnerId, {
    sourceType: "purchase",
    sourceId: input.purchaseId,
    date: input.purchasedAt,
    amount: computedTotal,
    paymentMethod: input.paymentMethod,
    liabilityLedgerId: input.liabilityLedgerId ?? null,
    notes: input.notes ?? null
  });
  return updated;
}
async function applyPurchaseDeleteWired(clinicOwnerId, purchaseId) {
  const dbHelpers = db_exports;
  const deleteFn = typeof dbHelpers.deletePurchaseBillWithStock === "function" ? dbHelpers.deletePurchaseBillWithStock : typeof dbHelpers.deletePurchaseBill === "function" ? dbHelpers.deletePurchaseBill : null;
  if (!deleteFn) {
    throw new TRPCError3({
      code: "BAD_REQUEST",
      message: "Purchase bill deletion is not yet implemented in server/db.ts. Add deletePurchaseBillWithStock(ownerId, purchaseId) to reverse stock quantities and linked purchase journal entries."
    });
  }
  const deleted = await deleteFn(clinicOwnerId, purchaseId);
  if (!deleted) {
    throw new TRPCError3({ code: "NOT_FOUND", message: "Purchase bill not found." });
  }
  await syncAccountingAfterStockChange(clinicOwnerId, {
    sourceType: "purchase",
    sourceId: purchaseId,
    amount: 0
  });
  return deleted;
}
async function applyProvisionUpdateWired(clinicOwnerId, input) {
  const dbHelpers = db_exports;
  const updateFn = typeof dbHelpers.updateProvisionBillWithStock === "function" ? dbHelpers.updateProvisionBillWithStock : typeof dbHelpers.updateProvisionBill === "function" ? dbHelpers.updateProvisionBill : null;
  if (!updateFn) {
    throw new TRPCError3({
      code: "BAD_REQUEST",
      message: "Provision bill update is not yet implemented in server/db.ts. Add updateProvisionBillWithStock(ownerId, input) to adjust stock and provision amounts."
    });
  }
  const updated = await updateFn(clinicOwnerId, input);
  if (!updated) {
    throw new TRPCError3({ code: "NOT_FOUND", message: "Provision bill not found." });
  }
  const updatedObj = typeof updated === "object" && updated !== null ? updated : {};
  const computedTotal = typeof updatedObj.total === "number" || typeof updatedObj.total === "string" ? roundMoney(Number(updatedObj.total) || 0) : input.items ? roundMoney(
    input.items.reduce((sum, l) => sum + l.quantity * roundMoney(l.unitPrice), 0) - roundMoney(input.discount ?? 0)
  ) : void 0;
  await syncAccountingAfterStockChange(clinicOwnerId, {
    sourceType: "provision",
    sourceId: input.provisionBillId,
    date: input.provisionedAt,
    amount: computedTotal,
    paymentMethod: input.paymentMethod,
    notes: input.notes ?? null
  });
  return updated;
}
async function applyProvisionDeleteWired(clinicOwnerId, provisionBillId) {
  const dbHelpers = db_exports;
  const deleteFn = typeof dbHelpers.deleteProvisionBillWithStock === "function" ? dbHelpers.deleteProvisionBillWithStock : typeof dbHelpers.deleteProvisionBill === "function" ? dbHelpers.deleteProvisionBill : null;
  if (!deleteFn) {
    throw new TRPCError3({
      code: "BAD_REQUEST",
      message: "Provision bill deletion is not yet implemented in server/db.ts. Add deleteProvisionBillWithStock(ownerId, provisionBillId) to restore stock quantities and remove linked provision entries."
    });
  }
  const deleted = await deleteFn(clinicOwnerId, provisionBillId);
  if (!deleted) {
    throw new TRPCError3({ code: "NOT_FOUND", message: "Provision bill not found." });
  }
  await syncAccountingAfterStockChange(clinicOwnerId, {
    sourceType: "provision",
    sourceId: provisionBillId,
    amount: 0
  });
  return deleted;
}
async function completeOpdStageIfNotInIpd(clinicOwnerId, patientId) {
  const dbHelpers = db_exports;
  const markFn = typeof dbHelpers.completeOpdVisitAndStage === "function" ? dbHelpers.completeOpdVisitAndStage : typeof dbHelpers.markOpdCompleted === "function" ? dbHelpers.markOpdCompleted : null;
  if (markFn) {
    await markFn(clinicOwnerId, patientId);
    return;
  }
  if (typeof getPatientDetail === "function" && typeof updatePatient === "function") {
    const detail = await getPatientDetail(clinicOwnerId, patientId);
    const patientRow = detail?.patient ?? detail;
    const currentStage = String(patientRow?.stage ?? "").toLowerCase();
    const hasActiveAdmission = Boolean(
      detail?.admission ?? detail?.activeAdmission ?? detail?.currentAdmission
    );
    if (currentStage === "opd" && !hasActiveAdmission) {
      await updatePatient(clinicOwnerId, patientId, {
        stage: "discharged"
      });
    }
  }
}
function getErrorMessage(err, fallback) {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  if (typeof err === "object" && err !== null) {
    const e = err;
    const text2 = String((e.stderr || e.stdout || e.message || e.cause?.message) ?? "").trim();
    if (text2) return text2;
  }
  return fallback;
}
function isActiveOpdPackageError(err) {
  const msg = getErrorMessage(err, "");
  return /cannot admit patient to ipd while opd package/i.test(msg);
}
function isPgLockOrSerializationError(err) {
  if (typeof err !== "object" || err === null) return false;
  const e = err;
  const code = String(e.code ?? e.cause?.code ?? "");
  if (code === "40001" || code === "40P01" || code === "55P03") {
    return true;
  }
  const msg = String(e.message ?? "").toLowerCase();
  return msg.includes("deadlock detected") || msg.includes("could not serialize access") || msg.includes("lock timeout") || msg.includes("canceling statement due to lock timeout");
}
function mapMutationError(err, fallback) {
  if (err instanceof TRPCError3) return err;
  const message = getErrorMessage(err, fallback);
  if (isActiveOpdPackageError(err)) {
    return new TRPCError3({
      code: "BAD_REQUEST",
      message,
      cause: { code: "ACTIVE_OPD_PACKAGE", reason: "active_opd_package" }
    });
  }
  if (isPgLockOrSerializationError(err)) {
    return new TRPCError3({
      code: "CONFLICT",
      message: "Concurrent update conflict detected. Please retry your request."
    });
  }
  if (/not found/i.test(message)) {
    return new TRPCError3({ code: "NOT_FOUND", message });
  }
  return new TRPCError3({
    code: "BAD_REQUEST",
    message
  });
}
var DEFAULT_LOCAL_DB_URL = "postgresql://postgres:postgres@localhost:5432/physio_clinic_local";
var SYNC_SKIP_TABLES = /* @__PURE__ */ new Set([
  "__drizzle_migrations",
  "password_reset_codes"
]);
var SYNC_STATE_FILE = path2.resolve(process.cwd(), ".local-live-sync-state.json");
function writeLastPushTimestamp(isoTimestamp) {
  try {
    fs2.writeFileSync(
      SYNC_STATE_FILE,
      JSON.stringify({ lastPushedAt: isoTimestamp }, null, 2),
      "utf8"
    );
  } catch {
  }
}
function quoteIdent(name) {
  return `"${name.replaceAll('"', '""')}"`;
}
function serializeDbValue(val) {
  if (val === void 0 || val === null) {
    return null;
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString();
  }
  if (Buffer.isBuffer(val)) {
    return val;
  }
  if (Array.isArray(val) || typeof val === "object") {
    return JSON.stringify(val);
  }
  return val;
}
function resolveLiveDatabaseUrl() {
  const url = process.env.LIVE_DATABASE_URL?.trim() || process.env.SUPABASE_DATABASE_URL?.trim() || process.env.REMOTE_DATABASE_URL?.trim() || "";
  if (!url) {
    throw new TRPCError3({
      code: "BAD_REQUEST",
      message: "LIVE_DATABASE_URL is not configured in .env. Add your live PostgreSQL/Supabase connection string to LIVE_DATABASE_URL and restart the server."
    });
  }
  return url;
}
function createSyncPools() {
  const liveUrl = resolveLiveDatabaseUrl();
  const localUrl = process.env.LOCAL_DATABASE_URL?.trim() || DEFAULT_LOCAL_DB_URL;
  const requiresSsl = /supabase\.co|pooler\.supabase\.com|sslmode=require/i.test(liveUrl);
  const livePool = new Pool({
    connectionString: liveUrl,
    ssl: requiresSsl ? { rejectUnauthorized: false } : void 0,
    max: 2
  });
  const localPool = new Pool({
    connectionString: localUrl,
    max: 2
  });
  return { livePool, localPool };
}
async function syncSerialSequencesForTable(client, tableName) {
  const seqRes = await client.query(
    `
    SELECT
      a.attname AS column_name,
      pg_get_serial_sequence(format('%I.%I', 'public', $1::text), a.attname) AS seq_name
    FROM pg_attribute a
    WHERE a.attrelid = format('%I.%I', 'public', $1::text)::regclass
      AND a.attnum > 0
      AND NOT a.attisdropped
    `,
    [tableName]
  );
  for (const row of seqRes.rows) {
    if (!row.seq_name) continue;
    await client.query(
      `
      SELECT setval(
        $1::regclass,
        COALESCE((SELECT MAX(${quoteIdent(row.column_name)}) FROM ${quoteIdent(tableName)}), 1),
        EXISTS(SELECT 1 FROM ${quoteIdent(tableName)})
      )
      `,
      [row.seq_name]
    );
  }
}
async function copyAllTablesBetweenClients(sourceClient, targetClient) {
  const tablesRes = await sourceClient.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
  );
  const tables = tablesRes.rows.map((r) => r.tablename).filter((name) => !SYNC_SKIP_TABLES.has(name));
  await targetClient.query("BEGIN");
  await targetClient.query("SET session_replication_role = 'replica';");
  try {
    if (tables.length > 0) {
      const quotedList = tables.map(quoteIdent).join(", ");
      await targetClient.query(`TRUNCATE TABLE ${quotedList} RESTART IDENTITY CASCADE;`);
    }
    let totalRows = 0;
    for (const tablename of tables) {
      const { rows } = await sourceClient.query(
        `SELECT * FROM ${quoteIdent(tablename)}`
      );
      if (rows.length === 0) continue;
      const colNames = Object.keys(rows[0]);
      const cols = colNames.map(quoteIdent).join(", ");
      const placeholders = colNames.map((_, idx) => `$${idx + 1}`).join(", ");
      const insertSql = `INSERT INTO ${quoteIdent(tablename)} (${cols}) VALUES (${placeholders})`;
      for (const row of rows) {
        const vals = colNames.map((col) => serializeDbValue(row[col]));
        await targetClient.query(insertSql, vals);
      }
      await syncSerialSequencesForTable(targetClient, tablename);
      totalRows += rows.length;
    }
    await targetClient.query("SET session_replication_role = 'origin';");
    await targetClient.query("COMMIT");
    return {
      tablesSynced: tables.length,
      totalRows
    };
  } catch (err) {
    try {
      await targetClient.query("SET session_replication_role = 'origin';");
      await targetClient.query("ROLLBACK");
    } catch {
    }
    throw err;
  }
}
async function syncDatabaseFromLive() {
  const { livePool, localPool } = createSyncPools();
  const liveClient = await livePool.connect();
  const localClient = await localPool.connect();
  try {
    await ensureOpdSessionSchema(localClient);
    const { tablesSynced, totalRows } = await copyAllTablesBetweenClients(
      liveClient,
      localClient
    );
    return {
      ok: true,
      synced: true,
      direction: "live_to_local",
      tablesSynced,
      totalRows,
      syncedAt: (/* @__PURE__ */ new Date()).toISOString(),
      message: `Synced ${totalRows} rows across ${tablesSynced} tables from Live Supabase to local database.`
    };
  } finally {
    liveClient.release();
    localClient.release();
    await livePool.end().catch(() => {
    });
    await localPool.end().catch(() => {
    });
  }
}
async function ensureOpdSessionSchema(client) {
  const { rows } = await client.query(
    `SELECT to_regclass('public.opd_visits') IS NOT NULL AS exists`
  );
  if (!rows[0]?.exists) return;
  await client.query(`
    ALTER TABLE "opd_visits"
      ADD COLUMN IF NOT EXISTS "package_id" uuid,
      ADD COLUMN IF NOT EXISTS "session_number" integer
  `);
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'opd_visits_package_id_opd_packages_id_fk'
          AND conrelid = 'public.opd_visits'::regclass
      ) THEN
        ALTER TABLE "opd_visits"
          ADD CONSTRAINT "opd_visits_package_id_opd_packages_id_fk"
          FOREIGN KEY ("package_id") REFERENCES "public"."opd_packages"("id")
          ON DELETE SET NULL;
      END IF;
    END
    $$;
  `);
}
async function pushDatabaseToLive(_options) {
  const { livePool, localPool } = createSyncPools();
  const liveClient = await livePool.connect();
  const localClient = await localPool.connect();
  const pushStartedAt = (/* @__PURE__ */ new Date()).toISOString();
  try {
    const { tablesSynced, totalRows } = await copyAllTablesBetweenClients(
      localClient,
      liveClient
    );
    writeLastPushTimestamp(pushStartedAt);
    return {
      ok: true,
      synced: true,
      pushed: true,
      incremental: false,
      since: null,
      direction: "local_to_live",
      tablesSynced,
      totalRows,
      syncedAt: pushStartedAt,
      message: `Pushed ${totalRows} rows across ${tablesSynced} tables from local database to Live Supabase.`
    };
  } finally {
    liveClient.release();
    localClient.release();
    await livePool.end().catch(() => {
    });
    await localPool.end().catch(() => {
    });
  }
}
async function pushCodeToGitHub(commitMessage) {
  const cwd = process.cwd();
  try {
    await execFileAsync("git", ["rev-parse", "--is-inside-work-tree"], { cwd });
    await execFileAsync("git", ["remote", "get-url", "origin"], { cwd });
  } catch {
    throw new TRPCError3({
      code: "BAD_REQUEST",
      message: "Git repository or 'origin' remote is not available in this runtime environment."
    });
  }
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
    message: hasChanges ? `Committed and pushed code to ${branch}. Vercel deployment triggered.` : `Working tree clean; pushed ${branch} to GitHub.`,
    output: (pushOut || pushErr).trim()
  };
}
var roleEnum = z.enum(["owner", "admin", "staff", "viewer"]);
var tradePaymentEnum = z.enum(["cash", "bank", "credit"]);
var idempotencyKeySchema = z.string().trim().min(1).max(128).optional();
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
    const [existing] = await db.select({ id: users.id }).from(users).where(eq8(users.username, candidate)).limit(1);
    if (!existing) {
      return candidate;
    }
  }
  return `${baseUsername.slice(0, 20)}_${crypto4.randomBytes(2).toString("hex")}`;
}
async function assertNotLastOwner(userId, nextRole) {
  if (nextRole === void 0 || nextRole === "owner") return;
  const [target] = await db.select({ id: users.id, role: users.role }).from(users).where(eq8(users.id, userId)).limit(1);
  if (!target) {
    throw new TRPCError3({ code: "NOT_FOUND", message: "User not found." });
  }
  if (target.role === "owner") {
    const owners = await db.select({ id: users.id }).from(users).where(eq8(users.role, "owner"));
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
      const errorMessage = e instanceof Error ? e.message : String(e ?? "");
      if (/email.*already (registered|taken|exists)|already (registered|taken).*email/i.test(errorMessage)) {
        throw new TRPCError3({ code: "CONFLICT", message: errorMessage });
      }
      if (e instanceof RegistrationClosedError) {
        throw new TRPCError3({ code: "FORBIDDEN", message: e.message });
      }
      if (e instanceof UsernameTakenError) {
        throw new TRPCError3({ code: "CONFLICT", message: e.message });
      }
      if (e instanceof EmailTakenError) {
        throw new TRPCError3({ code: "CONFLICT", message: e.message });
      }
      if (e instanceof AuthError) {
        const isEmailConflict = /email|registered|already (taken|exists)/i.test(e.message);
        throw new TRPCError3({
          code: isEmailConflict ? "CONFLICT" : "BAD_REQUEST",
          message: e.message
        });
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
      const identifier = ((input.email || input.username) ?? "").trim();
      return await authProvider().login(ctx.c, identifier, input.password);
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      if (e instanceof AuthError) {
        throw new TRPCError3({ code: "UNAUTHORIZED", message: e.message });
      }
      throw e;
    }
  }),
  requestPasswordReset: publicProcedure.input(z.object({ email: z.string().trim().email().max(254) })).mutation(async ({ input }) => {
    await requestOwnerPasswordReset(input.email);
    return { message: genericRequestMessage };
  }),
  resetPassword: publicProcedure.input(
    z.object({
      email: z.string().trim().email().max(254),
      code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code."),
      newPassword: z.string().min(6, "Use at least 6 characters")
    })
  ).mutation(async ({ input }) => {
    const reset = await resetOwnerPassword(input.email, input.code, input.newPassword);
    if (!reset) {
      throw new TRPCError3({ code: "BAD_REQUEST", message: invalidCodeMessage });
    }
    return { ok: true };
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
    const [updated] = await db.update(users).set({ role: input.role }).where(eq8(users.id, input.userId)).returning({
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
      patch.passwordHash = await bcryptHash3(input.newPassword, 10);
    }
    try {
      const [updated] = await db.update(users).set(patch).where(eq8(users.id, input.userId)).returning({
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
    await assertNotLastOwner(input.userId, "staff");
    try {
      await db.delete(users).where(eq8(users.id, input.userId));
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
    const [row] = await db.select().from(users).where(eq8(users.id, ctx.user.id)).limit(1);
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
    const passwordHash = await bcryptHash3(input.newPassword, 10);
    await db.update(users).set({ passwordHash }).where(eq8(users.id, ctx.user.id));
    return { ok: true };
  })
});
var stageEnum = z.enum(["registered", "opd", "ipd", "discharged"]);
var money = z.number().min(0).max(1e8);
var positiveMoney = z.number().gt(0, "Amount must be greater than zero").max(1e8);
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
  ).mutation(async ({ ctx, input }) => {
    try {
      const normalizedPhone = normalizePhoneDigits(input.phone);
      if (normalizedPhone.length >= 6 && typeof listPatients === "function") {
        const existingList = await listPatients(ctx.clinicOwnerId);
        const rows = extractPatientRows(existingList);
        const duplicate = rows.find(
          (row) => normalizePhoneDigits(
            typeof row?.phone === "string" ? row.phone : null
          ) === normalizedPhone
        );
        if (duplicate) {
          const dupName = String(
            duplicate.fullName ?? duplicate.name ?? "an existing patient"
          );
          throw new TRPCError3({
            code: "CONFLICT",
            message: `Contact number is already registered to ${dupName}.`,
            cause: { code: "DUPLICATE_PHONE", reason: "duplicate_phone" }
          });
        }
      }
      return await createPatient(ctx.clinicOwnerId, input);
    } catch (e) {
      throw mapMutationError(e, "Could not register patient.");
    }
  }),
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
    try {
      const { id, ...rest } = input;
      const row = await updatePatient(ctx.clinicOwnerId, id, rest);
      if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
      return row;
    } catch (e) {
      throw mapMutationError(e, "Could not update patient.");
    }
  }),
  delete: accountingEditorProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await deletePatient(ctx.clinicOwnerId, input.id);
      if (!deleted) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
      }
      return { ok: true, id: deleted.id };
    } catch (e) {
      throw mapMutationError(e, "Could not delete patient.");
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
      completeSession: z.boolean().optional(),
      entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date").optional(),
      serviceIds: z.array(z.uuid()).optional(),
      serviceTimes: z.record(z.string(), z.number().int().min(1).max(200)).optional(),
      serviceRates: z.record(z.string(), money).optional(),
      items: z.array(
        z.object({
          serviceId: z.uuid(),
          name: z.string().optional(),
          rate: money,
          quantity: z.number().int().min(1).max(200),
          lineTotal: money.optional()
        })
      ).optional(),
      keepInIpd: z.boolean().optional(),
      issueBillImmediately: z.boolean().default(false),
      otherCharges: money.optional(),
      discount: money.optional(),
      billNotes: z.string().trim().max(2e3).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `opd.send:${ctx.clinicOwnerId}:${input.patientId}`,
      input.idempotencyKey,
      async () => {
        const hasCustomServiceItems = !input.packageId && ((input.items?.length ?? 0) > 0 || input.serviceRates && Object.keys(input.serviceRates).length > 0);
        const derivedServiceTimes = {
          ...input.serviceTimes ?? {}
        };
        const derivedServiceRates = {
          ...input.serviceRates ?? {}
        };
        if (input.items) {
          for (const item of input.items) {
            derivedServiceRates[item.serviceId] = item.rate;
            derivedServiceTimes[item.serviceId] = item.quantity;
          }
        }
        const normalizedInput = {
          ...input,
          serviceTimes: Object.keys(derivedServiceTimes).length > 0 ? derivedServiceTimes : input.serviceTimes,
          serviceIds: hasCustomServiceItems ? input.items && input.items.length > 0 ? input.items.map((item) => item.serviceId) : input.serviceIds : input.serviceIds,
          serviceRates: Object.keys(derivedServiceRates).length > 0 ? derivedServiceRates : input.serviceRates,
          fee: !input.packageId && ((input.serviceIds?.length ?? 0) > 0 || (input.items?.length ?? 0) > 0) ? 0 : input.fee
        };
        let visit;
        try {
          visit = await sendToOpd(
            ctx.clinicOwnerId,
            normalizedInput.patientId,
            normalizedInput
          );
        } catch (e) {
          throw mapMutationError(e, "Could not start OPD visit.");
        }
        if (!visit) {
          throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
        }
        const visitId = typeof visit === "object" && visit !== null && "id" in visit && typeof visit.id === "string" ? visit.id : null;
        let bill = null;
        if (normalizedInput.issueBillImmediately) {
          try {
            bill = await createOpdBill(ctx.clinicOwnerId, {
              patientId: normalizedInput.patientId,
              opdVisitId: visitId,
              opdFee: normalizedInput.fee,
              otherCharges: normalizedInput.otherCharges,
              discount: normalizedInput.discount,
              notes: normalizedInput.billNotes ?? normalizedInput.treatmentNotes ?? null
            });
            await completeOpdStageIfNotInIpd(ctx.clinicOwnerId, normalizedInput.patientId);
          } catch (e) {
            throw mapMutationError(e, "Could not issue OPD bill immediately.");
          }
        }
        return { visit, bill };
      }
    );
  }),
  listServices: protectedProcedure.query(({ ctx }) => listOpdServices(ctx.clinicOwnerId)),
  createService: accountingEditorProcedure.input(
    z.object({
      name: z.string().trim().min(2, "Enter a service name").max(120),
      description: z.string().trim().max(500).nullable().optional(),
      rate: money
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      return await createOpdService(ctx.clinicOwnerId, input);
    } catch (e) {
      throw mapMutationError(e, "Could not create service.");
    }
  }),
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
      throw mapMutationError(e, "Could not update service.");
    }
  }),
  deleteService: ownerProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await deleteOpdService(ctx.clinicOwnerId, input.id);
      if (!deleted) throw new TRPCError3({ code: "NOT_FOUND", message: "Service not found." });
      return { ok: true, id: input.id };
    } catch (e) {
      throw mapMutationError(e, "Could not delete service.");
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
  ).mutation(async ({ ctx, input }) => {
    try {
      return await createOpdPackage(ctx.clinicOwnerId, input);
    } catch (e) {
      throw mapMutationError(e, "Could not create package.");
    }
  }),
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
      throw mapMutationError(e, "Could not update package.");
    }
  }),
  deletePackage: ownerProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await deleteOpdPackage(ctx.clinicOwnerId, input.id);
      if (!deleted) throw new TRPCError3({ code: "NOT_FOUND", message: "Package not found." });
      return { ok: true, id: input.id };
    } catch (e) {
      throw mapMutationError(e, "Could not delete package.");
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
      customUnitPrice: money.optional(),
      rate: money.optional(),
      unitPrice: money.optional()
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      const resolvedCustomPrice = input.customUnitPrice ?? input.rate ?? input.unitPrice;
      const row = await addOpdPatientItem(ctx.clinicOwnerId, {
        ...input,
        customUnitPrice: resolvedCustomPrice
      });
      if (!row) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Patient or item not found." });
      }
      return row;
    } catch (e) {
      throw mapMutationError(e, "Could not add OPD item.");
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
    try {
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
      if (!ok) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "OPD charge item not found." });
      }
      return { ok: true, id: targetId };
    } catch (e) {
      throw mapMutationError(e, "Could not delete OPD charge item.");
    }
  }),
  removeItem: ownerProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const ok = await removeOpdPatientItem(ctx.clinicOwnerId, input.id);
      if (!ok) throw new TRPCError3({ code: "NOT_FOUND", message: "OPD charge item not found." });
      return { ok: true };
    } catch (e) {
      throw mapMutationError(e, "Could not remove OPD charge item.");
    }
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
      admittingNotes: z.string().trim().max(2e3).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `ipd.admit:${ctx.clinicOwnerId}:${input.patientId}`,
      input.idempotencyKey,
      async () => {
        try {
          const row = await admitToIpd(ctx.clinicOwnerId, input.patientId, input);
          if (!row) {
            throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
          }
          return row;
        } catch (e) {
          if (e instanceof TRPCError3) throw e;
          if (isActiveOpdPackageError(e)) {
            throw new TRPCError3({
              code: "BAD_REQUEST",
              message: getErrorMessage(
                e,
                "Cannot admit patient to IPD while an OPD package is still in progress."
              ),
              cause: { code: "ACTIVE_OPD_PACKAGE", reason: "active_opd_package" }
            });
          }
          if (e instanceof Error && /already has an active admission/.test(e.message)) {
            throw new TRPCError3({ code: "CONFLICT", message: e.message });
          }
          throw mapMutationError(e, "Could not admit patient to IPD.");
        }
      }
    );
  })
});
var billsRouter = router({
  list: protectedProcedure.query(({ ctx }) => listBills(ctx.clinicOwnerId)),
  get: protectedProcedure.input(z.object({ id: z.uuid() })).query(async ({ ctx, input }) => {
    const result = await getBill(ctx.clinicOwnerId, input.id);
    if (!result) throw new TRPCError3({ code: "NOT_FOUND", message: "Bill not found." });
    const resultObj = typeof result === "object" && result !== null ? result : {};
    const billRow = resultObj.bill && typeof resultObj.bill === "object" ? resultObj.bill : {};
    const patientObj = resultObj.patient && typeof resultObj.patient === "object" ? resultObj.patient : null;
    const patientId = (typeof billRow.patientId === "string" ? billRow.patientId : null) ?? (typeof patientObj?.id === "string" ? patientObj.id : null);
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
  delete: ownerProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await deleteClinicBill(ctx.clinicOwnerId, input.id);
      if (!deleted) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Clinic bill not found." });
      }
      return { ok: true, id: deleted.id, billNo: deleted.billNo };
    } catch (e) {
      throw mapMutationError(e, "Could not delete clinic bill.");
    }
  }),
  createOpdBill: activeMemberProcedure.input(
    z.object({
      patientId: z.uuid(),
      opdVisitId: z.uuid().nullable().optional(),
      opdFee: money.optional(),
      otherCharges: money.optional(),
      discount: money.optional(),
      notes: z.string().trim().max(2e3).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `bills.createOpdBill:${ctx.clinicOwnerId}:${input.patientId}`,
      input.idempotencyKey,
      async () => {
        try {
          const res = await createOpdBill(ctx.clinicOwnerId, input);
          if (!res) {
            throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
          }
          await completeOpdStageIfNotInIpd(ctx.clinicOwnerId, input.patientId);
          return res;
        } catch (e) {
          throw mapMutationError(e, "Could not generate OPD bill.");
        }
      }
    );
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
      notes: z.string().trim().max(2e3).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `bills.discharge:${ctx.clinicOwnerId}:${input.patientId}`,
      input.idempotencyKey,
      async () => {
        try {
          const res = await dischargeAndBill(ctx.clinicOwnerId, input.patientId, input);
          if ("error" in res) {
            throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
          }
          return res;
        } catch (e) {
          throw mapMutationError(e, "Could not discharge and bill patient.");
        }
      }
    );
  }),
  addReceipt: activeMemberProcedure.input(
    z.object({
      billId: z.uuid(),
      amount: positiveMoney,
      method: z.enum(["cash", "card", "upi", "bank", "other"]),
      reference: z.string().trim().max(120).nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
      receivedAt: z.string().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `bills.addReceipt:${ctx.clinicOwnerId}:${input.billId}`,
      input.idempotencyKey,
      async () => {
        try {
          const amt = roundMoney(input.amount);
          const row = await addReceipt(ctx.clinicOwnerId, { ...input, amount: amt });
          if (!row) {
            throw new TRPCError3({ code: "NOT_FOUND", message: "Bill not found." });
          }
          return row;
        } catch (e) {
          throw mapMutationError(e, "Could not record bill receipt.");
        }
      }
    );
  }),
  addAdvanceReceipt: activeMemberProcedure.input(
    z.object({
      patientId: z.uuid(),
      amount: positiveMoney,
      method: z.enum(["cash", "card", "upi", "bank", "other"]),
      reference: z.string().trim().max(120).nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
      receivedAt: z.string().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `bills.addAdvanceReceipt:${ctx.clinicOwnerId}:${input.patientId}`,
      input.idempotencyKey,
      async () => {
        try {
          const row = await addAdvanceReceipt(ctx.clinicOwnerId, {
            ...input,
            amount: roundMoney(input.amount)
          });
          if (!row) {
            throw new TRPCError3({ code: "NOT_FOUND", message: "Patient not found." });
          }
          return row;
        } catch (e) {
          throw mapMutationError(e, "Could not record advance receipt.");
        }
      }
    );
  }),
  removeReceipt: accountingEditorProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const row = await removeReceipt(ctx.clinicOwnerId, input.id);
      if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Receipt not found." });
      return { ok: true };
    } catch (e) {
      throw mapMutationError(e, "Could not remove receipt.");
    }
  })
});
var expensesRouter = router({
  list: protectedProcedure.input(z.object({ from: isoDate.optional(), to: isoDate.optional() }).optional()).query(({ ctx, input }) => listExpenses(ctx.clinicOwnerId, input?.from, input?.to)),
  create: activeMemberProcedure.input(
    z.object({
      spentAt: isoDate,
      category: z.string().trim().min(1).max(100),
      description: z.string().trim().max(300).nullable().optional(),
      amount: positiveMoney,
      paidFrom: z.enum(["cash", "bank", "credit"]).optional(),
      settlementType: z.enum(["payment", "credit"]).optional(),
      expenseLedgerId: z.uuid().nullable().optional(),
      liabilityLedgerId: z.uuid().nullable().optional(),
      payeeLedgerId: z.uuid().nullable().optional(),
      payeeName: z.string().trim().max(120).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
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
    return await runIdempotent(
      `expenses.create:${ctx.clinicOwnerId}`,
      input.idempotencyKey,
      async () => {
        try {
          return await createExpense(ctx.clinicOwnerId, {
            ...input,
            amount: roundMoney(input.amount)
          });
        } catch (e) {
          throw mapMutationError(e, "Could not save expense.");
        }
      }
    );
  }),
  remove: accountingEditorProcedure.input(z.object({ id: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const row = await removeExpense(ctx.clinicOwnerId, input.id);
      if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Expense not found." });
      return { ok: true };
    } catch (e) {
      throw mapMutationError(e, "Could not remove expense.");
    }
  }),
  removeAll: accountingEditorProcedure.input(
    z.object({
      allFiscalYears: z.boolean().optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
      idempotencyKey: idempotencyKeySchema
    }).optional()
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `expenses.removeAll:${ctx.clinicOwnerId}`,
      input?.idempotencyKey,
      async () => {
        try {
          return await removeAllExpenses(ctx.clinicOwnerId, {
            allFiscalYears: input?.allFiscalYears,
            from: input?.from,
            to: input?.to
          });
        } catch (e) {
          throw mapMutationError(e, "Could not remove expenses.");
        }
      }
    );
  }),
  summary: protectedProcedure.query(({ ctx }) => accountingSummary(ctx.clinicOwnerId))
});
var saleLineSchema = z.object({
  itemId: z.uuid(),
  quantity: z.number().int().min(1).max(1e5),
  unitPrice: money
});
var purchaseLineSchema = z.object({
  itemId: z.uuid(),
  quantity: z.number().int().min(1).max(1e5),
  unitCost: money
});
var consolidateBillInputSchema = z.object({
  provisionBillIds: z.array(z.uuid()).optional(),
  provisionIds: z.array(z.uuid()).optional(),
  customerName: z.string().trim().max(140).nullable().optional(),
  customerPhone: z.string().trim().max(30).nullable().optional(),
  soldAt: isoDate.optional(),
  paymentMethod: tradePaymentEnum.default("cash"),
  paidAmount: money.optional(),
  discount: money.optional(),
  notes: z.string().trim().max(1e3).nullable().optional(),
  idempotencyKey: idempotencyKeySchema
}).refine(
  (val) => Boolean((val.provisionBillIds?.length ?? 0) > 0 || (val.provisionIds?.length ?? 0) > 0),
  {
    message: "Select at least one provision bill",
    path: ["provisionBillIds"]
  }
);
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
      const created = await createTradeItem(ctx.clinicOwnerId, input);
      const createdObj = created && typeof created === "object" ? created : {};
      const itemId = typeof createdObj.id === "string" ? createdObj.id : void 0;
      const openingQty = Math.max(0, Number(input.openingStock ?? 0) || 0);
      const rate = roundMoney(input.purchasePrice ?? 0);
      if (openingQty > 0 && rate > 0) {
        await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
          sourceType: "stock_adjustment",
          sourceId: itemId,
          amount: roundMoney(openingQty * rate),
          notes: `Opening stock for ${input.name}`
        });
      }
      return created;
    } catch (e) {
      throw mapMutationError(e, "Could not create item.");
    }
  }),
  updateItem: accountingEditorProcedure.input(
    z.object({
      id: z.uuid(),
      name: z.string().trim().min(1).max(140).optional(),
      unit: z.string().trim().min(1).max(24).optional(),
      purchasePrice: money.optional(),
      salePrice: money.optional(),
      openingStock: z.number().min(0).max(1e6).optional(),
      stockQty: z.number().min(0).max(1e6).optional(),
      currentStock: z.number().min(0).max(1e6).optional(),
      lowStockThreshold: z.number().min(0).max(1e6).optional(),
      buyRate: money.optional(),
      notes: z.string().trim().max(500).nullable().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      const {
        id,
        currentStock,
        stockQty,
        openingStock,
        lowStockThreshold,
        buyRate,
        purchasePrice,
        ...rest
      } = input;
      const patch = { ...rest };
      const nextStock = currentStock ?? stockQty;
      const nextBuyRate = buyRate ?? purchasePrice;
      if (typeof openingStock === "number" && Number.isFinite(openingStock)) {
        const openingInt = Math.max(0, Math.round(openingStock));
        patch.openingStock = openingInt;
        patch.opening_stock = openingInt;
      }
      if (typeof nextStock === "number" && Number.isFinite(nextStock)) {
        const stockInt = Math.max(0, Math.round(nextStock));
        patch.stockQty = stockInt;
        patch.currentStock = stockInt;
      }
      if (typeof lowStockThreshold === "number" && Number.isFinite(lowStockThreshold)) {
        const thresholdInt = Math.max(0, Math.round(lowStockThreshold));
        patch.lowStockThreshold = thresholdInt;
        patch.low_stock_threshold = thresholdInt;
        patch.reorderLevel = thresholdInt;
      }
      if (typeof nextBuyRate === "number" && Number.isFinite(nextBuyRate)) {
        patch.purchasePrice = roundMoney(nextBuyRate);
        patch.buyRate = roundMoney(nextBuyRate);
      }
      const row = await updateTradeItem(
        ctx.clinicOwnerId,
        id,
        patch
      );
      if (!row) throw new TRPCError3({ code: "NOT_FOUND", message: "Item not found." });
      const effectiveQty = typeof nextStock === "number" && Number.isFinite(nextStock) ? Math.max(0, Math.round(nextStock)) : Number(row.stockQty ?? 0) || 0;
      const effectiveRate = typeof nextBuyRate === "number" && Number.isFinite(nextBuyRate) ? roundMoney(nextBuyRate) : roundMoney(Number(row.purchasePrice ?? 0) || 0);
      await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
        sourceType: "stock_adjustment",
        sourceId: id,
        amount: roundMoney(effectiveQty * effectiveRate),
        notes: input.notes ?? null
      });
      return row;
    } catch (e) {
      throw mapMutationError(e, "Could not update item.");
    }
  }),
  updateStock: ownerProcedure.input(
    z.object({
      itemId: z.uuid().optional(),
      id: z.uuid().optional(),
      currentStock: z.number().min(0).max(1e6).optional(),
      stockQty: z.number().min(0).max(1e6).optional(),
      stock: z.number().min(0).max(1e6).optional(),
      openingStock: z.number().min(0).max(1e6).optional(),
      lowStockThreshold: z.number().min(0).max(1e6).optional(),
      buyRate: money.optional(),
      costPrice: money.optional(),
      notes: z.string().trim().max(500).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    const targetItemId = input.itemId ?? input.id;
    if (!targetItemId) {
      throw new TRPCError3({ code: "BAD_REQUEST", message: "Item ID is required." });
    }
    const resolvedStock = input.currentStock ?? input.stockQty ?? input.stock;
    if (typeof resolvedStock !== "number" || !Number.isFinite(resolvedStock) || resolvedStock < 0) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "Enter a valid non-negative stock quantity."
      });
    }
    const resolvedBuyRate = input.buyRate ?? input.costPrice;
    return await runIdempotent(
      `salesPurchase.updateStock:${ctx.clinicOwnerId}:${targetItemId}`,
      input.idempotencyKey,
      async () => {
        try {
          const updated = await persistItemStockUpdate(ctx.clinicOwnerId, {
            itemId: targetItemId,
            currentStock: Math.round(resolvedStock),
            openingStock: input.openingStock,
            lowStockThreshold: input.lowStockThreshold,
            buyRate: resolvedBuyRate,
            notes: input.notes ?? null,
            sourceType: "stock_adjustment",
            sourceId: targetItemId
          });
          if (!updated) {
            throw new TRPCError3({ code: "NOT_FOUND", message: "Stock item not found." });
          }
          return updated;
        } catch (e) {
          throw mapMutationError(e, "Could not update item stock.");
        }
      }
    );
  }),
  recordStockAdjustment: accountingEditorProcedure.input(
    z.object({
      itemId: z.uuid(),
      adjustmentType: z.enum(["drawings", "sample", "closing_nrv"]),
      quantity: z.number().int().min(0).max(1e6),
      costRate: money.optional(),
      nrvRate: money.optional(),
      adjustedAt: isoDate.optional(),
      notes: z.string().trim().max(500).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `salesPurchase.recordStockAdjustment:${ctx.clinicOwnerId}:${input.itemId}`,
      input.idempotencyKey,
      async () => {
        try {
          const items = await listTradeItems(ctx.clinicOwnerId);
          const target = items.find((i) => i.id === input.itemId);
          if (!target) {
            throw new TRPCError3({ code: "NOT_FOUND", message: "Inventory item not found." });
          }
          const currentQty = Math.max(0, Number(target.stockQty ?? 0) || 0);
          const buyRate = roundMoney(
            input.costRate ?? (Number(target.purchasePrice ?? 0) || 0)
          );
          if (input.adjustmentType === "drawings" || input.adjustmentType === "sample") {
            if (input.quantity <= 0) {
              throw new TRPCError3({
                code: "BAD_REQUEST",
                message: "Quantity must be at least 1 for drawings or sample adjustments."
              });
            }
            if (input.quantity > currentQty) {
              throw new TRPCError3({
                code: "BAD_REQUEST",
                message: `Adjustment quantity (${input.quantity}) exceeds available stock (${currentQty}).`
              });
            }
            const nextQty = currentQty - input.quantity;
            const adjAmount = roundMoney(input.quantity * buyRate);
            await updateTradeItem(ctx.clinicOwnerId, input.itemId, {
              stockQty: nextQty,
              currentStock: nextQty
            });
            await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
              sourceType: "stock_adjustment",
              sourceId: input.itemId,
              date: input.adjustedAt,
              amount: adjAmount,
              notes: input.notes ?? `${input.adjustmentType === "drawings" ? "Drawings" : "Free Sample"} (${input.quantity} units @ ${buyRate})`
            });
            return {
              ok: true,
              adjustmentType: input.adjustmentType,
              itemId: input.itemId,
              quantity: input.quantity,
              costRate: buyRate,
              amount: adjAmount,
              newStockQty: nextQty
            };
          }
          const effectiveValuationRate = input.nrvRate !== void 0 ? roundMoney(Math.min(buyRate, input.nrvRate)) : buyRate;
          const valuedAmount = roundMoney(input.quantity * effectiveValuationRate);
          await updateTradeItem(ctx.clinicOwnerId, input.itemId, {
            stockQty: input.quantity,
            currentStock: input.quantity
          });
          await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
            sourceType: "stock_adjustment",
            sourceId: input.itemId,
            date: input.adjustedAt,
            amount: valuedAmount,
            notes: input.notes ?? `Closing Stock NRV Valuation (${input.quantity} units @ ${effectiveValuationRate})`
          });
          return {
            ok: true,
            adjustmentType: "closing_nrv",
            itemId: input.itemId,
            quantity: input.quantity,
            valuationRate: effectiveValuationRate,
            amount: valuedAmount
          };
        } catch (e) {
          throw mapMutationError(e, "Could not record stock adjustment.");
        }
      }
    );
  }),
  listPurchases: protectedProcedure.query(({ ctx }) => listPurchaseBills(ctx.clinicOwnerId)),
  listPurchaseReturns: protectedProcedure.query(
    ({ ctx }) => listPurchaseReturns(ctx.clinicOwnerId)
  ),
  createPurchaseReturn: activeMemberProcedure.input(
    z.object({
      purchaseId: z.uuid(),
      returnedAt: isoDate.optional(),
      items: z.array(
        z.object({
          purchaseItemId: z.uuid(),
          quantity: z.number().int().min(1).max(1e6)
        })
      ).min(1, "Select at least one item to return."),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(
    async ({ ctx, input }) => await runIdempotent(
      `salesPurchase.createPurchaseReturn:${ctx.clinicOwnerId}:${input.purchaseId}`,
      input.idempotencyKey,
      async () => {
        try {
          return await createPurchaseReturn(ctx.clinicOwnerId, input);
        } catch (e) {
          throw mapMutationError(e, "Could not record purchase return.");
        }
      }
    )
  ),
  deletePurchaseReturn: ownerProcedure.input(z.object({ returnId: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await deletePurchaseReturn(ctx.clinicOwnerId, input.returnId);
      if (!deleted) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Purchase return not found." });
      }
      return { ok: true, id: deleted.id, returnNo: deleted.returnNo };
    } catch (e) {
      throw mapMutationError(e, "Could not delete purchase return.");
    }
  }),
  createPurchase: activeMemberProcedure.input(
    z.object({
      supplierName: z.string().trim().min(2, "Enter supplier name").max(140),
      supplierPhone: z.string().trim().max(30).nullable().optional(),
      supplierInvoiceNo: z.string().trim().max(80).nullable().optional(),
      purchasedAt: isoDate.optional(),
      paymentMethod: tradePaymentEnum.default("cash"),
      liabilityLedgerId: z.uuid().nullable().optional(),
      discount: money.optional(),
      notes: z.string().trim().max(1e3).nullable().optional(),
      items: z.array(purchaseLineSchema).min(1, "Add at least one item"),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    const subtotal = roundMoney(
      input.items.reduce((sum, line) => sum + line.quantity * roundMoney(line.unitCost), 0)
    );
    const discount = roundMoney(input.discount ?? 0);
    if (discount > subtotal) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "Discount cannot exceed purchase subtotal."
      });
    }
    return await runIdempotent(
      `salesPurchase.createPurchase:${ctx.clinicOwnerId}`,
      input.idempotencyKey,
      async () => {
        try {
          return await applyPurchaseCreateWired(ctx.clinicOwnerId, {
            ...input,
            discount
          });
        } catch (e) {
          throw mapMutationError(e, "Could not record purchase bill.");
        }
      }
    );
  }),
  updatePurchase: accountingEditorProcedure.input(
    z.object({
      purchaseId: z.uuid(),
      supplierName: z.string().trim().min(2, "Enter supplier name").max(140).optional(),
      supplierPhone: z.string().trim().max(30).nullable().optional(),
      supplierInvoiceNo: z.string().trim().max(80).nullable().optional(),
      purchasedAt: isoDate.optional(),
      paymentMethod: tradePaymentEnum.optional(),
      liabilityLedgerId: z.uuid().nullable().optional(),
      discount: money.optional(),
      notes: z.string().trim().max(1e3).nullable().optional(),
      items: z.array(purchaseLineSchema).min(1, "Add at least one item").optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    if (input.items) {
      const subtotal = roundMoney(
        input.items.reduce((sum, line) => sum + line.quantity * roundMoney(line.unitCost), 0)
      );
      const discount = roundMoney(input.discount ?? 0);
      if (discount > subtotal) {
        throw new TRPCError3({
          code: "BAD_REQUEST",
          message: "Discount cannot exceed purchase subtotal."
        });
      }
    }
    return await runIdempotent(
      `salesPurchase.updatePurchase:${ctx.clinicOwnerId}:${input.purchaseId}`,
      input.idempotencyKey,
      async () => {
        try {
          return await applyPurchaseUpdateWired(ctx.clinicOwnerId, {
            ...input,
            discount: input.discount !== void 0 ? roundMoney(input.discount) : void 0
          });
        } catch (e) {
          throw mapMutationError(e, "Could not update purchase bill.");
        }
      }
    );
  }),
  deletePurchase: accountingEditorProcedure.input(z.object({ purchaseId: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      return await applyPurchaseDeleteWired(ctx.clinicOwnerId, input.purchaseId);
    } catch (e) {
      throw mapMutationError(e, "Could not delete purchase bill.");
    }
  }),
  listProvisions: protectedProcedure.query(
    ({ ctx }) => listProvisionBills(ctx.clinicOwnerId, { role: ctx.user.role })
  ),
  createProvision: activeMemberProcedure.input(
    z.object({
      patientId: z.uuid().nullable().optional(),
      admissionId: z.uuid().nullable().optional(),
      customerCode: z.string().trim().max(40).nullable().optional(),
      customerName: z.string().trim().min(2, "Enter customer or patient name").max(140),
      customerPhone: z.string().trim().max(30).nullable().optional(),
      provisionedAt: isoDate.optional(),
      paymentMethod: tradePaymentEnum.default("cash"),
      paidAmount: money.optional(),
      discount: money.optional(),
      notes: z.string().trim().max(1e3).nullable().optional(),
      items: z.array(saleLineSchema).min(1, "Add at least one item"),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    const subtotal = roundMoney(
      input.items.reduce((sum, line) => sum + line.quantity * roundMoney(line.unitPrice), 0)
    );
    const discount = roundMoney(input.discount ?? 0);
    if (discount > subtotal) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "Discount cannot exceed provision subtotal."
      });
    }
    const netTotal = roundMoney(subtotal - discount);
    if (input.paidAmount !== void 0 && roundMoney(input.paidAmount) > netTotal) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "Paid amount cannot exceed net provision bill total."
      });
    }
    return await runIdempotent(
      `salesPurchase.createProvision:${ctx.clinicOwnerId}`,
      input.idempotencyKey,
      async () => {
        try {
          const created = await createProvisionBill(ctx.clinicOwnerId, {
            ...input,
            discount,
            paidAmount: input.paidAmount !== void 0 ? roundMoney(input.paidAmount) : void 0
          });
          const createdObj = created && typeof created === "object" ? created : {};
          const provId = typeof createdObj.id === "string" ? createdObj.id : void 0;
          await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
            sourceType: "provision",
            sourceId: provId,
            date: input.provisionedAt,
            amount: netTotal,
            paymentMethod: input.paymentMethod,
            notes: input.notes ?? null
          });
          return created;
        } catch (e) {
          throw mapMutationError(e, "Could not transfer items to provision bill.");
        }
      }
    );
  }),
  updateProvision: accountingEditorProcedure.input(
    z.object({
      provisionBillId: z.uuid(),
      customerName: z.string().trim().min(2, "Enter customer or patient name").max(140).optional(),
      customerPhone: z.string().trim().max(30).nullable().optional(),
      provisionedAt: isoDate.optional(),
      paymentMethod: tradePaymentEnum.optional(),
      paidAmount: money.optional(),
      discount: money.optional(),
      notes: z.string().trim().max(1e3).nullable().optional(),
      items: z.array(saleLineSchema).min(1, "Add at least one item").optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    if (input.items) {
      const subtotal = roundMoney(
        input.items.reduce((sum, line) => sum + line.quantity * roundMoney(line.unitPrice), 0)
      );
      const discount = roundMoney(input.discount ?? 0);
      if (discount > subtotal) {
        throw new TRPCError3({
          code: "BAD_REQUEST",
          message: "Discount cannot exceed provision subtotal."
        });
      }
      const netTotal = roundMoney(subtotal - discount);
      if (input.paidAmount !== void 0 && roundMoney(input.paidAmount) > netTotal) {
        throw new TRPCError3({
          code: "BAD_REQUEST",
          message: "Paid amount cannot exceed net provision bill total."
        });
      }
    }
    return await runIdempotent(
      `salesPurchase.updateProvision:${ctx.clinicOwnerId}:${input.provisionBillId}`,
      input.idempotencyKey,
      async () => {
        try {
          return await applyProvisionUpdateWired(ctx.clinicOwnerId, {
            ...input,
            discount: input.discount !== void 0 ? roundMoney(input.discount) : void 0,
            paidAmount: input.paidAmount !== void 0 ? roundMoney(input.paidAmount) : void 0
          });
        } catch (e) {
          throw mapMutationError(e, "Could not update provision bill.");
        }
      }
    );
  }),
  deleteProvision: accountingEditorProcedure.input(z.object({ provisionBillId: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await applyProvisionDeleteWired(ctx.clinicOwnerId, input.provisionBillId);
      const deletedObj = deleted && typeof deleted === "object" ? deleted : {};
      return {
        ok: true,
        id: typeof deletedObj.id === "string" ? deletedObj.id : input.provisionBillId,
        provisionNo: typeof deletedObj.provisionNo === "string" ? deletedObj.provisionNo : void 0
      };
    } catch (e) {
      throw mapMutationError(e, "Could not delete provision bill.");
    }
  }),
  issueSaleFromProvision: activeMemberProcedure.input(
    z.object({
      provisionBillId: z.uuid(),
      soldAt: isoDate.optional(),
      paymentMethod: tradePaymentEnum.optional(),
      paidAmount: money.optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `salesPurchase.issueSaleFromProvision:${ctx.clinicOwnerId}:${input.provisionBillId}`,
      input.idempotencyKey,
      async () => {
        try {
          const issued = await issueSalesBillFromProvision(ctx.clinicOwnerId, {
            ...input,
            paidAmount: input.paidAmount !== void 0 ? roundMoney(input.paidAmount) : void 0
          });
          const issuedObj = issued && typeof issued === "object" ? issued : {};
          const saleId = typeof issuedObj.id === "string" ? issuedObj.id : typeof issuedObj.salesBillId === "string" ? issuedObj.salesBillId : input.provisionBillId;
          await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
            sourceType: "sale",
            sourceId: saleId,
            date: input.soldAt,
            amount: typeof issuedObj.total === "number" || typeof issuedObj.total === "string" ? roundMoney(Number(issuedObj.total) || 0) : void 0,
            paymentMethod: input.paymentMethod
          });
          return issued;
        } catch (e) {
          throw mapMutationError(e, "Could not issue sales bill from provision bill.");
        }
      }
    );
  }),
  consolidateBill: activeMemberProcedure.input(consolidateBillInputSchema).mutation(async ({ ctx, input }) => {
    const provisionBillIds = input.provisionBillIds && input.provisionBillIds.length > 0 ? input.provisionBillIds : input.provisionIds ?? [];
    return await runIdempotent(
      `salesPurchase.consolidateBill:${ctx.clinicOwnerId}:${provisionBillIds.join(",")}`,
      input.idempotencyKey,
      async () => {
        try {
          const consolidated = await consolidateBill(ctx.clinicOwnerId, {
            provisionBillIds,
            customerName: input.customerName ?? null,
            customerPhone: input.customerPhone ?? null,
            soldAt: input.soldAt,
            paymentMethod: input.paymentMethod,
            paidAmount: input.paidAmount !== void 0 ? roundMoney(input.paidAmount) : void 0,
            discount: input.discount !== void 0 ? roundMoney(input.discount) : void 0,
            notes: input.notes ?? null
          });
          const consObj = consolidated && typeof consolidated === "object" ? consolidated : {};
          const saleId = typeof consObj.id === "string" ? consObj.id : typeof consObj.salesBillId === "string" ? consObj.salesBillId : provisionBillIds[0];
          await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
            sourceType: "sale",
            sourceId: saleId,
            date: input.soldAt,
            amount: typeof consObj.total === "number" || typeof consObj.total === "string" ? roundMoney(Number(consObj.total) || 0) : void 0,
            paymentMethod: input.paymentMethod,
            notes: input.notes ?? null
          });
          return consolidated;
        } catch (e) {
          throw mapMutationError(
            e,
            "Could not consolidate provision bills into a sales bill."
          );
        }
      }
    );
  }),
  listSales: protectedProcedure.query(({ ctx }) => listSalesBills(ctx.clinicOwnerId)),
  listSalesReturns: protectedProcedure.query(
    ({ ctx }) => listSalesReturns(ctx.clinicOwnerId)
  ),
  createSalesReturn: activeMemberProcedure.input(
    z.object({
      salesId: z.uuid(),
      returnedAt: isoDate.optional(),
      notes: z.string().trim().max(1e3).nullable().optional(),
      items: z.array(
        z.object({
          salesItemId: z.uuid(),
          quantity: z.number().int().min(1).max(1e6)
        })
      ).min(1, "Select at least one item to return."),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(
    async ({ ctx, input }) => await runIdempotent(
      `salesPurchase.createSalesReturn:${ctx.clinicOwnerId}:${input.salesId}`,
      input.idempotencyKey,
      async () => {
        try {
          return await createSalesReturn(ctx.clinicOwnerId, input);
        } catch (e) {
          throw mapMutationError(e, "Could not record sales return.");
        }
      }
    )
  ),
  deleteSalesReturn: ownerProcedure.input(z.object({ returnId: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await deleteSalesReturn(ctx.clinicOwnerId, input.returnId);
      if (!deleted) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Sales return not found." });
      }
      return { ok: true, id: deleted.id, returnNo: deleted.returnNo };
    } catch (e) {
      throw mapMutationError(e, "Could not delete sales return.");
    }
  }),
  createSale: activeMemberProcedure.input(
    z.object({
      customerName: z.string().trim().min(2, "Enter customer name").max(140),
      customerPhone: z.string().trim().max(30).nullable().optional(),
      provisionBillId: z.uuid().nullable().optional(),
      soldAt: isoDate.optional(),
      paymentMethod: tradePaymentEnum.default("cash"),
      paidAmount: money.optional(),
      discount: money.optional(),
      notes: z.string().trim().max(1e3).nullable().optional(),
      items: z.array(saleLineSchema).min(1, "Add at least one item"),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    const subtotal = roundMoney(
      input.items.reduce((sum, line) => sum + line.quantity * roundMoney(line.unitPrice), 0)
    );
    const discount = roundMoney(input.discount ?? 0);
    if (discount > subtotal) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "Discount cannot exceed sales subtotal."
      });
    }
    const netTotal = roundMoney(subtotal - discount);
    if (input.paidAmount !== void 0 && roundMoney(input.paidAmount) > netTotal) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "Paid amount cannot exceed net sales bill total."
      });
    }
    return await runIdempotent(
      `salesPurchase.createSale:${ctx.clinicOwnerId}`,
      input.idempotencyKey,
      async () => {
        try {
          const created = await createSalesBill(ctx.clinicOwnerId, {
            ...input,
            discount,
            paidAmount: input.paidAmount !== void 0 ? roundMoney(input.paidAmount) : void 0
          });
          const createdObj = created && typeof created === "object" ? created : {};
          const saleId = typeof createdObj.id === "string" ? createdObj.id : void 0;
          await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
            sourceType: "sale",
            sourceId: saleId,
            date: input.soldAt,
            amount: netTotal,
            paymentMethod: input.paymentMethod,
            notes: input.notes ?? null
          });
          return created;
        } catch (e) {
          throw mapMutationError(e, "Could not issue customer sales bill.");
        }
      }
    );
  }),
  recordSalePayment: activeMemberProcedure.input(
    z.object({
      salesId: z.uuid(),
      amount: positiveMoney,
      method: z.string().trim().min(1).max(40).optional(),
      paidAt: isoDate.optional(),
      notes: z.string().trim().max(500).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `salesPurchase.recordSalePayment:${ctx.clinicOwnerId}:${input.salesId}`,
      input.idempotencyKey,
      async () => {
        try {
          const amt = roundMoney(input.amount);
          const result = await recordSalePayment(ctx.clinicOwnerId, { ...input, amount: amt });
          await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
            sourceType: "sale",
            sourceId: input.salesId,
            date: input.paidAt,
            amount: amt,
            notes: input.notes ?? null
          });
          return result;
        } catch (e) {
          throw mapMutationError(e, "Could not record sales receipt.");
        }
      }
    );
  }),
  deleteSalesBill: ownerProcedure.input(z.object({ salesId: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await deleteSalesBill(ctx.clinicOwnerId, input.salesId);
      if (!deleted) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Sales bill not found." });
      }
      await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
        sourceType: "sale",
        sourceId: input.salesId,
        amount: 0
      });
      return { ok: true, id: deleted.id, salesNo: deleted.salesNo };
    } catch (e) {
      throw mapMutationError(e, "Could not delete sales bill.");
    }
  })
});
var accountingRouter = router({
  syncBooks: accountingEditorProcedure.input(
    z.object({
      idempotencyKey: idempotencyKeySchema
    }).optional()
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `accounting.syncBooks:${ctx.clinicOwnerId}`,
      input?.idempotencyKey,
      async () => {
        try {
          return await runFullBooksSync(ctx.clinicOwnerId);
        } catch (e) {
          throw mapMutationError(e, "Could not sync accounting books.");
        }
      }
    );
  }),
  overview: protectedProcedure.query(async ({ ctx }) => {
    const [
      overviewData,
      billRowsResult,
      saleRowsResult,
      salesReturnRowsResult,
      purchaseRowsResult,
      purchaseReturnRowsResult,
      itemRowsResult
    ] = await Promise.all([
      accountingOverview(ctx.clinicOwnerId),
      typeof listBills === "function" ? listBills(ctx.clinicOwnerId).catch(() => []) : Promise.resolve([]),
      typeof listSalesBills === "function" ? listSalesBills(ctx.clinicOwnerId).catch(() => []) : Promise.resolve([]),
      typeof listSalesReturns === "function" ? listSalesReturns(ctx.clinicOwnerId).catch(() => []) : Promise.resolve([]),
      typeof listPurchaseBills === "function" ? listPurchaseBills(ctx.clinicOwnerId).catch(() => []) : Promise.resolve([]),
      typeof listPurchaseReturns === "function" ? listPurchaseReturns(ctx.clinicOwnerId).catch(() => []) : Promise.resolve([]),
      typeof listTradeItems === "function" ? listTradeItems(ctx.clinicOwnerId).catch(() => []) : Promise.resolve([])
    ]);
    const clinicSalesTotal = (Array.isArray(billRowsResult) ? billRowsResult : []).reduce((sum, b) => sum + roundMoney(Number(b?.total ?? 0)), 0);
    const stockSalesGross = (Array.isArray(saleRowsResult) ? saleRowsResult : []).reduce((sum, s) => sum + roundMoney(Number(s?.total ?? 0)), 0);
    const stockSalesReturns = (Array.isArray(salesReturnRowsResult) ? salesReturnRowsResult : []).reduce((sum, returned) => sum + roundMoney(Number(returned?.total ?? 0)), 0);
    const stockSalesTotal = roundMoney(Math.max(0, stockSalesGross - stockSalesReturns));
    const combinedSalesTotal = roundMoney(clinicSalesTotal + stockSalesTotal);
    const { suppliersDueTotal, unpaidSupplierCount } = computeSupplierDueSummary([
      ...Array.isArray(purchaseRowsResult) ? purchaseRowsResult : [],
      ...Array.isArray(purchaseReturnRowsResult) ? purchaseReturnRowsResult : []
    ]);
    const { closingStockValue, closingStockUnits } = computeClosingStockSummary(itemRowsResult);
    const baseObj = overviewData && typeof overviewData === "object" ? overviewData : {};
    const basePayable = roundMoney(
      Number(baseObj.payable ?? baseObj.totalPayable ?? baseObj.liabilitiesTotal ?? 0) || 0
    );
    const totalPayableWithSuppliers = roundMoney(basePayable + suppliersDueTotal);
    return {
      ...overviewData,
      clinicSalesTotal,
      stockSalesTotal,
      combinedSalesTotal,
      closingStock: closingStockValue,
      closingStockValue,
      closingStockUnits,
      liabilitiesPayableTotal: basePayable,
      suppliersDueTotal,
      unpaidSupplierCount,
      totalPayableWithSuppliers
    };
  }),
  profitAndLoss: protectedProcedure.input(
    z.object({
      fromDate: isoDate.optional(),
      toDate: isoDate.optional(),
      closingStockOverride: money.optional()
    }).optional()
  ).query(async ({ ctx, input }) => {
    const fromDate = input?.fromDate ?? "2026-04-13";
    const toDate = input?.toDate ?? (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const [
      trialRows,
      journalRows,
      itemRows,
      purchaseRows,
      purchaseReturnRows,
      salesRows,
      salesReturnRows,
      expenseRows
    ] = await Promise.all([
      trialBalance(ctx.clinicOwnerId).catch(() => []),
      journal(ctx.clinicOwnerId, 500).catch(() => []),
      listTradeItems(ctx.clinicOwnerId).catch(() => []),
      listPurchaseBills(ctx.clinicOwnerId).catch(() => []),
      listPurchaseReturns(ctx.clinicOwnerId).catch(() => []),
      listSalesBills(ctx.clinicOwnerId).catch(() => []),
      typeof listSalesReturns === "function" ? listSalesReturns(ctx.clinicOwnerId).catch(() => []) : Promise.resolve([]),
      listExpenses(ctx.clinicOwnerId, fromDate, toDate).catch(() => [])
    ]);
    const report = buildFinancialStatements({
      fromDate,
      toDate,
      trialRows,
      journalRows,
      itemRows,
      purchaseRows: [...purchaseRows, ...purchaseReturnRows],
      salesRows: [...salesRows, ...salesReturnRows],
      expenseRows,
      closingStockOverride: input?.closingStockOverride
    });
    return {
      ...report.profitAndLoss,
      period: report.period,
      auditFlags: report.auditFlags
    };
  }),
  balanceSheet: protectedProcedure.input(
    z.object({
      fromDate: isoDate.optional(),
      asOfDate: isoDate.optional(),
      closingStockOverride: money.optional()
    }).optional()
  ).query(async ({ ctx, input }) => {
    const fromDate = input?.fromDate ?? "2026-04-13";
    const toDate = input?.asOfDate ?? (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const [
      trialRows,
      journalRows,
      itemRows,
      purchaseRows,
      purchaseReturnRows,
      salesRows,
      salesReturnRows,
      expenseRows
    ] = await Promise.all([
      trialBalance(ctx.clinicOwnerId).catch(() => []),
      journal(ctx.clinicOwnerId, 500).catch(() => []),
      listTradeItems(ctx.clinicOwnerId).catch(() => []),
      listPurchaseBills(ctx.clinicOwnerId).catch(() => []),
      listPurchaseReturns(ctx.clinicOwnerId).catch(() => []),
      listSalesBills(ctx.clinicOwnerId).catch(() => []),
      typeof listSalesReturns === "function" ? listSalesReturns(ctx.clinicOwnerId).catch(() => []) : Promise.resolve([]),
      listExpenses(ctx.clinicOwnerId, fromDate, toDate).catch(() => [])
    ]);
    const report = buildFinancialStatements({
      fromDate,
      toDate,
      trialRows,
      journalRows,
      itemRows,
      purchaseRows: [...purchaseRows, ...purchaseReturnRows],
      salesRows: [...salesRows, ...salesReturnRows],
      expenseRows,
      closingStockOverride: input?.closingStockOverride
    });
    return {
      ...report.balanceSheet,
      profitAndLossSummary: report.profitAndLoss,
      auditFlags: report.auditFlags
    };
  }),
  ledgers: protectedProcedure.query(({ ctx }) => listLedgers(ctx.clinicOwnerId)),
  balances: protectedProcedure.query(({ ctx }) => ledgerBalances(ctx.clinicOwnerId)),
  trial: protectedProcedure.query(({ ctx }) => trialBalance(ctx.clinicOwnerId)),
  journal: protectedProcedure.input(z.object({ limit: z.number().int().min(1).max(500).optional() }).optional()).query(({ ctx, input }) => journal(ctx.clinicOwnerId, input?.limit ?? 200)),
  createManualVoucher: accountingEditorProcedure.input(
    z.object({
      kind: z.enum(["payment", "receipt", "contra", "journal"]),
      entryDate: isoDate,
      description: z.string().trim().min(2).max(300),
      lines: z.array(
        z.object({
          ledgerId: z.uuid(),
          debit: money,
          credit: money,
          memo: z.string().trim().max(300).nullable().optional()
        })
      ).min(2).max(20)
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      return await createManualVoucher(ctx.clinicOwnerId, input);
    } catch (e) {
      throw mapMutationError(e, "Could not create manual voucher.");
    }
  }),
  recordReceipt: activeMemberProcedure.input(
    z.object({
      customerName: z.string().trim().min(1).max(140),
      customerPhone: z.string().trim().max(30).nullable().optional(),
      patientId: z.uuid().nullable().optional(),
      amount: positiveMoney,
      account: z.enum(["cash", "bank"]),
      paidAt: isoDate,
      notes: z.string().trim().max(500).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(
    async ({ ctx, input }) => await runIdempotent(
      `accounting.recordReceipt:${ctx.clinicOwnerId}:${input.customerName}`,
      input.idempotencyKey,
      async () => {
        try {
          return await recordCustomerReceivableReceipt(ctx.clinicOwnerId, {
            customerName: input.customerName,
            customerPhone: input.customerPhone,
            patientId: input.patientId,
            amount: roundMoney(input.amount),
            account: input.account,
            paidAt: input.paidAt,
            notes: input.notes ?? null
          });
        } catch (e) {
          throw mapMutationError(e, "Could not record customer receipt.");
        }
      }
    )
  ),
  updateManualVoucher: accountingEditorProcedure.input(
    z.object({
      id: z.uuid(),
      kind: z.enum(["payment", "receipt", "contra", "journal"]),
      entryDate: isoDate,
      description: z.string().trim().min(2).max(300),
      lines: z.array(
        z.object({
          ledgerId: z.uuid(),
          debit: money,
          credit: money,
          memo: z.string().trim().max(300).nullable().optional()
        })
      ).min(2).max(20)
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      return await updateManualVoucher(ctx.clinicOwnerId, input);
    } catch (e) {
      throw mapMutationError(e, "Could not update manual voucher.");
    }
  }),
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
      subgroup: z.string().trim().max(60).nullable().optional(),
      openingBalance: money.optional(),
      openedAt: isoDate.optional(),
      contraAccount: z.enum(["equity", "bank", "cash"]).optional(),
      isCashBank: z.boolean().optional(),
      notes: z.string().trim().max(300).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `accounting.createLedger:${ctx.clinicOwnerId}`,
      input.idempotencyKey,
      async () => {
        try {
          return await createLedger(ctx.clinicOwnerId, {
            ...input,
            openingBalance: input.openingBalance !== void 0 ? roundMoney(input.openingBalance) : void 0
          });
        } catch (e) {
          throw mapMutationError(e, "Could not create ledger.");
        }
      }
    );
  }),
  updateLedger: accountingEditorProcedure.input(
    z.object({
      ledgerId: z.uuid(),
      name: z.string().trim().min(2, "Enter a ledger name").max(100),
      type: z.string().trim().min(1, "Select or enter an account type").max(50),
      subgroup: z.string().trim().max(60).nullable().optional()
    })
  ).mutation(async ({ ctx, input }) => {
    try {
      const { ledgerId, ...changes } = input;
      return await updateLedger(ctx.clinicOwnerId, ledgerId, changes);
    } catch (e) {
      throw mapMutationError(e, "Could not update ledger.");
    }
  }),
  setLedgerBlocked: accountingEditorProcedure.input(z.object({ ledgerId: z.uuid(), isBlocked: z.boolean() })).mutation(async ({ ctx, input }) => {
    try {
      return await setLedgerBlocked(ctx.clinicOwnerId, input.ledgerId, input.isBlocked);
    } catch (e) {
      throw mapMutationError(e, "Could not update ledger status.");
    }
  }),
  deleteCustomerLedger: ownerProcedure.input(z.object({ ledgerId: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await deleteCustomerLedger(ctx.clinicOwnerId, input.ledgerId);
      if (!deleted) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Customer ledger not found." });
      }
      return { ok: true, ...deleted };
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw mapMutationError(e, "Could not delete customer ledger.");
    }
  }),
  deleteNilBalanceLedger: ownerProcedure.input(z.object({ ledgerId: z.uuid() })).mutation(async ({ ctx, input }) => {
    try {
      const deleted = await deleteNilBalanceLedger(ctx.clinicOwnerId, input.ledgerId);
      if (!deleted) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Ledger not found." });
      }
      return { ok: true, ...deleted };
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw mapMutationError(e, "Could not delete ledger.");
    }
  }),
  createLiability: activeMemberProcedure.input(
    z.object({
      name: z.string().trim().min(2, "Give the liability a name").max(80),
      kind: z.string().trim().min(1).max(40),
      openingBalance: money,
      openedAt: isoDate,
      account: z.enum(["cash", "bank"]),
      notes: z.string().trim().max(300).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `accounting.createLiability:${ctx.clinicOwnerId}`,
      input.idempotencyKey,
      async () => {
        try {
          return await createLiability(ctx.clinicOwnerId, {
            ...input,
            openingBalance: roundMoney(input.openingBalance)
          });
        } catch (e) {
          throw mapMutationError(e, "Could not create liability.");
        }
      }
    );
  }),
  settleLiability: activeMemberProcedure.input(
    z.object({
      liabilityId: z.uuid(),
      amount: positiveMoney,
      account: z.enum(["cash", "bank"]).default("cash"),
      paidAt: isoDate.optional(),
      notes: z.string().trim().max(300).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    return await runIdempotent(
      `accounting.settleLiability:${ctx.clinicOwnerId}:${input.liabilityId}`,
      input.idempotencyKey,
      async () => {
        try {
          return await settleLiability(ctx.clinicOwnerId, {
            ...input,
            amount: roundMoney(input.amount)
          });
        } catch (e) {
          throw mapMutationError(e, "Could not record liability payment.");
        }
      }
    );
  }),
  transfer: activeMemberProcedure.input(
    z.object({
      from: z.string().trim().min(1),
      to: z.string().trim().min(1),
      amount: positiveMoney,
      movedAt: isoDate,
      notes: z.string().trim().max(300).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    if (input.from === input.to) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "Source and destination accounts must be different."
      });
    }
    return await runIdempotent(
      `accounting.transfer:${ctx.clinicOwnerId}`,
      input.idempotencyKey,
      async () => {
        try {
          return await transferCashBank(ctx.clinicOwnerId, {
            ...input,
            amount: roundMoney(input.amount)
          });
        } catch (e) {
          throw mapMutationError(e, "Transfer failed.");
        }
      }
    );
  }),
  deleteVoucher: accountingEditorProcedure.input(
    z.object({
      id: z.string().trim().min(1).optional(),
      entryId: z.string().trim().min(1).optional()
    }).refine((val) => Boolean(val.id || val.entryId), {
      message: "Voucher ID is required",
      path: ["id"]
    })
  ).mutation(async ({ ctx, input }) => {
    const targetId = (input.id ?? input.entryId ?? "").trim();
    try {
      return await deleteVoucherById2(ctx.clinicOwnerId, targetId);
    } catch (e) {
      throw mapMutationError(e, "Could not delete voucher.");
    }
  }),
  deleteAllVouchers: accountingEditorProcedure.mutation(async ({ ctx }) => {
    try {
      return await deleteAllVouchersInBooks2(ctx.clinicOwnerId);
    } catch (e) {
      throw mapMutationError(e, "Could not delete vouchers.");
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
      throw mapMutationError(e, "Could not preview financial year rollover.");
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
      notes: z.string().trim().max(500).nullable().optional(),
      idempotencyKey: idempotencyKeySchema
    })
  ).mutation(async ({ ctx, input }) => {
    if (input.sourceFiscalYear === input.targetFiscalYear) {
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: "Target financial year must be different from the source financial year."
      });
    }
    return await runIdempotent(
      `fiscalYear.createAndTransfer:${ctx.clinicOwnerId}:${input.sourceFiscalYear}->${input.targetFiscalYear}`,
      input.idempotencyKey,
      async () => {
        try {
          return await createAndTransferFiscalYear(ctx.clinicOwnerId, {
            ...input,
            actorId: ctx.user.id
          });
        } catch (e) {
          throw mapMutationError(e, "Could not create or transfer financial year.");
        }
      }
    );
  }),
  setActive: accountingEditorProcedure.input(z.object({ fiscalYear: fyCodeSchema })).mutation(async ({ ctx, input }) => {
    try {
      return await setActiveFiscalYear(ctx.clinicOwnerId, input.fiscalYear);
    } catch (e) {
      throw mapMutationError(e, "Could not switch financial year.");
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
  ).mutation(async ({ ctx, input }) => {
    try {
      return await saveSettings(ctx.clinicOwnerId, input);
    } catch (e) {
      throw mapMutationError(e, "Could not save settings.");
    }
  })
});
var dashboardRouter = router({
  clinic: protectedProcedure.query(async ({ ctx }) => {
    const [dash, billRows] = await Promise.all([
      getDashboard(ctx.clinicOwnerId),
      listBills(ctx.clinicOwnerId)
    ]);
    const clinicBilled = billRows.reduce(
      (sum, b) => sum + roundMoney(Number(b?.total ?? 0)),
      0
    );
    const dashObj = dash ?? {};
    const rawStages = dashObj.stages && typeof dashObj.stages === "object" ? dashObj.stages : {};
    const opdStagePatients = Array.isArray(rawStages.opd) ? rawStages.opd : [];
    const opdStageIds = Array.from(
      new Set(
        opdStagePatients.map((p) => p && typeof p.id === "string" ? p.id : null).filter((id) => Boolean(id))
      )
    );
    const rawOpdIds = Array.isArray(dashObj.opdTodayPatientIds) ? dashObj.opdTodayPatientIds.filter(
      (id) => typeof id === "string" && id.length > 0
    ) : [];
    const syncedOpdTodayPatientIds = opdStageIds.length > 0 ? rawOpdIds.filter((id) => opdStageIds.includes(id)) : [];
    const existingStats = dashObj.stats && typeof dashObj.stats === "object" ? { ...dashObj.stats } : {};
    delete existingStats.stockSales;
    delete existingStats.tradeSales;
    delete existingStats.stockPurchases;
    delete existingStats.tradePurchases;
    delete existingStats.purchases;
    const syncedOpdTodayCount = opdStageIds.length === 0 ? 0 : syncedOpdTodayPatientIds.length > 0 ? syncedOpdTodayPatientIds.length : opdStageIds.length;
    return {
      ...dash,
      opdTodayPatientIds: syncedOpdTodayPatientIds,
      stats: {
        ...existingStats,
        opdToday: syncedOpdTodayCount,
        totalSales: clinicBilled
      }
    };
  })
});
var deploymentRouter = router({
  syncFromLive: ownerProcedure.mutation(async () => {
    try {
      return await syncDatabaseFromLive();
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: getErrorMessage(e, "Database sync from live failed")
      });
    }
  }),
  pushLocalToLive: ownerProcedure.input(
    z.object({
      forceFull: z.boolean().optional()
    }).optional()
  ).mutation(async ({ input }) => {
    try {
      return await pushDatabaseToLive({ forceFull: input?.forceFull });
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: getErrorMessage(e, "Pushing local database to live failed")
      });
    }
  }),
  pushToLive: ownerProcedure.input(
    z.object({
      commitMessage: z.string().trim().max(200).optional()
    }).optional()
  ).mutation(async ({ input }) => {
    try {
      return await pushCodeToGitHub(input?.commitMessage);
    } catch (e) {
      if (e instanceof TRPCError3) throw e;
      throw new TRPCError3({
        code: "BAD_REQUEST",
        message: getErrorMessage(e, "Git push failed")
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
    const key = `${crypto4.randomUUID()}-${sanitizeBasename(input.name)}`;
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
        throw new TRPCError3({
          code: "FORBIDDEN",
          message: "That file belongs to another account."
        });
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
import path3 from "node:path";
var PUBLIC_DIR = "dist/public";
var REVALIDATE = "no-cache";
var IMMUTABLE = "public, max-age=31536000, immutable";
var MANIFEST = path3.join(PUBLIC_DIR, ".vite", "manifest.json");
function hashedFiles(manifest) {
  const files2 = /* @__PURE__ */ new Set();
  for (const entry of Object.values(manifest)) {
    for (const f of [entry.file, ...entry.css ?? [], ...entry.assets ?? []]) {
      if (f) files2.add(path3.join(PUBLIC_DIR, f));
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
  return hashed.has(path3.normalize(file)) ? IMMUTABLE : REVALIDATE;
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
    const html = await readFile(path3.resolve(PUBLIC_DIR, "index.html"), "utf-8");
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
