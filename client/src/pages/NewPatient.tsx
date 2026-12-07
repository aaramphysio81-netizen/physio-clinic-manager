import { useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, Loader2, UserPlus } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Panel } from "@/components/clinic/ui";
import { Select, Textarea } from "@/components/clinic/form";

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
  const [error, setError] = useState<string | null>(null);

  const create = trpc.patients.create.useMutation({
    onSuccess: async (row) => {
      await Promise.all([
        utils.patients.list.invalidate(),
        utils.dashboard.clinic.invalidate(),
      ]);
      navigate(`/patients/${row.id}`);
    },
    onError: (e) => setError(e.message),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (fullName.trim().length < 2) {
      setError("Enter the patient's full name.");
      return;
    }
    create.mutate({
      fullName: fullName.trim(),
      age: age.trim() ? Number(age) : null,
      sex: sex || null,
      phone: phone.trim() || null,
      address: address.trim() || null,
      complaint: complaint.trim() || null,
      notes: notes.trim() || null,
    });
  }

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
              Only Full name is required — fill the rest as you have it, then choose OPD or IPD on the next screen.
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
                  error={!fullName.trim() && error ? "Required" : null}
                >
                  <Input
                    id="p-name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Sita Sharma"
                    autoComplete="name"
                    className="h-8 text-xs"
                    required
                  />
                </Field>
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
                <Field label="Phone" htmlFor="p-phone">
                  <Input
                    id="p-phone"
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="98XXXXXXXX"
                    autoComplete="tel"
                    className="h-8 text-xs"
                  />
                </Field>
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

        {error && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
            {error}
          </p>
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
            disabled={create.isPending}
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