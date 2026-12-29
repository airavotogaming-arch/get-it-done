import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  Camera,
  Check,
  CheckCircle2,
  CloudRain,
  Copy,
  Download,
  IndianRupee,
  Landmark,
  LayoutGrid,
  Loader2,
  MapPin,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Sun,
  TrendingUp,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  analyzeChatAttachments,
  fetchRooftopSnapshot,
  fetchSolarResearch,
  renderRooftopSnapshotWithOverlay,
  streamSolarAdvisor,
  type AdvisorAction,
  type AdvisorPlaceMatch,
  type RooftopSnapshotCard,
  type SolarAdvisorContext,
  type SolarResearchResult,
} from "@/lib/ai";
import { fmt } from "@/lib/i18n";
import { lookupOsmBuildingAtPoint } from "@/lib/osm";
import {
  createPinnedThaneBuilding,
  type Building,
  type Inputs,
  type Result,
  type RoofPanelFit,
} from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import { cn } from "@/lib/utils";
import { AiThinkingWave } from "./LoadingHud";
import { AiBotIcon } from "./AiBotIcon";
import { AiBotSpotlight } from "./AiBotSpotlight";
import { ChatTools, AttachmentPreviews } from "./ChatTools";
import { ChatEstimateCards } from "./ChatEstimateCards";
import {
  normalizeExtractedBill,
  prepareAttachmentForAi,
  requestedSolarCards,
  validChatFile,
  type ChatAttachment,
  type SolarChatCard,
} from "@/lib/chat-tools";
import { useSpeechRecognition } from "@/lib/use-speech-recognition";
import { VoiceMicButton, speechErrorMessage } from "./VoiceMicButton";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  attachments?: ChatAttachment[];
  estimate?: { cards: SolarChatCard[]; building: Building; result: Result };
  extractedBillInr?: number | null;
  extractedUnitsKwh?: number | null;
  extractedLoadKw?: number | null;
  appliedBill?: boolean;
  places?: AdvisorPlaceMatch[];
  snapshot?: RooftopSnapshotCard;
  capturingSnapshot?: boolean;
  actionBadges?: string[];
}

export type AiMapControlCommand =
  | { type: "focus_active_roof" }
  | { type: "zoom_in" }
  | { type: "zoom_out" }
  | { type: "auto_mark_roof" }
  | { type: "set_3d"; enabled: boolean }
  | { type: "set_map_type"; mapType: "satellite" | "hybrid" | "roadmap" };

interface SolarAdvisorProps {
  building: Building | null;
  inputs: Inputs | null;
  result: Result | null;
  panelFit?: RoofPanelFit | null | undefined;
  variant?: "glass" | "card" | "full" | undefined;
  compact?: boolean | undefined;
  onClose?: (() => void) | undefined;
  closeLabel?: string | undefined;
  headerAction?: React.ReactNode | undefined;
  initialPrompt?: string | null | undefined;
  onInitialPromptConsumed?: (() => void) | undefined;
  className?: string | undefined;
  onSelectPlace?: ((building: Building) => void) | undefined;
  onMapControl?: ((cmd: AiMapControlCommand) => void) | undefined;
}

