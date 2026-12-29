// File: drizzle/schema.ts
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
  date,
} from "drizzle-orm/pg-core";

// ──────────────────────────────────────────────────────────────────────────────
// SYSTEM TABLE — Updated for username + password auth, single-owner bootstrap,
// and owner-managed user roles ('owner' | 'admin' | 'staff' | 'viewer').
// ──────────────────────────────────────────────────────────────────────────────
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    username: text("username").notNull(),
    email: text("email"), // optional when signing in / creating users by username + password
    passwordHash: text("password_hash"), // null for SSO-linked users (future)
    name: text("name"),
    role: text("role").notNull().default("viewer"), // 'owner' | 'admin' | 'staff' | 'viewer'
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("users_username_uq").on(t.username),
    index("users_email_idx").on(t.email),
  ],
);

export const passwordResetCodes = pgTable("password_reset_codes", {
  ownerId: uuid("owner_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  consumedBy: text("consumed_by"),
});

// SYSTEM TABLE — managed by the scaffold, written by server/_core/storage.ts.
export const files = pgTable(
  "files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull().unique(),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    contentType: text("content_type"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("files_owner_idx").on(t.ownerId), index("files_created_idx").on(t.createdAt)],
);

// ──────────────────────────────────────────────────────────────────────────────
// BUSINESS TABLES — Physio Clinic Manager
// ──────────────────────────────────────────────────────────────────────────────

// Bikram Sambat Fiscal Years (e.g. '2083/84', '2084/85') per clinic owner.
export const fiscalYears = pgTable(
  "fiscal_years",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    code: text("code").notNull(), // e.g. '2083/84'
    label: text("label").notNull(), // e.g. 'FY 2083/84 BS'
    startBs: text("start_bs").notNull(), // e.g. '2083-04-01'
    startDateAd: date("start_date_ad", { mode: "string" }).notNull(),
    endDateAd: date("end_date_ad", { mode: "string" }),
    status: text("status").notNull().default("open"), // 'open' | 'closed'
    isActive: boolean("is_active").notNull().default(false),
    rolledOverFrom: text("rolled_over_from"),
    rolledOverAt: timestamp("rolled_over_at", { withTimezone: true }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("fiscal_years_owner_idx").on(t.ownerId),
    uniqueIndex("fiscal_years_owner_code_uq").on(t.ownerId, t.code),
  ],
);

// Patients. `stage` drives the dashboard columns:
//   registered → opd → ipd → discharged
export const patients = pgTable(
  "patients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    code: text("code").notNull(), // e.g. PT-0001
    fullName: text("full_name").notNull(),
    age: integer("age"),
    sex: text("sex"), // male | female | other
    phone: text("phone"),
    address: text("address"),
    complaint: text("complaint"),
    notes: text("notes"),
    stage: text("stage").notNull().default("registered"), // registered | opd | ipd | discharged
    registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("patients_owner_idx").on(t.ownerId),
    index("patients_owner_stage_idx").on(t.ownerId, t.stage),
  ],
);

// IPD admissions. Days are counted from admittedAt to dischargedAt.
export const admissions = pgTable(
  "admissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id, { onDelete: "cascade" }),
    admittedAt: date("admitted_at", { mode: "string" }).notNull(),
    dischargedAt: date("discharged_at", { mode: "string" }),
    roomType: text("room_type").notNull().default("non_ac"), // 'ac' | 'non_ac'
    ratePerDay: numeric("rate_per_day", { precision: 12, scale: 2 }).notNull().default("0"),
    foodIncluded: boolean("food_included").notNull().default(false),
    foodRatePerDay: numeric("food_rate_per_day", { precision: 12, scale: 2 }).notNull().default("0"),
    bedWard: text("bed_ward"),
    admittingNotes: text("admitting_notes"),
    status: text("status").notNull().default("active"), // active | closed
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("admissions_owner_idx").on(t.ownerId),
    index("admissions_patient_idx").on(t.patientId),
    index("admissions_owner_status_idx").on(t.ownerId, t.status),
  ],
);

