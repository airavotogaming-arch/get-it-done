import { describe, expect, it } from "vitest";
import { normalizeExtractedBill, requestedSolarCards, validChatFile } from "./chat-tools";
describe("chat tools", () => {
  it("shows savings cards when requested", () =>
    expect(requestedSolarCards("Show monthly savings")).toEqual(["savings"]));
  it("shows roof and panel cards when requested", () =>
    expect(requestedSolarCards("Roof area and panel fit")).toEqual(["roof", "panels"]));
  it("supports Marathi requests", () =>
    expect(requestedSolarCards("माझी बचत आणि छत")).toEqual(["savings", "roof"]));
  it("does not add cards to unrelated answers", () =>
    expect(requestedSolarCards("Hello")).toEqual([]));
  it("accepts supported nonempty previews up to 5 MB", () =>
    expect(validChatFile({ type: "application/pdf", size: 5 * 1024 * 1024 })).toBe(true));
  it("rejects unsupported or oversized previews", () => {
    expect(validChatFile({ type: "image/svg+xml", size: 100 })).toBe(false);
    expect(validChatFile({ type: "image/png", size: 5 * 1024 * 1024 + 1 })).toBe(false);
    expect(validChatFile({ type: "application/pdf", size: 0 })).toBe(false);
  });
  it("clamps extracted electricity bill amounts realistically", () => {
    expect(normalizeExtractedBill(4850.6)).toBe(4851);
    expect(normalizeExtractedBill("₹ 12,400")).toBe(12400);
    expect(normalizeExtractedBill(250)).toBeNull();
    expect(normalizeExtractedBill(9_000_000)).toBeNull();
    expect(normalizeExtractedBill("unreadable")).toBeNull();
  });
});
