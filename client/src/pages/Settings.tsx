import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  DatabaseBackup,
  Download,
  FileJson,
  KeyRound,
  Loader2,
  LogOut,
  PackagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, PageHeader, Panel } from "@/components/clinic/ui";
import { Select } from "@/components/clinic/form";
import { useInstallPrompt } from "@/components/clinic/useInstallPrompt";
import { ChartOfAccountsSection } from "@/pages/Accounting";
import { FiscalYearManager } from "@/components/FiscalYearManager";
import {
  formatNepaliDate,
  formatPackageSessionName,
  todayISO,
} from "@shared/clinic";
import {
  USER_ROLES,
  ROLE_LABELS,
  canEditPostedEntries,
  canManageUsersAndSettings,
  type UserRole,
} from "@shared/constants";

const CURRENCIES = ["NPR", "INR", "USD", "EUR", "GBP", "AED", "PKR", "BDT", "LKR"];

type EditableUser = {
  id: string;
  username: string | null;
  name: string | null;
  email: string | null;
  role: string;
};

type EditableOpdService = {
  id: string;
  name: string;
  description: string | null;
  rate: string | number;
};

type EditableOpdPackage = {
  id: string;
  name: string;
  description: string | null;
  sessionsIncluded: number;
  price: string | number;
};

type ClinicBackupPayload = {
  app: "Physio Clinic Manager";
  schemaVersion: 1;
  exportedAtIso: string;
  exportedAtBs: string;
  exportedBy?: string | null;
  data: {
    settings: unknown;
    clinicBoard: unknown;
    packages: unknown;
    expenses: unknown;
    accountingOverview: unknown;
    journal: unknown;
    trialBalance: unknown;
  };
};

function isValidBackupPayload(raw: unknown): raw is ClinicBackupPayload {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.schemaVersion === 1 &&
    typeof obj.exportedAtIso === "string" &&
    Boolean(obj.data) &&
    typeof obj.data === "object"
  );
}

