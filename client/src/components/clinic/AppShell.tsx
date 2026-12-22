import { memo, startTransition, useCallback, useEffect, useRef, useState } from "react";
import { Link, Redirect, useLocation } from "wouter";
import {
  Activity,
  ArrowLeft,
  ArrowLeftRight,
  Boxes,
  Calculator,
  Check,
  ClipboardList,
  FilePlus2,
  LayoutGrid,
  Loader2,
  LogOut,
  ReceiptText,
  RefreshCw,
  Rocket,
  Plus,
  Settings as SettingsIcon,
  ShoppingBag,
  Stethoscope,
  TrendingUp,
  UploadCloud,
} from "lucide-react";
import { useAuth } from "@/_core/useAuth";
import { trpc } from "@/_core/trpc";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { formatNepaliDate } from "@shared/clinic";
import { canPerformActivity } from "@shared/constants";
import { isViewerDashboardPath } from "@/lib/viewerAccess";
import { useDepartment, type Department } from "./department";

type NavTabId = Department | "sales" | "purchase";

type LeftNavItem = {
  id: NavTabId;
  label: string;
  href: string;
  icon: typeof Activity;
  children?: { label: string; href: string }[];
};

type LeftNavGroup = {
  heading: string;
  items: LeftNavItem[];
};

const LEFT_NAV_GROUPS: LeftNavGroup[] = [
  {
    heading: "Front Desk & Care",
    items: [{ id: "clinic", label: "Clinic", href: "/clinic", icon: Activity }],
  },
  {
    heading: "Commerce & Inventory",
    items: [
      { id: "sales", label: "Sales", href: "/sales", icon: TrendingUp },
      {
        id: "purchase",
        label: "Purchase",
        href: "/purchase",
        icon: ShoppingBag,
        children: [{ label: "Purchase Bills", href: "/purchase/bills" }],
      },
      { id: "stock", label: "Stock", href: "/stock", icon: Boxes },
    ],
  },
  {
    heading: "Finance",
    items: [{ id: "accounting", label: "Accounting", href: "/accounting", icon: Calculator }],
  },
];

function isTransientPackagePath(pathname: string): boolean {
  return /\/patients\/[^/]+\/register-package(?:\/|$)/.test(pathname);
}

function getCleanPath(raw: string): string {
  return raw.split("?")[0] || "/";
}

const HeaderClock = memo(function HeaderClock() {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const bsDateLabel = formatNepaliDate(now, { withBsSuffix: true });
  const timeLabel = now.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  return (
    <div className="hidden leading-none md:block">
      <p className="text-[11px] font-semibold whitespace-nowrap text-foreground">
        {bsDateLabel}
      </p>
      <p className="mt-0.5 font-mono text-[10px] whitespace-nowrap text-muted-foreground tabular-nums">
        {timeLabel}
      </p>
    </div>
  );
});