// OPD visits (immediate treatment).
export const opdVisits = pgTable(
  "opd_visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id, { onDelete: "cascade" }),
    visitAt: timestamp("visit_at", { withTimezone: true }).notNull().defaultNow(),
    fee: numeric("fee", { precision: 12, scale: 2 }).notNull().default("0"),
    treatmentNotes: text("treatment_notes"),
    sessionsPlanned: integer("sessions_planned"),
    packageId: uuid("package_id").references(() => opdPackages.id, { onDelete: "set null" }),
    sessionNumber: integer("session_number"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("opd_owner_idx").on(t.ownerId),
    index("opd_patient_idx").on(t.patientId),
  ],
);

// Custom chargeable OPD services created by the user (e.g., TENS, IFT, Ultrasound, Manual Therapy).
export const opdServices = pgTable(
  "opd_services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    rate: numeric("rate", { precision: 12, scale: 2 }).notNull().default("0"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("opd_services_owner_idx").on(t.ownerId)],
);

// Custom OPD packages created by the user (e.g., 10-Session Back Pain Package).
export const opdPackages = pgTable(
  "opd_packages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    sessionsIncluded: integer("sessions_included").notNull().default(1),
    price: numeric("price", { precision: 12, scale: 2 }).notNull().default("0"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("opd_packages_owner_idx").on(t.ownerId)],
);

// Selected services and packages attached to an OPD patient before generating an OPD bill.
export const opdPatientItems = pgTable(
  "opd_patient_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id, { onDelete: "cascade" }),
    opdVisitId: uuid("opd_visit_id").references(() => opdVisits.id, { onDelete: "set null" }),
    itemType: text("item_type").notNull(), // 'service' | 'package'
    serviceId: uuid("service_id").references(() => opdServices.id, { onDelete: "set null" }),
    packageId: uuid("package_id").references(() => opdPackages.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    quantity: integer("quantity").notNull().default(1),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull().default("0"),
    billId: uuid("bill_id").references(() => bills.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("opd_patient_items_owner_idx").on(t.ownerId),
    index("opd_patient_items_patient_idx").on(t.patientId),
    index("opd_patient_items_bill_idx").on(t.billId),
  ],
);

// Bills — issued on clinic discharge (or for an OPD-only patient).
export const bills = pgTable(
  "bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id, { onDelete: "cascade" }),
    admissionId: uuid("admission_id").references(() => admissions.id, { onDelete: "set null" }),
    billType: text("bill_type").notNull().default("ipd"), // 'opd' | 'ipd'
    billNo: text("bill_no").notNull(), // e.g. INV-0001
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
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("bills_owner_idx").on(t.ownerId),
    index("bills_patient_idx").on(t.patientId),
  ],
);

// Receipts — payments received against a bill or as a standalone advance receipt (REC-001).
export const receipts = pgTable(
  "receipts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    receiptNo: text("receipt_no").notNull().default("REC-000"), // e.g. REC-001
    billId: uuid("bill_id").references(() => bills.id, { onDelete: "set null" }), // null for advance receipts
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id, { onDelete: "cascade" }),
    isAdvance: boolean("is_advance").notNull().default(false),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull().default("0"),
    method: text("method").notNull().default("cash"), // cash | card | upi | bank | other
    reference: text("reference"),
    notes: text("notes"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("receipts_owner_idx").on(t.ownerId),
    index("receipts_bill_idx").on(t.billId),
    index("receipts_patient_idx").on(t.patientId),
  ],
);

// Expenses — the Accounting department.
export const expenses = pgTable(
  "expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    spentAt: date("spent_at", { mode: "string" }).notNull(),
    category: text("category").notNull(),
    description: text("description"),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull().default("0"),
    paidFrom: text("paid_from").notNull().default("cash"), // cash | bank
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("expenses_owner_idx").on(t.ownerId),
    index("expenses_date_idx").on(t.ownerId, t.spentAt),
  ],
);

