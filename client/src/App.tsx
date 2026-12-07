import { Route, Switch, useLocation, Redirect, Link } from "wouter";
import Protected from "./_core/Protected";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import DepartmentChooser from "./pages/DepartmentChooser";
import ClinicBoard from "./pages/ClinicBoard";
import Patients from "./pages/Patients";
import NewPatient from "./pages/NewPatient";
import PatientDetail from "./pages/PatientDetail";
import BillView from "./pages/BillView";
import Billing from "./pages/Billing";
import Accounting from "./pages/Accounting";
import SalesPurchase from "./pages/SalesPurchase";
import Settings from "./pages/Settings";
import { AppShell } from "./components/clinic/AppShell";
import { DepartmentProvider, hasStoredDepartment } from "./components/clinic/department";

/** `/` — resume the last department, or ask which one to open. */
function Root() {
  if (hasStoredDepartment()) {
    const stored = localStorage.getItem("physio.department");
    if (stored === "accounting") return <Redirect to="/accounting" />;
    if (stored === "stock") return <Redirect to="/stock" />;
    if (stored === "sales_purchase") return <Redirect to="/sales" />;
    return <Redirect to="/clinic" />;
  }
  return <DepartmentChooser />;
}

/** Every signed-in page shares the shell (header, left navigation, tab bar). */
function Shell({
  children,
  routeKey,
}: {
  children: React.ReactNode;
  routeKey?: string;
}) {
  return (
    <Protected>
      <AppShell key={routeKey}>{children}</AppShell>
    </Protected>
  );
}

export default function App() {
  const [location] = useLocation();
  const currentPath = location.split("?")[0] || "/";

  return (
    <DepartmentProvider path={currentPath}>
      <Switch>
        <Route path="/login" component={Login} />
        <Route path="/signup" component={Signup} />

        <Route path="/">
          <Protected>
            <Root />
          </Protected>
        </Route>

        <Route path="/clinic">
          <Shell routeKey="/clinic">
            <ClinicBoard />
          </Shell>
        </Route>

        {/* Legacy alias — the scaffold's Home links here. */}
        <Route path="/dashboard">
          <Shell routeKey="/dashboard">
            <ClinicBoard />
          </Shell>
        </Route>

        <Route path="/patients/new">
          <Shell routeKey="/patients/new">
            <NewPatient />
          </Shell>
        </Route>

        <Route path="/patients/:id/bill/:billId">
          {(routeProps) => (
            <Shell
              routeKey={`/patients/${routeProps?.params?.id ?? ""}/bill/${routeProps?.params?.billId ?? ""}`}
            >
              <BillView
                patientId={routeProps?.params?.id ?? ""}
                billId={routeProps?.params?.billId ?? ""}
              />
            </Shell>
          )}
        </Route>

        <Route path="/patients/:id">
          {(routeProps) => (
            <Shell routeKey={`/patients/${routeProps?.params?.id ?? ""}`}>
              <PatientDetail patientIdProp={routeProps?.params?.id ?? ""} />
            </Shell>
          )}
        </Route>

        <Route path="/patients">
          <Shell routeKey="/patients">
            <Patients />
          </Shell>
        </Route>

        <Route path="/billing">
          <Shell routeKey="/billing">
            <Billing />
          </Shell>
        </Route>

        <Route path="/sales">
          <Shell routeKey="/sales">
            <SalesPurchase mode="sales_purchase" />
          </Shell>
        </Route>

        <Route path="/purchase">
          <Shell routeKey="/purchase">
            <SalesPurchase mode="sales_purchase" />
          </Shell>
        </Route>

        <Route path="/sales-purchase">
          <Shell routeKey="/sales-purchase">
            <SalesPurchase mode="sales_purchase" />
          </Shell>
        </Route>

        <Route path="/stock">
          <Shell routeKey="/stock">
            <SalesPurchase mode="stock" />
          </Shell>
        </Route>

        <Route path="/accounting">
          <Shell routeKey="/accounting">
            <Accounting />
          </Shell>
        </Route>

        <Route path="/settings">
          <Shell routeKey="/settings">
            <Settings />
          </Shell>
        </Route>

        <Route>
          <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-3 p-8 text-center">
            <p className="font-display text-2xl font-bold tracking-tight">Page not found</p>
            <p className="text-sm text-muted-foreground">That page doesn't exist in this app.</p>
            <Link
              to="/clinic"
              className="text-sm font-semibold text-primary underline underline-offset-4"
            >
              Go to the patient board
            </Link>
          </div>
        </Route>
      </Switch>
    </DepartmentProvider>
  );
}