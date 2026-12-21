import { lazy, Suspense, type ReactElement, type ReactNode } from "react";
import { Route, Switch, useLocation, Redirect, Link } from "wouter";
import Protected from "./_core/Protected";
import { AppShell } from "./components/clinic/AppShell";
import { DepartmentProvider, hasStoredDepartment } from "./components/clinic/department";
import { useAuth } from "./_core/useAuth";

const Login = lazy(() => import("./pages/Login"));
const Signup = lazy(() => import("./pages/Signup"));
const DepartmentChooser = lazy(() => import("./pages/DepartmentChooser"));
const ClinicBoard = lazy(() => import("./pages/ClinicBoard"));
const Patients = lazy(() => import("./pages/Patients"));
const NewPatient = lazy(() => import("./pages/NewPatient"));
const PatientDetail = lazy(() => import("./pages/PatientDetail"));
const BillView = lazy(() => import("./pages/BillView"));
const Billing = lazy(() => import("./pages/Billing"));
const ProvisionalBills = lazy(() => import("./pages/ProvisionalBills"));
const SalesInvoices = lazy(() => import("./pages/SalesInvoices"));
const Accounting = lazy(() => import("./pages/Accounting"));
const SalesPurchase = lazy(() => import("./pages/SalesPurchase"));
const Settings = lazy(() => import("./pages/Settings"));

function RouteLoading() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center">
      <span className="text-sm font-medium text-muted-foreground">Loading...</span>
    </div>
  );
}

function getStoredDepartmentSafely(): string | null {
  try {
    if (!hasStoredDepartment()) return null;
    return window.localStorage.getItem("physio.department");
  } catch {
    return null;
  }
}

/** `/` — resume the last department, or ask which one to open. */
function Root() {
  const { user } = useAuth();
  if (user?.role?.trim().toLowerCase() === "viewer") return <Redirect to="/clinic" />;

  const stored = getStoredDepartmentSafely();
  if (stored) {
    if (stored === "accounting") return <Redirect to="/accounting" />;
    if (stored === "stock") return <Redirect to="/stock" />;
    if (stored === "sales_purchase") return <Redirect to="/sales" />;
    return <Redirect to="/clinic" />;
  }
  return <DepartmentChooser />;
}

/** Every signed-in page shares the shell (header, left navigation, tab bar). */
function Shell({ children }: { children: ReactNode }) {
  return (
    <Protected>
      <AppShell>{children}</AppShell>
    </Protected>
  );
}

export default function App() {
  const [location] = useLocation();
  const currentPath = location.split("?")[0] || "/";

  const ProviderWithOptionalPath = DepartmentProvider as unknown as (props: {
    children: ReactNode;
    path?: string;
  }) => ReactElement;

  return (
    <ProviderWithOptionalPath path={currentPath}>
      <Suspense fallback={<RouteLoading />}>
        <Switch>
        <Route path="/login" component={Login} />
        <Route path="/signup" component={Signup} />

        <Route path="/">
          <Protected>
            <Root />
          </Protected>
        </Route>

        <Route path="/clinic">
          <Shell>
            <ClinicBoard />
          </Shell>
        </Route>

        {/* Legacy alias — the scaffold's Home links here. */}
        <Route path="/dashboard">
          <Shell>
            <ClinicBoard />
          </Shell>
        </Route>

        <Route path="/patients/new">
          <Shell>
            <NewPatient />
          </Shell>
        </Route>

        <Route path="/patients/:id/register-package">
          {(params) => {
            const id = params?.id ?? "";
            return (
              <Shell>
                <PatientDetail
                  key={`patient-${id}`}
                  patientIdProp={id}
                  autoOpenPackage
                />
              </Shell>
            );
          }}
        </Route>

        <Route path="/patients/:id/bill/:billId">
          {(params) => {
            const id = params?.id ?? "";
            const billId = params?.billId ?? "";
            return (
              <Shell>
                <BillView key={`bill-${id}-${billId}`} />
              </Shell>
            );
          }}
        </Route>

        <Route path="/patients/:id">
          {(params) => {
            const id = params?.id ?? "";
            return (
              <Shell>
                <PatientDetail
                  key={`patient-${id}`}
                  patientIdProp={id}
                  autoOpenPackage={false}
                />
              </Shell>
            );
          }}
        </Route>

        <Route path="/patients">
          <Shell>
            <Patients />
          </Shell>
        </Route>

        <Route path="/billing">
          <Shell>
            <Billing />
          </Shell>
        </Route>

        <Route path="/sales/provisional-bills">
          <Shell>
            <ProvisionalBills />
          </Shell>
        </Route>

        <Route path="/sales/invoices">
          <Shell>
            <SalesInvoices />
          </Shell>
        </Route>

        <Route path="/sales">
          <Shell>
            <SalesPurchase
              mode="sales_purchase"
              hideProvisionBills
              hideRecentSalesBills
            />
          </Shell>
        </Route>

        <Route path="/sales-return">
          <Shell>
            <SalesPurchase mode="sales_purchase" />
          </Shell>
        </Route>

        <Route path="/purchase/bills">
          <Shell>
            <SalesPurchase mode="sales_purchase" />
          </Shell>
        </Route>

        <Route path="/purchase">
          <Shell>
            <SalesPurchase mode="sales_purchase" />
          </Shell>
        </Route>

        <Route path="/purchase-return">
          <Shell>
            <SalesPurchase mode="sales_purchase" />
          </Shell>
        </Route>

        <Route path="/sales-purchase">
          <Shell>
            <SalesPurchase mode="sales_purchase" />
          </Shell>
        </Route>

        <Route path="/stock">
          <Shell>
            <SalesPurchase mode="stock" />
          </Shell>
        </Route>

        <Route path="/accounting">
          <Shell>
            <Accounting />
          </Shell>
        </Route>

        <Route path="/settings">
          <Shell>
            <Settings />
          </Shell>
        </Route>

        <Route>
          <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-3 p-8 text-center">
            <p className="font-display text-2xl font-bold tracking-tight">Page not found</p>
            <p className="text-sm text-muted-foreground">
              That page doesn&apos;t exist in this app.
            </p>
            <Link
              href="/clinic"
              className="text-sm font-semibold text-primary underline underline-offset-4"
            >
              Go to the patient board
            </Link>
          </div>
        </Route>
        </Switch>
      </Suspense>
    </ProviderWithOptionalPath>
  );
}