// ── Sales & Purchase department (Inventory items, Supplier Purchases, Customer Sales) ──

export const tradeItems = pgTable(
  "trade_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(), // e.g. ITM-0001
    name: text("name").notNull(),
    unit: text("unit").notNull().default("pcs"), // pcs | box | pack | bottle | set
    openingStock: integer("opening_stock").notNull().default(0),
    purchasePrice: numeric("purchase_price", { precision: 12, scale: 2 }).notNull().default("0"),
    salePrice: numeric("sale_price", { precision: 12, scale: 2 }).notNull().default("0"),
    stockQty: integer("stock_qty").notNull().default(0),
    lowStockThreshold: integer("low_stock_threshold").notNull().default(5),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("trade_items_owner_idx").on(t.ownerId),
    uniqueIndex("trade_items_owner_sku_uq").on(t.ownerId, t.sku),
  ],
);

export const purchaseBills = pgTable(
  "purchase_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    purchaseNo: text("purchase_no").notNull(), // e.g. PUR-0001
    supplierName: text("supplier_name").notNull(),
    supplierPhone: text("supplier_phone"),
    supplierInvoiceNo: text("supplier_invoice_no"),
    purchasedAt: date("purchased_at", { mode: "string" }).notNull(),
    paymentMethod: text("payment_method").notNull().default("cash"), // cash | bank | credit
    subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull().default("0"),
    discount: numeric("discount", { precision: 12, scale: 2 }).notNull().default("0"),
    total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("purchase_bills_owner_idx").on(t.ownerId),
    index("purchase_bills_date_idx").on(t.ownerId, t.purchasedAt),
  ],
);

