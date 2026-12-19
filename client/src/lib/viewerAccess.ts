const VIEWER_DASHBOARD_PATHS = new Set(["/clinic", "/dashboard", "/accounting"]);

export function isViewerDashboardPath(pathname: string): boolean {
  const cleanPath = (pathname.split(/[?#]/)[0] || "/").replace(/\/+$/, "") || "/";
  return VIEWER_DASHBOARD_PATHS.has(cleanPath);
}
