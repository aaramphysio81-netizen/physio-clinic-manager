export type RegisterPackageReturnTo = "/clinic" | "/patients" | (string & {});

export interface BuildRegisterPackageHrefOptions {
  patientId: string;
  patientName?: string | null;
  returnTo?: RegisterPackageReturnTo;
}

/**
 * Builds a `/patients/:id/register-package` route with optional patient name
 * and a safe internal return path (`returnTo`) so `PatientDetail` can return
 * to the originating view after closing or saving the package dialog.
 */
export function buildRegisterPackageHref({
  patientId,
  patientName,
  returnTo,
}: BuildRegisterPackageHrefOptions): string {
  const cleanId = encodeURIComponent(patientId.trim());
  const params = new URLSearchParams();

  const cleanName = patientName?.trim();
  if (cleanName) {
    params.set("name", cleanName);
  }

  params.set("from", "register-package");

  if (returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//")) {
    params.set("returnTo", returnTo);
  }

  const queryString = params.toString();
  return `/patients/${cleanId}/register-package${queryString ? `?${queryString}` : ""}`;
}