export const purchaseItems = pgTable(
  "purchase_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    purchaseId: uuid("purchase_id")
      .notNull()
      .references(() => purchaseBills.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").references(() => tradeItems.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    unit: text("unit").notNull().default("pcs"),
    quantity: integer("quantity").notNull().default(1),
    unitCost: numeric("unit_cost", { precision: 12, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull().default("0"),
  },
  (t) => [
    index("purchase_items_owner_idx").on(t.ownerId),
    index("purchase_items_purchase_idx").on(t.purchaseId),
  ],
);

export const purchaseReturns = pgTable(
  "purchase_returns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    returnNo: text("return_no").notNull(),
    purchaseId: uuid("purchase_id")
      .notNull()
      .references(() => purchaseBills.id, { onDelete: "restrict" }),
    supplierName: text("supplier_name").notNull(),
    returnedAt: date("returned_at", { mode: "string" }).notNull(),
    refundMethod: text("refund_method").notNull(), // cash | bank | credit
    total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("purchase_returns_owner_idx").on(t.ownerId),
    index("purchase_returns_purchase_idx").on(t.purchaseId),
    index("purchase_returns_date_idx").on(t.ownerId, t.returnedAt),
    uniqueIndex("purchase_returns_owner_no_uq").on(t.ownerId, t.returnNo),
  ],
);

export const purchaseReturnItems = pgTable(
  "purchase_return_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    returnId: uuid("return_id")
      .notNull()
      .references(() => purchaseReturns.id, { onDelete: "cascade" }),
    purchaseItemId: uuid("purchase_item_id")
      .notNull()
      .references(() => purchaseItems.id, { onDelete: "restrict" }),
    itemId: uuid("item_id").references(() => tradeItems.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    unit: text("unit").notNull().default("pcs"),
    quantity: integer("quantity").notNull().default(1),
    unitCost: numeric("unit_cost", { precision: 12, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull().default("0"),
  },
  (t) => [
    index("purchase_return_items_owner_idx").on(t.ownerId),
    index("purchase_return_items_return_idx").on(t.returnId),
    index("purchase_return_items_purchase_item_idx").on(t.purchaseItemId),
  ],
);

export const salesBills = pgTable(
  "sales_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    salesNo: text("sales_no").notNull(), // e.g. SAL-0001
    provisionBillId: uuid("provision_bill_id"),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone"),
    soldAt: date("sold_at", { mode: "string" }).notNull(),
    paymentMethod: text("payment_method").notNull().default("cash"), // cash | bank | credit
    paidAmount: numeric("paid_amount", { precision: 12, scale: 2 }).notNull().default("0"),
    subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull().default("0"),
    discount: numeric("discount", { precision: 12, scale: 2 }).notNull().default("0"),
    total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("sales_bills_owner_idx").on(t.ownerId),
    index("sales_bills_date_idx").on(t.ownerId, t.soldAt),
    index("sales_bills_provision_idx").on(t.provisionBillId),
  ],
);

export const salesItems = pgTable(
  "sales_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    salesId: uuid("sales_id")
      .notNull()
      .references(() => salesBills.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").references(() => tradeItems.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    unit: text("unit").notNull().default("pcs"),
    quantity: integer("quantity").notNull().default(1),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull().default("0"),
  },
  (t) => [
    index("sales_items_owner_idx").on(t.ownerId),
    index("sales_items_sales_idx").on(t.salesId),
  ],
);

export const salesReturns = pgTable(
  "sales_returns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    returnNo: text("return_no").notNull(),
    salesId: uuid("sales_id")
      .notNull()
      .references(() => salesBills.id, { onDelete: "restrict" }),
    customerName: text("customer_name").notNull(),
    returnedAt: date("returned_at", { mode: "string" }).notNull(),
    refundMethod: text("refund_method").notNull(), // cash | bank | credit
    total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("sales_returns_owner_idx").on(t.ownerId),
    index("sales_returns_sales_idx").on(t.salesId),
    index("sales_returns_date_idx").on(t.ownerId, t.returnedAt),
    uniqueIndex("sales_returns_owner_no_uq").on(t.ownerId, t.returnNo),
  ],
);

export const salesReturnItems = pgTable(
  "sales_return_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    returnId: uuid("return_id")
      .notNull()
      .references(() => salesReturns.id, { onDelete: "cascade" }),
    salesItemId: uuid("sales_item_id")
      .notNull()
      .references(() => salesItems.id, { onDelete: "restrict" }),
    itemId: uuid("item_id").references(() => tradeItems.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    unit: text("unit").notNull().default("pcs"),
    quantity: integer("quantity").notNull().default(1),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull().default("0"),
  },
  (t) => [
    index("sales_return_items_owner_idx").on(t.ownerId),
    index("sales_return_items_return_idx").on(t.returnId),
    index("sales_return_items_sales_item_idx").on(t.salesItemId),
  ],
);

// Provision bills — holds IPD/patient item usage with stock deducted immediately until consolidated into a sales bill.
export const provisionBills = pgTable(
  "provision_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    patientId: uuid("patient_id").references(() => patients.id, { onDelete: "set null" }),
    admissionId: uuid("admission_id").references(() => admissions.id, { onDelete: "set null" }),
    provisionNo: text("provision_no").notNull(), // e.g. PRV-0001
    customerCode: text("customer_code"), // e.g. PT-0001 or customer ID
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone"),
    provisionedAt: date("provisioned_at", { mode: "string" }).notNull(),
    paymentMethod: text("payment_method").notNull().default("cash"), // cash | bank | credit
    paidAmount: numeric("paid_amount", { precision: 12, scale: 2 }).notNull().default("0"),
    subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull().default("0"),
    discount: numeric("discount", { precision: 12, scale: 2 }).notNull().default("0"),
    total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    status: text("status").notNull().default("open"), // 'open' | 'issued'
    issuedSalesBillId: uuid("issued_sales_bill_id").references(() => salesBills.id, {
      onDelete: "set null",
    }),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("provision_bills_owner_idx").on(t.ownerId),
    index("provision_bills_owner_status_idx").on(t.ownerId, t.status),
    index("provision_bills_owner_date_idx").on(t.ownerId, t.provisionedAt),
    index("provision_bills_patient_idx").on(t.patientId),
  ],
);

