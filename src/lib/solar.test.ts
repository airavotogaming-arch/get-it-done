import { describe, expect, it } from "vitest";
import {
  BUILDINGS,
  DEFAULT_CONFIG,
  calc,
  defaultInputs,
  polygonAreaM2,
  subsidyFor,
  type Building,
} from "./solar";

const building = (type: Building["type"], footprint = 164): Building => ({
  id: `test-${type}`,
  name: "Test building",
  locality: "Thane",
  localityMr: "ठाणे",
  address: "Thane",
  lat: 19.2,
  lng: 72.97,
  type,
  footprint,
  suitability: 80,
  bill: 7200,
});

describe("solar estimate formulas", () => {
  it("uses building-type defaults and floor-based panel capacity", () => {
    const b = building("society");
    const r = calc(b, defaultInputs(b, DEFAULT_CONFIG), DEFAULT_CONFIG);
    expect(r.totalRoofArea).toBe(164);
    expect(r.usablePercent).toBe(55);
    expect(r.usableArea).toBeCloseTo(90.2, 6);
    expect(r.maxPanels).toBe(Math.floor(90.2 / 2.2));
    expect(r.panels).toBe(r.maxPanels);
    expect(r.systemKw).toBeCloseTo((r.maxPanels * 540) / 1000, 6);
  });

  it("returns a not-suitable result for a tiny roof", () => {
    const r = calc(
      building("residential", 9.9),
      defaultInputs(building("residential", 9.9), DEFAULT_CONFIG),
      DEFAULT_CONFIG,
    );
    expect(r.notSuitable).toBe(true);
    expect(r.maxPanels).toBe(2);
  });

  it("clamps a panel slider value to maxPanels after usable percent changes", () => {
    const b = building("residential");
    const r = calc(
      b,
      { ...defaultInputs(b, DEFAULT_CONFIG), roofPct: 10, panels: 999 },
      DEFAULT_CONFIG,
    );
    expect(r.maxPanels).toBe(Math.floor(16.4 / 2.2));
    expect(r.panels).toBe(r.maxPanels);
  });

  it("limits savings to consumption and flags an oversized low-bill system", () => {
    const b = building("society", 2000);
    const r = calc(
      b,
      { ...defaultInputs(b, DEFAULT_CONFIG), bill: 500, roofPct: 55, panels: null },
      DEFAULT_CONFIG,
    );
    expect(r.annualConsumptionKwh).toBe(600);
    expect(r.annualSavings).toBeLessThanOrEqual(6000);
    expect(r.oversized).toBe(true);
  });

  it("applies the official subsidy slabs for residential, society and commercial", () => {
    expect(subsidyFor("residential", 1.5, DEFAULT_CONFIG)).toBe(45000);
    expect(subsidyFor("residential", 2.5, DEFAULT_CONFIG)).toBe(69000);
    expect(subsidyFor("residential", 6, DEFAULT_CONFIG)).toBe(78000);
    expect(subsidyFor("society", 100, DEFAULT_CONFIG)).toBe(1800000);
    expect(subsidyFor("society", 600, DEFAULT_CONFIG)).toBe(9000000);
    expect(subsidyFor("commercial", 100, DEFAULT_CONFIG)).toBe(0);
  });

  it("includes seasonal monthly generation and 25-year degradation/escalation", () => {
    const b = building("residential");
    const r = calc(b, { ...defaultInputs(b, DEFAULT_CONFIG), panels: 20 }, DEFAULT_CONFIG);
    expect(r.monthly).toHaveLength(12);
    expect(r.monthly[6]!).toBeLessThan(r.monthly[3]!);
    expect(r.cumulative).toHaveLength(26);
    expect(r.yearlySavings).toHaveLength(25);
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