export function SolarAdvisor({
  building,
  inputs,
  result,
  panelFit,
  variant = "glass",
  compact = false,
  onClose,
  closeLabel,
  headerAction,
  initialPrompt,
  onInitialPromptConsumed,
  className,
  onSelectPlace,
  onMapControl,
}: SolarAdvisorProps) {
  const isFull = variant === "full";
  const { lang, t, researchMap, saveResearch, patchInputs, addBuildings } = useSolar();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [auditing, setAuditing] = useState(false);
  const [jumpingPlaceId, setJumpingPlaceId] = useState<string | null>(null);
  const [botSpotlightOpen, setBotSpotlightOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const fileUrls = useRef(new Set<string>());
  useEffect(
    () => () => {
      fileUrls.current.forEach((url) => URL.revokeObjectURL(url));
      fileUrls.current.clear();
    },
    [],
  );
  const clearFiles = () => {
    fileUrls.current.forEach((url) => URL.revokeObjectURL(url));
    fileUrls.current.clear();
    setAttachments([]);
  };
  const addFiles = (files: FileList) => {
    const incoming = Array.from(files);
    if (incoming.length + attachments.length > 3 || incoming.some((file) => !validChatFile(file))) {
      setError(t.aiFileLimit);
      return;
    }
    const previews = incoming.map((file) => {
      const url = URL.createObjectURL(file);
      fileUrls.current.add(url);
      return { id: crypto.randomUUID(), name: file.name, type: file.type, url, file };
    });
    setAttachments((prev) => [...prev, ...previews]);
    setError(null);
  };
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const chatSpeech = useSpeechRecognition({
    lang,
    maxLength: 600,
    onTranscript: (text) => {
      setDraft(text);
    },
  });

  const research: SolarResearchResult | undefined = building ? researchMap[building.id] : undefined;

  const context = useMemo<SolarAdvisorContext | undefined>(() => {
    if (!building || !inputs || !result) return undefined;
    return {
      buildingName: building.name,
      locality: lang === "mr" ? building.localityMr : building.locality,
      buildingType: building.type,
      footprintM2: building.footprint,
      suitabilityPct: building.suitability,
      usableAreaM2: result.usableArea,
      usablePct: inputs.roofPct,
      monthlyBillInr: inputs.bill,
      systemKw: result.systemKw,
      panels: result.panels,
      panelWatt: result.panelWatt,
      fittedPanels: panelFit?.fittedCount,
      roofAxisDeg: panelFit?.roofAxisDeg,
      yearlyKwh: result.yearlyKwh,
      dailyKwh: result.dailyKwh,
      perPanelDailyKwh: result.perPanelDailyKwh,
      recommendedInverterKw: result.recommendedInverterKw,
      annualSavingsInr: result.annualSavings,
      grossCostInr: result.grossCost,
      subsidyInr: result.subsidy,
      netCostInr: result.netCost,
      paybackYears: result.payback,
      net25YearInr: result.cumulative[25] ?? 0,
      billCoverPct: result.billCover * 100,
      co2KgPerYear: result.co2,
      tariffInrPerKwh: result.tariff,
      effectiveIrradiance: result.effectiveIrradiance,
      effectivePr: result.effectivePr,
      isCalibrated: result.isCalibrated,
      sunshineHoursPerYear: research?.calibration?.sunshineHoursPerYear,
      meanTempC: research?.calibration?.meanTempC,
      yearLabel: research?.calibration?.yearLabel,
      dcrRequired: result.dcrRequired,
      subsidyEligibleKw: result.subsidyEligibleKw,
      estimatedSanctionedLoadKw: result.estimatedSanctionedLoadKw,
    };
  }, [building, inputs, result, panelFit, lang, research]);

  useEffect(() => {
    abortRef.current?.abort();
    chatSpeech.stop();
    setMessages([]);
    clearFiles();
    setError(null);
    setStreaming(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [building?.id]);

  useEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, streaming]);

  const promptCards = [
    { label: t.aiCardPayback, prompt: t.aiPromptPayback, icon: TrendingUp },
    { label: t.aiCardSubsidy, prompt: t.aiPromptSubsidy, icon: IndianRupee },
    { label: t.aiCardSizing, prompt: t.aiPromptSizing, icon: LayoutGrid },
    { label: t.aiCardMonsoon, prompt: t.aiPromptMonsoon, icon: CloudRain },
  ];
  const prompts = [
    t.aiPromptPayback,
    t.aiPromptSubsidy,
    t.aiPromptApply,
    t.aiPromptSizing,
    t.aiPromptMonsoon,
  ];

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === id ? null : cur));
    }, 1600);
  };

  const runPastReportAudit = async () => {
    if (!building || !inputs || !result || auditing) return;
    setAuditing(true);
    setError(null);
    try {
      const data = await fetchSolarResearch({
        buildingName: building.name,
        locality: lang === "mr" ? building.localityMr : building.locality,
        lat: building.lat,
        lng: building.lng,
        buildingType: building.type,
        footprintM2: building.footprint,
        suitabilityPct: building.suitability,
        usableAreaM2: result.usableArea,
        usablePct: inputs.roofPct,
        monthlyBillInr: inputs.bill,
        systemKw: result.systemKw,
        panels: result.panels,
        panelWatt: result.panelWatt,
        fittedPanels: panelFit?.fittedCount ?? result.panels,
        roofAxisDeg: panelFit?.roofAxisDeg ?? 0,
        tariffInrPerKwh: result.tariff,
        subsidyInr: result.subsidy,
        netCostInr: result.netCost,
        lang,
      });
      saveResearch(building.id, data);
      if (data.aiSummary) {
        setMessages((prev) => [
          ...prev,
          {
            id: `audit-${Date.now()}`,
            role: "assistant",
            content: data.aiSummary,
          },
        ]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setError(msg.includes("AI_NOT_CONFIGURED") ? t.aiNotConfigured : t.aiError);
    } finally {
      setAuditing(false);
    }
  };

  const sendQuestion = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    const pendingAttachments = [...attachments];
    if (streaming || (q.length < 2 && pendingAttachments.length === 0)) return;

    const displayAttachments: ChatAttachment[] = pendingAttachments.map(
      ({ file: _f, ...rest }) => rest,
    );
    const userMsg: Message = {
      id: `u-${Date.now()}`,
      role: "user",
      content: q,
      ...(displayAttachments.length > 0 ? { attachments: displayAttachments } : {}),
    };
    const assistantId = `a-${Date.now() + 1}`;
    const nextHistory = messages
      .filter((m) => m.content.trim().length > 0)
      .slice(-6)
      .map((m) => ({
        role: m.role,
        content: m.content,
      }));

    const cards = requestedSolarCards(q);
    const estimate = cards.length && building && result ? { cards, building, result } : undefined;
    setAttachments([]);
    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: assistantId, role: "assistant", content: "", ...(estimate ? { estimate } : {}) },
    ]);
    setDraft("");
    setError(null);
    setStreaming(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      if (pendingAttachments.length > 0) {
        const filesToAnalyze = pendingAttachments
          .map((item) => item.file)
          .filter((f): f is File => Boolean(f));
        const prepared = await Promise.all(filesToAnalyze.map((f) => prepareAttachmentForAi(f)));
        const analysis = await analyzeChatAttachments(
          {
            ...(q.length >= 2 ? { question: q } : {}),
            lang,
            attachments: prepared,
            ...(context ? { context } : {}),
          },
          controller.signal,
        );
        const billVal = normalizeExtractedBill(analysis.extractedBillInr);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: analysis.reply,
                  extractedBillInr: billVal,
                  extractedUnitsKwh: analysis.extractedUnitsKwh,
                  extractedLoadKw: analysis.extractedLoadKw,
                }
              : m,
          ),
        );
      } else {
        await streamSolarAdvisor(
          {
            question: q,
            lang,
            history: nextHistory,
            ...(context ? { context } : {}),
          },
          (delta) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + delta } : m)),
            );
          },
          controller.signal,
          (places) => {
            setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, places } : m)));
          },
          (actions) => {
            void runAdvisorActions(assistantId, actions, controller.signal);
          },
        );
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      const msg = err instanceof Error ? err.message : "";
      setError(msg.includes("AI_NOT_CONFIGURED") ? t.aiNotConfigured : t.aiError);
      setMessages((prev) =>
        prev.filter((m) => !(m.id === assistantId && !m.content && !m.estimate && !m.snapshot)),
      );
    } finally {
      setStreaming(false);
    }
  };

  const resolvePlaceToBuilding = async (place: AdvisorPlaceMatch): Promise<Building> => {
    try {
      const snapped = await lookupOsmBuildingAtPoint({
        data: {
          lat: place.lat,
          lng: place.lng,
          preferredName: place.name,
          preferredAddress: place.address,
        },
      });
      return snapped
        ? {
            ...snapped,
            name:
              snapped.name.startsWith("Solar Roof #") || snapped.name.startsWith("Thane Roof #")
                ? place.name
                : snapped.name,
            address: place.address || snapped.address,
          }
        : createPinnedThaneBuilding({
            lat: place.lat,
            lng: place.lng,
            name: place.name,
            address: place.address,
            type: place.type,
          });
    } catch {
      return createPinnedThaneBuilding({
        lat: place.lat,
        lng: place.lng,
        name: place.name,
        address: place.address,
        type: place.type,
      });
    }
  };

  const captureSnapshotIntoMessage = async (
    assistantId: string,
    target: Building | null,
    targetKw?: number,
    signal?: AbortSignal,
  ) => {
    if (!target) {
      setError(t.aiSnapshotNoRoof);
      return;
    }
    setMessages((prev) =>
      prev.map((m) => (m.id === assistantId ? { ...m, capturingSnapshot: true } : m)),
    );
    try {
      const zoom = target.footprint < 500 ? 20 : 19;
      const raw = await fetchRooftopSnapshot({ lat: target.lat, lng: target.lng, zoom }, signal);
      const card = await renderRooftopSnapshotWithOverlay(raw, {
        buildingName: target.name,
        subtitle: lang === "mr" ? target.localityMr : target.locality,
        polygon: target.polygon,
        footprintM2: target.footprint,
        systemKw: targetKw,
      });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId ? { ...m, snapshot: card, capturingSnapshot: false } : m,
        ),
      );
    } catch {
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, capturingSnapshot: false } : m)),
      );
      setError(t.aiSnapshotFailed);
    }
  };

  const runAdvisorActions = async (
    assistantId: string,
    actions: AdvisorAction[],
    signal?: AbortSignal,
  ) => {
    const badges: string[] = [];
    let resolvedTarget: Building | null = building;
    let shouldCapture = false;

    for (const action of actions) {
      if (action.type === "fly_to_place") {
        const resolved = await resolvePlaceToBuilding(action.place);
        addBuildings([resolved]);
        onSelectPlace?.(resolved);
        resolvedTarget = resolved;
        badges.push(t.aiActionMoved.replace("{name}", resolved.name));
      } else if (action.type === "focus_active_roof") {
        onMapControl?.({ type: "focus_active_roof" });
        if (building) {
          badges.push(t.aiActionZoomed.replace("{name}", building.name));
        }
      } else if (action.type === "zoom_in" || action.type === "zoom_out") {
        onMapControl?.({ type: action.type });
      } else if (action.type === "auto_mark_roof") {
        onMapControl?.({ type: "auto_mark_roof" });
        badges.push(t.aiActionAutoMark);
      } else if (action.type === "set_3d") {
        onMapControl?.({ type: "set_3d", enabled: action.enabled });
        badges.push(t.aiActionViewChanged.replace("{view}", action.enabled ? "3D" : "2D"));
      } else if (action.type === "set_map_type") {
        onMapControl?.({ type: "set_map_type", mapType: action.mapType });
        badges.push(t.aiActionViewChanged.replace("{view}", action.mapType));
      } else if (action.type === "capture_snapshot") {
        shouldCapture = true;
      }
    }

    if (badges.length > 0) {
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, actionBadges: badges } : m)),
      );
    }

    if (shouldCapture) {
      await captureSnapshotIntoMessage(
        assistantId,
        resolvedTarget,
        resolvedTarget?.id === building?.id ? result?.systemKw : undefined,
        signal,
      );
    }
  };

  const handleManualSnapshot = async () => {
    if (streaming) return;
    if (!building) {
      setError(t.aiSnapshotNoRoof);
      return;
    }
    setError(null);
    const assistantId = `a-${Date.now()}`;
    onMapControl?.({ type: "focus_active_roof" });
    setMessages((prev) => [
      ...prev,
      {
        id: assistantId,
        role: "assistant",
        content: t.aiActionZoomed.replace("{name}", building.name),
        capturingSnapshot: true,
        actionBadges: [t.aiActionZoomed.replace("{name}", building.name)],
      },
    ]);
    await captureSnapshotIntoMessage(assistantId, building, result?.systemKw);
  };

  const handleJumpToPlace = async (place: AdvisorPlaceMatch) => {
    if (jumpingPlaceId) return;
    setJumpingPlaceId(place.id);
    try {
      const resolved = await resolvePlaceToBuilding(place);
      addBuildings([resolved]);
      onSelectPlace?.(resolved);
    } finally {
      setJumpingPlaceId(null);
    }
  };

  const consumedPromptRef = useRef<string | null>(null);
  useEffect(() => {
    const q = initialPrompt?.trim();
    if (!q || consumedPromptRef.current === q) return;
    consumedPromptRef.current = q;
    onInitialPromptConsumed?.();
    const timer = window.setTimeout(() => {
      void sendQuestion(q);
    }, 30);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPrompt]);

  return (
    <section
      aria-label={t.aiAdvisor}
      className={cn(
        isFull
          ? "flex min-h-0 flex-1 w-full flex-col bg-[#0d0e0d] text-neutral-100"
          : variant === "glass"
            ? "glass pointer-events-auto flex flex-col rounded-[18px] p-4"
            : "flex flex-col rounded-xl border border-border bg-card p-5",
        !isFull && (streaming || auditing) && "sr-ai-shimmer border-primary/40",
        className,
      )}
    >
      <div
        className={cn(
          "flex shrink-0 items-center justify-between gap-2",
          isFull ? "border-b border-white/[0.07] bg-[#0d0e0d] px-5 py-3.5" : "items-start",
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setBotSpotlightOpen(true)}
            title={t.botOpenTitle}
            aria-label={t.botOpenTitle}
            className="shrink-0 cursor-pointer rounded-full outline-none transition-transform hover:scale-110 active:scale-95 focus-visible:ring-2 focus-visible:ring-[#d4f56a]"
          >
            <AiBotIcon
              state={
                chatSpeech.listening ? "listening" : streaming || auditing ? "thinking" : "idle"
              }
              className={isFull ? "size-11" : "size-9"}
            />
          </button>
          <div className="min-w-0">
            <h3
              className={cn(
                "truncate font-semibold leading-tight",
                isFull ? "text-[14px] tracking-tight text-white" : "text-sm",
              )}
            >
              {t.aiAdvisor}
            </h3>
            <p
              className={cn(
                "mt-0.5 truncate text-xs leading-tight tabular-nums",
                isFull ? "text-[#d4f56a]/85" : "text-muted-foreground",
              )}
            >
              {building
                ? `${building.name} · ${fmt(result?.systemKw ?? 0, 1)} kW`
                : t.aiAdvisorSubtitle}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {headerAction}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
                setMessages([]);
                setError(null);
              }}
              title={t.aiClear}
              aria-label={t.aiClear}
              className={cn(
                "grid place-items-center transition-colors focus-visible:outline-none focus-visible:ring-2",
                isFull
                  ? "size-8 rounded-full border border-white/[0.08] bg-white/[0.03] text-neutral-400 hover:border-[#d4f56a]/40 hover:text-[#d4f56a] focus-visible:ring-[#d4f56a]"
                  : "size-7 rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring",
              )}
            >
              <RotateCcw className={isFull ? "size-3.5" : "size-3.5"} />
            </button>
          )}
          {onClose &&
            (isFull ? (
              <button
                type="button"
                onClick={onClose}
                title={closeLabel ?? t.exitAiChatMode}
                aria-label={closeLabel ?? t.exitAiChatMode}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#d4f56a]/40 bg-[#d4f56a]/10 px-3 text-xs font-semibold text-[#d4f56a] transition-colors hover:bg-[#d4f56a] hover:text-[#0a0b0a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4f56a]"
              >
                <SlidersHorizontal className="size-3.5" />
                <span>{t.aiBackToControls}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                title={closeLabel ?? t.aiClear}
                aria-label={closeLabel ?? t.aiClear}
                className="grid size-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-4" />
              </button>
            ))}
        </div>
      </div>

      {/* Past solar archive verification bar (compact/card mode only; full chat keeps it minimal in the composer) */}
      {!isFull && building && result && (
        <div className="mt-3 rounded-xl border border-border bg-background/50 p-2.5">
          {research?.calibration ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 font-semibold",
                    isFull ? "text-[#d4f56a]" : "text-primary",
                  )}
                >
                  <CheckCircle2 className="size-3.5 text-[#d4f56a]" />
                  {t.calibratedBadge}
                </span>
                <button
                  type="button"
                  disabled={auditing}
                  onClick={() => void runPastReportAudit()}
                  className={cn(
                    "text-[11px] font-medium transition-colors",
                    isFull
                      ? "text-neutral-400 hover:text-[#d4f56a]"
                      : "text-muted-foreground hover:text-primary",
                  )}
                >
                  {auditing ? t.auditingRoof : t.aiAuditTitle}
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                <div
                  className={cn(
                    "rounded-xl px-2.5 py-1.5",
                    isFull ? "border border-white/[0.07] bg-[#161916]" : "bg-accent/60",
                  )}
                >
                  <div
                    className={cn(
                      "text-[10px]",
                      isFull ? "text-neutral-400" : "text-muted-foreground",
                    )}
                  >
                    {t.measuredGhi}
                  </div>
                  <div className={cn("font-bold tabular-nums", isFull && "text-white")}>
                    {fmt(research.calibration.annualGhiKwhM2)} kWh/m²
                  </div>
                </div>
                <div
                  className={cn(
                    "rounded-xl px-2.5 py-1.5",
                    isFull ? "border border-white/[0.07] bg-[#161916]" : "bg-accent/60",
                  )}
                >
                  <div
                    className={cn(
                      "text-[10px]",
                      isFull ? "text-neutral-400" : "text-muted-foreground",
                    )}
                  >
                    {t.sunshineHours}
                  </div>
                  <div className={cn("font-bold tabular-nums", isFull && "text-white")}>
                    {fmt(research.calibration.sunshineHoursPerYear)} h
                  </div>
                </div>
                <div
                  className={cn(
                    "rounded-xl px-2.5 py-1.5",
                    isFull ? "border border-white/[0.07] bg-[#161916]" : "bg-accent/60",
                  )}
                >
                  <div
                    className={cn(
                      "text-[10px]",
                      isFull ? "text-neutral-400" : "text-muted-foreground",
                    )}
                  >
                    {t.thermalPr}
                  </div>
                  <div className={cn("font-bold tabular-nums", isFull && "text-white")}>
                    {research.calibration.tempDeratedPr.toFixed(2)} (
                    {research.calibration.meanTempC}°C)
                  </div>
                </div>
              </div>
              {research.sources.length > 0 && (
                <div
                  className={cn(
                    "text-[10px] leading-tight",
                    isFull ? "text-neutral-500" : "text-muted-foreground",
                  )}
                >
                  {t.researchSources}: {research.sources.join(" · ")}
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              disabled={auditing}
              onClick={() => void runPastReportAudit()}
              className={cn(
                "flex w-full items-center justify-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-80",
                isFull
                  ? "bg-[#d4f56a] text-[#0a0b0a] hover:bg-[#bef264]"
                  : "bg-primary/15 text-primary hover:bg-primary/25",
                auditing && "sr-ai-shimmer",
              )}
            >
              {auditing ? (
                <AiThinkingWave label={t.auditingRoof} />
              ) : (
                <>
                  <Sun className="size-3.5" />
                  <span>{t.runAiAudit}</span>
                </>
              )}
            </button>
          )}
        </div>
      )}

      {messages.length === 0 ? (
        isFull ? (
          <div className="sr-scrollbar flex min-h-0 flex-1 flex-col justify-center overflow-y-auto bg-[#0d0e0d] px-5 py-6">
            <div className="mx-auto flex w-full max-w-sm flex-col items-start">
              <div className="mb-3 grid size-11 place-items-center rounded-full border border-[#d4f56a]/40 bg-[#d4f56a]/15 text-[#d4f56a] shadow-[0_0_24px_rgba(212,245,106,0.16)]">
                <Sparkles className="size-5" />
              </div>
              <h2 className="text-[22px] font-bold leading-snug tracking-tight text-white">
                {t.aiWelcomePrefix} <span className="text-[#d4f56a]">{t.aiAdvisor}</span>
              </h2>
              <p className="mt-1.5 text-[13px] leading-relaxed text-neutral-400">
                {t.aiWelcomeSub}
              </p>

              <div className="mt-5 grid w-full grid-cols-2 gap-2.5">
                {promptCards.map((card) => (
                  <button
                    key={card.prompt}
                    type="button"
                    disabled={streaming}
                    onClick={() => void sendQuestion(card.prompt)}
                    className="group flex flex-col justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#141614] p-3.5 text-left transition-all hover:border-[#d4f56a]/50 hover:bg-[#191d18] disabled:opacity-50"
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="grid size-7 place-items-center rounded-full bg-[#d4f56a] text-[#0a0b0a] transition-transform group-hover:scale-105">
                        <card.icon className="size-3.5" />
                      </span>
                      <ArrowUpRight className="size-3.5 text-neutral-500 transition-colors group-hover:text-[#d4f56a]" />
                    </div>
                    <span className="text-xs font-semibold leading-snug text-neutral-100">
                      {card.label}
                    </span>
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={streaming}
                onClick={() => void sendQuestion(t.aiPromptApply)}
                className="group mt-2.5 flex w-full items-center justify-between gap-3 rounded-2xl border border-[#d4f56a]/30 bg-[#d4f56a]/[0.07] px-3.5 py-3 text-left transition-all hover:border-[#d4f56a]/60 hover:bg-[#d4f56a]/[0.12] disabled:opacity-50"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#d4f56a] text-[#0a0b0a] transition-transform group-hover:scale-105">
                    <Landmark className="size-3.5" />
                  </span>
                  <span className="truncate text-xs font-semibold text-neutral-100">
                    {t.aiCardApply}
                  </span>
                </div>
                <ArrowUpRight className="size-3.5 shrink-0 text-[#d4f56a]" />
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex flex-col gap-2.5">
            <p className="text-xs leading-relaxed text-muted-foreground">{t.aiEmptyHint}</p>
            <div className="flex flex-wrap gap-1.5">
              {prompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={streaming}
                  onClick={() => void sendQuestion(prompt)}
                  className="rounded-lg border border-border bg-accent/60 px-2.5 py-1.5 text-left text-[11px] font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )
      ) : (
        <div
          ref={scrollRef}
          className={cn(
            "flex flex-col overflow-y-auto",
            isFull
              ? "sr-scrollbar min-h-0 flex-1 gap-4 bg-[#0d0e0d] px-5 py-5"
              : cn("no-scrollbar mt-3 gap-2.5 pr-0.5", compact ? "max-h-36" : "max-h-64"),
          )}
        >
          {messages.map((m) =>
            isFull ? (
              m.role === "user" ? (
                <div
                  key={m.id}
                  className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm border border-white/[0.08] bg-[#1a1d1a] px-4 py-2.5 text-[13px] leading-relaxed text-neutral-100"
                >
                  <SafeMessageText text={m.content} />
                  {m.attachments && m.attachments.length > 0 && (
                    <div className="mt-2 space-y-2">
                      <AttachmentPreviews files={m.attachments} t={t} />
                      <p className="text-[10px] text-muted-foreground">{t.aiPreviewOnly}</p>
                    </div>
                  )}
                </div>
              ) : (
                <div key={m.id} className="w-full max-w-[92%] space-y-1.5">
                  {m.estimate && <ChatEstimateCards {...m.estimate} t={t} />}
                  <div className="rounded-2xl rounded-tl-sm border border-white/[0.07] bg-[#141614] px-4 py-3 text-[13px] leading-relaxed text-neutral-200">
                    {m.actionBadges && m.actionBadges.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {m.actionBadges.map((badge, bi) => (
                          <span
                            key={`${m.id}-act-${bi}`}
                            className="inline-flex items-center gap-1 rounded-full border border-[#d4f56a]/35 bg-[#d4f56a]/12 px-2 py-0.5 text-[10.5px] font-semibold text-[#d4f56a]"
                          >
                            <MapPin className="size-2.5" />
                            <span>{badge}</span>
                          </span>
                        ))}
                      </div>
                    )}
                    {m.content ? (
                      <SafeMessageText text={m.content} />
                    ) : streaming ? (
                      <AiThinkingWave label={t.aiThinking} />
                    ) : null}
                    {m.capturingSnapshot && (
                      <div className="mt-3 flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#0c0d0c] px-3 py-2.5 text-[11.5px] text-neutral-300">
                        <Loader2 className="size-3.5 animate-spin text-[#d4f56a]" />
                        <span>{t.aiCapturingRoof}</span>
                      </div>
                    )}
                    {m.snapshot && (
                      <div className="mt-3 overflow-hidden rounded-xl border border-[#d4f56a]/30 bg-[#0c0d0c]">
                        <img
                          src={m.snapshot.imageDataUrl}
                          alt={`${t.aiSnapshotTitle} — ${m.snapshot.buildingName}`}
                          className="block aspect-square w-full object-cover"
                        />
                        <div className="flex items-center justify-between gap-2 px-3 py-2">
                          <div className="min-w-0">
                            <p className="truncate text-[11.5px] font-semibold text-white">
                              {t.aiSnapshotTitle}
                            </p>
                            <p className="truncate text-[10px] text-neutral-400">
                              {m.snapshot.buildingName}
                              {m.snapshot.footprintM2
                                ? ` · ${Math.round(m.snapshot.footprintM2)} m²`
                                : ""}
                            </p>
                          </div>
                          <a
                            href={m.snapshot.imageDataUrl}
                            download={`rooftop-${
                              m.snapshot.buildingName
                                .toLowerCase()
                                .replace(/[^a-z0-9]+/g, "-")
                                .slice(0, 32) || "snapshot"
                            }.png`}
                            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#d4f56a] px-2.5 py-1 text-[10.5px] font-bold text-[#0c0d0c] transition-colors hover:bg-[#bef264]"
                          >
                            <Download className="size-3" />
                            <span>{t.aiDownloadPng}</span>
                          </a>
                        </div>
                      </div>
                    )}
                    {m.places && m.places.length > 0 && (
                      <div className="mt-3 space-y-1.5 border-t border-white/[0.08] pt-2.5">
                        <p className="text-[10.5px] font-medium text-neutral-400">
                          {t.aiJumpPlacesTitle}
                        </p>
                        {m.places.map((place) => {
                          const isOpening = jumpingPlaceId === place.id;
                          return (
                            <button
                              key={place.id}
                              type="button"
                              disabled={Boolean(jumpingPlaceId)}
                              onClick={() => void handleJumpToPlace(place)}
                              className="flex w-full items-center justify-between gap-2.5 rounded-xl border border-white/[0.08] bg-[#0c0d0c] px-3 py-2 text-left transition-colors hover:border-[#d4f56a]/50 hover:bg-[#191d14] disabled:opacity-60"
                            >
                              <div className="flex min-w-0 items-start gap-2">
                                <MapPin className="mt-0.5 size-3.5 shrink-0 text-[#d4f56a]" />
                                <div className="min-w-0">
                                  <p className="truncate text-[12px] font-semibold text-white">
                                    {place.name}
                                  </p>
                                  <p className="truncate text-[10.5px] text-neutral-400">
                                    {place.address}
                                  </p>
                                </div>
                              </div>
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#d4f56a] px-2.5 py-1 text-[10.5px] font-bold text-[#0c0d0c]">
                                {isOpening ? (
                                  <>
                                    <Loader2 className="size-3 animate-spin" />
                                    {t.aiOpeningRoof}
                                  </>
                                ) : (
                                  <>
                                    {t.aiOpenRoofOnMap}
                                    <ArrowUpRight className="size-3" />
                                  </>
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {m.extractedBillInr && m.extractedBillInr >= 500 && building && (
                      <div className="mt-3 pt-2.5 border-t border-white/[0.08]">
                        <button
                          type="button"
                          disabled={m.appliedBill}
                          onClick={() => {
                            patchInputs(building.id, {
                              bill: m.extractedBillInr!,
                              panels: null,
                            });
                            setMessages((prev) =>
                              prev.map((item) =>
                                item.id === m.id ? { ...item, appliedBill: true } : item,
                              ),
                            );
                          }}
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold transition-colors",
                            m.appliedBill
                              ? "border border-[#d4f56a]/40 bg-[#d4f56a]/15 text-[#d4f56a]"
                              : "bg-[#d4f56a] text-[#0c0d0c] hover:bg-[#bef264]",
                          )}
                        >
                          {m.appliedBill ? (
                            <>
                              <CheckCircle2 className="size-3.5" />
                              <span>
                                {t.aiBillApplied.replace("{amount}", fmt(m.extractedBillInr))}
                              </span>
                            </>
                          ) : (
                            <>
                              <IndianRupee className="size-3.5" />
                              <span>
                                {t.aiApplyBillBtn.replace("{amount}", fmt(m.extractedBillInr))}
                              </span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                  {m.content && (
                    <div className="flex items-center gap-2 pl-1">
                      <button
                        type="button"
                        onClick={() => handleCopy(m.id, m.content)}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-neutral-500 transition-colors hover:bg-white/[0.06] hover:text-[#d4f56a]"
                      >
                        {copiedId === m.id ? (
                          <>
                            <Check className="size-3 text-[#d4f56a]" />
                            <span className="text-[#d4f56a]">{t.aiCopied}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="size-3" />
                            <span>{t.aiCopy}</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )
            ) : (
              <div
                key={m.id}
                className={cn(
                  "rounded-xl px-3 py-2 text-xs leading-relaxed",
                  m.role === "user"
                    ? "ml-6 self-end bg-primary/15 text-foreground"
                    : "mr-3 border border-border bg-background/60 text-foreground",
                )}
              >
                {m.estimate && <ChatEstimateCards {...m.estimate} t={t} />}
                {m.attachments && <AttachmentPreviews files={m.attachments} t={t} />}
                {m.content ? (
                  <SafeMessageText text={m.content} />
                ) : (
                  <AiThinkingWave label={t.aiThinking} />
                )}
                {m.places && m.places.length > 0 && (
                  <div className="mt-2 space-y-1 border-t border-border pt-2">
                    {m.places.slice(0, 2).map((place) => (
                      <button
                        key={place.id}
                        type="button"
                        disabled={Boolean(jumpingPlaceId)}
                        onClick={() => void handleJumpToPlace(place)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-left text-[11px] hover:border-primary/40 disabled:opacity-60"
                      >
                        <span className="truncate font-medium">{place.name}</span>
                        <span className="shrink-0 font-semibold text-primary">
                          {jumpingPlaceId === place.id ? t.aiOpeningRoof : t.aiOpenRoofOnMap}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ),
          )}
        </div>
      )}

      {error && (
        <p
          className={cn(
            "rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive",
            isFull ? "mx-5 mb-2" : "mt-2",
          )}
        >
          {error}
        </p>
      )}

      {isFull ? (
        <div className="shrink-0 border-t border-white/[0.07] bg-[#0d0e0d] px-5 pb-4 pt-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendQuestion(draft);
            }}
            className="rounded-2xl border border-white/[0.1] bg-[#141614] p-3 transition-colors focus-within:border-[#d4f56a]/55"
          >
            {attachments.length > 0 && (
              <div className="mb-3 space-y-2">
                <AttachmentPreviews
                  files={attachments}
                  t={t}
                  onRemove={(id) => {
                    const file = attachments.find((item) => item.id === id);
                    if (file) {
                      URL.revokeObjectURL(file.url);
                      fileUrls.current.delete(file.url);
                    }
                    setAttachments((prev) => prev.filter((file) => file.id !== id));
                  }}
                />
                <p className="text-[10px] text-neutral-400">{t.aiAnalyzeAttachmentHint}</p>
              </div>
            )}
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={t.aiPlaceholder}
              aria-label={t.aiPlaceholder}
              maxLength={600}
              className="mb-2.5 h-7 w-full bg-transparent px-0.5 text-[13px] text-neutral-100 outline-none placeholder:text-neutral-500"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <ChatTools
                  t={t}
                  disabled={streaming}
                  onFiles={addFiles}
                  onSelectPlace={onSelectPlace}
                  onReset={() => {
                    abortRef.current?.abort();
                    chatSpeech.stop();
                    chatSpeech.clearError();
                    setMessages([]);
                    clearFiles();
                    setError(null);
                    setStreaming(false);
                  }}
                />
                {building && result && (
                  <button
                    type="button"
                    disabled={auditing}
                    onClick={() => void runPastReportAudit()}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[11px] font-semibold transition-colors",
                      research?.calibration
                        ? "border-[#d4f56a]/45 bg-[#d4f56a]/15 text-[#d4f56a]"
                        : "border-white/[0.1] bg-white/[0.04] text-neutral-300 hover:border-[#d4f56a]/45 hover:text-[#d4f56a]",
                    )}
                  >
                    <Sun className="size-3" />
                    <span>{t.aiChipAudit}</span>
                  </button>
                )}
                {building && (
                  <button
                    type="button"
                    disabled={streaming}
                    onClick={() => void handleManualSnapshot()}
                    title={t.aiCaptureRoof}
                    aria-label={t.aiCaptureRoof}
                    className="grid size-8 shrink-0 place-items-center rounded-full border border-white/[0.1] bg-white/[0.04] text-neutral-300 transition-colors hover:border-[#d4f56a]/45 hover:text-[#d4f56a] disabled:opacity-50"
                  >
                    <Camera className="size-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <VoiceMicButton
                  listening={chatSpeech.listening}
                  supported={chatSpeech.supported}
                  disabled={streaming}
                  t={t}
                  onClick={() => chatSpeech.toggle(draft)}
                />
                <button
                  type="submit"
                  disabled={streaming || (draft.trim().length < 2 && attachments.length === 0)}
                  aria-label={t.aiSend}
                  title={t.aiSend}
                  className="grid size-8 shrink-0 place-items-center rounded-full bg-[#d4f56a] text-[#0a0b0a] transition-colors hover:bg-[#bef264] disabled:bg-white/[0.08] disabled:text-neutral-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d4f56a]"
                >
                  {streaming ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <ArrowUp className="size-4" />
                  )}
                </button>
              </div>
            </div>
            {(chatSpeech.listening || chatSpeech.error) && (
              <p
                role={chatSpeech.error ? "alert" : "status"}
                className={cn(
                  "mt-2 text-[11px]",
                  chatSpeech.error ? "text-amber-300" : "text-[#d4f56a]",
                )}
              >
                {chatSpeech.error ? speechErrorMessage(chatSpeech.error, t) : t.voiceListening}
              </p>
            )}
          </form>
          {building && result && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[t.aiShowSavings, t.aiShowRoof, t.aiShowPanels].map((prompt) => (
                <button
                  type="button"
                  key={prompt}
                  disabled={streaming}
                  onClick={() => void sendQuestion(prompt)}
                  className="rounded-full border border-border px-2 py-1 text-[10px] text-muted-foreground hover:text-primary disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}
          <p className="mt-2 text-center text-[11px] leading-tight text-neutral-500">
            {t.aiDisclaimer}
          </p>
        </div>
      ) : (
        <div className="mt-3 shrink-0 space-y-1.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              chatSpeech.stop();
              void sendQuestion(draft);
            }}
            className="flex items-center gap-2"
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={t.aiPlaceholder}
              aria-label={t.aiPlaceholder}
              maxLength={600}
              className="h-9 min-w-0 flex-1 rounded-xl border border-border bg-background/70 px-3 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-primary"
            />
            <VoiceMicButton
              listening={chatSpeech.listening}
              supported={chatSpeech.supported}
              disabled={streaming}
              t={t}
              onClick={() => chatSpeech.toggle(draft)}
              className="size-9 rounded-xl"
            />
            <Button
              type="submit"
              size="sm"
              disabled={streaming || (draft.trim().length < 2 && attachments.length === 0)}
              aria-label={t.aiSend}
              className="h-9 shrink-0 rounded-xl px-3"
            >
              {streaming ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Send className="size-3.5" />
              )}
              <span className="hidden sm:inline">{t.aiSend}</span>
            </Button>
          </form>
          {(chatSpeech.listening || chatSpeech.error) && (
            <p
              role={chatSpeech.error ? "alert" : "status"}
              className={cn("text-[11px]", chatSpeech.error ? "text-amber-300" : "text-primary")}
            >
              {chatSpeech.error ? speechErrorMessage(chatSpeech.error, t) : t.voiceListening}
            </p>
          )}
        </div>
      )}
      <AiBotSpotlight
        open={botSpotlightOpen}
        onClose={() => setBotSpotlightOpen(false)}
        onAsk={(prompt) => void sendQuestion(prompt)}
        buildingName={building?.name}
        t={t}
      />
    </section>
  );
}

/** Renders clean, human-friendly chat formatting using safe React nodes (no raw # hashes or HTML). */
function renderInlineSegments(text: string): React.ReactNode[] {
  const segments = text.split(
    /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https:\/\/[^\s)]+\)|https:\/\/[^\s),;]+)/g,
  );
  return segments.map((seg, j) => {
    if (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4) {
      return (
        <strong key={j} className="font-semibold text-white">
          {seg.slice(2, -2)}
        </strong>
      );
    }
    if (seg.startsWith("`") && seg.endsWith("`") && seg.length > 2) {
      return (
        <span key={j} className="rounded bg-white/[0.08] px-1 py-0.5 font-medium text-[#d4f56a]">
          {seg.slice(1, -1)}
        </span>
      );
    }
    const mdMatch = /^\[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/.exec(seg);
    if (mdMatch) {
      const label = mdMatch[1] ?? "";
      const href = mdMatch[2] ?? "";
      return (
        <a
          key={j}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-[#d4f56a] underline decoration-[#d4f56a]/50 underline-offset-2 hover:text-[#e5fb99]"
        >
          {label}
        </a>
      );
    }
    if (seg.startsWith("https://")) {
      const cleaned = seg.replace(/[.!?]+$/, "");
      const trailing = seg.slice(cleaned.length);
      return (
        <span key={j}>
          <a
            href={cleaned}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#d4f56a] underline decoration-[#d4f56a]/50 underline-offset-2 hover:text-[#e5fb99]"
          >
            {cleaned}
          </a>
          {trailing}
        </span>
      );
    }
    return <span key={j}>{seg}</span>;
  });
}

function SafeMessageText({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed text-neutral-200">
      {lines.map((rawLine, i) => {
        const line = rawLine.trim();
        if (!line) return <div key={i} className="h-1" />;

        // Hide raw horizontal rules and replace with a subtle divider
        if (/^([-*_]){3,}$/.test(line)) {
          return <hr key={i} className="my-2 border-white/[0.08]" />;
        }

        // Convert markdown headings (#, ##, ###, ####) into clean bold labels with zero raw hashes
        const headingMatch = /^#{1,6}\s+(.+)$/.exec(line);
        if (headingMatch) {
          const title = (headingMatch[1] ?? "").replace(/\*+/g, "").trim();
          return (
            <p key={i} className="pt-1.5 text-[13px] font-semibold text-[#d4f56a]">
              {title}
            </p>
          );
        }

        // Bullet points (- item / * item)
        const bulletMatch = /^[-*•]\s+(.+)$/.exec(line);
        if (bulletMatch) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span
                className="mt-2 size-1 shrink-0 rounded-full bg-[#d4f56a]/80"
                aria-hidden="true"
              />
              <p className="min-w-0 flex-1">{renderInlineSegments(bulletMatch[1] ?? "")}</p>
            </div>
          );
        }

        // Numbered steps (1. item)
        const numMatch = /^(\d+)[.)]\s+(.+)$/.exec(line);
        if (numMatch) {
          return (
            <div key={i} className="flex items-start gap-2 pl-0.5">
              <span className="shrink-0 font-semibold text-[#d4f56a] tabular-nums">
                {numMatch[1]}.
              </span>
              <p className="min-w-0 flex-1">{renderInlineSegments(numMatch[2] ?? "")}</p>
            </div>
          );
        }

        return <p key={i}>{renderInlineSegments(rawLine)}</p>;
      })}
    </div>
  );
}
