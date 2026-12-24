import { describe, expect, it } from "vitest";
import { normalizeCustomerIdentity, uniqueCustomerNames } from "./accounting";

describe("customer identity names", () => {
  it("normalizes customer ledger prefixes and spacing", () => {
    expect(normalizeCustomerIdentity(" Customer  -  Jane Doe ")).toBe("jane doe");
  });

  it("counts normalized customer and patient names once", () => {
    expect(
      uniqueCustomerNames(["Jane Doe", "Customer - jane doe", "  JANE   DOE ", "Alex Smith"]),
    ).toEqual(["alex smith", "jane doe"]);
  });
});
