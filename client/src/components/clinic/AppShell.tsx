import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  Activity,
  ArrowLeft,
  Boxes,
  Calculator,
  Check,
  ClipboardList,
  LayoutGrid,
  Loader2,
  PackageCheck,
  ReceiptText,
  Rocket,
  Settings as SettingsIcon,
  ShoppingBag,
  Stethoscope,
  TrendingUp,
} from "lucide-react";
import { useAuth } from "@/_core/useAuth";
import { trpc } from "@/_core/trpc";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { formatNepaliDate } from "@shared/clinic";
import { useDepartment, type Department } from "./department";

type NavTabId = Department | "sales" | "purchase";

const LEFT_NAV_ITEMS: {
  id: NavTabId;
  label: string;
  href: string;
  icon: typeof Activity;
}[] = [
  { id: "clinic", label: "Clinic", href: "/clinic", icon: Activity },
  { id: "sales", label: "Sales", href: "/sales", icon: TrendingUp },
  { id: "purchase", label: "Purchase", href: "/purchase", icon: ShoppingBag },
  { id: "stock", label: "Stock", href: "/stock", icon: Boxes },
  { id: "accounting", label: "Accounting", href: "/accounting", icon: Calculator },
];

function isTransientPackagePath(pathname: string): boolean {
  return /\/patients\/[^/]+\/register-package(?:\/|$)/.test(pathname);
}

function getCleanPath(raw: string): string {
  return raw.split("?")[0] || "/";
}

function HeaderClock() {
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
      <p className="text-[11px] font-semibold whitespace-nowrap text-foreground">{bsDateLabel}</p>
      <p className="mt-0.5 font-mono text-[10px] whitespace-nowrap text-muted-foreground">
        {timeLabel}
      </p>
    </div>
  );
}

function LocalGitPushButton() {
  const [status, setStatus] = useState<"idle" | "pushing" | "pushed">("idle");
  const pushToLiveMutation = trpc.deployment.pushToLive.useMutation();

  const isLocalhost =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1");

  if (!isLocalhost) return null;

  async function handlePushToLive() {
    if (status === "pushing" || pushToLiveMutation.isPending) return;

    const note = window.prompt(
      "Commit message for GitHub & Vercel deploy:",
      "Update clinic app",
    );
    if (note === null) return;

    setStatus("pushing");
    try {
      const result = await pushToLiveMutation.mutateAsync({
        commitMessage: note.trim() || "Update clinic app",
      });

      setStatus("pushed");
      window.setTimeout(() => setStatus("idle"), 5000);

      if (result?.message) {
        console.info("[Push to Live]", result.message);
      }
    } catch (err) {
      setStatus("idle");
      const message =
        err instanceof Error ? err.message : String(err || "Unknown error");
      window.alert(`Git push failed:\n${message}`);
    }
  }

  return (
    <Button
      type="button"
      size="sm"
      onClick={handlePushToLive}
      disabled={status === "pushing" || pushToLiveMutation.isPending}
      title="Commit all local changes and push to GitHub (triggers Vercel deployment)"
      className={cn(
        "h-7 gap-1.5 rounded-full px-2.5 text-[11px] font-semibold shadow-sm transition",
        status === "pushed"
          ? "bg-emerald-600 text-white hover:bg-emerald-600"
          : "bg-primary text-primary-foreground hover:bg-primary/90",
      )}
    >
      {status === "pushing" || pushToLiveMutation.isPending ? (
        <>
          <Loader2 className="size-3.5 animate-spin" />
          <span>Pushing...</span>
        </>
      ) : status === "pushed" ? (
        <>
          <Check className="size-3.5" />
          <span>Pushed to Vercel!</span>
        </>
      ) : (
        <>
          <Rocket className="size-3.5" />
          <span>Push to Live</span>
        </>
      )}
    </Button>
  );
}