export const provisionBillItems = pgTable(
  "provision_bill_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provisionBillId: uuid("provision_bill_id")
      .notNull()
      .references(() => provisionBills.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").references(() => tradeItems.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    unit: text("unit").notNull().default("pcs"),
    quantity: integer("quantity").notNull().default(1),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 12, scale: 2 }).notNull().default("0"),
  },
  (t) => [
    index("provision_bill_items_owner_idx").on(t.ownerId),
    index("provision_bill_items_provision_idx").on(t.provisionBillId),
  ],
);

// Stock adjustments — tracks period-end closing stock valuation (lower of cost or NRV),
// owner drawings at cost, and free samples/promotional goods at cost.
export const stockAdjustments = pgTable(
  "stock_adjustments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    adjustmentType: text("adjustment_type").notNull(), // 'drawings' | 'sample' | 'closing_nrv'
    itemId: uuid("item_id").references(() => tradeItems.id, { onDelete: "set null" }),
    itemName: text("item_name").notNull(),
    quantity: integer("quantity").notNull().default(0),
    costRate: numeric("cost_rate", { precision: 12, scale: 2 }).notNull().default("0"),
    nrvRate: numeric("nrv_rate", { precision: 12, scale: 2 }),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull().default("0"),
    adjustedAt: date("adjusted_at", { mode: "string" }).notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("stock_adjustments_owner_idx").on(t.ownerId),
    index("stock_adjustments_owner_date_idx").on(t.ownerId, t.adjustedAt),
  ],
);

// ── Double-entry accounting ──────────────────────────────────────────────────
export const ledgers = pgTable(
  "ledgers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    code: text("code").notNull(), // 1000, 1010, 1100, 2000, 3000, 4000, 5000, or a custom liability
    name: text("name").notNull(),
    type: text("type").notNull(), // asset | liability | equity | income | expense
    group: text("group"), // cash | bank | receivable | payable | equity | revenue | expense
    subgroup: text("subgroup"),
    isCashBank: boolean("is_cash_bank").notNull().default(false),
    isSystem: boolean("is_system").notNull().default(false),
    isBlocked: boolean("is_blocked").notNull().default(false),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ledgers_owner_idx").on(t.ownerId),
    uniqueIndex("ledgers_owner_code_uq").on(t.ownerId, t.code),
  ],
);

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    entryNo: text("entry_no").notNull(), // JV-0001
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    sourceType: text("source_type").notNull(), // invoice | receipt | expense | liability | transfer | opening | purchase | sale | stock_adjustment
    sourceId: text("source_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("journal_entries_owner_idx").on(t.ownerId),
    index("journal_entries_owner_date_idx").on(t.ownerId, t.entryDate),
    uniqueIndex("journal_entries_source_uq").on(t.ownerId, t.sourceType, t.sourceId),
  ],
);

export const journalLines = pgTable(
  "journal_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => journalEntries.id, { onDelete: "cascade" }),
    ledgerId: uuid("ledger_id")
      .notNull()
      .references(() => ledgers.id, { onDelete: "cascade" }),
    debit: numeric("debit", { precision: 14, scale: 2 }).notNull().default("0"),
    credit: numeric("credit", { precision: 14, scale: 2 }).notNull().default("0"),
    memo: text("memo"),
  },
  (t) => [
    index("journal_lines_owner_idx").on(t.ownerId),
    index("journal_lines_entry_idx").on(t.entryId),
    index("journal_lines_ledger_idx").on(t.ledgerId),
  ],
);

// Settings — one row per owner.
export const settings = pgTable("settings", {
  ownerId: uuid("owner_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  clinicName: text("clinic_name").notNull().default("My Physio Clinic"),
  currency: text("currency").notNull().default("NPR"),
  defaultRateWithFood: numeric("default_rate_with_food", { precision: 12, scale: 2 })
    .notNull()
    .default("0"),
  defaultRateWithoutFood: numeric("default_rate_without_food", { precision: 12, scale: 2 })
    .notNull()
    .default("0"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});