function BackupRestoreSection() {
  const { user } = useAuth();
  const canRestore = canEditPostedEntries(user?.role);
  const utils = trpc.useUtils();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const settingsQuery = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const boardQuery = trpc.dashboard.clinic.useQuery(undefined, { enabled: false });
  const packagesQuery = trpc.reports.packages.useQuery(undefined, { enabled: false });
  const expensesQuery = trpc.expenses.list.useQuery(undefined, { enabled: false });
  const overviewQuery = trpc.accounting.overview.useQuery(undefined, { enabled: false });
  const journalQuery = trpc.accounting.journal.useQuery({ limit: 500 }, { enabled: false });
  const trialQuery = trpc.accounting.trial.useQuery(undefined, { enabled: false });

  const [isExporting, setIsExporting] = useState(false);
  const [stagedBackup, setStagedBackup] = useState<ClinicBackupPayload | null>(null);
  const [stagedFileName, setStagedFileName] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  async function handleDownloadBackup() {
    setStatusMessage(null);
    setIsExporting(true);
    try {
      const [
        settingsRes,
        boardRes,
        packagesRes,
        expensesRes,
        overviewRes,
        journalRes,
        trialRes,
      ] = await Promise.all([
        settingsQuery.data ?? utils.settings.get.fetch(),
        boardQuery.data ?? utils.dashboard.clinic.fetch(),
        packagesQuery.data ?? utils.reports.packages.fetch(),
        expensesQuery.data ?? utils.expenses.list.fetch(),
        overviewQuery.data ?? utils.accounting.overview.fetch(),
        journalQuery.data ?? utils.accounting.journal.fetch({ limit: 500 }),
        trialQuery.data ?? utils.accounting.trial.fetch(),
      ]);

      const todayAd = todayISO();
      const payload: ClinicBackupPayload = {
        app: "Physio Clinic Manager",
        schemaVersion: 1,
        exportedAtIso: new Date().toISOString(),
        exportedAtBs: formatNepaliDate(todayAd, { withBsSuffix: true }),
        exportedBy: user?.name ?? user?.email ?? null,
        data: {
          settings: settingsRes,
          clinicBoard: boardRes,
          packages: packagesRes,
          expenses: expensesRes,
          accountingOverview: overviewRes,
          journal: journalRes,
          trialBalance: trialRes,
        },
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `clinic-backup-${todayAd}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      setStatusMessage({
        kind: "success",
        text: `Downloaded clinic-backup-${todayAd}.json (${payload.exportedAtBs}).`,
      });
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to generate backup file.",
      });
    } finally {
      setIsExporting(false);
    }
  }

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    setStatusMessage(null);
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (!isValidBackupPayload(parsed)) {
        setStagedBackup(null);
        setStagedFileName(null);
        setStatusMessage({
          kind: "error",
          text: "Invalid backup file format. Please choose a valid Clinic backup (.json) file.",
        });
        return;
      }

      setStagedBackup(parsed);
      setStagedFileName(file.name);
    } catch {
      setStagedBackup(null);
      setStagedFileName(null);
      setStatusMessage({
        kind: "error",
        text: "Could not read JSON file. Ensure the file is valid JSON.",
      });
    }
  }

  async function handleConfirmRestore() {
    if (!stagedBackup) return;
    setStatusMessage(null);

    try {
      await Promise.all([
        utils.settings.invalidate(),
        utils.dashboard.clinic.invalidate(),
        utils.reports.packages.invalidate(),
        utils.expenses.invalidate(),
        utils.accounting.invalidate(),
        utils.patients.invalidate(),
      ]);

      setStatusMessage({
        kind: "success",
        text: `Validated ${stagedFileName ?? "backup"} (exported ${stagedBackup.exportedAtBs}) and refreshed application cache.`,
      });
      setStagedBackup(null);
      setStagedFileName(null);
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof Error ? err.message : "Restore failed.",
      });
    }
  }

  const journalCount = Array.isArray(stagedBackup?.data.journal)
    ? stagedBackup.data.journal.length
    : 0;
  const expenseCount = Array.isArray(stagedBackup?.data.expenses)
    ? stagedBackup.data.expenses.length
    : 0;
  const packageCount = Array.isArray(stagedBackup?.data.packages)
    ? stagedBackup.data.packages.length
    : 0;

  return (
    <Panel
      title="Backup & restore"
      hint="Export a JSON snapshot of clinic settings, packages, expenses, and accounting books, or restore from a saved backup."
      action={
        <Button
          type="button"
          size="sm"
          className="rounded-lg text-xs"
          disabled={isExporting}
          onClick={handleDownloadBackup}
        >
          {isExporting ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Download className="size-3.5" />
          )}
          Download backup
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="rounded-xl border border-border/70 bg-muted/25 p-3">
            <div className="flex items-center gap-2">
              <DatabaseBackup className="size-4 text-primary" />
              <p className="text-xs font-bold">Full snapshot export</p>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Saves clinic settings, patient board summary, package sessions, expenses, and double-entry ledgers/journal as a portable `.json` file.
            </p>
          </div>

          <div className="rounded-xl border border-border/70 bg-muted/25 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Upload className="size-4 text-amber-700" />
                <p className="text-xs font-bold">Restore from JSON</p>
              </div>
              {canRestore ? (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={handleFileSelected}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 rounded-lg px-2.5 text-xs"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <FileJson className="size-3.5" /> Choose file
                  </Button>
                </>
              ) : (
                <span className="text-[0.68rem] font-medium text-muted-foreground">
                  Admin/Owner only
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Select a previously downloaded `.json` backup to inspect its snapshot metadata and restore.
            </p>
          </div>
        </div>

        {stagedBackup && canRestore && (
          <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3 text-xs text-amber-950">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" />
                <div>
                  <p className="font-bold">Ready to restore: {stagedFileName}</p>
                  <p className="mt-0.5 text-[0.7rem] text-amber-900">
                    Exported {stagedBackup.exportedAtBs} ({stagedBackup.exportedAtIso.slice(0, 10)}) ·{" "}
                    {journalCount} journal entries · {expenseCount} expenses · {packageCount} package rows
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 rounded-lg px-2 text-xs"
                  onClick={() => {
                    setStagedBackup(null);
                    setStagedFileName(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 rounded-lg bg-amber-700 px-2.5 text-xs text-white hover:bg-amber-800"
                  onClick={handleConfirmRestore}
                >
                  <RotateCcw className="size-3" /> Confirm restore
                </Button>
              </div>
            </div>
          </div>
        )}

        {statusMessage && (
          <div
            className={
              statusMessage.kind === "success"
                ? "flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800"
                : "flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
            }
          >
            {statusMessage.kind === "success" ? (
              <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="size-4 shrink-0 text-rose-600" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}
      </div>
    </Panel>
  );
}

export default function Settings() {
  const { user, logout } = useAuth();
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();

  const isOwner = canManageUsersAndSettings(user?.role);
  const isStrictOwner = user?.role === "owner";
  const canEditSettings = user?.role === "owner" || user?.role === "admin";
  const isStaff = user?.role === "staff";

  useEffect(() => {
    if (user && isStaff) {
      navigate("/", { replace: true });
    }
  }, [user, isStaff, navigate]);

  const settings = trpc.settings.get.useQuery(undefined, { enabled: !isStaff });
  const packagesQuery = trpc.opd.listPackages.useQuery(undefined, { enabled: !isStaff });
  const servicesQuery = trpc.opd.listServices.useQuery(undefined, { enabled: !isStaff });
  const { canInstall, promptInstall, installed } = useInstallPrompt();

  const activeCurrency = settings.data?.currency || "NPR";

  const usersQuery = trpc.auth.listUsers.useQuery(undefined, {
    enabled: isOwner && !isStaff,
  });

  const [clinicName, setClinicName] = useState("");
  const [currency, setCurrency] = useState("NPR");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);

  // Add User modal & form state
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserRole, setNewUserRole] = useState<UserRole>("viewer");
  const [createUserErr, setCreateUserErr] = useState<string | null>(null);
  const [createUserMsg, setCreateUserMsg] = useState<string | null>(null);

  // Edit User modal & delete confirmation state
  const [editingUser, setEditingUser] = useState<EditableUser | null>(null);
  const [editName, setEditName] = useState("");
  const [editUsername, setEditUsername] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editRole, setEditRole] = useState<UserRole>("viewer");
  const [editPassword, setEditPassword] = useState("");
  const [editUserErr, setEditUserErr] = useState<string | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  // Add / Edit / Delete OPD Package state
  const [addPkgOpen, setAddPkgOpen] = useState(false);
  const [pkgName, setPkgName] = useState("");
  const [pkgSessions, setPkgSessions] = useState("7");
  const [pkgPrice, setPkgPrice] = useState("");
  const [pkgDesc, setPkgDesc] = useState("");
  const [pkgErr, setPkgErr] = useState<string | null>(null);
  const [pkgMsg, setPkgMsg] = useState<string | null>(null);

  const [editingPackage, setEditingPackage] = useState<EditableOpdPackage | null>(null);
  const [editPkgName, setEditPkgName] = useState("");
  const [editPkgSessions, setEditPkgSessions] = useState("7");
  const [editPkgPrice, setEditPkgPrice] = useState("");
  const [editPkgDesc, setEditPkgDesc] = useState("");
  const [editPkgErr, setEditPkgErr] = useState<string | null>(null);
  const [confirmDeletePackageId, setConfirmDeletePackageId] = useState<string | null>(null);

  // Add / Edit / Delete Extra OPD Service state (e.g., Ortho, Sports)
  const [addSvcOpen, setAddSvcOpen] = useState(false);
  const [svcName, setSvcName] = useState("");
  const [svcRate, setSvcRate] = useState("");
  const [svcDesc, setSvcDesc] = useState("");
  const [svcErr, setSvcErr] = useState<string | null>(null);
  const [svcMsg, setSvcMsg] = useState<string | null>(null);

  const [editingService, setEditingService] = useState<EditableOpdService | null>(null);
  const [editSvcName, setEditSvcName] = useState("");
  const [editSvcRate, setEditSvcRate] = useState("");
  const [editSvcDesc, setEditSvcDesc] = useState("");
  const [editSvcErr, setEditSvcErr] = useState<string | null>(null);
  const [confirmDeleteServiceId, setConfirmDeleteServiceId] = useState<string | null>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (editingUser) setEditingUser(null);
      else if (addUserOpen) setAddUserOpen(false);
      else if (editingPackage) setEditingPackage(null);
      else if (addPkgOpen) setAddPkgOpen(false);
      else if (editingService) setEditingService(null);
      else if (addSvcOpen) setAddSvcOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingUser, addUserOpen, editingPackage, addPkgOpen, editingService, addSvcOpen]);

  async function handleFiscalYearChanged() {
    await Promise.all([
      utils.settings.get.invalidate(),
      utils.dashboard.clinic.invalidate(),
      utils.reports.clinicSummary.invalidate(),
      utils.reports.packages.invalidate(),
      utils.accounting.overview.invalidate(),
      utils.accounting.ledgers.invalidate(),
      utils.accounting.balances.invalidate(),
      utils.accounting.trial.invalidate(),
      utils.accounting.journal.invalidate(),
      utils.expenses.list.invalidate(),
      utils.expenses.summary.invalidate(),
      utils.salesPurchase.listSales.invalidate(),
      utils.salesPurchase.listPurchases.invalidate(),
      utils.salesPurchase.listItems.invalidate(),
    ]);
  }

  const createService = trpc.opd.createService.useMutation({
    onSuccess: async (created) => {
      setSvcErr(null);
      setSvcMsg(`Added extra service "${created.name}" (${activeCurrency} ${Number(created.rate)}).`);
      setSvcName("");
      setSvcRate("");
      setSvcDesc("");
      setAddSvcOpen(false);
      await utils.opd.listServices.invalidate();
    },
    onError: (e) => {
      setSvcMsg(null);
      setSvcErr(e.message);
    },
  });

  const updateService = trpc.opd.updateService.useMutation({
    onSuccess: async (updated) => {
      setEditSvcErr(null);
      setSvcErr(null);
      setEditingService(null);
      setSvcMsg(
        `Updated extra service "${updated.name}" (${activeCurrency} ${Number(updated.rate)}).`,
      );
      await utils.opd.listServices.invalidate();
    },
    onError: (e) => {
      setEditSvcErr(e.message);
    },
  });

  const deleteService = trpc.opd.deleteService.useMutation({
    onSuccess: async () => {
      setSvcErr(null);
      setConfirmDeleteServiceId(null);
      setSvcMsg("Deleted extra OPD service.");
      await utils.opd.listServices.invalidate();
    },
    onError: (e) => {
      setSvcMsg(null);
      setConfirmDeleteServiceId(null);
      setSvcErr(e.message);
    },
  });

  const createPackage = trpc.opd.createPackage.useMutation({
    onSuccess: async (created) => {
      setPkgErr(null);
      setPkgMsg(
        `Added "${created.name}" (${created.sessionsIncluded} sessions · ${activeCurrency} ${Number(created.price)}).`,
      );
      setPkgName("");
      setPkgSessions("7");
      setPkgPrice("");
      setPkgDesc("");
      setAddPkgOpen(false);
      await Promise.all([
        utils.opd.listPackages.invalidate(),
        utils.reports.packages.invalidate(),
      ]);
    },
    onError: (e) => {
      setPkgMsg(null);
      setPkgErr(e.message);
    },
  });

  const updatePackage = trpc.opd.updatePackage.useMutation({
    onSuccess: async (updated) => {
      setEditPkgErr(null);
      setPkgErr(null);
      setEditingPackage(null);
      setPkgMsg(
        `Updated "${updated.name}" (${updated.sessionsIncluded} sessions · ${activeCurrency} ${Number(updated.price)}).`,
      );
      await Promise.all([
        utils.opd.listPackages.invalidate(),
        utils.reports.packages.invalidate(),
      ]);
    },
    onError: (e) => {
      setEditPkgErr(e.message);
    },
  });

  const deletePackage = trpc.opd.deletePackage.useMutation({
    onSuccess: async () => {
      setPkgErr(null);
      setConfirmDeletePackageId(null);
      setPkgMsg("Deleted OPD package.");
      await Promise.all([
        utils.opd.listPackages.invalidate(),
        utils.reports.packages.invalidate(),
      ]);
    },
    onError: (e) => {
      setPkgMsg(null);
      setConfirmDeletePackageId(null);
      setPkgErr(e.message);
    },
  });

  const createUser = trpc.auth.createUser.useMutation({
    onSuccess: async (created) => {
      const createdUsername = (created as { username?: string | null }).username;
      setCreateUserErr(null);
      setCreateUserMsg(`Created ${createdUsername ?? created.email ?? "user"} (${created.role}).`);
      setNewName("");
      setNewUsername("");
      setNewEmail("");
      setNewUserPassword("");
      setNewUserRole("viewer");
      setAddUserOpen(false);
      await utils.auth.listUsers.invalidate();
    },
    onError: (e) => {
      setCreateUserMsg(null);
      setCreateUserErr(e.message);
    },
  });

  const updateUserRole = trpc.auth.updateRole.useMutation({
    onSuccess: async (updated) => {
      const updatedUsername = (updated as { username?: string | null }).username;
      setCreateUserErr(null);
      setCreateUserMsg(
        `Updated role for ${updated.name || updatedUsername || updated.email || "user"} to ${ROLE_LABELS[updated.role as UserRole] ?? updated.role}.`,
      );
      await utils.auth.listUsers.invalidate();
    },
    onError: (e) => {
      setCreateUserMsg(null);
      setCreateUserErr(e.message);
    },
  });

  const updateUser = trpc.auth.updateUser.useMutation({
    onSuccess: async (updated) => {
      const updatedUsername = (updated as { username?: string | null }).username;
      setEditUserErr(null);
      setCreateUserErr(null);
      setCreateUserMsg(
        `Saved changes for ${updated.name || updatedUsername || updated.email || "user"}.`,
      );
      setEditingUser(null);
      setEditPassword("");
      await utils.auth.listUsers.invalidate();
    },
    onError: (e) => {
      setEditUserErr(e.message);
    },
  });

  const deleteUser = trpc.auth.deleteUser.useMutation({
    onSuccess: async () => {
      setCreateUserErr(null);
      setConfirmDeleteUserId(null);
      setCreateUserMsg("Deleted user account.");
      await utils.auth.listUsers.invalidate();
    },
    onError: (e) => {
      setCreateUserMsg(null);
      setConfirmDeleteUserId(null);
      setCreateUserErr(e.message);
    },
  });

  const changePassword = trpc.auth.changePassword.useMutation({
    onSuccess: () => {
      setPwErr(null);
      setPwMsg("Password changed. Use your new password next time you sign in.");
      setCurPw("");
      setNewPw("");
      setConfirmPw("");
    },
    onError: (e) => {
      setPwMsg(null);
      setPwErr(e.message);
    },
  });

  function openEditPackageModal(pkg: EditableOpdPackage) {
    if (!isStrictOwner) return;
    setEditPkgErr(null);
    setConfirmDeletePackageId(null);
    setEditingPackage(pkg);
    setEditPkgName(pkg.name);
    setEditPkgSessions(String(pkg.sessionsIncluded || 1));
    setEditPkgPrice(String(Number(pkg.price) || 0));
    setEditPkgDesc(pkg.description ?? "");
  }

  function onSaveEditedPackage(e: React.FormEvent) {
    e.preventDefault();
    if (!editingPackage || !isStrictOwner) return;
    setEditPkgErr(null);

    const parsedSessions = Number(editPkgSessions);
    const parsedPrice = Number(editPkgPrice);

    if (!editPkgName.trim() || editPkgName.trim().length < 2) {
      return setEditPkgErr("Package name must be at least 2 characters.");
    }
    if (!Number.isInteger(parsedSessions) || parsedSessions < 1 || parsedSessions > 500) {
      return setEditPkgErr("Enter a valid number of sessions (1 to 500).");
    }
    if (Number.isNaN(parsedPrice) || parsedPrice < 0) {
      return setEditPkgErr("Enter a valid package rate.");
    }

    updatePackage.mutate({
      id: editingPackage.id,
      name: editPkgName.trim(),
      sessionsIncluded: parsedSessions,
      price: parsedPrice,
      description: editPkgDesc.trim() || null,
    });
  }

  function openEditServiceModal(svc: EditableOpdService) {
    if (!isStrictOwner) return;
    setEditSvcErr(null);
    setConfirmDeleteServiceId(null);
    setEditingService(svc);
    setEditSvcName(svc.name);
    setEditSvcRate(String(Number(svc.rate) || 0));
    setEditSvcDesc(svc.description ?? "");
  }

  function onSaveEditedService(e: React.FormEvent) {
    e.preventDefault();
    if (!editingService || !isStrictOwner) return;
    setEditSvcErr(null);

    const parsedRate = Number(editSvcRate);
    if (!editSvcName.trim() || editSvcName.trim().length < 2) {
      return setEditSvcErr("Service name must be at least 2 characters.");
    }
    if (Number.isNaN(parsedRate) || parsedRate < 0) {
      return setEditSvcErr("Enter a valid service charge.");
    }

    updateService.mutate({
      id: editingService.id,
      name: editSvcName.trim(),
      rate: parsedRate,
      description: editSvcDesc.trim() || null,
    });
  }

  function openEditUserModal(target: EditableUser) {
    setEditUserErr(null);
    setConfirmDeleteUserId(null);
    setEditingUser(target);
    setEditName(target.name ?? "");
    setEditUsername(target.username ?? "");
    setEditEmail(target.email ?? "");
    setEditRole((USER_ROLES.includes(target.role as UserRole) ? target.role : "viewer") as UserRole);
    setEditPassword("");
  }

  function onSaveEditedUser(e: React.FormEvent) {
    e.preventDefault();
    if (!editingUser) return;
    setEditUserErr(null);

    const trimmedUsername = editUsername.trim();
    const trimmedEmail = editEmail.trim();
    if (!trimmedUsername && !trimmedEmail) {
      return setEditUserErr("Enter a username or email address.");
    }
    if (editPassword && editPassword.length < 6) {
      return setEditUserErr("Use at least 6 characters for the new password.");
    }

    updateUser.mutate({
      userId: editingUser.id,
      name: editName.trim() || null,
      username: trimmedUsername || undefined,
      email: trimmedEmail || null,
      role: editRole,
      ...(editPassword ? { newPassword: editPassword } : {}),
    });
  }

  function onChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwErr(null);
    setPwMsg(null);
    if (newPw.length < 6) return setPwErr("Use at least 6 characters for the new password.");
    if (newPw !== confirmPw) return setPwErr("The two new passwords do not match.");
    changePassword.mutate({ currentPassword: curPw, newPassword: newPw });
  }

  function onCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setCreateUserErr(null);
    setCreateUserMsg(null);

    if (!newUsername.trim() && !newEmail.trim()) {
      return setCreateUserErr("Enter a username or email address.");
    }
    if (newUserPassword.length < 6) {
      return setCreateUserErr("Use at least 6 characters for the password.");
    }

    createUser.mutate({
      name: newName.trim() || null,
      username: newUsername.trim() || undefined,
      email: newEmail.trim() || null,
      password: newUserPassword,
      role: newUserRole,
    });
  }

  function openPackagePreset(
    name: string,
    sessions: number,
    price: number,
    description?: string,
  ) {
    if (!canEditSettings) return;
    setPkgErr(null);
    setPkgMsg(null);
    setPkgName(name);
    setPkgSessions(String(sessions));
    setPkgPrice(String(price));
    setPkgDesc(description ?? "");
    setAddPkgOpen(true);
  }

  function openServicePreset(name: string, rate: number, description?: string) {
    if (!canEditSettings) return;
    setSvcErr(null);
    setSvcMsg(null);
    setSvcName(name);
    setSvcRate(String(rate));
    setSvcDesc(description ?? "");
    setAddSvcOpen(true);
  }

  function onCreateService(e: React.FormEvent) {
    e.preventDefault();
    if (!canEditSettings) return;
    setSvcErr(null);
    setSvcMsg(null);

    const parsedRate = Number(svcRate);
    if (!svcName.trim()) {
      return setSvcErr("Enter a service name.");
    }
    if (Number.isNaN(parsedRate) || parsedRate < 0) {
      return setSvcErr("Enter a valid service charge.");
    }

    createService.mutate({
      name: svcName.trim(),
      description: svcDesc.trim() || null,
      rate: parsedRate,
    });
  }

  function onCreatePackage(e: React.FormEvent) {
    e.preventDefault();
    if (!canEditSettings) return;
    setPkgErr(null);
    setPkgMsg(null);

    const parsedSessions = Number(pkgSessions);
    const parsedPrice = Number(pkgPrice);

    if (!pkgName.trim()) {
      return setPkgErr("Enter a package name.");
    }
    if (!Number.isInteger(parsedSessions) || parsedSessions < 1) {
      return setPkgErr("Enter a valid number of sessions (at least 1).");
    }
    if (Number.isNaN(parsedPrice) || parsedPrice < 0) {
      return setPkgErr("Enter a valid package price.");
    }

    createPackage.mutate({
      name: pkgName.trim(),
      description: pkgDesc.trim() || null,
      sessionsIncluded: parsedSessions,
      price: parsedPrice,
    });
  }

  useEffect(() => {
    if (!settings.data) return;
    setClinicName(settings.data.clinicName);
    setCurrency(settings.data.currency);
  }, [settings.data]);

  const save = trpc.settings.save.useMutation({
    onSuccess: async () => {
      await utils.settings.get.invalidate();
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    },
    onError: (e) => setError(e.message),
  });

  if (isStaff) {
    return null;
  }

  async function onLogout() {
    await logout();
    navigate("/login");
  }

  const ownerCount = (usersQuery.data ?? []).filter((u) => u.role === "owner").length;
  const isBusyWithUsers =
    updateUserRole.isPending || updateUser.isPending || deleteUser.isPending;
  const isBusyWithPackages = updatePackage.isPending || deletePackage.isPending;
  const isBusyWithServices = updateService.isPending || deleteService.isPending;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader
        eyebrow="Settings"
        title="Clinic settings"
        subtitle={
          canEditSettings
            ? "Your clinic name, fiscal year rollover, and currency."
            : "Read-only view. Only Owner and Admin accounts can modify clinic settings."
        }
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!canEditSettings) return;
          setError(null);
          save.mutate({
            clinicName: clinicName.trim() || "My Physio Clinic",
            currency,
          });
        }}
        className="space-y-4"
      >
        <Panel title="Clinic" hint="Shown in the header and on every printed bill.">
          <div className="space-y-4">
            <Field label="Clinic name" htmlFor="s-name">
              <Input
                id="s-name"
                value={clinicName}
                onChange={(e) => {
                  setSaved(false);
                  setClinicName(e.target.value);
                }}
                placeholder="e.g. Aaram Physiotherapy"
                disabled={!canEditSettings}
                required
              />
            </Field>
            <Field label="Currency" htmlFor="s-currency" hint="Used for every amount in the app.">
              <Select
                id="s-currency"
                value={currency}
                onChange={(e) => {
                  setSaved(false);
                  setCurrency(e.target.value);
                }}
                disabled={!canEditSettings}
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </Field>

            <div className="border-t border-border/70 pt-4">
              <FiscalYearManager
                userRole={user?.role}
                variant="inline"
                allowRollover={canEditSettings}
                onFiscalYearChanged={handleFiscalYearChanged}
              />
            </div>
          </div>
        </Panel>

        {error && (
          <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
            {error}
          </p>
        )}

        {canEditSettings && (
          <Button type="submit" size="lg" className="w-full rounded-xl" disabled={save.isPending}>
            {save.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : saved ? (
              <Check className="size-4" />
            ) : (
              <Save className="size-4" />
            )}
            {saved ? "Saved" : "Save settings"}
          </Button>
        )}
      </form>

      <ChartOfAccountsSection />

      <BackupRestoreSection />

      <Panel
        title="OPD packages"
        hint="Session-based OPD packages (e.g. 7 sessions for 2500 or 15 sessions for 4500)."
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {packagesQuery.data?.length
                ? `${packagesQuery.data.length} package${packagesQuery.data.length === 1 ? "" : "s"} available`
                : "No OPD packages added yet."}
            </p>

            {canEditSettings && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-lg text-xs"
                  onClick={() =>
                    openPackagePreset("7-Session OPD Package", 7, 2500, "7-session OPD treatment package")
                  }
                >
                  7 sessions · 2500
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-lg text-xs"
                  onClick={() =>
                    openPackagePreset("15-Session OPD Package", 15, 4500, "15-session OPD treatment package")
                  }
                >
                  15 sessions · 4500
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="rounded-xl"
                  onClick={() => {
                    setPkgErr(null);
                    setPkgMsg(null);
                    setPkgName("");
                    setPkgSessions("7");
                    setPkgPrice("");
                    setPkgDesc("");
                    setAddPkgOpen(true);
                  }}
                >
                  <Plus className="size-3.5" /> Add package
                </Button>
              </div>
            )}
          </div>

          {pkgMsg && (
            <p className="rounded-xl bg-emerald-500/10 px-3.5 py-2.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
              {pkgMsg}
            </p>
          )}

          {pkgErr && (
            <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
              {pkgErr}
            </p>
          )}

          {packagesQuery.isLoading ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Loading OPD packages...
            </div>
          ) : packagesQuery.error ? (
            <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
              {packagesQuery.error.message}
            </p>
          ) : (packagesQuery.data?.length ?? 0) > 0 ? (
            <div className="divide-y rounded-xl border">
              {packagesQuery.data?.map((pkg) => {
                const isConfirmingDelete = confirmDeletePackageId === pkg.id;

                return (
                  <div
                    key={pkg.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">
                        {formatPackageSessionName(pkg.name, pkg.sessionsIncluded)}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {pkg.sessionsIncluded}{" "}
                        {pkg.sessionsIncluded}{" "}
                        {pkg.sessionsIncluded === 1 ? "session" : "sessions"}
                        {pkg.description ? ` · ${pkg.description}` : ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">
                        {activeCurrency} {Number(pkg.price)}
                      </span>

                      {isStrictOwner && (
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 rounded-lg px-2.5 text-xs"
                            disabled={isBusyWithPackages}
                            onClick={() => openEditPackageModal(pkg)}
                          >
                            <Pencil className="size-3.5" /> Edit
                          </Button>

                          {isConfirmingDelete ? (
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                className="h-8 rounded-lg px-2.5 text-xs"
                                disabled={deletePackage.isPending}
                                onClick={() => deletePackage.mutate({ id: pkg.id })}
                              >
                                {deletePackage.isPending ? (
                                  <Loader2 className="size-3.5 animate-spin" />
                                ) : (
                                  "Confirm"
                                )}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-8 rounded-lg px-2 text-xs"
                                disabled={deletePackage.isPending}
                                onClick={() => setConfirmDeletePackageId(null)}
                              >
                                Cancel
                              </Button>
                            </div>
                          ) : (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`Delete ${pkg.name}`}
                              title="Delete package"
                              className="h-8 rounded-lg px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                              disabled={isBusyWithPackages}
                              onClick={() => {
                                setPkgErr(null);
                                setConfirmDeletePackageId(pkg.id);
                              }}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      </Panel>

      <Panel
        title="Extra OPD services"
        hint="Additional services charged separately alongside the OPD session or package fee (e.g. Ortho, Sports)."
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {servicesQuery.data?.length
                ? `${servicesQuery.data.length} service${servicesQuery.data.length === 1 ? "" : "s"} available`
                : "No extra OPD services added yet."}
            </p>

            {canEditSettings && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-lg text-xs"
                  onClick={() => openServicePreset("Ortho", 500, "Orthopedic physiotherapy service")}
                >
                  + Ortho
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-lg text-xs"
                  onClick={() => openServicePreset("Sports", 500, "Sports physiotherapy service")}
                >
                  + Sports
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="rounded-xl"
                  onClick={() => {
                    setSvcErr(null);
                    setSvcMsg(null);
                    setSvcName("");
                    setSvcRate("");
                    setSvcDesc("");
                    setAddSvcOpen(true);
                  }}
                >
                  <Plus className="size-3.5" /> Add service
                </Button>
              </div>
            )}
          </div>

          {svcMsg && (
            <p className="rounded-xl bg-emerald-500/10 px-3.5 py-2.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
              {svcMsg}
            </p>
          )}

          {svcErr && (
            <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
              {svcErr}
            </p>
          )}

          {servicesQuery.isLoading ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Loading extra OPD services...
            </div>
          ) : servicesQuery.error ? (
            <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
              {servicesQuery.error.message}
            </p>
          ) : (servicesQuery.data?.length ?? 0) > 0 ? (
            <div className="divide-y rounded-xl border">
              {servicesQuery.data?.map((svc) => {
                const isConfirmingDelete = confirmDeleteServiceId === svc.id;

                return (
                  <div
                    key={svc.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{svc.name}</p>
                      {svc.description && (
                        <p className="truncate text-xs text-muted-foreground">{svc.description}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">
                        {activeCurrency} {Number(svc.rate)}
                      </span>

                      {isStrictOwner && (
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 rounded-lg px-2.5 text-xs"
                            disabled={isBusyWithServices}
                            onClick={() => openEditServiceModal(svc)}
                          >
                            <Pencil className="size-3.5" /> Edit
                          </Button>

                          {isConfirmingDelete ? (
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                className="h-8 rounded-lg px-2.5 text-xs"
                                disabled={deleteService.isPending}
                                onClick={() => deleteService.mutate({ id: svc.id })}
                              >
                                {deleteService.isPending ? (
                                  <Loader2 className="size-3.5 animate-spin" />
                                ) : (
                                  "Confirm"
                                )}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-8 rounded-lg px-2 text-xs"
                                disabled={deleteService.isPending}
                                onClick={() => setConfirmDeleteServiceId(null)}
                              >
                                Cancel
                              </Button>
                            </div>
                          ) : (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`Delete ${svc.name}`}
                              title="Delete service"
                              className="h-8 rounded-lg px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                              disabled={isBusyWithServices}
                              onClick={() => {
                                setSvcErr(null);
                                setConfirmDeleteServiceId(svc.id);
                              }}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      </Panel>

      {isOwner && (
        <Panel
          title="Users & roles"
          hint="Create, edit, or remove accounts and assign roles (Owner, Admin, Staff, or Viewer)."
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Users className="size-4" />
                <span>
                  {usersQuery.data
                    ? `${usersQuery.data.length} account${usersQuery.data.length === 1 ? "" : "s"}`
                    : "Manage team accounts"}
                </span>
              </div>

              <Button
                type="button"
                size="sm"
                className="rounded-xl"
                onClick={() => {
                  setCreateUserErr(null);
                  setCreateUserMsg(null);
                  setAddUserOpen(true);
                }}
              >
                <UserPlus className="size-3.5" /> Add user
              </Button>
            </div>

            {createUserMsg && (
              <p className="rounded-xl bg-emerald-500/10 px-3.5 py-2.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                {createUserMsg}
              </p>
            )}

            {createUserErr && (
              <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
                {createUserErr}
              </p>
            )}

            {usersQuery.isLoading ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> Loading users...
              </div>
            ) : usersQuery.error ? (
              <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
                {usersQuery.error.message}
              </p>
            ) : (
              <div className="divide-y rounded-xl border">
                {usersQuery.data?.map((u) => {
                  const isSelf = user?.id === u.id;
                  const isSoleOwner = u.role === "owner" && ownerCount <= 1;
                  const canDeleteRow = !isSelf && !isSoleOwner;
                  const isConfirmingDelete = confirmDeleteUserId === u.id;

                  return (
                    <div
                      key={u.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">
                          {u.name || u.username || "Unnamed user"}
                          {isSelf && (
                            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                              (you)
                            </span>
                          )}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {[u.username ? `@${u.username}` : null, u.email]
                            .filter(Boolean)
                            .join(" · ") || "No username or email"}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Select
                          aria-label={`Role for ${u.name || u.username || u.email || "user"}`}
                          value={u.role}
                          disabled={isBusyWithUsers || isSoleOwner}
                          onChange={(e) =>
                            updateUserRole.mutate({
                              userId: u.id,
                              role: e.target.value as UserRole,
                            })
                          }
                          className="h-8 w-28 rounded-lg text-xs font-medium"
                        >
                          {USER_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </Select>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 rounded-lg px-2.5 text-xs"
                          disabled={isBusyWithUsers}
                          onClick={() => openEditUserModal(u)}
                        >
                          <Pencil className="size-3.5" /> Edit
                        </Button>

                        {isConfirmingDelete ? (
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              className="h-8 rounded-lg px-2.5 text-xs"
                              disabled={deleteUser.isPending}
                              onClick={() => deleteUser.mutate({ userId: u.id })}
                            >
                              {deleteUser.isPending ? (
                                <Loader2 className="size-3.5 animate-spin" />
                              ) : (
                                "Confirm"
                              )}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-8 rounded-lg px-2 text-xs"
                              disabled={deleteUser.isPending}
                              onClick={() => setConfirmDeleteUserId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete ${u.name || u.username || u.email || "user"}`}
                            title={
                              isSelf
                                ? "Cannot delete your own account while signed in"
                                : isSoleOwner
                                  ? "Cannot delete the last remaining Owner"
                                  : "Delete user"
                            }
                            className="h-8 rounded-lg px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            disabled={isBusyWithUsers || !canDeleteRow}
                            onClick={() => {
                              setCreateUserErr(null);
                              setConfirmDeleteUserId(u.id);
                            }}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Panel>
      )}

      <Panel
        title="Install on your phone"
        hint="Use the app like a native app, straight from your home screen."
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <Smartphone className="size-4" />
            </span>
            <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
              {installed
                ? "This app is already installed on this device."
                : canInstall
                  ? "Tap install to add the app to your home screen."
                  : "On iPhone: Share → Add to Home Screen. On Android: browser menu → Install app."}
            </p>
          </div>
          {canInstall && !installed && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-lg text-xs"
              onClick={() => promptInstall() as unknown as void}
            >
              <Download className="size-3.5" /> Install app
            </Button>
          )}
        </div>
      </Panel>

      <Panel title="Account">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{user?.name || "Clinic account"}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[
                user?.email,
                user?.role ? `Role: ${ROLE_LABELS[user.role as UserRole] ?? user.role}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-lg text-xs"
            onClick={onLogout}
          >
            <LogOut className="size-3.5" /> Sign out
          </Button>
        </div>
      </Panel>

      <form onSubmit={onChangePassword} className="space-y-4">
        <Panel
          title="Change password"
          hint="Change the temporary password you were given to one only you know."
        >
          <div className="space-y-4">
            <Field label="Current password" htmlFor="pw-cur">
              <Input
                id="pw-cur"
                type="password"
                autoComplete="current-password"
                value={curPw}
                onChange={(e) => setCurPw(e.target.value)}
                required
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="New password" htmlFor="pw-new" hint="At least 6 characters">
                <Input
                  id="pw-new"
                  type="password"
                  autoComplete="new-password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  required
                />
              </Field>
              <Field label="Confirm new password" htmlFor="pw-confirm">
                <Input
                  id="pw-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                  required
                />
              </Field>
            </div>
            {pwErr && (
              <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
                {pwErr}
              </p>
            )}
            {pwMsg && (
              <p className="rounded-xl bg-emerald-500/10 px-3.5 py-2.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                {pwMsg}
              </p>
            )}
            <Button
              type="submit"
              variant="outline"
              size="lg"
              className="w-full rounded-xl"
              disabled={changePassword.isPending}
            >
              {changePassword.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <KeyRound className="size-4" />
              )}
              Change password
            </Button>
          </div>
        </Panel>
      </form>

      {editingPackage && isStrictOwner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border bg-background p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">Edit OPD package</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Update the package title, number of sessions, rate, or description.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="size-8 rounded-lg p-0"
                onClick={() => setEditingPackage(null)}
                aria-label="Close modal"
              >
                <X className="size-4" />
              </Button>
            </div>

            <form onSubmit={onSaveEditedPackage} className="mt-4 space-y-3.5">
              <Field label="Package name" htmlFor="epkg-name">
                <Input
                  id="epkg-name"
                  value={editPkgName}
                  onChange={(e) => setEditPkgName(e.target.value)}
                  placeholder="e.g. 7-Session OPD Package"
                  required
                />
              </Field>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Sessions included" htmlFor="epkg-sessions" hint="e.g. 7 or 15">
                  <Input
                    id="epkg-sessions"
                    type="number"
                    min={1}
                    max={500}
                    value={editPkgSessions}
                    onChange={(e) => setEditPkgSessions(e.target.value)}
                    required
                  />
                </Field>

                <Field label="Package rate" htmlFor="epkg-price" hint={activeCurrency}>
                  <Input
                    id="epkg-price"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={editPkgPrice}
                    onChange={(e) => setEditPkgPrice(e.target.value)}
                    placeholder="2500"
                    required
                  />
                </Field>
              </div>

              <Field label="Description" htmlFor="epkg-desc" hint="Optional">
                <Input
                  id="epkg-desc"
                  value={editPkgDesc}
                  onChange={(e) => setEditPkgDesc(e.target.value)}
                  placeholder="e.g. Daily OPD physiotherapy sessions"
                />
              </Field>

              {editPkgErr && (
                <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
                  {editPkgErr}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-xl"
                  onClick={() => setEditingPackage(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" className="rounded-xl" disabled={updatePackage.isPending}>
                  {updatePackage.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Save className="size-4" />
                  )}
                  {updatePackage.isPending ? "Saving..." : "Save changes"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingService && isStrictOwner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border bg-background p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">Edit extra OPD service</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Update the service name, charge, or description.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="size-8 rounded-lg p-0"
                onClick={() => setEditingService(null)}
                aria-label="Close modal"
              >
                <X className="size-4" />
              </Button>
            </div>

            <form onSubmit={onSaveEditedService} className="mt-4 space-y-3.5">
              <Field label="Service name" htmlFor="esvc-name">
                <Input
                  id="esvc-name"
                  value={editSvcName}
                  onChange={(e) => setEditSvcName(e.target.value)}
                  placeholder="e.g. Ortho or Sports"
                  required
                />
              </Field>

              <Field label="Service charge" htmlFor="esvc-rate" hint={activeCurrency}>
                <Input
                  id="esvc-rate"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={editSvcRate}
                  onChange={(e) => setEditSvcRate(e.target.value)}
                  placeholder="500"
                  required
                />
              </Field>

              <Field label="Description" htmlFor="esvc-desc" hint="Optional">
                <Input
                  id="esvc-desc"
                  value={editSvcDesc}
                  onChange={(e) => setEditSvcDesc(e.target.value)}
                  placeholder="e.g. Charged separately with OPD session"
                />
              </Field>

              {editSvcErr && (
                <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
                  {editSvcErr}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-xl"
                  onClick={() => setEditingService(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" className="rounded-xl" disabled={updateService.isPending}>
                  {updateService.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Save className="size-4" />
                  )}
                  {updateService.isPending ? "Saving..." : "Save changes"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {addSvcOpen && canEditSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border bg-background p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">Add extra OPD service</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Set the service name (e.g. Ortho, Sports) and charge billed on top of OPD fee.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="size-8 rounded-lg p-0"
                onClick={() => setAddSvcOpen(false)}
                aria-label="Close modal"
              >
                <X className="size-4" />
              </Button>
            </div>

            <form onSubmit={onCreateService} className="mt-4 space-y-3.5">
              <Field label="Service name" htmlFor="svc-name">
                <Input
                  id="svc-name"
                  value={svcName}
                  onChange={(e) => setSvcName(e.target.value)}
                  placeholder="e.g. Ortho or Sports"
                  required
                />
              </Field>

              <Field label="Service charge" htmlFor="svc-rate" hint={activeCurrency}>
                <Input
                  id="svc-rate"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={svcRate}
                  onChange={(e) => setSvcRate(e.target.value)}
                  placeholder="500"
                  required
                />
              </Field>

              <Field label="Description" htmlFor="svc-desc" hint="Optional">
                <Input
                  id="svc-desc"
                  value={svcDesc}
                  onChange={(e) => setSvcDesc(e.target.value)}
                  placeholder="e.g. Charged separately with OPD session"
                />
              </Field>

              {svcErr && (
                <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
                  {svcErr}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-xl"
                  onClick={() => setAddSvcOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" className="rounded-xl" disabled={createService.isPending}>
                  {createService.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Sparkles className="size-4" />
                  )}
                  {createService.isPending ? "Saving..." : "Save service"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {addPkgOpen && canEditSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border bg-background p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">Add OPD package</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Set the package title, number of sessions, and total rate.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="size-8 rounded-lg p-0"
                onClick={() => setAddPkgOpen(false)}
                aria-label="Close modal"
              >
                <X className="size-4" />
              </Button>
            </div>

            <form onSubmit={onCreatePackage} className="mt-4 space-y-3.5">
              <Field label="Package name" htmlFor="pkg-name">
                <Input
                  id="pkg-name"
                  value={pkgName}
                  onChange={(e) => setPkgName(e.target.value)}
                  placeholder="e.g. 7-Session OPD Package"
                  required
                />
              </Field>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Sessions included" htmlFor="pkg-sessions" hint="e.g. 7 or 15">
                  <Input
                    id="pkg-sessions"
                    type="number"
                    min={1}
                    max={500}
                    value={pkgSessions}
                    onChange={(e) => setPkgSessions(e.target.value)}
                    required
                  />
                </Field>

                <Field label="Package rate" htmlFor="pkg-price" hint={activeCurrency}>
                  <Input
                    id="pkg-price"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={pkgPrice}
                    onChange={(e) => setPkgPrice(e.target.value)}
                    placeholder="2500"
                    required
                  />
                </Field>
              </div>

              <Field label="Description" htmlFor="pkg-desc" hint="Optional">
                <Input
                  id="pkg-desc"
                  value={pkgDesc}
                  onChange={(e) => setPkgDesc(e.target.value)}
                  placeholder="e.g. Daily OPD physiotherapy sessions"
                />
              </Field>

              {pkgErr && (
                <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
                  {pkgErr}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-xl"
                  onClick={() => setAddPkgOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" className="rounded-xl" disabled={createPackage.isPending}>
                  {createPackage.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <PackagePlus className="size-4" />
                  )}
                  {createPackage.isPending ? "Saving..." : "Save package"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingUser && isOwner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border bg-background p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">Edit user</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Update account details, role, or set a new password.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="size-8 rounded-lg p-0"
                onClick={() => setEditingUser(null)}
                aria-label="Close modal"
              >
                <X className="size-4" />
              </Button>
            </div>

            <form onSubmit={onSaveEditedUser} className="mt-4 space-y-3.5">
              <Field label="Full name" htmlFor="eu-name">
                <Input
                  id="eu-name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="e.g. Sanjeev Shah"
                />
              </Field>

              <Field label="Username" htmlFor="eu-username" hint="Required if email is empty">
                <Input
                  id="eu-username"
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  placeholder="e.g. sanjeev"
                />
              </Field>

              <Field label="Email" htmlFor="eu-email" hint="Required if username is empty">
                <Input
                  id="eu-email"
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  placeholder="staff@example.com"
                />
              </Field>

              <Field label="Role" htmlFor="eu-role">
                <Select
                  id="eu-role"
                  value={editRole}
                  disabled={editingUser.role === "owner" && ownerCount <= 1}
                  onChange={(e) => setEditRole(e.target.value as UserRole)}
                >
                  {USER_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field label="New password" htmlFor="eu-password" hint="Leave blank to keep current">
                <Input
                  id="eu-password"
                  type="password"
                  autoComplete="new-password"
                  value={editPassword}
                  onChange={(e) => setEditPassword(e.target.value)}
                  placeholder="Min 6 characters"
                />
              </Field>

              {editUserErr && (
                <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
                  {editUserErr}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-xl"
                  onClick={() => setEditingUser(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" className="rounded-xl" disabled={updateUser.isPending}>
                  {updateUser.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Save className="size-4" />
                  )}
                  {updateUser.isPending ? "Saving..." : "Save user"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {addUserOpen && isOwner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border bg-background p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">Add user</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Enter a username or email, a password (min 6 characters), and select a role.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="size-8 rounded-lg p-0"
                onClick={() => setAddUserOpen(false)}
                aria-label="Close modal"
              >
                <X className="size-4" />
              </Button>
            </div>

            <form onSubmit={onCreateUser} className="mt-4 space-y-3.5">
              <Field label="Full name" htmlFor="u-name">
                <Input
                  id="u-name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Clinic Receptionist"
                />
              </Field>

              <Field label="Username" htmlFor="u-username" hint="Optional if email is entered">
                <Input
                  id="u-username"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="e.g. reception_1"
                />
              </Field>

              <Field label="Email" htmlFor="u-email" hint="Optional if username is entered">
                <Input
                  id="u-email"
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="staff@example.com"
                />
              </Field>

              <Field label="Password" htmlFor="u-password" hint="At least 6 characters">
                <Input
                  id="u-password"
                  type="password"
                  value={newUserPassword}
                  onChange={(e) => setNewUserPassword(e.target.value)}
                  placeholder="Enter temporary password"
                  required
                />
              </Field>

              <Field label="Role" htmlFor="u-role">
                <Select
                  id="u-role"
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                >
                  {USER_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </Select>
              </Field>

              {createUserErr && (
                <p className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive">
                  {createUserErr}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-xl"
                  onClick={() => setAddUserOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" className="rounded-xl" disabled={createUser.isPending}>
                  {createUser.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <UserPlus className="size-4" />
                  )}
                  {createUser.isPending ? "Adding..." : "Add user"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}