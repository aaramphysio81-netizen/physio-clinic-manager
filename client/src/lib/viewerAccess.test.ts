import { describe, expect, it } from "vitest";
import { isViewerDashboardPath } from "./viewerAccess";

describe("isViewerDashboardPath", () => {
  it("allows the clinic and accounting dashboards, including the legacy clinic alias", () => {
    expect(isViewerDashboardPath("/clinic")).toBe(true);
    expect(isViewerDashboardPath("/dashboard")).toBe(true);
    expect(isViewerDashboardPath("/accounting")).toBe(true);
  });

  it("normalizes query strings and trailing slashes", () => {
    expect(isViewerDashboardPath("/accounting/?tab=vouchers")).toBe(true);
  });

  it("blocks department selection and non-dashboard pages", () => {
    expect(isViewerDashboardPath("/")).toBe(false);
    expect(isViewerDashboardPath("/patients")).toBe(false);
    expect(isViewerDashboardPath("/settings")).toBe(false);
  });
});
