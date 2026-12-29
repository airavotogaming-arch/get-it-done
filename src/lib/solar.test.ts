import { describe, expect, it } from "vitest";
import {
  BUILDINGS,
  DEFAULT_CONFIG,
  MAPDWELL_COLORS,
  MAX_MONTHLY_BILL_INR,
  ROI_DEFAULTS,
  assessSolarTier,
  billPresetsForType,
  buildingsToGeoJson,
  calc,
  calcSolarRoi,
  createPinnedThaneBuilding,
  defaultBillForType,
  defaultInputs,
  emiFor,
  estimateBillScenario,
  fitPanelsOnRoof,
  isInsideIndia,
  isInsideThaneCity,
  panelLayoutFor,
  polygonAreaM2,
  sanitizeMonthlyBill,
  subsidyFor,
  buildingConfidence,
  triangulatePolygonXY,
  type Building,
} from "./solar";
import { validateInstallerLead } from "./leads";
import { fmtInrCompact } from "./i18n";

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
  it("uses obstruction-aware roof defaults, tilted-row pitch, and demand-matched panel sizing", () => {
    const b = building("society");
    const r = calc(b, defaultInputs(b, DEFAULT_CONFIG), DEFAULT_CONFIG);
    expect(r.totalRoofArea).toBe(164);
    expect(r.usablePercent).toBe(45);
    expect(r.usableArea).toBeCloseTo(73.8, 6);
    expect(r.maxPanels).toBe(Math.floor(73.8 / DEFAULT_CONFIG.panelPitchAreaM2));
    expect(r.panels).toBe(r.recommendedPanels);
    expect(r.panels).toBeLessThanOrEqual(r.maxPanels);
    expect(r.systemKw).toBeCloseTo((r.panels * DEFAULT_CONFIG.panelWatt) / 1000, 6);
  });

  it("returns a not-suitable result for a tiny roof", () => {
    const r = calc(
      building("residential", 9.9),
      defaultInputs(building("residential", 9.9), DEFAULT_CONFIG),
      DEFAULT_CONFIG,
    );
    expect(r.notSuitable).toBe(true);
    expect(r.maxPanels).toBe(1);
  });

  it("clamps a panel slider value to maxPanels after usable percent changes", () => {
    const b = building("residential");
    const r = calc(
      b,
      { ...defaultInputs(b, DEFAULT_CONFIG), roofPct: 10, panels: 999 },
      DEFAULT_CONFIG,
    );
    expect(r.maxPanels).toBe(Math.floor(16.4 / DEFAULT_CONFIG.panelPitchAreaM2));
    expect(r.panels).toBe(r.maxPanels);
  });

  it("sizes default panels to demand and flags oversized manual panel counts", () => {
    const b = building("society", 2000);
    const autoSized = calc(
      b,
      { ...defaultInputs(b, DEFAULT_CONFIG), bill: 500, roofPct: 55, panels: null },
      DEFAULT_CONFIG,
    );
    expect(autoSized.panels).toBe(1);

    const r = calc(
      b,
      { ...defaultInputs(b, DEFAULT_CONFIG), bill: 500, roofPct: 55, panels: 40 },
      DEFAULT_CONFIG,
    );
    expect(r.annualConsumptionKwh).toBe(600);
    expect(r.annualSavings).toBeLessThanOrEqual(6000);
    expect(r.oversized).toBe(true);
  });

  it("gives realistic Tarangan Towers society common-load panel counts and polygon fit", () => {
    const tarangan = BUILDINGS.find((b) => b.id === "osm-355404285")!;
    expect(tarangan).toBeDefined();
    const inp = defaultInputs(tarangan, DEFAULT_CONFIG);
    const r = calc(tarangan, inp, DEFAULT_CONFIG);
    expect(r.maxPanels).toBeLessThanOrEqual(80);
    expect(r.recommendedPanels).toBeGreaterThanOrEqual(20);
    expect(r.recommendedPanels).toBeLessThanOrEqual(60);
    const fit = fitPanelsOnRoof(tarangan, r.panels, inp.roofPct);
    expect(fit.fittedCount).toBe(r.panels);
    expect(fit.maxFitCount).toBeGreaterThanOrEqual(r.panels);
  });

  it("triangulates simple and concave polygons cleanly", () => {
    const lShape: [number, number][] = [
      [0, 0],
      [4, 0],
      [4, 2],
      [2, 2],
      [2, 4],
      [0, 4],
    ];
    const tris = triangulatePolygonXY(lShape);
    expect(tris.length).toBe((lShape.length - 2) * 3);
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

  it("adjusts generation for orientation and roof tilt", () => {
    const b = building("residential");
    const base = calc(b, { ...defaultInputs(b, DEFAULT_CONFIG), panels: 10 }, DEFAULT_CONFIG);
    const north = calc(
      b,
      { ...defaultInputs(b, DEFAULT_CONFIG), panels: 10, orientation: "north", roofTilt: 20 },
      DEFAULT_CONFIG,
    );
    const steep = calc(
      b,
      { ...defaultInputs(b, DEFAULT_CONFIG), panels: 10, orientation: "south", roofTilt: 45 },
      DEFAULT_CONFIG,
    );
    expect(north.yearlyKwh).toBeCloseTo(base.yearlyKwh * 0.75, 5);
    expect(steep.yearlyKwh).toBeLessThan(base.yearlyKwh);
  });

  it("calculates EMI and a usable panel grid", () => {
    expect(emiFor(100000, 0, 10)).toBe(10000);
    expect(emiFor(100000, 12, 12)).toBeGreaterThan(8000);
    expect(panelLayoutFor(41)).toEqual({ columns: 7, rows: 6, cells: 41 });
  });

  it("reports data confidence and validates installer leads", () => {
    const b = building("residential");
    expect(buildingConfidence(b)).toBe("Low");
    expect(validateInstallerLead({ name: "A", phone: "123", email: "bad" }).success).toBe(false);
    expect(
      validateInstallerLead({
        name: "Aarav",
        phone: "+91 9876543210",
        email: "a@example.com",
        buildingId: "b1",
        buildingName: "Roof",
      }).success,
    ).toBe(true);
  });

  it("enforces Vidya CHS physical cap, coastal Thane PR, MSEDCL load, and DCR CFA rules", () => {
    const vidya = BUILDINGS.find((b) => b.id === "osm-353191818")!;
    expect(vidya).toBeDefined();
    const res = calc(vidya, defaultInputs(vidya, DEFAULT_CONFIG), DEFAULT_CONFIG);
    expect(res.effectivePr).toBeLessThanOrEqual(0.75);
    expect(res.recommendedPanels).toBeLessThanOrEqual(res.maxPanels);
    expect(res.panels).toBeLessThanOrEqual(res.maxPanels);
    expect(res.estimatedSanctionedLoadKw).toBeGreaterThanOrEqual(5);
    expect(res.dcrRequired).toBe(true);
    expect(res.subsidy).toBe(Math.round(res.systemKw * 18000));
  });
});

