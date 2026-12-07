import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

// Which department the user is working in. Persisted in localStorage so the
// app reopens where they left off; the navigation switches it at any time.
export type Department = "clinic" | "sales_purchase" | "stock" | "accounting";

const KEY = "physio.department";
const LAST_ROUTE_KEY = "physio.lastRoute";

const ROUTES: Record<Department, string> = {
  clinic: "/clinic",
  sales_purchase: "/sales",
  stock: "/stock",
  accounting: "/accounting",
};

const normalizePath = (raw: string): string => {
  const clean = (raw.split("?")[0] || "/").replace(/\/+$/, "");
  return clean || "/";
};

const FROM_ROUTE = (rawPath: string): Department | null => {
  const path = normalizePath(rawPath);
  if (path.startsWith("/accounting")) return "accounting";
  if (path.startsWith("/stock")) return "stock";
  if (
    path.startsWith("/sales") ||
    path.startsWith("/purchase") ||
    path.startsWith("/sales-purchase")
  ) {
    return "sales_purchase";
  }
  if (
    path.startsWith("/clinic") ||
    path.startsWith("/patients") ||
    path.startsWith("/billing")
  ) {
    return "clinic";
  }
  return null;
};

const readStoredDepartment = (): Department | null => {
  try {
    const stored = localStorage.getItem(KEY);
    if (
      stored === "clinic" ||
      stored === "sales_purchase" ||
      stored === "stock" ||
      stored === "accounting"
    ) {
      return stored;
    }
  } catch {
    /* private mode — ignore */
  }
  return null;
};

const writeStoredDepartment = (dept: Department): void => {
  try {
    localStorage.setItem(KEY, dept);
  } catch {
    /* ignore */
  }
};

const writeLastRoute = (rawPath: string): void => {
  const clean = normalizePath(rawPath);
  if (
    clean === "/sales" ||
    clean === "/purchase" ||
    clean === "/sales-purchase" ||
    clean === "/stock" ||
    clean === "/accounting" ||
    clean === "/clinic"
  ) {
    try {
      localStorage.setItem(LAST_ROUTE_KEY, clean);
    } catch {
      /* ignore */
    }
  }
};

interface DeptContextValue {
  department: Department;
  setDepartment: (d: Department) => void;
  homeFor: (d: Department) => string;
}

const Ctx = createContext<DeptContextValue | null>(null);

export function DepartmentProvider({ children, path }: { children: ReactNode; path: string }) {
  const [department, setDepartmentState] = useState<Department>(() => {
    const fromRoute = FROM_ROUTE(path);
    if (fromRoute) return fromRoute;
    return readStoredDepartment() ?? "clinic";
  });

  const setDepartment = useCallback((next: Department) => {
    setDepartmentState(next);
    writeStoredDepartment(next);
  }, []);

  // Navigating into a department's pages switches the active department with it,
  // so the header always names the place the user is actually looking at.
  useEffect(() => {
    const fromRoute = FROM_ROUTE(path);
    if (fromRoute && fromRoute !== department) {
      setDepartmentState(fromRoute);
      writeStoredDepartment(fromRoute);
    }
    writeLastRoute(path);
  }, [path, department]);

  useEffect(() => {
    writeStoredDepartment(department);
  }, [department]);

  const homeFor = useCallback((d: Department): string => {
    if (d === "sales_purchase") {
      try {
        const last = localStorage.getItem(LAST_ROUTE_KEY);
        if (last === "/sales" || last === "/purchase" || last === "/sales-purchase") {
          return last;
        }
      } catch {
        /* ignore */
      }
    }
    return ROUTES[d];
  }, []);

  const value = useMemo<DeptContextValue>(
    () => ({ department, setDepartment, homeFor }),
    [department, setDepartment, homeFor],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDepartment(): DeptContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDepartment must be used inside <DepartmentProvider>");
  return v;
}

export function hasStoredDepartment(): boolean {
  return readStoredDepartment() !== null;
}