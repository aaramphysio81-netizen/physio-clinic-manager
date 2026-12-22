// File: src/pages/Patients.tsx
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { PackagePlus, Plus, Search, Users } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, Pill, SkeletonList } from "@/components/clinic/ui";
import { AdmitDialog } from "@/components/clinic/actions";
import { evaluateOpdPackageCompletion } from "@/lib/opdPackageCompletion";
import { buildRegisterPackageHref } from "@/lib/patientLinks";
import { STAGE_META, STAGES, formatDate, money, type Stage } from "@shared/clinic";
import { canPerformActivity } from "@shared/constants";

const PENDING_STAGE_KEY = "__clinic_selected_stage__";

const STAGE_FILTERS: Array<{ value: "all" | Stage; label: string }> = [
  { value: "all", label: "All" },
  { value: "registered", label: "Registered" },
  { value: "opd", label: "OPD" },
  { value: "ipd", label: "IPD" },
  { value: "discharged", label: "Discharged" },
];

function parseStageValue(raw: string | null | undefined): "all" | Stage | null {
  const normalized = raw?.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "all") return "all";
  if (normalized in STAGE_META) {
    return normalized as Stage;
  }
  return null;
}

function resolveInitialStage(searchString: string): "all" | Stage {
  const fromWouter = parseStageValue(new URLSearchParams(searchString).get("stage"));
  if (fromWouter) return fromWouter;

  if (typeof window !== "undefined") {
    const fromWindowSearch = parseStageValue(
      new URLSearchParams(window.location.search).get("stage"),
    );
    if (fromWindowSearch) return fromWindowSearch;

    const fromWindowGlobal = parseStageValue(
      String((window as unknown as Record<string, unknown>)[PENDING_STAGE_KEY] ?? ""),
    );
    if (fromWindowGlobal) return fromWindowGlobal;

    try {
      const fromStorage = parseStageValue(window.sessionStorage.getItem(PENDING_STAGE_KEY));
      if (fromStorage) return fromStorage;
    } catch {
      // ignore storage errors
    }
  }

  return "all";
}

function hasActiveAdmissionRecord(patient: Record<string, any>): boolean {
  if (patient.hasActiveAdmission === true || patient.activeAdmission === true) {
    return true;
  }
  const adm = patient.admission;
  if (adm && typeof adm === "object") {
    const status = String(adm.status ?? "").trim().toLowerCase();
    if (status === "active" || (!status && !adm.dischargedAt)) {
      return true;
    }
  }
  return false;
}

function hasIncompleteOpdPackageForPatient(patient: Record<string, any>): boolean {
  const packagesList = (patient.opdPackages ?? patient.packages ?? []) as Array<
    Record<string, any>
  >;
  const visitsList = (patient.opdVisits ?? patient.visits ?? []) as Array<
    Record<string, any>
  >;
  const billsList = (patient.bills ?? []) as Array<Record<string, any>>;

  const evalSummary = evaluateOpdPackageCompletion({
    packagesList,
    visitsList,
    billsList,
    fallbackStartDate: patient.registeredAt,
    flags: {
      opdCompleted: Boolean(patient.opdCompleted),
      opdBilled: Boolean(patient.opdBilled),
      packageCompleted: Boolean(patient.packageCompleted),
      stage: String(patient.stage ?? ""),
    },
  });

  return evalSummary.hasIncompletePackage;
}

function resolveEffectiveStage(patient: Record<string, any>): Stage {
  const hasActiveIpd = hasActiveAdmissionRecord(patient);
  if (hasActiveIpd) {
    return "ipd";
  }

  const rawStage = String(patient.stage ?? "").trim().toLowerCase();
  const baseStage: Stage = rawStage in STAGE_META ? (rawStage as Stage) : "registered";

  // If an OPD bill was already issued and the patient is not admitted in IPD
  // and has no incomplete OPD package, treat them as discharged.
  const billedTotal = Number(patient.billedTotal ?? 0);
  const opdFeeTotal = Number(patient.opdFeeTotal ?? 0);
  const hasIncompletePkg = hasIncompleteOpdPackageForPatient(patient);
  if (baseStage === "opd" && !hasIncompletePkg && (billedTotal > 0 || opdFeeTotal > 0)) {
    return "discharged";
  }

  return baseStage;
}

