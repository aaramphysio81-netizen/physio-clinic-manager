import { useEffect, useMemo, useState } from "react";
import { Link, useSearch } from "wouter";
import { Plus, Search, Users } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, Pill, SkeletonList } from "@/components/clinic/ui";
import { STAGE_META, formatDate, money, type Stage } from "@shared/clinic";

const STAGE_FILTERS: Array<{ value: "all" | Stage; label: string }> = [
  { value: "all", label: "All" },
  { value: "registered", label: "Registered" },
  { value: "opd", label: "OPD" },
  { value: "ipd", label: "IPD" },
  { value: "discharged", label: "Discharged" },
];

function parseStageFromSearch(searchString: string): "all" | Stage {
  const raw = new URLSearchParams(searchString).get("stage")?.trim().toLowerCase();
  if (raw && raw in STAGE_META) {
    return raw as Stage;
  }
  return "all";
}

export default function Patients() {
  const search = useSearch();
  const [stageFilter, setStageFilter] = useState<"all" | Stage>(() => parseStageFromSearch(search));
  const [queryText, setQueryText] = useState("");

  useEffect(() => {
    setStageFilter(parseStageFromSearch(search));
  }, [search]);

  const patientsQuery = trpc.patients.list.useQuery(undefined, { staleTime: 30_000 });
  const settings = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const currency = settings.data?.currency ?? "NPR";

  const filteredPatients = useMemo(() => {
    const list = patientsQuery.data ?? [];
    const normalizedSearch = queryText.trim().toLowerCase();

    return list.filter((patient) => {
      const patientStage =
        (patient.stage as Stage) in STAGE_META ? (patient.stage as Stage) : "registered";

      if (stageFilter !== "all" && patientStage !== stageFilter) {
        return false;
      }

      if (!normalizedSearch) return true;

      return (
        String(patient.fullName ?? "").toLowerCase().includes(normalizedSearch) ||
        String(patient.code ?? "").toLowerCase().includes(normalizedSearch) ||
        String(patient.phone ?? "").toLowerCase().includes(normalizedSearch)
      );
    });
  }, [patientsQuery.data, stageFilter, queryText]);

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
              Showing {filteredPatients.length} of {(patientsQuery.data ?? []).length} patients
            </p>
          </div>
        </div>

        <Button asChild size="sm" className="h-7 gap-1 px-2.5 text-xs">
          <Link to="/patients/new">
            <Plus className="size-3.5" /> New patient
          </Link>
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2">
        <div className="flex flex-wrap items-center gap-1">
          {STAGE_FILTERS.map((item) => {
            const active = stageFilter === item.value;
            return (
              <Button
                key={item.value}
                type="button"
                size="sm"
                variant={active ? "default" : "outline"}
                className="h-6 px-2.5 text-xs"
                onClick={() => setStageFilter(item.value)}
              >
                {item.label}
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
          {filteredPatients.map((patient) => {
            const st: Stage =
              (patient.stage as Stage) in STAGE_META
                ? (patient.stage as Stage)
                : "registered";
            const meta = STAGE_META[st];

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

                <div className="flex items-center gap-3 tabular-nums">
                  <div className="text-right">
                    <p className="text-[0.6rem] text-muted-foreground uppercase">Due</p>
                    <p className="font-bold text-rose-600">
                      {money(Number(patient.due ?? 0), currency)}
                    </p>
                  </div>
                  <Button asChild size="sm" variant="outline" className="h-6 px-2 text-xs">
                    <Link to={`/patients/${patient.id}`}>Open</Link>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}