function LocalSyncToolbar() {
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);
  const [gitStatus, setGitStatus] = useState<"idle" | "pushing" | "pushed">("idle");
  const utils = trpc.useUtils();

  const syncMutation = trpc.deployment.syncFromLive.useMutation({
    onSuccess: async (data) => {
      setIsError(false);
      setStatusMessage(data?.message || `Synced ${data?.totalRows ?? 0} rows`);
      await utils.invalidate();
      window.location.reload();
    },
    onError: (err) => {
      setIsError(true);
      setStatusMessage(err.message || "Could not sync from Live database.");
    },
  });

  const pushDataMutation = trpc.deployment.pushLocalToLive.useMutation({
    onSuccess: async (data) => {
      setIsError(false);
      setStatusMessage(
        data?.message || `Pushed ${data?.totalRows ?? 0} rows to Live Supabase`,
      );
      await utils.invalidate();
      window.setTimeout(() => setStatusMessage(null), 6000);
    },
    onError: (err) => {
      setIsError(true);
      setStatusMessage(err.message || "Could not push local data to Live.");
    },
  });

  const pushCodeMutation = trpc.deployment.pushToLive.useMutation();

  const isLocalhost =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1");

  if (!isLocalhost) return null;

  const isAnyBusy =
    syncMutation.isPending ||
    pushDataMutation.isPending ||
    gitStatus === "pushing" ||
    pushCodeMutation.isPending;

  function handleSyncFromLive() {
    if (isAnyBusy) return;
    setStatusMessage(null);
    setIsError(false);
    syncMutation.mutate();
  }

  function handlePushDataToLive() {
    if (isAnyBusy) return;
    const confirmed = window.confirm(
      "Push your local PostgreSQL database rows up to Live Supabase?",
    );
    if (!confirmed) return;

    setStatusMessage(null);
    setIsError(false);
    // Uses tRPC mutation (HTTP POST) to /trpc/deployment.pushLocalToLive
    pushDataMutation.mutate({ forceFull: true });
  }

  async function handlePushCodeToLive() {
    if (isAnyBusy) return;

    const note = window.prompt(
      "Commit message for GitHub & Vercel deploy:",
      "Update clinic app",
    );
    if (note === null) return;

    setGitStatus("pushing");
    try {
      const result = await pushCodeMutation.mutateAsync({
        commitMessage: note.trim() || "Update clinic app",
      });

      setGitStatus("pushed");
      setStatusMessage(result?.message || "Pushed code to GitHub & Vercel");
      setIsError(false);
      window.setTimeout(() => {
        setGitStatus("idle");
        setStatusMessage(null);
      }, 5000);
    } catch (err) {
      setGitStatus("idle");
      const message =
        err instanceof Error ? err.message : String(err || "Unknown error");
      setIsError(true);
      setStatusMessage(`Git push failed: ${message}`);
    }
  }

  return (
    <div className="flex items-center gap-1.5">
      {statusMessage ? (
        <span
          className={cn(
            "max-w-[240px] truncate rounded-full border px-2 py-0.5 text-[10px] font-medium",
            isError
              ? "border-rose-200 bg-rose-50 text-rose-700"
              : "border-emerald-200 bg-emerald-50 text-emerald-700",
          )}
          title={statusMessage}
        >
          {statusMessage}
        </span>
      ) : null}

      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={handleSyncFromLive}
        disabled={isAnyBusy}
        title="Pull database rows from Live Supabase into your local PostgreSQL database"
        className="h-7 gap-1.5 rounded-lg border-border/90 bg-background px-2.5 text-[11px] font-semibold text-foreground shadow-2xs transition-colors hover:bg-secondary/70"
      >
        {syncMutation.isPending ? (
          <>
            <Loader2 className="size-3.5 animate-spin text-teal-700" />
            <span>Syncing...</span>
          </>
        ) : (
          <>
            <RefreshCw className="size-3.5 text-teal-700" />
            <span className="hidden md:inline">Sync DB</span>
          </>
        )}
      </Button>

      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={handlePushDataToLive}
        disabled={isAnyBusy}
        title="Push local PostgreSQL database rows up to Live Supabase"
        className="h-7 gap-1.5 rounded-lg border-border/90 bg-background px-2.5 text-[11px] font-semibold text-foreground shadow-2xs transition-colors hover:bg-secondary/70"
      >
        {pushDataMutation.isPending ? (
          <>
            <Loader2 className="size-3.5 animate-spin text-sky-700" />
            <span>Pushing DB...</span>
          </>
        ) : (
          <>
            <UploadCloud className="size-3.5 text-sky-700" />
            <span className="hidden md:inline">Push DB</span>
          </>
        )}
      </Button>

      <Button
        type="button"
        size="sm"
        onClick={handlePushCodeToLive}
        disabled={isAnyBusy}
        title="Commit all local changes and push code to GitHub (triggers Vercel deployment)"
        className={cn(
          "h-7 gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold shadow-2xs transition-colors",
          gitStatus === "pushed"
            ? "bg-emerald-600 text-white hover:bg-emerald-600"
            : "bg-primary text-primary-foreground hover:bg-primary/90",
        )}
      >
        {gitStatus === "pushing" || pushCodeMutation.isPending ? (
          <>
            <Loader2 className="size-3.5 animate-spin" />
            <span>Deploying...</span>
          </>
        ) : gitStatus === "pushed" ? (
          <>
            <Check className="size-3.5" />
            <span>Pushed</span>
          </>
        ) : (
          <>
            <Rocket className="size-3.5" />
            <span>Deploy Code</span>
          </>
        )}
      </Button>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const meQuery = trpc.auth.me.useQuery(undefined, { staleTime: 5 * 60_000 });
  const { department, setDepartment } = useDepartment();
  const [locationValue, navigate] = useLocation();
  const path = getCleanPath(locationValue);
  const settings = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const clinicName = settings.data?.clinicName?.trim() || "Physio Clinic";

  const historyStackRef = useRef<string[]>(
    typeof window === "undefined"
      ? [path]
      : [`${window.location.pathname}${window.location.search}` || path],
  );

  useEffect(() => {
    const currentFull =
      typeof window !== "undefined"
        ? `${window.location.pathname}${window.location.search}`
        : locationValue;

    const stack = historyStackRef.current;
    if (stack[stack.length - 1] !== currentFull) {
      historyStackRef.current = [...stack, currentFull];
    }
  }, [locationValue]);

  const activeUser = (user ?? meQuery.data) as
    | {
        name?: string | null;
        username?: string | null;
        email?: string | null;
        role?: string | null;
      }
    | null
    | undefined;
  const greetingName =
    activeUser?.name?.trim() ||
    activeUser?.username?.trim() ||
    activeUser?.email?.split("@")[0]?.trim() ||
    "";
  const isViewer = activeUser?.role?.trim().toLowerCase() === "viewer";
  const canActInAccounting = canPerformActivity(activeUser?.role);

  const homeHref = isViewer
    ? path === "/accounting"
      ? "/accounting"
      : "/clinic"
    : path === "/sales"
      ? "/sales"
      : path === "/purchase"
        ? "/purchase"
        : department === "clinic"
          ? "/clinic"
          : department === "sales_purchase"
            ? "/sales"
            : department === "stock"
              ? "/stock"
              : "/accounting";

  const canGoBack = path !== homeHref;

  const handleBack = useCallback(() => {
    const pkgMatch = path.match(/^\/patients\/([^/]+)\/register-package(?:\/|$)/);
    if (pkgMatch?.[1]) {
      const targetPatientUrl = `/patients/${pkgMatch[1]}`;
      historyStackRef.current = [
        ...historyStackRef.current.filter(
          (entry) => !isTransientPackagePath(getCleanPath(entry)),
        ),
        targetPatientUrl,
      ];
      startTransition(() => {
        navigate(targetPatientUrl, { replace: true });
      });
      return;
    }

    const stack = historyStackRef.current;
    for (let i = stack.length - 2; i >= 0; i -= 1) {
      const candidate = stack[i];
      const candidatePath = getCleanPath(candidate);
      if (candidatePath !== path && !isTransientPackagePath(candidatePath)) {
        historyStackRef.current = stack.slice(0, i + 1);
        startTransition(() => {
          navigate(candidate, { replace: true });
        });
        return;
      }
    }

    if (/^\/patients\/[^/]+$/.test(path)) {
      startTransition(() => {
        navigate("/patients", { replace: true });
      });
      return;
    }

    startTransition(() => {
      navigate(homeHref, { replace: true });
    });
  }, [homeHref, navigate, path]);

  const tabs = isViewer
    ? [
        { href: "/clinic", label: "Clinic", icon: Activity },
        { href: "/accounting", label: "Accounting", icon: Calculator },
      ]
    : department === "clinic"
      ? [
          { href: "/clinic", label: "Clinic", icon: Activity },
          { href: "/patients", label: "Patients", icon: ClipboardList },
          { href: "/sales", label: "Sales", icon: TrendingUp },
          { href: "/purchase", label: "Purchase", icon: ShoppingBag },
          { href: "/billing", label: "Bills", icon: ReceiptText },
        ]
      : department === "sales_purchase"
        ? [
            { href: "/clinic", label: "Clinic", icon: Activity },
            { href: "/sales", label: "Sales", icon: TrendingUp },
            { href: "/purchase", label: "Purchase", icon: ShoppingBag },
            { href: "/stock", label: "Stock", icon: Boxes },
            { href: "/accounting", label: "Accounting", icon: Calculator },
          ]
        : department === "stock"
          ? [
              { href: "/clinic", label: "Clinic", icon: Activity },
              { href: "/stock", label: "Stock", icon: Boxes },
              { href: "/sales", label: "Sales", icon: TrendingUp },
              { href: "/purchase", label: "Purchase", icon: ShoppingBag },
              { href: "/accounting", label: "Accounting", icon: Calculator },
            ]
          : [
              { href: "/clinic", label: "Clinic", icon: Activity },
              { href: "/accounting", label: "Accounting", icon: Calculator },
              { href: "/stock", label: "Stock", icon: Boxes },
              { href: "/sales", label: "Sales", icon: TrendingUp },
              { href: "/purchase", label: "Purchase", icon: ShoppingBag },
            ];
  const leftNavGroups = isViewer
    ? LEFT_NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) => item.id === "clinic" || item.id === "accounting"),
      })).filter((group) => group.items.length > 0)
    : LEFT_NAV_GROUPS;

  const onLogout = useCallback(async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    setLogoutError(null);
    try {
      await logout();
      navigate("/login");
    } catch {
      setLogoutError("Could not sign out. Check your connection and try again.");
    } finally {
      setIsLoggingOut(false);
    }
  }, [isLoggingOut, logout, navigate]);

  const handleSelectNav = useCallback(
    (next: NavTabId, href: string) => {
      if (next === "sales" || next === "purchase") {
        setDepartment("sales_purchase");
      } else {
        setDepartment(next);
      }
      startTransition(() => {
        navigate(href);
      });
    },
    [navigate, setDepartment],
  );

  function isNavActive(id: NavTabId, href: string) {
    if (id === "sales") {
      return path === "/sales" || path === "/sales-return" || path.startsWith("/sales/");
    }
    if (id === "purchase") {
      return path === "/purchase" || path === "/purchase-return" || path.startsWith("/purchase/");
    }
    if (id === "clinic") {
      return (
        path === "/clinic" ||
        path === "/dashboard" ||
        path.startsWith("/patients") ||
        path === "/billing"
      );
    }
    return path === href || path.startsWith(`${href}/`);
  }

  if (isViewer && !isViewerDashboardPath(path)) {
    return <Redirect to="/clinic" />;
  }

  return (
    <div className="min-h-screen bg-transparent text-foreground">
      <header className="no-print sticky top-0 z-30 border-b border-border/70 bg-white/85 shadow-[0_1px_12px_rgba(13,148,136,0.06)] backdrop-blur-xl dark:bg-card/90">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <Link to={homeHref} className="flex min-w-0 shrink-0 items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-teal-500 to-blue-600 text-primary-foreground shadow-md shadow-teal-700/20">
                <Stethoscope className="size-4" />
              </span>
              <span className="min-w-0">
                <span className="block truncate font-display text-sm leading-tight font-bold tracking-tight">
                  {clinicName}
                </span>
                {greetingName && (
                  <span
                    title={`Signed in as ${greetingName}`}
                    className="block max-w-[180px] truncate text-[10px] leading-tight font-medium text-muted-foreground"
                  >
                    {greetingName}
                  </span>
                )}
              </span>
            </Link>

            <span className="hidden h-5 w-px bg-border/80 md:block" aria-hidden="true" />

            <HeaderClock />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {!isViewer && (
              <div className="hidden sm:block">
                <LocalSyncToolbar />
              </div>
            )}

            {activeUser && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onLogout}
                disabled={isLoggingOut}
                aria-label="Sign out"
                title="Sign out"
                className="h-10 gap-2 px-3 sm:hidden"
              >
                {isLoggingOut ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <LogOut className="size-4" />
                )}
                <span>{isLoggingOut ? "Signing out..." : "Logout"}</span>
              </Button>
            )}

            <div className="hidden shrink-0 items-center gap-1 sm:flex">
              {!isViewer && (
                <Link
                  to="/settings"
                  className={cn(
                    "grid size-8 place-items-center rounded-lg transition-colors",
                    path === "/settings"
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                  )}
                  aria-label="Settings"
                  title="Settings"
                >
                  <SettingsIcon className="size-4" />
                </Link>
              )}
              {activeUser && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onLogout}
                  disabled={isLoggingOut}
                  title="Sign out"
                  className="h-8 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  {isLoggingOut ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <LogOut className="size-3.5" />
                  )}
                  <span className="hidden xl:inline">Sign out</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      </header>

      {logoutError && (
        <p
          role="alert"
          className="mx-auto max-w-7xl px-3 pt-2 text-sm text-destructive sm:px-5"
        >
          {logoutError}
        </p>
      )}

      <div className="mx-auto flex w-full max-w-7xl flex-col sm:flex-row sm:items-start">
        <aside
          aria-label="Primary navigation"
          className="no-print hidden shrink-0 border-r border-border/70 bg-gradient-to-b from-white/90 via-teal-50/50 to-blue-50/40 sm:sticky sm:top-14 sm:flex sm:h-[calc(100vh-3.5rem)] sm:w-52 sm:flex-col sm:justify-between sm:p-3 lg:w-56 dark:from-card/95 dark:via-teal-950/20 dark:to-blue-950/20"
        >
          <div className="space-y-4">
            {leftNavGroups.map((group) => (
              <div key={group.heading}>
                <p className="mb-1.5 px-2.5 text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
                  {group.heading}
                </p>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = isNavActive(item.id, item.href);
                    return (
                      <div key={item.id}>
                        <button
                          type="button"
                          onClick={() => handleSelectNav(item.id, item.href)}
                          aria-pressed={active}
                          className={cn(
                            "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-semibold !transition-none",
                            active
                              ? "bg-gradient-to-r from-teal-600 to-blue-600 text-white shadow-md shadow-blue-700/15"
                              : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
                          )}
                        >
                          <Icon className="size-4 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </button>
                        {item.id === "sales" && active && (
                          <div className="ml-5 mt-1 space-y-0.5 border-l border-border/70 pl-2">
                            <button
                              type="button"
                              onClick={() => handleSelectNav("sales", "/sales/provisional-bills")}
                              aria-current={path === "/sales/provisional-bills" ? "page" : undefined}
                              className={cn(
                                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11px] font-medium",
                                path === "/sales/provisional-bills"
                                  ? "bg-primary/10 text-primary"
                                  : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
                              )}
                            >
                              <ClipboardList className="size-3.5 shrink-0" />
                              <span>Provisional Bills</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSelectNav("sales", "/sales/invoices")}
                              aria-current={path === "/sales/invoices" ? "page" : undefined}
                              className={cn(
                                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11px] font-medium",
                                path === "/sales/invoices"
                                  ? "bg-primary/10 text-primary"
                                  : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
                              )}
                            >
                              <FilePlus2 className="size-3.5 shrink-0" />
                              <span>Sales Invoices</span>
                            </button>
                          </div>
                        )}
                        {item.id === "purchase" && active && item.children?.map((child) => {
                          const childActive = path === child.href;
                          return (
                            <button
                              key={child.href}
                              type="button"
                              onClick={() => {
                                setDepartment("sales_purchase");
                                startTransition(() => navigate(child.href));
                              }}
                              aria-current={childActive ? "page" : undefined}
                              className={cn(
                                "ml-5 mt-1 flex w-[calc(100%-1.25rem)] items-center gap-2 rounded-md border-l border-border/70 py-1.5 pr-2 pl-3 text-left text-[11px] font-medium",
                                childActive
                                  ? "bg-primary/10 text-primary"
                                  : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
                              )}
                            >
                              {child.label}
                            </button>
                          );
                        })}
                        {item.id === "accounting" && active && canActInAccounting && (
                          <div className="ml-5 mt-1 space-y-0.5 border-l border-border/70 pl-2">
                            <button
                              type="button"
                              onClick={() => window.dispatchEvent(new Event("accounting:open-transfer"))}
                              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11px] font-medium text-muted-foreground hover:bg-secondary/70 hover:text-foreground"
                            >
                              <ArrowLeftRight className="size-3.5 shrink-0" />
                              <span>Transfer</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => window.dispatchEvent(new Event("accounting:open-expense"))}
                              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11px] font-medium text-muted-foreground hover:bg-secondary/70 hover:text-foreground"
                            >
                              <Plus className="size-3.5 shrink-0" />
                              <span>Expense</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {!isViewer && (
            <div className="border-t border-border/70 pt-3">
              <Link
                to="/settings"
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors",
                  path === "/settings"
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
                )}
              >
                <SettingsIcon className="size-4 shrink-0" />
                <span className="truncate">Settings</span>
              </Link>
            </div>
          )}
        </aside>

        <main className="min-w-0 flex-1 px-3 pt-3 pb-20 sm:px-5 sm:pt-4 sm:pb-8">
          {canGoBack && (
            <div className="no-print mb-3">
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-card px-2.5 py-1 text-xs font-semibold text-foreground shadow-2xs transition-colors hover:bg-secondary/70 active:scale-[0.99]"
              >
                <ArrowLeft className="size-3.5" />
                <span>Back</span>
              </button>
            </div>
          )}
          {(path === "/sales" || path.startsWith("/sales/")) && (
            <nav aria-label="Sales pages" className="no-print mb-3 flex gap-1 overflow-x-auto sm:hidden">
              {[
                { href: "/sales", label: "Sales" },
                { href: "/sales/provisional-bills", label: "Provisional Bills" },
                { href: "/sales/invoices", label: "Sales Invoices" },
              ].map((item) => (
                <button
                  key={item.href}
                  type="button"
                  onClick={() => handleSelectNav("sales", item.href)}
                  aria-current={path === item.href ? "page" : undefined}
                  className={cn(
                    "shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-semibold",
                    path === item.href
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : "border-border bg-card text-muted-foreground",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          )}
          {children}
        </main>
      </div>

      <nav className="no-print safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-border/70 bg-white/95 shadow-[0_-4px_18px_rgba(13,148,136,0.08)] backdrop-blur-xl sm:hidden dark:bg-card/95">
        <div className="mx-auto flex max-w-lg items-stretch">
          {tabs.map((t) => {
            const active =
              path === t.href ||
              (t.href === "/clinic" &&
                (path === "/dashboard" ||
                  path.startsWith("/patients") ||
                  path === "/billing")) ||
              (t.href !== "/clinic" && path.startsWith(`${t.href}/`));
            const Icon = t.icon || LayoutGrid;
            return (
              <Link
                key={t.href}
                to={t.href}
                className={cn(
                  "flex flex-1 flex-col items-center gap-0.5 py-1.5 text-[0.62rem] font-semibold transition-colors",
                  active ? "text-primary" : "text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "grid size-8 place-items-center rounded-xl transition-colors",
                    active ? "bg-primary/10" : "",
                  )}
                >
                  <Icon className="size-[1.1rem]" />
                </span>
                {t.label}
              </Link>
            );
          })}
          {!isViewer && (
            <Link
              to="/settings"
              className={cn(
                "flex flex-1 flex-col items-center gap-0.5 py-1.5 text-[0.62rem] font-semibold transition-colors",
                path === "/settings" ? "text-primary" : "text-muted-foreground",
              )}
            >
              <span
                className={cn(
                  "grid size-8 place-items-center rounded-xl",
                  path === "/settings" ? "bg-primary/10" : "",
                )}
              >
                <SettingsIcon className="size-[1.1rem]" />
              </span>
              More
            </Link>
          )}
        </div>
      </nav>
    </div>
  );
}