export default function Patients() {
  const { user } = useAuth();
  const canAct = canPerformActivity(user?.role);

  const search = useSearch();
  const [, navigate] = useLocation();
  const [stageFilter, setStageFilter] = useState<"all" | Stage>(() =>
    resolveInitialStage(search),
  );
  const [queryText, setQueryText] = useState("");
  const [admitPatient, setAdmitPatient] = useState<{
    id: string;
    fullName: string;
  } | null>(null);

  useEffect(() => {
    const nextStage = resolveInitialStage(search);
    setStageFilter(nextStage);
    try {
      window.sessionStorage.removeItem(PENDING_STAGE_KEY);
      delete (window as unknown as Record<string, unknown>)[PENDING_STAGE_KEY];
    } catch {
      // ignore
    }
  }, [search]);

  useEffect(() => {
    function handleStageEvent(event: Event) {
      const custom = event as CustomEvent<string>;
      const parsed = parseStageValue(custom.detail);
      if (parsed) {
        setStageFilter(parsed);
      }
    }
    window.addEventListener("clinic:stage-change", handleStageEvent);
    return () => window.removeEventListener("clinic:stage-change", handleStageEvent);
  }, []);

  function handleSelectStage(next: "all" | Stage) {
    setStageFilter(next);
    navigate(next === "all" ? "/patients" : `/patients?stage=${next}`, { replace: true });
  }

  const patientsQuery = trpc.patients.list.useQuery(undefined, { staleTime: 30_000 });
  const settings = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const currency = settings.data?.currency ?? "NPR";

  const patientsWithStage = useMemo(() => {
    const list = patientsQuery.data ?? [];
    return list.map((patient) => {
      const record = patient as Record<string, any>;
      const effectiveStage = resolveEffectiveStage(record);
      const hasIncompletePkg = hasIncompleteOpdPackageForPatient(record);
      const blockRegisterPackage = hasIncompletePkg && effectiveStage !== "ipd";
      return {
        patient,
        effectiveStage,
        blockRegisterPackage,
      };
    });
  }, [patientsQuery.data]);

  const stageCounts = useMemo(() => {
    const counts: Record<"all" | Stage, number> = {
      all: patientsWithStage.length,
      registered: 0,
      opd: 0,
      ipd: 0,
      discharged: 0,
    };
    for (const item of patientsWithStage) {
      if (STAGES.includes(item.effectiveStage)) {
        counts[item.effectiveStage] += 1;
      }
    }
    return counts;
  }, [patientsWithStage]);

  const filteredPatients = useMemo(() => {
    const normalizedSearch = queryText.trim().toLowerCase();

    return patientsWithStage
      .filter(({ patient, effectiveStage }) => {
        if (stageFilter !== "all" && effectiveStage !== stageFilter) {
          return false;
        }

        if (!normalizedSearch) return true;

        return (
          String(patient.fullName ?? "").toLowerCase().includes(normalizedSearch) ||
          String(patient.code ?? "").toLowerCase().includes(normalizedSearch) ||
          String(patient.phone ?? "").toLowerCase().includes(normalizedSearch)
        );
      })
      .map(({ patient, effectiveStage, blockRegisterPackage }) => ({
        patient,
        effectiveStage,
        blockRegisterPackage,
      }));
  }, [patientsWithStage, stageFilter, queryText]);

  if (patientsQuery.isLoading) {
    return (
      <div className="mx-auto max-w-[1520px] space-y-2 p-3">
        <SkeletonList rows={5} />
      </div>
    );
  }

  if (patientsQuery.isError) {
    return (
      <div className="mx-auto max-w-[1520px] space-y-2 p-3">
        <ErrorState
          message={patientsQuery.error.message}
          onRetry={() => patientsQuery.refetch()}
        />
      </div>
    );
  }

  const returnPath = stageFilter === "all" ? "/patients" : `/patients?stage=${stageFilter}`;

  return (
    <div className="mx-auto max-w-[1520px] space-y-2.5 px-2 py-2 sm:px-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2">
        <div className="flex items-center gap-2">
          <Users className="size-4 text-muted-foreground" />
          <div>
            <h1 className="font-display text-base font-bold leading-tight">
              Patients{stageFilter !== "all" ? ` · ${STAGE_META[stageFilter].label}` : ""}
            </h1>
            <p className="text-xs text-muted-foreground">
              Showing {filteredPatients.length} of {patientsWithStage.length} patients
            </p>
          </div>
        </div>

        {canAct && (
          <Button asChild size="sm" className="h-7 gap-1 px-2.5 text-xs">
            <Link to="/patients/new">
              <Plus className="size-3.5" /> New patient
            </Link>
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2">
        <div className="flex flex-wrap items-center gap-1">
          {STAGE_FILTERS.map((item) => {
            const active = stageFilter === item.value;
            const count = stageCounts[item.value] ?? 0;
            return (
              <Button
                key={item.value}
                type="button"
                size="sm"
                variant={active ? "default" : "outline"}
                className="h-6 gap-1 px-2.5 text-xs"
                onClick={() => handleSelectStage(item.value)}
              >
                <span>{item.label}</span>
                <span className="tabular-nums opacity-80">({count})</span>
              </Button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search name, code, or phone..."
            className="h-7 pl-8 text-xs"
          />
        </div>
      </div>

      {filteredPatients.length === 0 ? (
        <EmptyState
          title="No matching patients"
          body="Try clearing the search query or switching the stage filter."
        />
      ) : (
        <div className="divide-y rounded-xl border bg-card">
          {filteredPatients.map(({ patient, effectiveStage, blockRegisterPackage }) => {
            const meta = STAGE_META[effectiveStage];
            const registerPackageHref = buildRegisterPackageHref({
              patientId: String(patient.id),
              patientName: String(patient.fullName ?? ""),
              returnTo: returnPath,
            });

            return (
              <div
                key={patient.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-secondary/20"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                      to={`/patients/${patient.id}`}
                      className="font-display text-sm font-bold hover:underline"
                    >
                      {patient.fullName}
                    </Link>
                    <Pill tone={meta.tone} className="px-1.5 py-0 text-[0.62rem]">
                      {meta.label}
                    </Pill>
                  </div>
                  <p className="text-[0.68rem] text-muted-foreground">
                    {patient.code}
                    {patient.registeredAt ? ` · ${formatDate(patient.registeredAt)}` : ""}
                    {patient.phone ? ` · ${patient.phone}` : ""}
                  </p>
                </div>

                <div className="flex items-center gap-2 sm:gap-3 tabular-nums">
                  <div className="text-right">
                    <p className="text-[0.6rem] text-muted-foreground uppercase">Due</p>
                    <p className="font-bold text-rose-600">
                      {money(Number(patient.due ?? 0), currency)}
                    </p>
                  </div>
                  {canAct && (
                    <Button
                      asChild={!blockRegisterPackage}
                      disabled={blockRegisterPackage}
                      size="sm"
                      variant="outline"
                      title={
                        blockRegisterPackage
                          ? "Complete all days and issue OPD bill before registering a new package"
                          : "Register package"
                      }
                      className="h-6 gap-1 px-2 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {blockRegisterPackage ? (
                        <span className="inline-flex items-center gap-1">
                          <PackagePlus className="size-3" /> Register package
                        </span>
                      ) : (
                        <Link to={registerPackageHref}>
                          <PackagePlus className="size-3" /> Register package
                        </Link>
                      )}
                    </Button>
                  )}
                  {canAct && effectiveStage !== "ipd" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 gap-1 px-2 text-xs"
                      onClick={() =>
                        setAdmitPatient({
                          id: String(patient.id),
                          fullName: String(patient.fullName ?? "Patient"),
                        })
                      }
                    >
                      <Plus className="size-3" /> Admit IPD
                    </Button>
                  )}
                  <Button asChild size="sm" variant="outline" className="h-6 px-2 text-xs">
                    <Link to={`/patients/${patient.id}`}>Open</Link>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {canAct && admitPatient && (
        <AdmitDialog
          open
          onClose={() => setAdmitPatient(null)}
          patientId={admitPatient.id}
          patientName={admitPatient.fullName}
          currency={currency}
          defaultRateWithFood={Number(settings.data?.defaultRateWithFood ?? 0)}
          defaultRateWithoutFood={Number(settings.data?.defaultRateWithoutFood ?? 0)}
          canManageRoomOptions={user?.role === "owner"}
          onDone={() => {
            patientsQuery.refetch();
            setAdmitPatient(null);
          }}
        />
      )}
    </div>
  );
}