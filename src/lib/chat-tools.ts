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
}
