import { useState, type FormEvent } from "react";
import { Bot, LoaderCircle, Send, Sparkles, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { askAiAdvisor, type AiAdvisorRequest } from "@/lib/ai-advisor";
import { STRINGS, type Lang } from "@/lib/i18n";
import type { Building, Inputs, Result } from "@/lib/solar";

interface AiAdvisorProps {
  building: Building;
  inputs: Inputs;
  result: Result;
  lang: Lang;
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export function AiAdvisor({ building, inputs, result, lang }: AiAdvisorProps) {
  const text = STRINGS[lang];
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

  const sendQuestion = async (rawQuestion: string) => {
    const prompt = rawQuestion.trim();
    if (!prompt || loading) return;

    setLoading(true);
    setError("");
    setQuestion("");
    const previousMessages = messages.slice(-6);
    setMessages((current) => [...current, { role: "user" as const, content: prompt }].slice(-16));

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
                <p
                  className={`max-w-[88%] whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                    message.role === "user"
                      ? "bg-primary text-primary-foreground"
                      : "border border-border bg-card text-foreground"
                  }`}
                >
                  {message.content}
                </p>
                {message.role === "user" && (
                  <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                    <UserRound className="size-4" aria-hidden="true" />
                  </span>
                )}
              </div>
            ))}
            {loading && (
              <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
                <span className="grid size-7 place-items-center rounded-full bg-primary/10 text-primary">
                  <Bot className="size-4" aria-hidden="true" />
                </span>
                <span className="inline-flex items-center gap-2">
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  {text.advisorThinking}
                </span>
              </div>
            )}
          </div>
        )}

        {messages.length === 0 && (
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
      </div>
    </section>
  );
}