describe("Mapdwell solar tiers and GeoJSON export", () => {
  it("keeps unanalysed buildings grey and never assigns tiers randomly", () => {
    expect(
      assessSolarTier(
        { suitability: 95 },
        { notSuitable: false, maxPanels: 20, isCalibrated: true },
        false,
      ),
    ).toEqual({
      tier: "unanalysed",
      status: "not_analysed",
    });
    expect(
      assessSolarTier(
        { suitability: 88 },
        { notSuitable: false, maxPanels: 12, isCalibrated: true },
        true,
      ),
    ).toEqual({
      tier: "excellent",
      status: "verified",
    });
    expect(
      assessSolarTier(
        { suitability: 80 },
        { notSuitable: false, maxPanels: 6, isCalibrated: false },
        true,
      ),
    ).toEqual({
      tier: "good",
      status: "estimated",
    });
    expect(
      assessSolarTier(
        { suitability: 70 },
        { notSuitable: false, maxPanels: 6, isCalibrated: false },
        true,
      ),
    ).toEqual({
      tier: "moderate",
      status: "estimated",
    });
    expect(
      assessSolarTier(
        { suitability: 50 },
        { notSuitable: false, maxPanels: 10, isCalibrated: false },
        true,
      ),
    ).toEqual({
      tier: "low",
      status: "estimated",
    });
    expect(
      assessSolarTier(
        { suitability: 90 },
        { notSuitable: true, maxPanels: 1, isCalibrated: false },
        true,
      ),
    ).toEqual({
      tier: "low",
      status: "estimated",
    });
  });

  it("exports valid RFC 7946 GeoJSON FeatureCollection with closed [lng, lat] rings and tier palettes", () => {
    const sample = BUILDINGS.slice(0, 3);
    const analyzedIds = new Set([sample[0]!.id]);
    const fc = buildingsToGeoJson(
      sample,
      analyzedIds,
      (b) => defaultInputs(b, DEFAULT_CONFIG),
      DEFAULT_CONFIG,
    );

    expect(fc.type).toBe("FeatureCollection");
    expect(fc.features).toHaveLength(3);

    const first = fc.features[0]!;
    expect(first.geometry.type).toBe("Polygon");
    const ring = first.geometry.coordinates[0]!;
    expect(ring.length).toBeGreaterThanOrEqual(4);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    // Longitude first (~72.9x), latitude second (~19.2x) for Thane
    expect(ring[0]![0]).toBeGreaterThan(72.9);
    expect(ring[0]![1]).toBeGreaterThan(19.1);
    expect(first.properties.tier).not.toBe("unanalysed");
    expect(first.properties.fillColor).toBe(MAPDWELL_COLORS[first.properties.tier].fill);

    const unanalysedFeature = fc.features[1]!;
    expect(unanalysedFeature.properties.tier).toBe("unanalysed");
    expect(unanalysedFeature.properties.status).toBe("not_analysed");
    expect(unanalysedFeature.properties.fillColor).toBe(MAPDWELL_COLORS.unanalysed.fill);
  });
});

