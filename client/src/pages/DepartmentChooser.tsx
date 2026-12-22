import { useLocation } from "wouter";
import {
  Activity,
  ArrowRight,
  Boxes,
  Calculator,
  ShoppingBag,
  Stethoscope,
} from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { useDepartment, type Department } from "@/components/clinic/department";

/**
 * First screen after login: pick a department, or pick up where you left off.
 * `/` only reaches here when nothing has been chosen yet — once a department is
 * active the router sends the user straight to its board, and the top bar's
 * switcher changes it at any time without coming back through here.
 */
export default function DepartmentChooser() {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const { setDepartment } = useDepartment();
  const settings = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const clinicName = settings.data?.clinicName ?? "Physio Clinic";
  const currency = settings.data?.currency ?? "NPR";

  function choose(d: Department) {
    setDepartment(d);
    if (d === "clinic") navigate("/clinic");
    else if (d === "sales_purchase") navigate("/sales-purchase");
    else if (d === "stock") navigate("/stock");
    else navigate("/accounting");
  }

  const cards: {
    id: Department;
    icon: typeof Stethoscope;
    title: string;
    ctaLabel: string;
    tagline: string;
    bullets: string[];
    accent: string;
    iconTone: string;
  }[] = [
    {
      id: "clinic",
      icon: Stethoscope,
      title: "Clinic department",
      ctaLabel: "Open Clinic",
      tagline: "Patients, treatment and billing",
      bullets: [
        "Register patients and route them to OPD or IPD",
        "Live day count for admitted patients",
        "Issue a bill on discharge and record receipts",
      ],
      accent: "from-teal-600/12 via-teal-500/5 to-transparent",
      iconTone: "bg-primary text-primary-foreground",
    },
    {
      id: "sales_purchase",
      icon: ShoppingBag,
      title: "Sales & Purchase",
      ctaLabel: "Open Sales & Purchase",
      tagline: "Customer bills, supplier purchases & invoicing",
      bullets: [
        "Issue customer sales bills with cash, bank, or credit",
        "Record supplier purchase bills and discounts",
        "Print itemized invoices and track receivable dues",
      ],
      accent: "from-emerald-600/12 via-emerald-500/5 to-transparent",
      iconTone: "bg-emerald-700 text-white",
    },
    {
      id: "stock",
      icon: Boxes,
      title: "Stock department",
      ctaLabel: "Open Stock",
      tagline: "Live inventory, stock movement & valuation",
      bullets: [
        "Track purchased in, sold out, and current stock units",
        "Monitor stock valuation, low stock, and zero stock alerts",
        "Filter catalog items and print stock movement reports",
      ],
      accent: "from-sky-600/12 via-sky-500/5 to-transparent",
      iconTone: "bg-sky-700 text-white",
    },
    {
      id: "accounting",
      icon: Calculator,
      title: "Accounting department",
      ctaLabel: "Open Accounting",
      tagline: "Income, expenses and balance",
      bullets: [
        "Record clinic expenses by category",
        "Income received against patient bills",
        "Net balance across the last six months",
      ],
      accent: "from-amber-500/14 via-amber-400/5 to-transparent",
      iconTone: "bg-accent text-accent-foreground",
    },
  ];
  const visibleCards =
    user?.role?.trim().toLowerCase() === "viewer"
      ? cards.filter((card) => card.id === "clinic" || card.id === "accounting")
      : cards;

  return (
    <main className="relative mx-auto flex min-h-screen w-full max-w-5xl flex-col justify-center px-4 py-10 sm:px-8">
      <div className="mb-8 text-center sm:mb-10">
        <span className="mb-4 inline-flex items-center gap-2 rounded-full border border-teal-200 bg-gradient-to-r from-teal-50 to-blue-50 px-3 py-1 text-[0.7rem] font-semibold tracking-wide text-teal-700 uppercase shadow-sm">
          <Activity className="size-3.5" />
          {clinicName}
        </span>
        <h1 className="text-display mx-auto max-w-xl">Where do you want to work today?</h1>
        <p className="mx-auto mt-2.5 max-w-md text-sm text-muted-foreground">
          Choose a department to open. You can switch between them any time from the top bar.
        </p>
      </div>

      <div className="grid gap-3.5 sm:grid-cols-2 sm:gap-5">
        {visibleCards.map((c) => {
          const Icon = c.icon;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => choose(c.id)}
              className="group card-soft relative overflow-hidden p-5 text-left transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none sm:p-6"
            >
              <span
                className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${c.accent}`}
                aria-hidden
              />
              <span
                className={`relative grid size-12 place-items-center rounded-2xl shadow-sm ${c.iconTone}`}
              >
                <Icon className="size-6" />
              </span>
              <h2 className="relative mt-4 font-display text-lg font-bold tracking-tight">
                {c.title}
              </h2>
              <p className="relative mt-0.5 text-sm font-medium text-muted-foreground">
                {c.tagline}
              </p>
              <ul className="relative mt-4 space-y-2">
                {c.bullets.map((b) => (
                  <li key={b} className="flex gap-2 text-[0.8rem] leading-snug text-foreground/80">
                    <span className="mt-[0.42rem] size-1.5 shrink-0 rounded-full bg-primary/60" />
                    {b}
                  </li>
                ))}
              </ul>
              <span className="relative mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
                {c.ctaLabel}
                <ArrowRight className="size-4 transition group-hover:translate-x-0.5" />
              </span>
            </button>
          );
        })}
      </div>

      <p className="mt-8 text-center text-xs text-muted-foreground">
        All amounts in {currency}. · Add this app to your home screen for one-tap access.
      </p>
    </main>
  );
}