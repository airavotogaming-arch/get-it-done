export const PANEL_LISTING_SNAPSHOT = {
  manufacturer: "WAAREE",
  model: "550Wp M10 Mono PERC",
  wattage: 550,
  priceInr: 10_299,
  observedOn: "13 Dec 2026",
  productUrl:
    "https://shop.waaree.com/waaree-550wp-m10-mono-10bb-solar-panel-glass-to-white-backsheet-module-high-efficiency-mono-perc-solar-pv-module/",
} as const;

export interface PanelOnlyBudget {
  panelCount: number;
  pricePerPanelInr: number;
  totalInr: number;
}

export function estimatePanelOnlyBudget(
  systemKw: number,
  wattage: number = PANEL_LISTING_SNAPSHOT.wattage,
  pricePerPanelInr: number = PANEL_LISTING_SNAPSHOT.priceInr,
): PanelOnlyBudget | null {
  if (
    !Number.isFinite(systemKw) ||
    systemKw <= 0 ||
    systemKw > 100_000 ||
    !Number.isFinite(wattage) ||
    wattage < 100 ||
    wattage > 2_000 ||
    !Number.isFinite(pricePerPanelInr) ||
    pricePerPanelInr < 0 ||
    pricePerPanelInr > 10_000_000
  ) {
    return null;
  }

  const panelCount = Math.ceil((systemKw * 1_000) / wattage);
  const totalInr = panelCount * pricePerPanelInr;
  if (!Number.isSafeInteger(panelCount) || panelCount < 1 || !Number.isSafeInteger(totalInr)) {
    return null;
  }

  return { panelCount, pricePerPanelInr, totalInr };
}

export function needsLiveSolarProductSearch(question: string): boolean {
  return /\b(?:price|prices|pricing|cost|costs|rate|rates|buy|purchase|product|amazon|flipkart|seller|retailer|supplier|market|offer|availability|stock|quote|shopping)\b|किंमत|दर|खरेदी|विक्रेता/i.test(
    question,
  );
}

export function extractHttpsSourceUrls(answer: string, limit = 6): string[] {
  const matches = answer.match(/https:\/\/[^\s<>"'`]+/gi) ?? [];
  const cleanUrls: string[] = [];

  for (const match of matches) {
    const candidate = match.replace(/[),.;!?\]}]+$/u, "");
    try {
      const url = new URL(candidate);
      if (url.protocol !== "https:" || url.username || url.password) continue;
      const normalized = url.toString();
      if (!cleanUrls.includes(normalized)) cleanUrls.push(normalized);
      if (cleanUrls.length >= limit) break;
    } catch {
      // Ignore malformed links returned by the model.
    }
  }

  return cleanUrls;
}
