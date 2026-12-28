import { describe, expect, it } from "vitest";
import {
  adToBs,
  billStatus,
  billingDays,
  bsToAd,
  calcBill,
  computePackageServiceDays,
  dueOf,
  money,
  round2,
} from "./clinic";

// The money math is the part a clinic cannot get wrong: a bill that disagrees
// with the dashboard, or a day count that is off by one, is a real dispute at
// the front desk. These tests pin the rules the UI and the server both use.

describe("billingDays", () => {
  it("counts calendar days between admission and discharge", () => {
    expect(billingDays("2026-12-01", "2026-12-05")).toBe(4);
    expect(billingDays("2026-12-01", "2026-12-02")).toBe(1);
  });

  it("charges a minimum of one day for a same-day discharge", () => {
    expect(billingDays("2026-12-01", "2026-12-01")).toBe(1);
  });

  it("never returns a negative count if the dates are reversed", () => {
    expect(billingDays("2026-12-05", "2026-12-01")).toBe(1);
  });

  it("ignores any time component on the date strings", () => {
    expect(billingDays("2026-12-01T18:30:00Z", "2026-12-04T02:00:00Z")).toBe(3);
  });

  it("falls back to one day on unparseable input", () => {
    expect(billingDays("not-a-date", "2026-12-04")).toBe(1);
  });
});

describe("computePackageServiceDays", () => {
  it("counts distinct days with selected services, not elapsed calendar days", () => {
    expect(
      computePackageServiceDays({
        totalDays: 5,
        serviceDates: ["2026-12-01T08:00:00Z", "2026-12-01T14:00:00Z", "2026-12-03"],
        startDate: "2026-12-01",
        todayStr: "2026-12-10",
      }),
    ).toMatchObject({ daysCompleted: 2, daysRemaining: 3, isCompleted: false });
  });

  it("does not complete a day when no service was selected", () => {
    expect(
      computePackageServiceDays({
        totalDays: 3,
        serviceDates: [],
        startDate: "2026-12-01",
        todayStr: "2026-12-10",
      }),
    ).toMatchObject({ daysCompleted: 0, daysRemaining: 3, isCompleted: false });
  });

  it("ignores services selected before package start or after today", () => {
    expect(
      computePackageServiceDays({
        totalDays: 3,
        serviceDates: ["2026-11-30", "2026-12-01", "2026-12-11"],
        startDate: "2026-12-01",
        todayStr: "2026-12-10",
      }),
    ).toMatchObject({ daysCompleted: 1, daysRemaining: 2, isCompleted: false });
  });
});

describe("calcBill", () => {
  it("adds room, food, OPD and other charges, then subtracts the discount", () => {
    const t = calcBill({
      days: 4,
      ratePerDay: 1500,
      foodIncluded: true,
      foodRatePerDay: 300,
      opdFee: 500,
      otherCharges: 200,
      discount: 100,
    });
    expect(t.roomTotal).toBe(6000);
    expect(t.foodTotal).toBe(1200);
    expect(t.subtotal).toBe(7900);
    expect(t.total).toBe(7800);
  });

  it("charges no food when the food facility is off, even if a rate is set", () => {
    const t = calcBill({
      days: 3,
      ratePerDay: 1000,
      foodIncluded: false,
      foodRatePerDay: 400,
      opdFee: 0,
      otherCharges: 0,
      discount: 0,
    });
    expect(t.foodTotal).toBe(0);
    expect(t.total).toBe(3000);
  });

  it("bills OPD only when there is no admission (zero days)", () => {
    const t = calcBill({
      days: 0,
      ratePerDay: 1500,
      foodIncluded: true,
      foodRatePerDay: 300,
      opdFee: 800,
      otherCharges: 0,
      discount: 0,
    });
    expect(t.roomTotal).toBe(0);
    expect(t.foodTotal).toBe(0);
    expect(t.total).toBe(800);
  });

  it("never lets a discount push the total below zero", () => {
    const t = calcBill({
      days: 1,
      ratePerDay: 500,
      foodIncluded: false,
      foodRatePerDay: 0,
      opdFee: 0,
      otherCharges: 0,
      discount: 5000,
    });
    expect(t.total).toBe(0);
  });

  it("rounds to two decimals so a bill never shows a fraction of a paisa", () => {
    const t = calcBill({
      days: 3,
      ratePerDay: 333.333,
      foodIncluded: false,
      foodRatePerDay: 0,
      opdFee: 0,
      otherCharges: 0,
      discount: 0,
    });
    expect(t.roomTotal).toBe(1000);
  });
});

describe("dueOf", () => {
  it("is the bill total minus what has been received", () => {
    expect(dueOf(5000, 2000)).toBe(3000);
  });

  it("is zero once the bill is fully paid", () => {
    expect(dueOf(5000, 5000)).toBe(0);
  });

  it("never goes negative when a receipt overpays", () => {
    expect(dueOf(5000, 6000)).toBe(0);
  });
});

describe("billStatus", () => {
  it("is unpaid with no receipts", () => {
    expect(billStatus(5000, 0)).toBe("unpaid");
  });
  it("is partial with some money in", () => {
    expect(billStatus(5000, 2000)).toBe("partial");
  });
  it("is paid when receipts cover the total", () => {
    expect(billStatus(5000, 5000)).toBe("paid");
  });
  it("treats a zero-total bill as paid", () => {
    expect(billStatus(0, 0)).toBe("paid");
  });
});

describe("BS date conversion", () => {
  it("preserves the selected BS month and year when converting to AD", () => {
    for (const month of [1, 4, 8, 12]) {
      const adDate = bsToAd(2083, month, 15);
      expect(adDate ? adToBs(adDate) : null).toMatchObject({ year: 2083, month, day: 15 });
    }
  });
});

describe("money", () => {
  it("formats with the currency symbol", () => {
    expect(money(1500, "NPR")).toBe("Rs.1,500");
    expect(money(1500, "INR")).toBe("₹1,500");
    expect(money(1500, "USD")).toBe("$1,500");
  });
  it("shows a negative balance with a leading minus", () => {
    expect(money(-250, "NPR")).toBe("-Rs.250");
  });
  it("keeps two decimals for sub-unit amounts", () => {
    expect(money(0.5, "USD")).toBe("$0.50");
  });
});

describe("round2", () => {
  it("rounds half up to two decimals", () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(2.675)).toBe(2.68);
  });
  it("treats junk as zero", () => {
    expect(round2(Number.NaN)).toBe(0);
  });
});
