// Primitivas de UI propias: sin librerías de componentes ni íconos, para que la app pese poco.
// Tokens tomados de la web (tinta carbón, lienzo claro / negro, tarjetas con borde fino).

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const dark = {
  bg: "#0a0a0a",
  surface: "#151515",
  border: "#262626",
  fg: "#f5f5f5",
  text: "#d4d4d4",
  muted: "#8a8a8a",
  accent: "#f5f5f5",
  onAccent: "#0a0a0a",
  danger: "#f87171",
  warn: "#fbbf24",
};
const light: typeof dark = {
  bg: "#f0f3f5",
  surface: "#ffffff",
  border: "#e2e6ea",
  fg: "#222832",
  text: "#3a414c",
  muted: "#7a828e",
  accent: "#222832",
  onAccent: "#ffffff",
  danger: "#c2410c",
  warn: "#b45309",
};
export type Theme = typeof dark;

const ThemeCtx = createContext<Theme>(dark);
export function ThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme();
  return <ThemeCtx.Provider value={scheme === "light" ? light : dark}>{children}</ThemeCtx.Provider>;
}
export const useTheme = () => useContext(ThemeCtx);

// ---------------------------------------------------------------------------
// Texto
// ---------------------------------------------------------------------------

type Variant = "title" | "h2" | "body" | "small" | "label" | "big";
const VARIANTS: Record<Variant, TextStyle> = {
  big: { fontSize: 44, fontWeight: "600", letterSpacing: -1, fontVariant: ["tabular-nums"] },
  title: { fontSize: 24, fontWeight: "600", letterSpacing: -0.3 },
  h2: { fontSize: 17, fontWeight: "600" },
  body: { fontSize: 15, lineHeight: 21 },
  small: { fontSize: 13, lineHeight: 18 },
  label: { fontSize: 11, letterSpacing: 0.8, textTransform: "uppercase", fontWeight: "500" },
};

export function T({
  v = "body",
  muted,
  color,
  style,
  children,
  numberOfLines,
}: {
  v?: Variant;
  muted?: boolean;
  color?: string;
  style?: TextStyle;
  children: ReactNode;
  numberOfLines?: number;
}) {
  const t = useTheme();
  const base = v === "body" || v === "small" ? t.text : t.fg;
  return (
    <Text numberOfLines={numberOfLines} style={[VARIANTS[v], { color: color ?? (muted || v === "label" ? t.muted : base) }, style]}>
      {children}
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Contenedores
// ---------------------------------------------------------------------------

/** Pantalla con scroll y "tirar para actualizar". */
export function Screen({
  children,
  onRefresh,
  header,
}: {
  children: ReactNode;
  onRefresh?: () => Promise<unknown>;
  header?: ReactNode;
}) {
  const t = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    if (!onRefresh) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }, [onRefresh]);
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      {header}
      <ScrollView
        contentContainerStyle={s.screen}
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.muted} /> : undefined}
      >
        {children}
      </ScrollView>
    </View>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: ViewStyle; onPress?: () => void }) {
  const t = useTheme();
  const box = [s.card, { backgroundColor: t.surface, borderColor: t.border }, style];
  if (!onPress) return <View style={box}>{children}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [box, pressed && { opacity: 0.7 }]}>
      {children}
    </Pressable>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[{ flexDirection: "row", alignItems: "center", gap: 8 }, style]}>{children}</View>;
}

export function Divider() {
  const t = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.border }} />;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 10 }}>
      <T v="label">{title}</T>
      {children}
    </View>
  );
}

