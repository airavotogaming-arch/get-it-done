import { useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  Bot,
  ExternalLink,
  LoaderCircle,
  Send,
  ShoppingBag,
  Sparkles,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { askAiAdvisor, type AiAdvisorRequest } from "@/lib/ai-advisor";
import { STRINGS, type Lang } from "@/lib/i18n";
import type { Building, Inputs, Result } from "@/lib/solar";
import {
  estimatePanelOnlyBudget,
  extractHttpsSourceUrls,
  PANEL_LISTING_SNAPSHOT,
} from "@/lib/solar-market";
import { AiThinkingWave } from "./LoadingHud";

interface AiAdvisorProps {
  building: Building;
  inputs: Inputs;
  result: Result;
  lang: Lang;
  mode?: "full" | "market";
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export function AiAdvisor({ building, inputs, result, lang, mode = "full" }: AiAdvisorProps) {
  const text = STRINGS[lang];
  const panelBudget = estimatePanelOnlyBudget(result.systemKw);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const makePayload = (prompt: string, history: ChatMessage[]): AiAdvisorRequest => ({
    language: lang,
    building: {
      name: building.name,
      locality: building.locality,
      address: building.address,
      type: building.type,
      footprintM2: building.footprint,
      suitabilityPct: building.suitability,
      levels: building.levels ?? null,
    },
    estimate: {
      monthlyBillInr: inputs.bill,
      systemKw: result.systemKw,
      panelCount: result.panels,
      panelWatt: result.panelWatt,
      generationKwhYr: result.yearlyKwh,
      consumptionKwhYr: result.annualConsumptionKwh,
      annualSavingsInr: result.annualSavings,
      billCoverPct: result.billCover * 100,
      tariffInrPerKwh: result.tariff,
      grossCostInr: result.grossCost,
      subsidyInr: result.subsidy,
      netCostInr: result.netCost,
      paybackYears: result.payback,
      roofAreaM2: result.totalRoofArea,
      usableAreaM2: result.usableArea,
      usableRoofPct: result.usablePercent,
      orientation: inputs.orientation ?? "south",
      tiltDegrees: inputs.roofTilt ?? 20,
      subsidyIncluded: inputs.subsidy,
      netMetering: inputs.netMetering ?? false,
      oversized: result.oversized,
      confidence: result.confidence,
      co2AvoidedKgYr: result.co2,
    },
    history: history.slice(-6),
    question: prompt,
  });

  const sendQuestion = async (rawQuestion: string, visibleQuestion = rawQuestion) => {
    const prompt = rawQuestion.trim();
    const displayPrompt = visibleQuestion.trim();
    if (!prompt || !displayPrompt || loading) return;

    setLoading(true);
    setError("");
    setQuestion("");
    const previousMessages = messages.slice(-6);
    setMessages((current) =>
      [...current, { role: "user" as const, content: displayPrompt }].slice(-16),
    );

    try {
      const reply = await askAiAdvisor({ data: makePayload(prompt, previousMessages) });
      if (!reply.ok) {
        setError(
          reply.code === "not_configured"
            ? text.advisorNotConfigured
            : reply.code === "rate_limited"
              ? text.advisorRateLimited
              : text.advisorUnavailable,
        );
      } else {
        setMessages((current) =>
          [...current, { role: "assistant" as const, content: reply.answer }].slice(-16),
        );
      }
    } catch {
      setError(text.advisorUnavailable);
    } finally {
      setLoading(false);
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendQuestion(question);
  };

  const askForCurrentOffers = () =>
    void sendQuestion(
      `Search current listings on Amazon.in, Flipkart, WAAREE's official shop, and solar-panel sellers near ${building.locality}, Thane/Bhiwandi. Compare ${result.panelWatt}-Wp panels or the nearest 540–600Wp models. Give the exact seller, model, pack size, verified per-panel and pack price, stated stock, freight, delivery, installation inclusion, and the date/time checked; include direct HTTPS source URLs and cite the listings. Do not guess details that are not shown. For this ${result.systemKw.toFixed(1)} kW system, calculate an indicative panel-only total separately from the app's ₹${Math.round(result.grossCost).toLocaleString("en-IN")} full-system estimate, which is a planning estimate and not a retailer quote. Remind me to verify the current offer and delivery pincode at checkout.`,
      text.advisorSearchCurrentOffersQuestion,
    );

  const nearbyMapsUrl = `https://www.google.com/maps/search/${encodeURIComponent(`solar panel supplier near ${building.locality}, Thane, Maharashtra`)}`;
  const amazonUrl = "https://www.amazon.in/s?k=550Wp+solar+panel";
  const flipkartUrl = "https://www.flipkart.com/search?q=550w+solar+panel";
  const money = (value: number) => `₹${Math.round(value).toLocaleString("en-IN")}`;

  return (
    <section className="mb-6 overflow-hidden rounded-xl border border-primary/25 bg-card">
      <div className="flex items-start gap-3 border-b border-border bg-primary/5 p-5">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <Sparkles className="size-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h2 className="text-base font-bold">{text.advisorTitle}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{text.advisorSubtitle}</p>
        </div>
        <span className="ml-auto shrink-0 rounded-full border border-border px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
          Groq
        </span>
      </div>

      <div className="space-y-4 p-5">
        <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
          {text.advisorWelcome}
        </p>

        <div className="overflow-hidden rounded-xl border border-border bg-background">
          <div className="grid gap-4 p-4 sm:grid-cols-[180px_minmax(0,1fr)] sm:items-center">
            <a
              href={PANEL_LISTING_SNAPSHOT.productUrl}
              target="_blank"
              rel="noreferrer"
              className="grid min-h-32 place-items-center overflow-hidden rounded-lg bg-white"
              aria-label={text.advisorOpenManufacturerListing}
            >
              <img
                src="/images/waaree-550wp.jpg"
                alt={text.advisorPanelImageAlt}
                loading="lazy"
                className="max-h-40 w-full object-contain p-2"
              />
            </a>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <ShoppingBag className="size-4 text-primary" aria-hidden="true" />
                {text.advisorMarketHeading}
              </div>
              <p className="mt-1 text-sm font-medium">
                {PANEL_LISTING_SNAPSHOT.manufacturer} {PANEL_LISTING_SNAPSHOT.model}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {text.advisorListingSnapshot
                  .replace("{price}", money(PANEL_LISTING_SNAPSHOT.priceInr))
                  .replace("{date}", PANEL_LISTING_SNAPSHOT.observedOn)}
              </p>
              {panelBudget && (
                <div className="mt-3 grid gap-2 rounded-lg bg-muted/50 p-3 text-sm sm:grid-cols-2">
                  <p>
                    <span className="block text-xs text-muted-foreground">
                      {text.advisorPanelOnlyBudget}
                    </span>
                    <span className="font-semibold tabular-nums">
                      {panelBudget.panelCount} × {money(panelBudget.pricePerPanelInr)} ≈{" "}
                      {money(panelBudget.totalInr)}
                    </span>
                  </p>
                  <p>
                    <span className="block text-xs text-muted-foreground">
                      {text.advisorFullSystemEstimate}
                    </span>
                    <span className="font-semibold tabular-nums">{money(result.grossCost)}</span>
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 border-t border-border px-4 py-3">
            <a
              href={PANEL_LISTING_SNAPSHOT.productUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90"
            >
              {text.advisorWaareeStore}
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </a>
            <a
              href={amazonUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-input px-3 text-xs font-medium hover:bg-muted"
            >
              Amazon.in
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
            <a
              href={flipkartUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-input px-3 text-xs font-medium hover:bg-muted"
            >
              Flipkart
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
            <a
              href="https://m.indiamart.com/city/thane/solar-panels.html"
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-input px-3 text-xs font-medium hover:bg-muted"
            >
              IndiaMART · Thane
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
            <a
              href={nearbyMapsUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-input px-3 text-xs font-medium hover:bg-muted"
            >
              {text.advisorNearbySellers}
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={loading}
              onClick={askForCurrentOffers}
              className="h-auto min-h-9 whitespace-normal text-left"
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              {text.advisorSearchCurrentOffers}
            </Button>
          </div>
          <p className="px-4 pb-3 text-xs leading-relaxed text-muted-foreground">
            {text.advisorMarketDisclaimer}
          </p>
        </div>

        {messages.length > 0 && (
          <div
            className="max-h-96 space-y-3 overflow-y-auto rounded-lg border border-border bg-background/50 p-3"
            role="log"
            aria-live="polite"
            aria-label={text.advisorTitle}
          >
            {messages.map((message, index) => (
              <div
                key={`${index}-${message.role}`}
                className={`flex items-start gap-2.5 ${message.role === "user" ? "justify-end" : ""}`}
              >
                {message.role === "assistant" && (
                  <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                    <Bot className="size-4" aria-hidden="true" />
                  </span>
                )}
                <div
                  className={`max-w-[88%] whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                    message.role === "user"
                      ? "bg-primary text-primary-foreground"
                      : "border border-border bg-card text-foreground"
                  }`}
                >
                  {message.content}
                  {message.role === "assistant" &&
                    extractHttpsSourceUrls(message.content).length > 0 && (
                      <div className="mt-2 border-t border-border/70 pt-2">
                        <span className="mb-1 block text-xs font-semibold text-muted-foreground">
                          {text.advisorSources}
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {extractHttpsSourceUrls(message.content).map((url) => (
                            <a
                              key={url}
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-primary underline underline-offset-2"
                            >
                              {new URL(url).hostname.replace(/^www\./, "")}
                              <ExternalLink className="size-3" aria-hidden="true" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                </div>
                {message.role === "user" && (
                  <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                    <UserRound className="size-4" aria-hidden="true" />
                  </span>
                )}
              </div>
            ))}
            {loading && (
              <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                <span className="grid size-7 place-items-center rounded-full bg-primary/15 text-primary">
                  <Bot className="size-4 animate-pulse" aria-hidden="true" />
                </span>
                <div className="sr-ai-shimmer rounded-xl border border-primary/30 bg-card px-3.5 py-2">
                  <AiThinkingWave label={text.advisorThinking} />
                </div>
              </div>
            )}
          </div>
        )}

        {mode === "full" && messages.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {text.advisorPrompts.map((prompt) => (
              <Button
                key={prompt}
                type="button"
                variant="outline"
                size="sm"
                disabled={loading}
                onClick={() => void sendQuestion(prompt)}
                className="h-auto min-h-9 whitespace-normal text-left"
              >
                {prompt}
              </Button>
            ))}
          </div>
        )}

        {error && (
          <p
            className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            role="alert"
          >
            {error}
          </p>
        )}

        {mode === "full" && (
          <>
            <form onSubmit={onSubmit} className="flex items-end gap-2">
              <label htmlFor="sunroof-ai-question" className="sr-only">
                {text.advisorPlaceholder}
              </label>
              <textarea
                id="sunroof-ai-question"
                value={question}
                onChange={(event) => setQuestion(event.target.value.slice(0, 1_200))}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void sendQuestion(question);
                  }
                }}
                placeholder={text.advisorPlaceholder}
                rows={2}
                maxLength={1_200}
                disabled={loading}
                className="min-h-11 flex-1 resize-y rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
              />
              <Button
                type="submit"
                disabled={loading || !question.trim()}
                aria-label={text.advisorSend}
              >
                {loading ? (
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="size-4" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">{text.advisorSend}</span>
              </Button>
            </form>
            <p className="text-xs leading-relaxed text-muted-foreground">{text.advisorPrivacy}</p>
          </>
        )}
      </div>
    </section>
  );
}
