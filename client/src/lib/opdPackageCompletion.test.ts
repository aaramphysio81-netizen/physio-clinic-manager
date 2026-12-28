import { describe, expect, it } from "vitest";
import { evaluateOpdPackageCompletion } from "./opdPackageCompletion";

describe("evaluateOpdPackageCompletion", () => {
  it("counts package days only when a service was selected on that date", () => {
    const result = evaluateOpdPackageCompletion({
      packagesList: [
        {
          id: "package-1",
          packageName: "Treatment package",
          totalDays: 3,
          startDate: "2026-12-01",
        },
      ],
      visitsList: [
        { visitAt: "2026-12-01", hasServices: true },
        { visitAt: "2026-12-02", hasServices: false },
        { visitAt: "2026-12-03", hasServices: true },
        { visitAt: "2026-12-03T13:00:00Z", hasServices: true },
      ],
      todayStr: "2026-12-10",
    });

    expect(result.items[0]).toMatchObject({
      daysCompleted: 2,
      daysRemaining: 1,
      allDaysCompleted: false,
      isCompleted: false,
    });
  });
});
