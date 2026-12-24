import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Loader2,
  PhoneCall,
  Search,
  UserCheck,
  UserPlus,
  X,
} from "lucide-react";
import { trpc } from "@/_core/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Panel } from "@/components/clinic/ui";
import { Select, Textarea } from "@/components/clinic/form";

type ExistingPatientCandidate = {
  id: string;
  code?: string | null;
  fullName?: string | null;
  name?: string | null;
  age?: number | null;
  sex?: string | null;
  phone?: string | null;
  address?: string | null;
  stage?: string | null;
};

type ParsedSubmitError = {
  message: string;
  isActiveOpdPackage: boolean;
  isDuplicatePhone: boolean;
  code?: string;
};

function normalizePhone(rawPhone: string | null | undefined): string {
  const digits = String(rawPhone ?? "").replace(/\D+/g, "");
  if (!digits) return "";
  if (digits.startsWith("977") && digits.length > 10) {
    return digits.slice(3);
  }
  return digits;
}

function extractPatientList(raw: unknown): ExistingPatientCandidate[] {
  if (Array.isArray(raw)) return raw as ExistingPatientCandidate[];
  if (Array.isArray((raw as { patients?: unknown })?.patients)) {
    return (raw as { patients: ExistingPatientCandidate[] }).patients;
  }
  if (Array.isArray((raw as { items?: unknown })?.items)) {
    return (raw as { items: ExistingPatientCandidate[] }).items;
  }
  return [];
}

function parseSubmitError(
  err: unknown,
  fallback = "Could not complete the request.",
): ParsedSubmitError {
  if (!err || typeof err !== "object") {
    return { message: fallback, isActiveOpdPackage: false, isDuplicatePhone: false };
  }

  const e = err as {
    message?: unknown;
    data?: {
      code?: unknown;
      reason?: unknown;
      appErrorCode?: unknown;
      cause?: { code?: unknown; reason?: unknown };
    };
    cause?: { code?: unknown; reason?: unknown };
  };

  const message =
    typeof e.message === "string" && e.message.trim()
      ? e.message.trim()
      : fallback;

  const rawCode =
    e.data?.appErrorCode ??
    e.data?.cause?.code ??
    e.data?.cause?.reason ??
    e.data?.reason ??
    e.cause?.code ??
    e.cause?.reason;

  const code = typeof rawCode === "string" && rawCode.trim() ? rawCode.trim() : undefined;

  const isActiveOpdPackage =
    code === "ACTIVE_OPD_PACKAGE" ||
    code === "active_opd_package" ||
    /cannot admit patient to ipd while opd package/i.test(message);

  const isDuplicatePhone =
    code === "DUPLICATE_PHONE" ||
    code === "duplicate_phone" ||
    /already registered|duplicate.*phone|phone.*already exists|contact number.*exists/i.test(
      message,
    );

  return {
    message,
    isActiveOpdPackage,
    isDuplicatePhone,
    code,
  };
}

