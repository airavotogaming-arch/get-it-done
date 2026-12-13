import { describe, expect, it } from "vitest";
import { validateAiAdvisorRequest } from "./ai-advisor";
import {
  estimatePanelOnlyBudget,
  extractHttpsSourceUrls,
  needsLiveSolarProductSearch,
  PANEL_LISTING_SNAPSHOT,
} from "./solar-market";

const validRequest = {
  language: "en",
  building: {
    name: "Sample Roof",
    locality: "Thane",
    address: "Thane West",
    type: "residential",
    footprintM2: 400,
    suitabilityPct: 82,
    levels: 3,
  },
  estimate: {
    monthlyBillInr: 7200,
    systemKw: 4.32,
    panelCount: 8,
    panelWatt: 540,
    generationKwhYr: 6150,
    consumptionKwhYr: 9600,
    annualSavingsInr: 45000,
    billCoverPct: 52,
    tariffInrPerKwh: 9,
    grossCostInr: 237600,
    subsidyInr: 78000,
    netCostInr: 159600,
    paybackYears: 3.55,
    roofAreaM2: 400,
    usableAreaM2: 200,
    usableRoofPct: 50,
    orientation: "south",
    tiltDegrees: 20,
    subsidyIncluded: true,
    netMetering: true,
    oversized: false,
    confidence: "High",
    co2AvoidedKgYr: 4366.5,
  },
  history: [],
  question: "Explain this estimate in plain language.",
};

describe("AI advisor request validation", () => {
  it("accepts a complete bounded building estimate and question", () => {
    expect(validateAiAdvisorRequest(validRequest).success).toBe(true);
  });

  it("accepts larger commercial estimates from high-capacity roofs", () => {
    expect(
      validateAiAdvisorRequest({
        ...validRequest,
        building: { ...validRequest.building, type: "commercial", footprintM2: 32_727 },
        estimate: {
          ...validRequest.estimate,
          systemKw: 4_819.5,
          generationKwhYr: 68_605_558,
          annualSavingsInr: 891_872_257,
          grossCostInr: 2_410_250_000,
          netCostInr: 2_410_250_000,
        },
      }).success,
    ).toBe(true);
  });

  it("rejects extra fields and invalid estimate values", () => {
    expect(
      validateAiAdvisorRequest({
        ...validRequest,
        apiKey: "should-not-be-accepted",
      }).success,
    ).toBe(false);
    expect(
      validateAiAdvisorRequest({
        ...validRequest,
        estimate: { ...validRequest.estimate, systemKw: -1 },
      }).success,
    ).toBe(false);
  });

  it("rejects oversized questions and excessive chat history", () => {
    expect(validateAiAdvisorRequest({ ...validRequest, question: "x".repeat(1_201) }).success).toBe(
      false,
    );
    expect(
      validateAiAdvisorRequest({
        ...validRequest,
        history: Array.from({ length: 7 }, () => ({ role: "user", content: "Question" })),
      }).success,
    ).toBe(false);
  });
});

describe("solar panel market helpers", () => {
  it("calculates a separate panel-only budget from the listing snapshot", () => {
    expect(estimatePanelOnlyBudget(4.32)).toEqual({
      panelCount: 8,
      pricePerPanelInr: 10_299,
      totalInr: 82_392,
    });
    expect(PANEL_LISTING_SNAPSHOT.wattage).toBe(550);
    expect(estimatePanelOnlyBudget(3, 500, 12_000)).toEqual({
      panelCount: 6,
      pricePerPanelInr: 12_000,
      totalInr: 72_000,
    });
  });

  it("rejects invalid or out-of-range capacities and product values", () => {
    expect(estimatePanelOnlyBudget(0)).toBeNull();
    expect(estimatePanelOnlyBudget(Number.POSITIVE_INFINITY)).toBeNull();
    expect(estimatePanelOnlyBudget(100_001)).toBeNull();
    expect(estimatePanelOnlyBudget(4, 99, 10_000)).toBeNull();
    expect(estimatePanelOnlyBudget(4, 550, -1)).toBeNull();
  });

  it("selects live search for current shopping intent, not ordinary estimate questions", () => {
    expect(needsLiveSolarProductSearch("Explain this estimate in plain language")).toBe(false);
    expect(needsLiveSolarProductSearch("How many panels will this system need?")).toBe(false);
    expect(needsLiveSolarProductSearch("Find current prices on Amazon and Flipkart")).toBe(true);
    expect(needsLiveSolarProductSearch("ठाण्यात सौर पॅनेलची सध्याची किंमत")).toBe(true);
  });

  it("extracts unique HTTPS sources while ignoring unsafe and malformed links", () => {
    expect(
      extractHttpsSourceUrls(
        "WAAREE: https://shop.waaree.com/panel. Amazon: https://www.amazon.in/item?x=1), " +
          "again https://shop.waaree.com/panel. Ignore http://example.com and javascript:alert(1).",
      ),
    ).toEqual(["https://shop.waaree.com/panel", "https://www.amazon.in/item?x=1"]);
  });
});
