import { useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { useSession } from "../session";
import { Button, T, ThemeToggle, useTheme } from "../ui";

const initials = (name: string) =>
  name
    .replace(/^(dr|dra|lic)\.?\s+/i, "")
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

/** Avatar de la barra superior: abre una hoja con quién sos y "Cerrar sesión". */
export function AccountButton() {
  const t = useTheme();
  const { actor, logout } = useSession();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!actor) return null;
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityLabel="Tu cuenta"
        hitSlop={8}
        style={{
          width: 34,
          height: 34,
          borderRadius: 17,
          borderWidth: 1,
          borderColor: t.border,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ color: t.fg, fontSize: 12, fontWeight: "600" }}>{initials(actor.name)}</Text>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={{ flex: 1, backgroundColor: "#0008", justifyContent: "flex-end" }} onPress={() => setOpen(false)}>
          <Pressable
            style={{ backgroundColor: t.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, gap: 14, paddingBottom: 36 }}
          >
            <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <View style={{ gap: 4, flex: 1 }}>
              <T v="h2">{actor.name}</T>
              <T v="small" muted>
                {actor.activeOrg
                  ? `${actor.activeOrg.name}${actor.activeOrg.specialty ? ` · ${actor.activeOrg.specialty}` : ""}`
                  : actor.orgs.map((o) => o.name).join(" · ") || "Paciente"}
              </T>
            </View>
            <ThemeToggle />
            </View>
            <Button
              title="Cerrar sesión"
              kind="ghost"
              loading={busy}
              onPress={async () => {
                setBusy(true);
                await logout();
              }}
            />
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}
