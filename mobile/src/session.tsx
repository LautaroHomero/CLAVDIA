// Sesión: el token va al llavero del teléfono (SecureStore), nunca a AsyncStorage.
// Al abrir la app se valida contra /api/auth/me; si la contraseña cambió o se revocó, vuelve al login.

import * as SecureStore from "expo-secure-store";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, setToken, setUnauthorizedHandler } from "./api";
import { clearMedReminders } from "./med-reminders";
import { registerForPush, unregisterPush } from "./notifications";
import type { Actor, LoginResponse, Role } from "./types";

const KEY = "klavdia.session";

type Status = "loading" | "out" | "in";
interface SessionCtx {
  status: Status;
  actor: Actor | null;
  /** Devuelve los consultorios si el profesional tiene más de uno y tiene que elegir, o "mfa" si falta el código de dos pasos. */
  login: (
    identifier: string,
    password: string,
    organizationId?: string,
    code?: string,
  ) => Promise<{ id: string; name: string; role: Role }[] | "mfa" | null>;
  logout: () => Promise<void>;
}

const Ctx = createContext<SessionCtx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [actor, setActor] = useState<Actor | null>(null);

  const clear = useCallback(async () => {
    setToken(null);
    setActor(null);
    setStatus("out");
    await SecureStore.deleteItemAsync(KEY).catch(() => {});
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => void clear());
    (async () => {
      const raw = await SecureStore.getItemAsync(KEY).catch(() => null);
      let saved: { token: string; actor: Actor } | null = null;
      try {
        saved = raw ? JSON.parse(raw) : null;
      } catch {
        saved = null;
      }
      if (!saved?.token) return setStatus("out");
      // Arranca con lo guardado (abre al instante, y sin señal también); después se valida.
      setToken(saved.token);
      setActor(saved.actor);
      setStatus("in");
      try {
        const { actor } = await api<{ actor: Actor }>("/api/auth/me");
        setActor(actor);
        await SecureStore.setItemAsync(KEY, JSON.stringify({ token: saved.token, actor }));
        if (actor.role === "paciente") void registerForPush(false); // refresca el token si cambió
      } catch {
        // 401 → el handler ya cerró la sesión. Sin red → seguimos con lo guardado.
      }
    })();
    return () => setUnauthorizedHandler(null);
  }, [clear]);

  const login = useCallback<SessionCtx["login"]>(async (identifier, password, organizationId, code) => {
    const res = await api<LoginResponse>("/api/auth/login", {
      method: "POST",
      body: { identifier, password, organizationId, code, client: "mobile" },
    });
    if (res.needsOrg) return res.organizations;
    if (res.mfaRequired) return "mfa";
    setToken(res.token);
    await SecureStore.setItemAsync(KEY, JSON.stringify({ token: res.token, actor: res.actor }));
    setActor(res.actor);
    setStatus("in");
    if (res.actor.role === "paciente") void registerForPush(true);
    return null;
  }, []);

  const logout = useCallback(async () => {
    await unregisterPush();
    await clearMedReminders();
    await clear();
  }, [clear]);

  const value = useMemo(() => ({ status, actor, login, logout }), [status, actor, login, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession fuera de SessionProvider");
  return v;
}
