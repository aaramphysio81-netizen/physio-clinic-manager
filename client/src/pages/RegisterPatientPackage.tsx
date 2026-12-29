import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams, useRoute } from "wouter";
import {
  AlertCircle,
  ArrowLeft,
  BedDouble,
  CheckCircle2,
  ExternalLink,
  History,
  Sparkles,
  Stethoscope,
} from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, Panel, SkeletonList } from "@/components/clinic/ui";
import { AdmitDialog, OpdDialog } from "@/components/clinic/actions";
import { formatDate, getPatientPackageStatus, money } from "@shared/clinic";
import { canPerformActivity } from "@shared/constants";

type EnrollmentMode = "opd" | "ipd";

function checkHasActiveOpd(
  patient: Record<string, any> | undefined,
  raw: Record<string, any> | undefined,
  packagesList: Array<Record<string, any>>,
  visitsList: Array<Record<string, any>>,
  unbilledList: Array<Record<string, any>>,
): boolean {
  const hasUnbilled = unbilledList.some((item) => !item?.billId);
  if (hasUnbilled) return true;

  const hasActivePkg = packagesList.some((pkg) => {
    if (pkg?.isCompleted === true) return false;

    const status = String(pkg?.status ?? pkg?.state ?? "").toLowerCase();
    if (
      status === "completed" ||
      status === "billed" ||
      status === "closed" ||
      status === "cancelled"
    ) {
      return false;
    }

    const sessionsRemaining = Number(pkg?.sessionsRemaining);
    const hasBillIssued = Boolean(pkg?.hasBillIssued || pkg?.billId);
    if (Number.isFinite(sessionsRemaining) && sessionsRemaining <= 0 && hasBillIssued) {
      return false;
    }

    return Boolean(pkg?.isActive || pkg?.active || !pkg?.completedAt);
  });
  if (hasActivePkg) return true;

  const stage = String(patient?.stage ?? raw?.stage ?? "").toLowerCase();
  if (stage === "opd") return true;

  const hasOpenVisit = visitsList.some((v) => {
    const status = String(v?.status ?? v?.state ?? "").toLowerCase();
    if (status === "completed" || status === "billed" || status === "closed") return false;
    return Boolean(v?.isActive || v?.active || (!v?.completedAt && !v?.billId));
  });
  return hasOpenVisit;
}

