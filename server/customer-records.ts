import { and, eq, inArray } from "drizzle-orm";
import { db } from "./_core/db";
import {
  admissions,
  bills,
  journalLines,
  opdPatientItems,
  opdVisits,
  patients,
  provisionBills,
  receipts,
  salesBills,
} from "../drizzle/schema";
import { normalizeCustomerIdentity } from "../shared/accounting";

type CustomerExecutor = Pick<typeof db, "select">;

export type CustomerPatient = {
  id: string;
  code: string;
  fullName: string;
};

export async function findPatientsByCustomerName(
  executor: CustomerExecutor,
  ownerId: string,
  name: string,
): Promise<CustomerPatient[]> {
  const normalizedName = normalizeCustomerIdentity(name);
  if (!normalizedName) return [];

  const rows = await executor
    .select({ id: patients.id, code: patients.code, fullName: patients.fullName })
    .from(patients)
    .where(eq(patients.ownerId, ownerId));
  return rows.filter((patient) => normalizeCustomerIdentity(patient.fullName) === normalizedName);
}

export async function customerHasHistory(
  executor: CustomerExecutor,
  ownerId: string,
  name: string,
  matchingPatients: CustomerPatient[],
  ledgerIds: string[],
): Promise<boolean> {
  const patientIds = matchingPatients.map((patient) => patient.id);
  const patientCodes = new Set(matchingPatients.map((patient) => patient.code.trim().toLowerCase()));
  const normalizedName = normalizeCustomerIdentity(name);

  if (patientIds.length > 0) {
    const [patientBills, patientReceipts, patientAdmissions, patientVisits, opdItems] =
      await Promise.all([
        executor
          .select({ id: bills.id })
          .from(bills)
          .where(and(eq(bills.ownerId, ownerId), inArray(bills.patientId, patientIds))),
        executor
          .select({ id: receipts.id })
          .from(receipts)
          .where(and(eq(receipts.ownerId, ownerId), inArray(receipts.patientId, patientIds))),
        executor
          .select({ id: admissions.id })
          .from(admissions)
          .where(and(eq(admissions.ownerId, ownerId), inArray(admissions.patientId, patientIds))),
        executor
          .select({ id: opdVisits.id })
          .from(opdVisits)
          .where(and(eq(opdVisits.ownerId, ownerId), inArray(opdVisits.patientId, patientIds))),
        executor
          .select({ id: opdPatientItems.id })
          .from(opdPatientItems)
          .where(
            and(eq(opdPatientItems.ownerId, ownerId), inArray(opdPatientItems.patientId, patientIds)),
          ),
      ]);
    if (
      patientBills.length > 0 ||
      patientReceipts.length > 0 ||
      patientAdmissions.length > 0 ||
      patientVisits.length > 0 ||
      opdItems.length > 0
    ) {
      return true;
    }
  }

  const [provisions, sales, ledgerActivity] = await Promise.all([
    executor
      .select({
        id: provisionBills.id,
        patientId: provisionBills.patientId,
        customerCode: provisionBills.customerCode,
        customerName: provisionBills.customerName,
      })
      .from(provisionBills)
      .where(eq(provisionBills.ownerId, ownerId)),
    executor
      .select({
        id: salesBills.id,
        provisionBillId: salesBills.provisionBillId,
        customerName: salesBills.customerName,
      })
      .from(salesBills)
      .where(eq(salesBills.ownerId, ownerId)),
    ledgerIds.length > 0
      ? executor
          .select({ id: journalLines.id })
          .from(journalLines)
          .where(
            and(eq(journalLines.ownerId, ownerId), inArray(journalLines.ledgerId, ledgerIds)),
          )
      : Promise.resolve([]),
  ]);

  const matchingProvisionIds = new Set(
    provisions
      .filter(
        (provision) =>
          (provision.patientId && patientIds.includes(provision.patientId)) ||
          (provision.customerCode &&
            patientCodes.has(provision.customerCode.trim().toLowerCase())) ||
          normalizeCustomerIdentity(provision.customerName) === normalizedName,
      )
      .map((provision) => provision.id),
  );

  return (
    matchingProvisionIds.size > 0 ||
    sales.some(
      (sale) =>
        (sale.provisionBillId && matchingProvisionIds.has(sale.provisionBillId)) ||
        normalizeCustomerIdentity(sale.customerName) === normalizedName,
    ) ||
    ledgerActivity.length > 0
  );
}
