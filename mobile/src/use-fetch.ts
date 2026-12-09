import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { api } from "./api";

/**
 * GET con recarga manual y, opcionalmente, polling mientras la app está en primer plano.
 * Al volver a la app desde segundo plano refresca solo (los turnos pueden haber cambiado).
 */
export function useFetch<T>(path: string | null, pollMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const pathRef = useRef(path);
  pathRef.current = path;

  const reload = useCallback(async () => {
    const p = pathRef.current;
    if (!p) return;
    try {
      const d = await api<T>(p);
      if (pathRef.current === p) {
        setData(d);
        setError("");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar.");
    }
  }, []);

  useEffect(() => {
    setData(null);
    void reload();
  }, [path, reload]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s === "active" && void reload());
    if (!pollMs) return () => sub.remove();
    const id = setInterval(() => AppState.currentState === "active" && void reload(), pollMs);
    return () => {
      sub.remove();
      clearInterval(id);
    };
  }, [pollMs, reload]);

  return { data, error, reload };
}
