import { describe, expect, it } from "vitest";
import { evaluateOpdPackageCompletion } from "./opdPackageCompletion";

describe("evaluateOpdPackageCompletion", () => {
  it("counts each completed session, including multiple sessions on one date", () => {
    const result = evaluateOpdPackageCompletion({
      packagesList: [
        {
          id: "package-item-1",
          packageId: "package-1",
          packageName: "Treatment package",
          totalSessions: 3,
          startDate: "2026-12-01",
        },
      ],
      visitsList: [
        { id: "visit-1", packageId: "package-1", sessionNumber: 1, visitAt: "2026-12-01" },
        { id: "visit-2", packageId: "package-1", sessionNumber: 2, visitAt: "2026-12-01" },
      ],
    });

    expect(result.items[0]).toMatchObject({
      sessionsCompleted: 2,
      sessionsRemaining: 1,
      allSessionsCompleted: false,
      isCompleted: false,
    });
  });

  it("counts legacy service visits separately even when they share the same date", () => {
    const result = evaluateOpdPackageCompletion({
      packagesList: [
        {
          id: "package-1",
          packageName: "Treatment package",
          totalSessions: 3,
          startDate: "2026-12-01",
        },
      ],
      visitsList: [
        { id: "visit-1", visitAt: "2026-12-01T08:00:00Z", hasServices: true },
        { id: "visit-2", visitAt: "2026-12-01T14:00:00Z", hasServices: true },
      ],
    });

    expect(result.items[0]).toMatchObject({
      sessionsCompleted: 2,
      sessionsRemaining: 1,
    });
  });
});
