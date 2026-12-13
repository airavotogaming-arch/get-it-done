import { describe, expect, it } from "vitest";
import {
  BUILDINGS,
  DEFAULT_CONFIG,
  calc,
  defaultInputs,
  polygonAreaM2,
  type Building,
} from "./solar";

const roof: Building = {
  id: "t",
  name: "T",
  locality: "T",
  localityMr: "T",
  address: "",
  lat: 19.2,
  lng: 72.97,
  type: "residential",
  footprint: 700,
  suitability: 80,
  bill: 5000,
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
  it("ships real OpenStreetMap Thane buildings with verified polygons", () => {
    expect(BUILDINGS.length).toBeGreaterThanOrEqual(10);
    for (const b of BUILDINGS) {
      expect(b.osmId).toBeTypeOf("number");
      expect(b.polygon?.length).toBeGreaterThanOrEqual(4);
      expect(b.footprint).toBe(polygonAreaM2(b.polygon!));
      expect(b.lat).toBeGreaterThan(19.15);
      expect(b.lat).toBeLessThan(19.3);
      expect(b.lng).toBeGreaterThan(72.93);
      expect(b.lng).toBeLessThan(73.02);
    }
  });
});