export default function NewPatient() {
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const [fullName, setFullName] = useState("");
  const [age, setAge] = useState("");
  const [sex, setSex] = useState<"male" | "female" | "other" | "">("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [complaint, setComplaint] = useState("");
  const [notes, setNotes] = useState("");
  const [errorState, setErrorState] = useState<ParsedSubmitError | null>(null);

  const trimmedName = fullName.trim();
  const normalizedInputPhone = useMemo(() => normalizePhone(phone), [phone]);

  const shouldLookupPatients =
    trimmedName.length >= 2 || normalizedInputPhone.length >= 6;

  const patientsQuery = trpc.patients.list.useQuery(undefined, {
    enabled: shouldLookupPatients,
    staleTime: 30_000,
  });

  const allPatients = useMemo<ExistingPatientCandidate[]>(
    () => extractPatientList(patientsQuery.data),
    [patientsQuery.data],
  );

  const duplicatePhonePatients = useMemo<ExistingPatientCandidate[]>(() => {
    if (normalizedInputPhone.length < 6) return [];
    return allPatients.filter(
      (p) => normalizePhone(p.phone) === normalizedInputPhone,
    );
  }, [allPatients, normalizedInputPhone]);

  const hasDuplicatePhone = duplicatePhonePatients.length > 0;

  const matchingPatients = useMemo<ExistingPatientCandidate[]>(() => {
    if (trimmedName.length < 2) return [];
    const needle = trimmedName.toLowerCase();
    return allPatients
      .filter((p) => {
        const pName = String(p.fullName ?? p.name ?? "").toLowerCase();
        const pCode = String(p.code ?? "").toLowerCase();
        const pPhone = String(p.phone ?? "").toLowerCase();
        return (
          pName.includes(needle) ||
          pCode.includes(needle) ||
          pPhone.includes(needle)
        );
      })
      .slice(0, 6);
  }, [allPatients, trimmedName]);

  const create = trpc.patients.create.useMutation({
    onSuccess: async (row) => {
      setErrorState(null);
      await Promise.all([
        utils.patients.list.invalidate(),
        utils.dashboard.clinic.invalidate(),
        utils.accounting.overview.invalidate(),
        utils.accounting.ledgers.invalidate(),
      ]);
      navigate(`/patients/${row.id}`);
    },
    onError: (e) => {
      setErrorState(parseSubmitError(e, "Could not register patient."));
    },
  });

  function openFreshPackagePage(match: ExistingPatientCandidate) {
    const displayName = String(match.fullName ?? match.name ?? "").trim();
    const params = new URLSearchParams();
    if (displayName) params.set("name", displayName);
    const qs = params.toString();
    navigate(`/patients/${match.id}/register-package${qs ? `?${qs}` : ""}`);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setErrorState(null);

    if (fullName.trim().length < 2) {
      setErrorState({
        message: "Enter the patient's full name.",
        isActiveOpdPackage: false,
        isDuplicatePhone: false,
      });
      return;
    }

    if (hasDuplicatePhone) {
      const existing = duplicatePhonePatients[0];
      const existingName = String(existing?.fullName ?? existing?.name ?? "Existing patient");
      const existingCode = existing?.code ? ` (${existing.code})` : "";
      setErrorState({
        message: `Contact number already belongs to ${existingName}${existingCode}. Duplicate patient registration is blocked.`,
        isActiveOpdPackage: false,
        isDuplicatePhone: true,
        code: "DUPLICATE_PHONE",
      });
      return;
    }

    const parsedAge = age.trim() ? Number(age) : null;
    if (parsedAge !== null && (!Number.isFinite(parsedAge) || parsedAge < 0 || parsedAge > 130)) {
      setErrorState({
        message: "Enter a valid age between 0 and 130.",
        isActiveOpdPackage: false,
        isDuplicatePhone: false,
      });
      return;
    }

    create.mutate({
      fullName: fullName.trim(),
      age: parsedAge !== null ? Math.trunc(parsedAge) : null,
      sex: sex || null,
      phone: phone.trim() || null,
      address: address.trim() || null,
      complaint: complaint.trim() || null,
      notes: notes.trim() || null,
    });
  }

  const primaryMatchedPatient =
    duplicatePhonePatients[0] ?? matchingPatients[0] ?? null;

  return (
    <div className="mx-auto max-w-4xl space-y-2.5 text-xs">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => navigate("/clinic")}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-semibold text-muted-foreground transition hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" /> Back to board
          </button>
          <div>
            <h1 className="font-display text-base font-bold leading-tight tracking-tight">
              Register a patient
            </h1>
            <p className="text-[11px] text-muted-foreground">
              Only Full name is required — fill the rest as you have it, or select an existing patient to register a new OPD package.
            </p>
          </div>
        </div>
      </div>

      <form onSubmit={submit} className="space-y-2.5">
        <Panel
          title="Patient & clinical details"
          hint="All fields in one compact view — appears on their card and bill."
        >
          <div className="space-y-2.5">
            {/* Row 1: Full Name, Age, Sex, Phone */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
              <div className="sm:col-span-5">
                <Field
                  label="Full name *"
                  htmlFor="p-name"
                  error={!fullName.trim() && errorState ? "Required" : null}
                >
                  <div className="relative">
                    <Input
                      id="p-name"
                      value={fullName}
                      onChange={(e) => {
                        setErrorState(null);
                        setFullName(e.target.value);
                      }}
                      placeholder="e.g. Sita Sharma"
                      autoComplete="name"
                      className="h-8 pr-12 text-xs"
                      required
                    />
                    <div className="absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-1">
                      {fullName && (
                        <button
                          type="button"
                          onClick={() => setFullName("")}
                          aria-label="Clear name"
                          className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
                        >
                          <X className="size-3" />
                        </button>
                      )}
                      <Search className="size-3 text-muted-foreground" />
                    </div>
                  </div>
                </Field>

                {trimmedName.length >= 2 && (
                  <div className="mt-1.5 rounded-lg border border-border bg-secondary/40 p-2">
                    <div className="mb-1 flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1 text-[10.5px] font-semibold text-foreground">
                        <UserCheck className="size-3 text-primary" />
                        Already registered ({matchingPatients.length})
                      </span>
                      {patientsQuery.isFetching && (
                        <Loader2 className="size-3 animate-spin text-muted-foreground" />
                      )}
                    </div>

                    {matchingPatients.length === 0 ? (
                      <p className="py-0.5 text-[10.5px] text-muted-foreground">
                        No existing patient found for &ldquo;{trimmedName}&rdquo;.
                      </p>
                    ) : (
                      <ul className="max-h-40 space-y-1 overflow-y-auto">
                        {matchingPatients.map((match) => {
                          const displayName = String(match.fullName ?? match.name ?? "Unnamed");
                          const metaParts = [
                            match.code ? `#${match.code}` : null,
                            match.age != null ? `${match.age}y` : null,
                            match.sex || null,
                            match.phone || null,
                            match.address || null,
                          ]
                            .filter(Boolean)
                            .join(" · ");

                          return (
                            <li
                              key={match.id}
                              onClick={() => openFreshPackagePage(match)}
                              className="flex cursor-pointer items-center justify-between gap-2 rounded-md border bg-background px-2 py-1.5 transition hover:border-primary/50 hover:bg-secondary/30"
                            >
                              <div className="min-w-0 flex-1">
                                <span className="block truncate text-[11px] font-semibold text-foreground">
                                  {displayName}
                                </span>
                                {metaParts && (
                                  <p className="truncate text-[10px] text-muted-foreground">
                                    {metaParts}
                                  </p>
                                )}
                              </div>

                              <Button
                                type="button"
                                size="sm"
                                className="h-6 shrink-0 gap-1 px-2 text-[10.5px]"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openFreshPackagePage(match);
                                }}
                              >
                                New OPD Package <ArrowUpRight className="size-3" />
                              </Button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="sm:col-span-2">
                <Field label="Age (Yrs)" htmlFor="p-age">
                  <Input
                    id="p-age"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={130}
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                    placeholder="42"
                    className="h-8 text-xs"
                  />
                </Field>
              </div>

              <div className="sm:col-span-2">
                <Field label="Sex" htmlFor="p-sex">
                  <Select
                    id="p-sex"
                    value={sex}
                    onChange={(e) => setSex(e.target.value as typeof sex)}
                    className="h-8 text-xs"
                  >
                    <option value="">Not specified</option>
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                    <option value="other">Other</option>
                  </Select>
                </Field>
              </div>

              <div className="sm:col-span-3">
                <Field
                  label="Phone"
                  htmlFor="p-phone"
                  error={
                    hasDuplicatePhone ? "Already registered" : undefined
                  }
                >
                  <Input
                    id="p-phone"
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => {
                      setErrorState(null);
                      setPhone(e.target.value);
                    }}
                    placeholder="98XXXXXXXX"
                    autoComplete="tel"
                    aria-invalid={hasDuplicatePhone}
                    className={
                      hasDuplicatePhone
                        ? "h-8 border-destructive text-xs focus-visible:ring-destructive/40"
                        : "h-8 text-xs"
                    }
                  />
                </Field>

                {hasDuplicatePhone && (
                  <div className="mt-1.5 rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-[10.5px] text-destructive">
                    <div className="flex items-center gap-1 font-semibold">
                      <PhoneCall className="size-3 shrink-0" />
                      <span>Contact number already registered:</span>
                    </div>
                    <ul className="mt-1 space-y-1">
                      {duplicatePhonePatients.slice(0, 3).map((match) => {
                        const displayName = String(
                          match.fullName ?? match.name ?? "Unnamed patient",
                        );
                        return (
                          <li
                            key={match.id}
                            className="flex items-center justify-between gap-1.5 rounded bg-background/90 px-2 py-1 text-foreground"
                          >
                            <span className="truncate font-medium">
                              {displayName}
                              {match.code ? ` (${match.code})` : ""}
                            </span>
                            <button
                              type="button"
                              onClick={() => openFreshPackagePage(match)}
                              className="shrink-0 font-semibold text-primary underline hover:opacity-80"
                            >
                              New package
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            </div>

            {/* Row 2: Address & Presenting Complaint */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
              <div className="sm:col-span-5">
                <Field label="Address" htmlFor="p-address">
                  <Input
                    id="p-address"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Town / area"
                    className="h-8 text-xs"
                  />
                </Field>
              </div>

              <div className="sm:col-span-7">
                <Field label="Presenting complaint" htmlFor="p-complaint">
                  <Input
                    id="p-complaint"
                    value={complaint}
                    onChange={(e) => setComplaint(e.target.value)}
                    placeholder="e.g. Low back pain, right knee stiffness"
                    className="h-8 text-xs"
                  />
                </Field>
              </div>
            </div>

            {/* Row 3: Clinical Notes */}
            <div>
              <Field
                label="Notes"
                htmlFor="p-notes"
                hint="History, red flags, allergies, referring doctor (optional)"
              >
                <Textarea
                  id="p-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional clinical history, allergies, or referring doctor..."
                  className="min-h-[54px] text-xs"
                />
              </Field>
            </div>
          </div>
        </Panel>

        {errorState && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>{errorState.message}</span>
            </div>

            {(errorState.isActiveOpdPackage || errorState.isDuplicatePhone) &&
              primaryMatchedPatient && (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 gap-1 border-destructive/40 bg-background px-2 text-[10.5px] text-destructive hover:bg-destructive/10"
                    onClick={() => navigate(`/patients/${primaryMatchedPatient.id}`)}
                  >
                    Open patient record <ArrowUpRight className="size-3" />
                  </Button>
                  {errorState.isDuplicatePhone && (
                    <Button
                      type="button"
                      size="sm"
                      className="h-6 gap-1 px-2 text-[10.5px]"
                      onClick={() => openFreshPackagePage(primaryMatchedPatient)}
                    >
                      New OPD Package <ArrowUpRight className="size-3" />
                    </Button>
                  )}
                </div>
              )}
          </div>
        )}

        {/* Compact Action Bar */}
        <div className="flex items-center justify-end gap-2 pt-0.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 rounded-lg px-4 text-xs"
            onClick={() => navigate("/clinic")}
            disabled={create.isPending}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            className="h-8 rounded-lg px-5 text-xs"
            disabled={create.isPending || hasDuplicatePhone}
          >
            {create.isPending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <UserPlus className="size-3.5" />
            )}
            Register patient
          </Button>
        </div>
      </form>
    </div>
  );
}