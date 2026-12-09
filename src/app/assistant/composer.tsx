"use client";

import { ArrowUpIcon, MicrophoneIcon, PaperPlaneRightIcon, StopIcon } from "@phosphor-icons/react";
import { useSpeechRecognition } from "../use-speech";

/**
 * Caja de texto del chat. El micrófono dicta dentro del input (Web Speech API)
 * — no envía solo: la persona revisa y manda con Enter o el botón.
 */
export function Composer({
  value,
  onChange,
  onSubmit,
  disabled,
  placeholder,
  variant,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  disabled: boolean;
  placeholder: string;
  variant: "cabina" | "movil" | "barra";
}) {
  const speech = useSpeechRecognition({
    onFinal: (t) => onChange(value ? `${value.trimEnd()} ${t}` : t),
  });
  const shown = speech.interim ? `${value}${value ? " " : ""}${speech.interim}` : value;

  function submit() {
    if (speech.listening) speech.stop();
    if (!value.trim() || disabled) return;
    onSubmit();
  }

  const mic = speech.supported && (
    <button
      type="button"
      title={speech.listening ? "Detener dictado" : "Dictar"}
      aria-pressed={speech.listening}
      onClick={() => (speech.listening ? speech.stop() : speech.start())}
      className={`flex shrink-0 items-center justify-center text-neutral-400 transition-colors hover:bg-accent-900 hover:text-accent-300 ${
        variant === "movil" ? "h-9 w-9 rounded-md border border-neutral-800 light:rounded-full light:border-transparent light:bg-neutral-900" : variant === "barra" ? "h-9 w-9 rounded-lg" : "h-[34px] w-[34px] rounded-md"
      } ${speech.listening ? "bg-accent-900 text-accent-300" : ""}`}
    >
      {speech.listening ? <StopIcon size={16} className="animate-pulse" /> : <MicrophoneIcon size={18} />}
    </button>
  );

  const input = (
    <input
      value={shown}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          submit();
        }
      }}
      aria-label="Mensaje para Klavdia"
      placeholder={speech.listening ? "Escuchando…" : placeholder}
      className={`min-w-0 flex-1 border-0 bg-transparent text-fg outline-none ${
        variant === "movil" ? "h-10 text-[15px] placeholder:text-neutral-600" : variant === "barra" ? "h-9 text-[14px]" : "h-[34px] text-[14px]"
      }`}
    />
  );

  if (variant === "movil") {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex h-12 items-center gap-2 rounded-md border border-neutral-800 bg-surface pl-3.5 pr-1.5 transition-colors focus-within:border-fg light:rounded-full light:border-transparent light:focus-within:border-fg">
          {input}
          {mic}
          <button
            type="button"
            title="Enviar"
            onClick={submit}
            disabled={disabled || !value.trim()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-accent bg-accent text-bg transition-opacity hover:opacity-85 disabled:opacity-40 light:rounded-full"
          >
            <ArrowUpIcon size={16} />
          </button>
        </div>
        {speech.error && <span className="pl-1 text-[12px] text-neutral-400">{speech.error}</span>}
      </div>
    );
  }

  if (variant === "barra") {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2 rounded-xl border border-neutral-800 bg-surface py-1 pl-4 pr-1 transition-colors focus-within:border-fg light:rounded-full light:border-transparent light:focus-within:border-fg">
          {input}
          {mic}
          <button
            type="button"
            onClick={submit}
            disabled={disabled || !value.trim()}
            title="Enviar"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-bg transition-opacity hover:opacity-85 disabled:opacity-30"
          >
            <ArrowUpIcon size={16} />
          </button>
        </div>
        {speech.error && <span className="pl-1 text-[12px] text-neutral-400">{speech.error}</span>}
      </div>
    );
  }

  return (
    <div className="flex max-w-[700px] flex-col gap-1">
      <div className="flex items-center gap-2 rounded-xl border border-neutral-800 bg-surface py-1.5 pl-4 pr-1.5 transition-colors focus-within:border-accent-700">
        {input}
        {mic}
        <button
          type="button"
          onClick={submit}
          disabled={disabled || !value.trim()}
          className="inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-md border border-accent px-3.5 text-[13px] font-medium text-accent-300 transition-colors hover:bg-accent-900 active:bg-accent-800 disabled:opacity-40"
        >
          Enviar
          <PaperPlaneRightIcon size={14} />
        </button>
      </div>
      {speech.error && <span className="pl-1 text-[12px] text-neutral-400">{speech.error}</span>}
    </div>
  );
}
