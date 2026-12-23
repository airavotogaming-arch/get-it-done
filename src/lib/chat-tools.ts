export type SolarChatCard = "savings" | "roof" | "panels";

/** UI shortcuts only: amounts always come from the existing solar estimate. */
export function requestedSolarCards(question: string): SolarChatCard[] {
  const cards: SolarChatCard[] = [];
  if (/saving|bill|payback|cost|बचत|बिल|परतफेड|खर्च/i.test(question)) cards.push("savings");
  if (/roof|footprint|area|छत|क्षेत्र/i.test(question)) cards.push("roof");
  if (/panel|sizing|system size|पॅनेल|क्षमता/i.test(question)) cards.push("panels");
  return cards;
}

export function validChatFile(file: { type: string; size: number }): boolean {
  return (
    ["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type) &&
    file.size > 0 &&
    file.size <= 5 * 1024 * 1024
  );
}

export interface ChatAttachment {
  id: string;
  name: string;
  type: string;
  url: string;
  file?: File;
}

export interface PreparedAiAttachment {
  name: string;
  dataUrl: string;
  sourceType: "image" | "pdf";
}

/** Clamp extracted monthly bill amounts to a realistic range (>= ₹500). */
export function normalizeExtractedBill(raw: unknown): number | null {
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string"
        ? Number(raw.replace(/[^0-9.]/g, ""))
        : NaN;
  if (!Number.isFinite(num) || num < 500 || num > 50_00_000) return null;
  return Math.round(num);
}

const MAX_AI_IMAGE_DIM = 1280;

function drawCanvasToJpegDataUrl(
  source: HTMLImageElement | HTMLCanvasElement,
  width: number,
  height: number,
): string {
  const scale = Math.min(1, MAX_AI_IMAGE_DIM / Math.max(width, height, 1));
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("CANVAS_UNAVAILABLE");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(source, 0, 0, outW, outH);
  return canvas.toDataURL("image/jpeg", 0.82);
}

async function imageFileToDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("IMAGE_DECODE_FAILED"));
      el.src = objectUrl;
    });
    return drawCanvasToJpegDataUrl(img, img.naturalWidth, img.naturalHeight);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function pdfPageOneToDataUrl(file: File): Promise<string> {
  const [pdfjs, workerMod] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data });
  try {
    const doc = await loadingTask.promise;
    const page = await doc.getPage(1);
    const baseVp = page.getViewport({ scale: 1 });
    const scale = Math.min(2, MAX_AI_IMAGE_DIM / Math.max(baseVp.width, baseVp.height, 1));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("CANVAS_UNAVAILABLE");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, canvas, viewport }).promise;
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    await loadingTask.destroy();
  }
}

export async function prepareAttachmentForAi(file: File): Promise<PreparedAiAttachment> {
  if (!validChatFile(file)) throw new Error("INVALID_FILE");
  if (file.type === "application/pdf") {
    const dataUrl = await pdfPageOneToDataUrl(file);
    return { name: file.name, dataUrl, sourceType: "pdf" };
  }
  const dataUrl = await imageFileToDataUrl(file);
  return { name: file.name, dataUrl, sourceType: "image" };
}