/**
 * The app frame: a compact sticky top bar for clinic identity, user greeting, date/time, and account
 * actions, a left-hand vertical navigation column on desktop/tablet, a bottom tab bar on phones,
 * and the main workspace content area.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const meQuery = trpc.auth.me.useQuery(undefined, { staleTime: 5 * 60_000 });
  const { department, setDepartment } = useDepartment();
  const [locationValue, navigate] = useLocation();
  const path = getCleanPath(locationValue);
  const settings = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const clinicName = settings.data?.clinicName?.trim() || "Physio Clinic";

  const [historyStack, setHistoryStack] = useState<string[]>(() => {
    if (typeof window === "undefined") return [path];
    const initial = `${window.location.pathname}${window.location.search}` || path;
    return [initial];
  });

  useEffect(() => {
    const currentFull =
      typeof window !== "undefined"
        ? `${window.location.pathname}${window.location.search}`
        : locationValue;

    setHistoryStack((prev) => {
      if (prev[prev.length - 1] === currentFull) return prev;
      return [...prev, currentFull];
    });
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

  const homeHref =
    path === "/sales"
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

  function handleBack() {
    // If currently on /patients/:id/register-package, go directly to /patients/:id (never looping)
    const pkgMatch = path.match(/^\/patients\/([^/]+)\/register-package(?:\/|$)/);
    if (pkgMatch?.[1]) {
      const targetPatientUrl = `/patients/${pkgMatch[1]}`;
      setHistoryStack((prev) => [
        ...prev.filter((entry) => !isTransientPackagePath(getCleanPath(entry))),
        targetPatientUrl,
      ]);
      navigate(targetPatientUrl, { replace: true });
      return;
    }

    // Find the most recent non-transient previous route in our stack
    for (let i = historyStack.length - 2; i >= 0; i -= 1) {
      const candidate = historyStack[i];
      const candidatePath = getCleanPath(candidate);
      if (candidatePath !== path && !isTransientPackagePath(candidatePath)) {
        setHistoryStack((prev) => prev.slice(0, i + 1));
        navigate(candidate, { replace: true });
        return;
      }
    }

    // Fallback when on a patient detail page or direct entry without prior non-package history
    if (/^\/patients\/[^/]+$/.test(path)) {
      navigate("/patients", { replace: true });
      return;
    }

    navigate(homeHref, { replace: true });
  }

  const tabs =
    department === "clinic"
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

  const departmentLabel =
    path === "/sales"
      ? "Sales"
      : path === "/purchase"
        ? "Purchase"
        : department === "clinic"
          ? "Clinic department"
          : department === "sales_purchase"
            ? "Sales & Purchase"
            : department === "stock"
              ? "Stock department"
              : "Accounting department";

  async function onLogout() {
    await logout();
    navigate("/login");
  }

  function handleSelectNav(next: NavTabId, href: string) {
    if (next === "sales" || next === "purchase") {
      setDepartment("sales_purchase");
      navigate(href);
      return;
    }
    setDepartment(next);
    navigate(href);
  }

  function isNavActive(id: NavTabId, href: string) {
    if (id === "sales") return path === "/sales";
    if (id === "purchase") return path === "/purchase";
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

  return (
    <div className="min-h-screen bg-background">
      {/* ── Top bar ─────────────────────────────────────────────────────── */}
      <header className="no-print sticky top-0 z-30 border-b border-border/70 bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center gap-2 px-3 py-1.5 sm:gap-3 sm:px-5 sm:py-2">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <Link to={homeHref} className="flex min-w-0 shrink-0 items-center gap-2">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground shadow-sm">
                {path === "/sales" ? (
                  <TrendingUp className="size-4" />
                ) : path === "/purchase" ? (
                  <ShoppingBag className="size-4" />
                ) : department === "clinic" ? (
                  <Stethoscope className="size-4" />
                ) : department === "sales_purchase" ? (
                  <PackageCheck className="size-4" />
                ) : department === "stock" ? (
                  <Boxes className="size-4" />
                ) : (
                  <Calculator className="size-4" />
                )}
              </span>
              <span className="min-w-0">
                <span className="block truncate font-display text-xs leading-tight font-bold tracking-tight sm:text-sm">
                  {clinicName}
                </span>
                <span className="block truncate text-[10px] leading-tight font-medium text-muted-foreground">
                  {departmentLabel}
                </span>
              </span>
            </Link>

            {greetingName ? (
              <span
                title={`Signed in as ${greetingName}`}
                className="hidden max-w-[160px] items-center truncate rounded-full border border-border/80 bg-secondary/50 px-2.5 py-0.5 text-[11px] whitespace-nowrap text-muted-foreground sm:inline-flex"
              >
                Hello,&nbsp;
                <strong className="truncate font-semibold text-foreground">{greetingName}</strong>
              </span>
            ) : null}

            <HeaderClock />
          </div>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <LocalGitPushButton />

            <div className="hidden shrink-0 items-center gap-1 lg:flex">
              <Link
                to="/settings"
                className="grid size-8 place-items-center rounded-lg text-muted-foreground transition hover:bg-secondary hover:text-foreground"
                aria-label="Settings"
              >
                <SettingsIcon className="size-4" />
              </Link>
              {activeUser && (
                <Button variant="ghost" size="sm" onClick={onLogout} className="h-7 px-2 text-xs">
                  Sign out
                </Button>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* ── Left Column + Content Workspace ─────────────────────────────── */}
      <div className="mx-auto flex w-full max-w-7xl flex-col sm:flex-row sm:items-start">
        <aside
          aria-label="Primary navigation"
          className="no-print hidden shrink-0 border-b border-border/70 bg-card/60 p-2.5 sm:sticky sm:top-[53px] sm:flex sm:w-48 sm:flex-col sm:gap-1 sm:self-start sm:rounded-b-xl sm:border-r sm:border-b lg:w-52 lg:p-3"
        >
          <p className="mb-1 px-2 text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
            Navigation
          </p>
          {LEFT_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isNavActive(item.id, item.href);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id, item.href)}
                aria-pressed={active}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition",
                  active
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </aside>

        <main className="min-w-0 flex-1 px-3 pt-2.5 pb-20 sm:px-5 sm:pt-3 sm:pb-6">
          {canGoBack && (
            <div className="no-print mb-2.5">
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-card px-2.5 py-1 text-xs font-semibold text-foreground shadow-2xs transition hover:bg-secondary/70 active:scale-[0.99]"
              >
                <ArrowLeft className="size-3.5" />
                <span>Back</span>
              </button>
            </div>
          )}
          {children}
        </main>
      </div>

      {/* ── Mobile tab bar ──────────────────────────────────────────────── */}
      <nav className="no-print safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-border/80 bg-background/95 backdrop-blur-md sm:hidden">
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
                  "flex flex-1 flex-col items-center gap-0.5 py-1.5 text-[0.62rem] font-semibold transition",
                  active ? "text-primary" : "text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "grid size-8 place-items-center rounded-xl transition",
                    active ? "bg-primary/10" : "",
                  )}
                >
                  <Icon className="size-[1.1rem]" />
                </span>
                {t.label}
              </Link>
            );
          })}
          <Link
            to="/settings"
            className={cn(
              "flex flex-1 flex-col items-center gap-0.5 py-1.5 text-[0.62rem] font-semibold transition",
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
        </div>
      </nav>
    </div>
  );
}