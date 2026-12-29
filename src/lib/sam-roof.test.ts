import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { extractRoofPolygonFromMask, latLngToTileCoords, pixelToLatLng } from "./sam-roof";

describe("SAM 2 roof geometry helpers", () => {
  it("round-trips lat/lng to Web Mercator tile pixel coordinates accurately", () => {
    const lat = 19.2089;
    const lng = 72.9718;
    const zoom = 19;
    const tc = latLngToTileCoords(lat, lng, zoom);
    const [outLat, outLng] = pixelToLatLng(tc.pixelX, tc.pixelY, tc.tileX, tc.tileY, zoom);
    expect(Math.abs(outLat - lat)).toBeLessThan(0.00001);
    expect(Math.abs(outLng - lng)).toBeLessThan(0.00001);
  });

  it("extracts a clean rectangular rooftop polygon from a binary white-on-black mask PNG", () => {
    const size = 512;
    const png = new PNG({ width: size, height: size });
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const inside = x >= 200 && x <= 280 && y >= 210 && y <= 260;
        const v = inside ? 255 : 0;
        png.data[idx] = v;
        png.data[idx + 1] = v;
        png.data[idx + 2] = v;
        png.data[idx + 3] = 255;
      }
    }
    const buf = PNG.sync.write(png);
    const tc = latLngToTileCoords(19.2089, 72.9718, 19);
    const extracted = extractRoofPolygonFromMask(buf, 240, 235, tc.tileX, tc.tileY, 19);
    expect(extracted).not.toBeNull();
    expect(extracted!.polygon.length).toBeGreaterThanOrEqual(4);
    expect(extracted!.polygon.length).toBeLessThanOrEqual(8);
    expect(extracted!.footprintM2).toBeGreaterThan(200);
    expect(extracted!.footprintM2).toBeLessThan(600);
  });
});