export default function RegisterPatientPackage() {
  const { user } = useAuth();
  const canAct = canPerformActivity(user?.role);

  const paramsFromHook = useParams<{ id?: string }>();
  const [, paramsFromRoute] = useRoute("/patients/:id/register-package");
  const [location, navigate] = useLocation();
  const utils = trpc.useUtils();

  const cleanPath = location.split("?")[0];
  const pathMatch = cleanPath.match(/^\/patients\/([^/]+)\/register-package$/);
  const patientId = (
    paramsFromHook?.id ||
    paramsFromRoute?.id ||
    pathMatch?.[1] ||
    ""
  ).trim();

  const queryString = location.includes("?") ? location.split("?")[1] : "";
  const searchParams = new URLSearchParams(queryString);
  const fallbackName = searchParams.get("name")?.trim() || "Patient";
  const initialQueryMode = searchParams.get("mode") === "ipd" ? "ipd" : "opd";

  const [mode, setMode] = useState<EnrollmentMode>(initialQueryMode);
  const [dialogOpen, setDialogOpen] = useState(false);

  const patientQuery = trpc.patients.get.useQuery(
    { id: patientId },
    { enabled: Boolean(patientId) },
  );
  const unbilledQuery = trpc.opd.listUnbilledItems.useQuery(
    { patientId },
    { enabled: Boolean(patientId) },
  );
  const settings = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });

  const raw = patientQuery.data as Record<string, any> | undefined;
  const patient = (raw?.patient ?? raw) as Record<string, any> | undefined;
  const admissionsList = (raw?.admissions ?? patient?.admissions ?? []) as Array<Record<string, any>>;
  const visitsList = (raw?.opdVisits ?? raw?.visits ?? patient?.opdVisits ?? []) as Array<
    Record<string, any>
  >;
  const packagesList = (raw?.opdPackages ?? raw?.packages ?? patient?.opdPackages ?? []) as Array<
    Record<string, any>
  >;
  const unbilledList = (unbilledQuery.data ?? []) as Array<Record<string, any>>;

  const activeAdmission =
    admissionsList.find((a) => !a.dischargedAt) ??
    (raw?.admission as Record<string, any> | undefined) ??
    null;
  const hasActiveAdmission = Boolean(
    (activeAdmission && !activeAdmission.dischargedAt) ||
      String(patient?.stage ?? raw?.stage ?? "").toLowerCase() === "ipd",
  );

  const hasActiveOpd = useMemo(
    () => checkHasActiveOpd(patient, raw, packagesList, visitsList, unbilledList),
    [patient, raw, packagesList, visitsList, unbilledList],
  );

  const hasAnyActiveEnrollment = hasActiveOpd || hasActiveAdmission;

  const pkgStatus = useMemo(
    () => getPatientPackageStatus(packagesList, visitsList, patient?.registeredAt),
    [packagesList, visitsList, patient?.registeredAt],
  );

  useEffect(() => {
    if (hasActiveAdmission && mode === "ipd") {
      setMode("opd");
    }
  }, [hasActiveAdmission, mode]);

  useEffect(() => {
    if (hasAnyActiveEnrollment && dialogOpen) {
      setDialogOpen(false);
    }
  }, [hasAnyActiveEnrollment, dialogOpen]);

  if (!patientId) {
    return (
      <div className="mx-auto max-w-5xl space-y-2 p-4 text-xs">
        <EmptyState
          title="Patient not selected"
          body="Select an existing patient from Register a patient or the patients list to register a new package."
        />
        <div className="flex justify-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/patients/new">
              <ArrowLeft className="mr-1.5 size-3.5" /> Back to register patient
            </Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link to="/clinic">Go to the patient board</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (patientQuery.isLoading) {
    return (
      <div className="mx-auto max-w-5xl space-y-2 p-3">
        <SkeletonList rows={3} />
      </div>
    );
  }

  if (patientQuery.isError) {
    return (
      <div className="mx-auto max-w-5xl space-y-2 p-4 text-xs">
        <ErrorState message={patientQuery.error.message} onRetry={() => patientQuery.refetch()} />
        <div className="flex justify-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/patients/new">
              <ArrowLeft className="mr-1.5 size-3.5" /> Back to register patient
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  const fullName = String(patient?.fullName ?? patient?.name ?? fallbackName);
  const code = String(patient?.code ?? "");
  const currency = settings.data?.currency ?? "NPR";
  const rateWithFood = Number(settings.data?.defaultRateWithFood ?? 0);
  const rateWithoutFood = Number(settings.data?.defaultRateWithoutFood ?? 0);

  const currentPackageUrl = `${cleanPath}${
    queryString ? `?${queryString}` : `?name=${encodeURIComponent(fullName)}`
  }`;
  const profileAndHistoryHref = `/patients/${patientId}?from=register-package&returnTo=${encodeURIComponent(
    currentPackageUrl,
  )}&name=${encodeURIComponent(fullName)}`;

  const initials =
    fullName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0] ?? "")
      .join("")
      .toUpperCase() || "PT";

  const demographicMeta = [
    patient?.age != null ? `${patient.age} yrs` : null,
    patient?.sex || null,
    patient?.phone || null,
    patient?.address || null,
    patient?.registeredAt ? `Reg: ${formatDate(patient.registeredAt)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const activeRunningLabel =
    hasActiveOpd && hasActiveAdmission
      ? "Both an OPD package/visit and an IPD admission are currently running."
      : hasActiveOpd
        ? "An OPD package / visit is currently running for this patient."
        : hasActiveAdmission
          ? `An IPD admission (${activeAdmission?.bedWard || "Active IPD"}) is currently running for this patient.`
          : null;

  function handleCloseDialog() {
    setDialogOpen(false);
  }

  function handleEnrollmentDone() {
    setDialogOpen(false);
    Promise.all([
      utils.patients.get.invalidate({ id: patientId }),
      utils.patients.list.invalidate(),
      utils.opd.listUnbilledItems.invalidate({ patientId }),
      utils.dashboard.clinic.invalidate(),
      utils.reports.packages.invalidate(),
    ]).finally(() => {
      navigate(`/patients/${patientId}`);
    });
  }

  return (
    <div className="mx-auto max-w-5xl space-y-2 px-3 py-1.5 text-xs sm:px-5 sm:py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-lg font-bold leading-tight tracking-tight text-foreground sm:text-[19px]">
            New OPD Package registration
          </h1>
          <p className="text-xs leading-snug text-muted-foreground">
            Fresh enrollment for an existing patient — profile and billing history stay unified.
          </p>
        </div>

        <Button asChild variant="outline" size="sm" className="h-8 gap-1.5 text-xs font-semibold">
          <Link to={profileAndHistoryHref}>
            <History className="size-3.5" /> Profile & history{" "}
            <ExternalLink className="size-3 opacity-70" />
          </Link>
        </Button>
      </div>

      <Panel
        title="Existing patient selected"
        hint="Carried forward from clinic registry"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 font-display text-xs font-bold text-primary">
              {initials}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-display text-sm font-bold text-foreground">
                  {fullName}
                </span>
                {code && (
                  <span className="rounded bg-secondary px-1.5 py-0.5 text-xs font-semibold text-secondary-foreground">
                    {code}
                  </span>
                )}
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                  <CheckCircle2 className="size-3" /> Already registered
                </span>
                {hasActiveOpd && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-teal-100 px-2 py-0.5 text-xs font-semibold text-teal-800">
                    OPD running
                  </span>
                )}
                {hasActiveAdmission && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                    IPD running
                  </span>
                )}
              </div>
              <p className="truncate text-xs leading-snug text-muted-foreground">
                {demographicMeta || "Registered clinic patient"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="rounded-md border bg-secondary/30 px-2 py-0.5 font-medium">
              Visits: <strong className="text-foreground">{visitsList.length}</strong>
            </span>
            <span className="rounded-md border bg-secondary/30 px-2 py-0.5 font-medium">
              IPD stays: <strong className="text-foreground">{admissionsList.length}</strong>
            </span>
          </div>
        </div>
      </Panel>

      <Panel
        title="Select new enrollment type"
        hint={
          hasAnyActiveEnrollment
            ? "Complete or discharge the running enrollment before starting a new one"
            : "Start a new OPD package/visit or admit to IPD"
        }
      >
        {activeRunningLabel && (
          <div className="mb-2.5 flex items-center justify-between gap-2 rounded-lg border border-amber-300/80 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <div className="flex items-center gap-2 font-medium">
              <AlertCircle className="size-4 shrink-0 text-amber-700" />
              <span>
                {activeRunningLabel} New OPD or IPD registration is locked until it is closed.
              </span>
            </div>
            <Link
              to={profileAndHistoryHref}
              className="shrink-0 font-semibold text-amber-900 underline underline-offset-2 hover:text-amber-950"
            >
              Manage in profile
            </Link>
          </div>
        )}

        <div className="grid gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            disabled={hasAnyActiveEnrollment}
            onClick={() => setMode("opd")}
            className={cn(
              "flex flex-col items-start justify-between rounded-xl border p-2.5 text-left transition-all",
              hasAnyActiveEnrollment && "cursor-not-allowed opacity-55",
              !hasAnyActiveEnrollment && mode === "opd"
                ? "border-primary bg-primary/5 ring-2 ring-primary/25"
                : !hasAnyActiveEnrollment &&
                    "border-border bg-card hover:border-primary/40 hover:bg-secondary/25",
            )}
          >
            <div className="w-full">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-display text-sm font-bold text-foreground">
                  <span className="grid size-7 place-items-center rounded-md bg-teal-500/10 text-teal-700">
                    <Stethoscope className="size-3.5" />
                  </span>
                  OPD Package / Visit
                </div>
                {!hasAnyActiveEnrollment && mode === "opd" && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
                    <Sparkles className="size-3" /> Selected
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs leading-snug text-muted-foreground">
                {hasActiveOpd
                  ? "An OPD package or visit is currently active. Complete or bill it first."
                  : hasActiveAdmission
                    ? "Patient is currently admitted in IPD. Discharge first to start a new registration."
                    : "Enroll in a fresh multi-day physiotherapy package or add outpatient services."}
              </p>
            </div>

            <div className="mt-2 w-full border-t border-border/60 pt-1.5 text-xs text-muted-foreground">
              {pkgStatus.activePackageName ? (
                <span>
                  Previous package: <strong className="text-foreground">{pkgStatus.activePackageName}</strong>
                </span>
              ) : (
                <span>Ready for new package or OPD visit</span>
              )}
            </div>
          </button>

          <button
            type="button"
            disabled={hasAnyActiveEnrollment}
            onClick={() => setMode("ipd")}
            className={cn(
              "flex flex-col items-start justify-between rounded-xl border p-2.5 text-left transition-all",
              hasAnyActiveEnrollment && "cursor-not-allowed opacity-55",
              !hasAnyActiveEnrollment && mode === "ipd"
                ? "border-primary bg-primary/5 ring-2 ring-primary/25"
                : !hasAnyActiveEnrollment &&
                    "border-border bg-card hover:border-primary/40 hover:bg-secondary/25",
            )}
          >
            <div className="w-full">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-display text-sm font-bold text-foreground">
                  <span className="grid size-7 place-items-center rounded-md bg-amber-500/10 text-amber-700">
                    <BedDouble className="size-3.5" />
                  </span>
                  IPD Admission
                </div>
                {!hasAnyActiveEnrollment && mode === "ipd" && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
                    <Sparkles className="size-3" /> Selected
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs leading-snug text-muted-foreground">
                {hasActiveAdmission
                  ? `Already admitted (${activeAdmission?.bedWard || "Active IPD"}). Discharge first to open a new IPD stay.`
                  : hasActiveOpd
                    ? "An OPD package or visit is currently running. Complete or bill it first."
                    : "Admit to an IPD bed or ward with daily room and optional food charges."}
              </p>
            </div>

            <div className="mt-2 w-full border-t border-border/60 pt-1.5 text-xs text-muted-foreground">
              {hasActiveAdmission ? (
                <span className="font-medium text-amber-700">Active IPD admission in progress</span>
              ) : (
                <span>
                  Rates: <strong className="text-foreground">{money(rateWithFood, currency)}</strong> (food) ·{" "}
                  <strong className="text-foreground">{money(rateWithoutFood, currency)}</strong> (room only)
                </span>
              )}
            </div>
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
          <p className="text-xs text-muted-foreground">
            {hasAnyActiveEnrollment
              ? "New OPD or IPD registration is disabled while an active enrollment is open."
              : mode === "opd"
                ? "Opens the OPD package & service enrollment form for this patient."
                : "Opens the IPD admission form with bed/ward and daily rate options."}
          </p>

          <Button
            type="button"
            size="sm"
            className="h-8 px-4 text-xs font-semibold"
            disabled={!canAct || hasAnyActiveEnrollment}
            onClick={() => setDialogOpen(true)}
          >
            {hasAnyActiveEnrollment
              ? "Enrollment already active"
              : mode === "opd"
                ? "Start OPD package registration"
                : "Start IPD admission"}
          </Button>
        </div>
      </Panel>

      {canAct && !hasAnyActiveEnrollment && dialogOpen && mode === "opd" && (
        <OpdDialog
          open
          onClose={handleCloseDialog}
          patientId={patientId}
          patientName={fullName}
          currency={currency}
          isAdmitted={hasActiveAdmission}
          selectPackageFirst
          onDone={handleEnrollmentDone}
        />
      )}

      {canAct && !hasAnyActiveEnrollment && dialogOpen && mode === "ipd" && (
        <AdmitDialog
          open
          onClose={handleCloseDialog}
          patientId={patientId}
          patientName={fullName}
          currency={currency}
          defaultRateWithFood={rateWithFood}
          defaultRateWithoutFood={rateWithoutFood}
          canManageRoomOptions={user?.role === "owner"}
          onDone={handleEnrollmentDone}
        />
      )}
    </div>
  );
}