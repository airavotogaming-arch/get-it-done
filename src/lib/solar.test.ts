import { describe, expect, it } from "vitest";
import { BUILDINGS, DEFAULT_CONFIG, calc, defaultInputs, type Building } from "./solar";

const roof: Building = {
  id: "t", name: "T", locality: "T", localityMr: "T", address: "", lat: 19.2, lng: 72.97,
  type: "residential", footprint: 700, suitability: 80, bill: 5000,
};

describe("solar estimate formulas", () => {
  const r = calc(roof, defaultInputs(roof, DEFAULT_CONFIG), DEFAULT_CONFIG);

  it("usable area is half the footprint", () => {
    expect(r.usableArea).toBe(350);
  });
  it("system size is usable area / 7", () => {
    expect(r.systemKw).toBeCloseTo(50, 6);
  });
  it("yearly generation is kW * 1400 * 0.78", () => {
    expect(r.yearlyKwh).toBeCloseTo(54600, 4);
  });
  it("annual savings is yearly kWh * tariff", () => {
    expect(r.annualSavings).toBeCloseTo(54600 * DEFAULT_CONFIG.tariffResidential, 4);
  });
  it("CO2 avoided is yearly kWh * 0.75", () => {
    expect(r.co2).toBeCloseTo(40950, 4);
  });
  it("ships 8 sample buildings", () => {
    expect(BUILDINGS).toHaveLength(8);
  });
});
