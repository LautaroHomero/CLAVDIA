"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { K_PATH } from "./ui";

// Logo de entrada: una letra recorre el abecedario rápido (a… j), aterriza en la k, se vuelve la к
// de la marca y escribe «lavdia». Se repite cada tanto; un clic lo repite. Con "reducir movimiento"
// se muestra el logo final, sin animación.

const ABC = "abcdefghij".split("");
const REST = "lavdia";
const STEP_MS = 55;
const TYPE_MS = 110;
const PAUSE_MS = 4500;

export function IntroBrand({ size = 56, loop = true }: { size?: number | string; loop?: boolean }) {
  const [first, setFirst] = useState("к");
  const [mark, setMark] = useState(true);
  const [rest, setRest] = useState(REST);
  const [cycling, setCycling] = useState(false);
  const timers = useRef<number[]>([]);
  const again = useRef<() => void>(() => {});

  const stop = useCallback(() => {
    timers.current.forEach(window.clearTimeout);
    timers.current = [];
  }, []);

  const run = useCallback(() => {
    stop();
    const at = (ms: number, fn: () => void) => {
      timers.current.push(window.setTimeout(fn, ms));
    };
    // 1) recorre el abecedario
    setFirst(ABC[0]);
    setMark(false);
    setRest("");
    setCycling(true);
    ABC.forEach((l, i) => at(i * STEP_MS, () => setFirst(l)));
    // 2) llega a la k
    let t = ABC.length * STEP_MS;
    at(t, () => {
      setFirst("k");
      setCycling(false);
    });
    // 3) la k se vuelve la к de la marca
    t += 260;
    at(t, () => setMark(true));
    // 4) escribe «lavdia»
    REST.split("").forEach((_, i) => at(t + 180 + i * TYPE_MS, () => setRest(REST.slice(0, i + 1))));
    // 5) pausa y vuelve a empezar
    if (loop) at(t + 180 + REST.length * TYPE_MS + PAUSE_MS, () => again.current());
  }, [stop, loop]);

  useEffect(() => {
    again.current = run;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setTimeout(run, 0);
    return () => {
      window.clearTimeout(id);
      stop();
    };
  }, [run, stop]);

  return (
    <button
      type="button"
      onClick={run}
      aria-label="Klavdia. Repetir animación"
      className="block whitespace-nowrap text-left font-display font-medium leading-[1.15] text-fg"
      style={{ fontSize: size, minHeight: "1.15em" }}
    >
      <span aria-hidden className="inline-block">
        <span className="inline-block" style={cycling ? { width: ".95em", textAlign: "left" } : undefined}>
          {mark ? (
            <svg
              viewBox="0 0 124 100"
              className="cl-reveal inline-block fill-current"
              style={{ height: ".72em", width: ".893em" }}
            >
              <path d={K_PATH} />
            </svg>
          ) : (
            first
          )}
        </span>
        <span style={{ marginLeft: ".04em" }}>{rest}</span>
        <span className="ml-[3px] inline-block h-[.85em] w-[3px] animate-cl-blink bg-accent align-baseline" />
      </span>
    </button>
  );
}
