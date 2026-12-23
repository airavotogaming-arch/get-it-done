import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { FileText, MapPin, Plus, RotateCcw, Search, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { searchOsmBuildings } from "@/lib/osm";
import type { ChatAttachment } from "@/lib/chat-tools";
import type { Strings } from "@/lib/i18n";
import type { Building } from "@/lib/solar";
import { useSolar } from "@/lib/solar-context";
import { useSpeechRecognition } from "@/lib/use-speech-recognition";
import { VoiceMicButton, speechErrorMessage } from "./VoiceMicButton";

export function AttachmentPreviews({
  files,
  t,
  onRemove,
}: {
  files: ChatAttachment[];
  t: Strings;
  onRemove?: (id: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {files.map((file) => (
        <div
          key={file.id}
          className="relative w-28 overflow-hidden rounded-xl border border-border bg-card"
        >
          <a
            href={file.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`${t.aiOpenFile}: ${file.name}`}
            className="block p-2"
          >
            {file.type.startsWith("image/") ? (
              <img
                src={file.url}
                alt={file.name}
                width={96}
                height={64}
                className="h-16 w-full object-cover rounded-lg"
              />
            ) : (
              <div className="grid h-16 place-items-center">
                <FileText className="size-7 text-primary" />
              </div>
            )}
            <p className="mt-1 truncate text-[10px]">{file.name}</p>
          </a>
          {onRemove && (
            <button
              type="button"
              aria-label={`${t.aiRemoveFile}: ${file.name}`}
              onClick={() => onRemove(file.id)}
              className="absolute right-0 top-0 rounded-full bg-background p-1"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function ChatTools({
  t,
  disabled,
  onFiles,
  onReset,
  onSelectPlace,
}: {
  t: Strings;
  disabled: boolean;
  onFiles: (files: FileList) => void;
  onReset: () => void;
  onSelectPlace?: ((building: Building) => void) | undefined;
}) {
  const { buildings, addBuildings, setSelectedId, setTypes, lang } = useSolar();
  const [menu, setMenu] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Building[]>([]);
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState(false);
  const search = useServerFn(searchOsmBuildings);
  const input = useRef<HTMLInputElement>(null);
  const placeSpeech = useSpeechRecognition({
    lang,
    maxLength: 120,
    onTranscript: (text) => {
      setQuery(text);
      setFound([]);
      setSearched(false);
    },
  });
  const local = buildings.filter((b) =>
    `${b.name} ${b.locality} ${b.localityMr}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const unique = [...new Map([...local, ...found].map((b) => [b.id, b])).values()].slice(0, 12);
  const row =
    "flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-accent";
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        accept="application/pdf,image/jpeg,image/png,image/webp"
        className="hidden"
        aria-label={t.aiAttach}
        onChange={(e) => {
          if (e.target.files) onFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <Popover open={menu} onOpenChange={setMenu}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={t.aiTools}
            className="grid size-8 place-items-center rounded-full border border-border text-foreground hover:text-primary disabled:opacity-50"
          >
            <Plus className="size-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" className="w-60 rounded-2xl p-2">
          <button
            type="button"
            className={row}
            onClick={() => {
              setMenu(false);
              input.current?.click();
            }}
          >
            <FileText className="size-4" />
            {t.aiAttach}
          </button>
          <button
            type="button"
            className={row}
            onClick={() => {
              setMenu(false);
              setOpen(true);
            }}
          >
            <Search className="size-4" />
            {t.aiFindPlace}
          </button>
          <button
            type="button"
            className={row}
            onClick={() => {
              setMenu(false);
              onReset();
            }}
          >
            <RotateCcw className="size-4" />
            {t.aiChipNewChat}
          </button>
        </PopoverContent>
      </Popover>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            placeSpeech.stop();
            placeSpeech.clearError();
          }
          setOpen(nextOpen);
        }}
      >
        <DialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl p-5">
          <DialogTitle>{t.aiFindPlace}</DialogTitle>
          <DialogDescription>{t.aiPlaceHint}</DialogDescription>
          <form
            className="flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (query.trim().length < 2 || busy) return;
              setBusy(true);
              setError(false);
              try {
                setFound(await search({ data: { query: query.trim() } }));
                setSearched(true);
              } catch {
                setError(true);
              } finally {
                setBusy(false);
              }
            }}
          >
            <input
              aria-label={t.aiSearchPlaces}
              placeholder={t.search}
              value={query}
              maxLength={120}
              onChange={(e) => {
                setQuery(e.target.value);
                setFound([]);
                setSearched(false);
              }}
              disabled={busy}
              className="min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-sm"
            />
            <VoiceMicButton
              listening={placeSpeech.listening}
              supported={placeSpeech.supported}
              disabled={busy}
              t={t}
              onClick={() => placeSpeech.toggle(query)}
              className="size-9 rounded-xl"
            />
            <Button
              type="submit"
              disabled={busy || query.trim().length < 2}
              aria-label={t.aiSearchPlaces}
            >
              {busy ? t.loadingMap : <Search className="size-4" />}
            </Button>
          </form>
          {(placeSpeech.listening || placeSpeech.error) && (
            <p
              role={placeSpeech.error ? "alert" : "status"}
              className={placeSpeech.error ? "text-xs text-amber-300" : "text-xs text-primary"}
            >
              {placeSpeech.error ? speechErrorMessage(placeSpeech.error, t) : t.voiceListening}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-muted-foreground">
              {t.aiError}
            </p>
          )}
          <div className="space-y-1">
            {unique.map((b) => (
              <button
                type="button"
                key={b.id}
                disabled={busy}
                className={row}
                onClick={() => {
                  addBuildings([b]);
                  setTypes((prev) => new Set(prev).add(b.type));
                  if (onSelectPlace) onSelectPlace(b);
                  else setSelectedId(b.id);
                  setOpen(false);
                }}
              >
                <MapPin className="size-4 shrink-0 text-primary" />
                <span className="min-w-0">
                  <span className="block font-semibold">{b.name}</span>
                  <span className="block text-muted-foreground">
                    {lang === "mr" ? b.localityMr : b.locality}
                  </span>
                </span>
              </button>
            ))}
          </div>
          {searched && unique.length === 0 && (
            <p className="text-sm text-muted-foreground">{t.aiNoPlaces}</p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