describe("panel placement", () => {
  it("places a small panel count as one tidy row, not scattered", () => {
    const fit = fitPanelsOnRoof(building("residential", 600), 4, 45);
    expect(fit.fittedCount).toBe(4);
    expect(fit.rows).toBe(1);
    expect(fit.cols).toBe(4);
  });

  it("computes bill drop and monthly savings from a custom monthly bill amount", () => {
    const b = building("residential", 400);
    const inp = defaultInputs(b, DEFAULT_CONFIG);
    const s = estimateBillScenario(b, 8000, inp, DEFAULT_CONFIG);
    expect(s.currentMonthlyBill).toBe(8000);
    expect(s.monthlySavings).toBeGreaterThan(0);
    expect(s.newMonthlyBill).toBe(Math.max(0, s.currentMonthlyBill - s.monthlySavings));
    expect(s.recommendedPanels).toBeLessThanOrEqual(s.maxPanels);
    expect(s.billCoverPct).toBeGreaterThan(0);
    expect(s.billCoverPct).toBeLessThanOrEqual(100);
    expect(fmtInrCompact(302400, "en")).toBe("₹3.02 Lakh");
    expect(fmtInrCompact(12500000, "en")).toBe("₹1.25 Cr");
    expect(fmtInrCompact(12900, "en")).toBe("₹12,900");
    expect(fmtInrCompact(302400, "mr")).toBe("₹3.02 लाख");
  });

  it("restricts locations strictly inside Thane Municipal Corporation limits", () => {
    // Viviana Mall, Hiranandani Estate, Ghodbunder Gaimukh, Kalwa, Mumbra, Diva
    expect(isInsideThaneCity(19.2089, 72.9718, "Viviana Mall, Thane West")).toBe(true);
    expect(isInsideThaneCity(19.2528, 72.9825, "Hiranandani Estate, Thane West")).toBe(true);
    expect(isInsideThaneCity(19.286, 72.952, "Gaimukh, Ghodbunder Road, Thane")).toBe(true);
    expect(isInsideThaneCity(19.1965, 72.999, "Kalwa, Thane")).toBe(true);
    expect(isInsideThaneCity(19.177, 73.025, "Mumbra, Thane")).toBe(true);
    expect(isInsideThaneCity(19.188, 73.046, "Diva, Thane")).toBe(true);

    // Outside neighbors: Airoli, Mulund West, Bhiwandi
    expect(isInsideThaneCity(19.1579, 72.9935, "Sector 5, Airoli, Navi Mumbai")).toBe(false);
    expect(isInsideThaneCity(19.1726, 72.9565, "Mulund West, Mumbai")).toBe(false);
    expect(isInsideThaneCity(19.2813, 73.0483, "Bhiwandi, Maharashtra")).toBe(false);
  });

  it("supports locations across all of India and rejects coordinates outside India", () => {
    expect(isInsideIndia(19.076, 72.8777)).toBe(true); // Mumbai
    expect(isInsideIndia(28.6139, 77.209)).toBe(true); // New Delhi
    expect(isInsideIndia(12.9716, 77.5946)).toBe(true); // Bengaluru
    expect(isInsideIndia(26.9124, 75.7873)).toBe(true); // Jaipur
    expect(isInsideIndia(22.5726, 88.3639)).toBe(true); // Kolkata
    expect(isInsideIndia(13.0827, 80.2707)).toBe(true); // Chennai
    expect(isInsideIndia(26.1445, 91.7362)).toBe(true); // Guwahati
    expect(isInsideIndia(34.0837, 74.7973)).toBe(true); // Srinagar

    expect(isInsideIndia(51.5074, -0.1278)).toBe(false); // London
    expect(isInsideIndia(25.2048, 55.2708)).toBe(false); // Dubai
    expect(isInsideIndia(Number.NaN, 77.2)).toBe(false);
  });

  it("provides centralized onboarding bill presets and fallback Thane pin buildings", () => {
    expect(defaultBillForType("residential")).toBeGreaterThan(0);
    expect(billPresetsForType("society").length).toBe(4);
    expect(billPresetsForType("commercial", 95000)).toContain(95000);

    const pinned = createPinnedThaneBuilding({
      lat: 19.2183,
      lng: 72.9781,
      name: "Custom Thane Roof",
      address: "Naupada, Thane (W)",
      type: "residential",
    });
    expect(pinned.id).toMatch(/^pin-/);
    expect(pinned.footprint).toBeGreaterThan(0);
    expect(pinned.polygon).toBeDefined();
    expect(pinned.polygon?.length).toBe(4);
    expect(pinned.isLiveOsm).toBe(true);
  });

  it("keeps calc and estimateBillScenario identical across ₹2,500, ₹5,000, ₹7,900, ₹9,000 and handles bill safeguards", () => {
    const b = building("residential", 450);
    const baseInp = defaultInputs(b, DEFAULT_CONFIG);
    const testBills = [2500, 5000, 7900, 9000];
    let prevSavings = 0;

    for (const bill of testBills) {
      const scenario = estimateBillScenario(b, bill, baseInp, DEFAULT_CONFIG);
      const direct = calc(b, { ...baseInp, bill, panels: null }, DEFAULT_CONFIG);

      expect(scenario.monthlySavings).toBe(direct.monthlySavings);
      expect(scenario.newMonthlyBill).toBe(direct.remainingMonthlyBill);
      expect(scenario.recommendedPanels).toBe(direct.recommendedPanels);
      expect(scenario.subsidy).toBe(Math.round(direct.subsidy));
      expect(scenario.monthlySavings).toBeGreaterThanOrEqual(0);
      expect(scenario.newMonthlyBill).toBeGreaterThanOrEqual(0);
      expect(scenario.monthlySavings).toBeLessThanOrEqual(bill);
      expect(scenario.monthlySavings + scenario.newMonthlyBill).toBe(bill);
      expect(scenario.monthlySavings).toBeGreaterThanOrEqual(prevSavings);
      prevSavings = scenario.monthlySavings;
    }

    expect(sanitizeMonthlyBill("")).toBe(0);
    expect(sanitizeMonthlyBill(0)).toBe(0);
    expect(sanitizeMonthlyBill(-500)).toBe(0);
    expect(sanitizeMonthlyBill(Number.NaN)).toBe(0);
    expect(sanitizeMonthlyBill(7900.75)).toBe(7901);
    expect(sanitizeMonthlyBill(999_999_999)).toBe(MAX_MONTHLY_BILL_INR);

    const zeroScenario = estimateBillScenario(b, 0, baseInp, DEFAULT_CONFIG);
    expect(zeroScenario.recommendedPanels).toBe(0);
    expect(zeroScenario.monthlySavings).toBe(0);
    expect(zeroScenario.newMonthlyBill).toBe(0);
    expect(zeroScenario.paybackYears).toBe(0);

    const decimalScenario = estimateBillScenario(b, 7900.4, baseInp, DEFAULT_CONFIG);
    expect(decimalScenario.currentMonthlyBill).toBe(7900);
    expect(decimalScenario.monthlySavings + decimalScenario.newMonthlyBill).toBe(7900);
  });

  it("calculates cash and loan ROI consistently with calc() and handles edge cases", () => {
    const b = building("residential", 450);
    const baseInp = defaultInputs(b, DEFAULT_CONFIG);
    const res = calc(b, { ...baseInp, bill: 7900 }, DEFAULT_CONFIG);

    const cash = calcSolarRoi(res, { mode: "cash" }, DEFAULT_CONFIG);
    expect(cash.mode).toBe("cash");
    expect(cash.upfrontCash).toBe(Math.round(res.netCost));
    expect(cash.loanPrincipal).toBe(0);
    expect(cash.monthlyEmi).toBe(0);
    expect(cash.totalInterest).toBe(0);
    expect(cash.netProfit25Yr).toBeCloseTo(res.cumulative[25] ?? 0, -2);
    expect(cash.breakEvenYear).toBe(res.breakEvenYear);
    expect(cash.totalRoiPct).toBeGreaterThan(0);
    expect(cash.annualizedRoiPct).toBeGreaterThan(0);
    expect(cash.cumulativeCashflow).toHaveLength(26);

    const loan = calcSolarRoi(
      res,
      {
        mode: "loan",
        downPaymentPct: ROI_DEFAULTS.downPaymentPct,
        interestRatePct: ROI_DEFAULTS.interestRatePct,
        tenureYears: ROI_DEFAULTS.tenureYears,
        tariffEscalationPct: ROI_DEFAULTS.tariffEscalationPct,
      },
      DEFAULT_CONFIG,
    );
    expect(loan.mode).toBe("loan");
    expect(loan.upfrontCash).toBeLessThan(cash.upfrontCash);
    expect(loan.loanPrincipal).toBeGreaterThan(0);
    expect(loan.monthlyEmi).toBeGreaterThan(0);
    expect(loan.totalInterest).toBeGreaterThan(0);
    expect(loan.netProfit25Yr).toBeLessThan(cash.netProfit25Yr);
    expect(loan.monthlyCashflowAfterLoan).toBe(res.monthlySavings);

    const zeroInterest = calcSolarRoi(
      res,
      { mode: "loan", downPaymentPct: 0, interestRatePct: 0, tenureYears: 5 },
      DEFAULT_CONFIG,
    );
    expect(zeroInterest.totalInterest).toBe(0);
    expect(zeroInterest.totalLoanPaid).toBeCloseTo(zeroInterest.loanPrincipal, -1);

    const higherEsc = calcSolarRoi(res, { mode: "cash", tariffEscalationPct: 6 }, DEFAULT_CONFIG);
    expect(higherEsc.totalSavings25Yr).toBeGreaterThan(cash.totalSavings25Yr);

    const zeroCost = calcSolarRoi(
      { netCost: 0, annualSavings: 0, monthlySavings: 0, yearlySavings: [] },
      { mode: "loan", downPaymentPct: 20, interestRatePct: 8.5, tenureYears: 5 },
      DEFAULT_CONFIG,
    );
    expect(zeroCost.totalRoiPct).toBe(0);
    expect(zeroCost.annualizedRoiPct).toBe(0);
    expect(zeroCost.monthlyEmi).toBe(0);
    expect(zeroCost.breakEvenYear).toBe(0);
  });
});