export function Pill({ children, tone }: { children: ReactNode; tone?: "warn" | "muted" }) {
  const t = useTheme();
  const c = tone === "warn" ? t.warn : t.muted;
  return (
    <View style={[s.pill, { borderColor: c }]}>
      <Text style={{ color: c, fontSize: 12 }}>{children}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Controles
// ---------------------------------------------------------------------------

export function Button({
  title,
  onPress,
  kind = "primary",
  disabled,
  loading,
  style,
}: {
  title: string;
  onPress: () => void;
  kind?: "primary" | "ghost" | "danger";
  disabled?: boolean;
  loading?: boolean;
  style?: ViewStyle;
}) {
  const t = useTheme();
  const primary = kind === "primary";
  const fg = primary ? t.onAccent : kind === "danger" ? t.danger : t.fg;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        s.btn,
        primary ? { backgroundColor: t.accent } : { borderWidth: 1, borderColor: kind === "danger" ? t.danger : t.border },
        (disabled || loading) && { opacity: 0.5 },
        pressed && { opacity: 0.75 },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontSize: 15, fontWeight: "600" }}>{title}</Text>}
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string }) {
  const t = useTheme();
  const { label, style, ...rest } = props;
  return (
    <View style={{ gap: 6 }}>
      <T v="small" muted>
        {label}
      </T>
      <TextInput
        placeholderTextColor={t.muted}
        style={[s.input, { color: t.fg, borderColor: t.border, backgroundColor: t.surface }, style]}
        {...rest}
      />
    </View>
  );
}

/** Chips horizontales para elegir entre pocas opciones. */
export function Chips<V extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: V; label: string }[];
  value: V | null;
  onChange: (v: V) => void;
}) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            style={[s.chip, { borderColor: on ? t.accent : t.border, backgroundColor: on ? t.accent : "transparent" }]}
          >
            <Text style={{ color: on ? t.onAccent : t.text, fontSize: 14 }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function Loading() {
  const t = useTheme();
  return (
    <View style={{ paddingVertical: 40, alignItems: "center" }}>
      <ActivityIndicator color={t.muted} />
    </View>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <Text style={{ color: t.danger, fontSize: 13 }}>{children}</Text>;
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <T v="small" muted style={{ paddingVertical: 8 }}>
      {children}
    </T>
  );
}

// ---------------------------------------------------------------------------
// Marca + barra superior
// ---------------------------------------------------------------------------

export function Wordmark({ size = 20 }: { size?: number }) {
  const t = useTheme();
  return <Text style={{ color: t.fg, fontSize: size, fontWeight: "700", letterSpacing: -0.5 }}>klavdia</Text>;
}

export function TopBar({ right, title }: { right?: ReactNode; title?: string }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.topbar, { paddingTop: insets.top + 10, borderColor: t.border, backgroundColor: t.bg }]}>
      {title ? <T v="h2">{title}</T> : <Wordmark />}
      {right}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Pestañas inferiores (sin librería de navegación)
// ---------------------------------------------------------------------------

export function TabBar<K extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { key: K; label: string; badge?: boolean }[];
  value: K;
  onChange: (k: K) => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.tabbar, { borderColor: t.border, backgroundColor: t.bg, paddingBottom: Math.max(insets.bottom, 6) }]}>
      {tabs.map((tab) => {
        const on = tab.key === value;
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(tab.key)}
            style={s.tab}
          >
            {on && <View style={[s.tabMark, { backgroundColor: t.fg }]} />}
            <Text style={{ color: on ? t.fg : t.muted, fontSize: 13, fontWeight: on ? "600" : "400" }}>{tab.label}</Text>
            {tab.badge && <View style={[s.badge, { backgroundColor: t.warn }]} />}
          </Pressable>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Confirmación y avisos (en vez de Alert nativo, que no se puede estilar)
// ---------------------------------------------------------------------------

export function useAsync<A extends unknown[]>(fn: (...a: A) => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  const run = useCallback(
    async (...a: A) => {
      setBusy(true);
      setError("");
      try {
        await fn(...a);
      } catch (e) {
        if (alive.current) setError(e instanceof Error ? e.message : "Algo salió mal.");
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [fn],
  );
  return { run, busy, error, setError };
}

const s = StyleSheet.create({
  screen: { padding: 16, paddingBottom: 32, gap: 16 },
  card: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 8 },
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 },
  btn: { height: 48, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  input: { height: 50, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, fontSize: 16 },
  chip: { height: 38, borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, justifyContent: "center" },
  topbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabbar: { flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, height: 54, alignItems: "center", justifyContent: "center" },
  tabMark: { position: "absolute", top: 0, left: 14, right: 14, height: 2 },
  badge: { position: "absolute", top: 12, right: "22%", width: 7, height: 7, borderRadius: 4 },
});
