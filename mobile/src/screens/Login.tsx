import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../api";
import { useSession } from "../session";
import type { Role } from "../types";
import { Button, Card, ErrorText, Field, T, Wordmark, useAsync, useTheme } from "../ui";

type Step = "login" | "org" | "forgot" | "code";

export function Login() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { login } = useSession();
  const [step, setStep] = useState<Step>("login");
  const [identifier, setIdentifier] = useState("");
  const [pin, setPin] = useState("");
  const [orgs, setOrgs] = useState<{ id: string; name: string; role: Role }[]>([]);
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");

  const id = identifier.trim();
  const idBody = id.includes("@") ? { email: id } : { dni: id.replace(/\D/g, "") };

  const enter = useAsync(async (orgId?: string) => {
    const choose = await login(id, pin, orgId);
    if (choose) {
      setOrgs(choose);
      setStep("org");
    }
  });

  const requestCode = useAsync(async () => {
    const r = await api<{ message: string }>("/api/auth/pin-reset/request", { method: "POST", body: idBody });
    setNotice(r.message);
    setStep("code");
  });

  const confirmCode = useAsync(async () => {
    await api("/api/auth/pin-reset/confirm", { method: "POST", body: { ...idBody, code: code.trim(), newPin: pin } });
    await enter.run();
  });

  const link = (label: string, onPress: () => void) => (
    <Pressable onPress={onPress} hitSlop={10} style={{ alignSelf: "center", paddingVertical: 6 }}>
      <T v="small" muted>
        {label}
      </T>
    </Pressable>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24, gap: 24, paddingTop: insets.top + 24 }}
      >
        <View style={{ gap: 10 }}>
          <Wordmark size={30} />
          <T v="body" muted>
            {step === "org"
              ? "¿En qué consultorio vas a trabajar?"
              : step === "login"
                ? "Tus turnos, indicaciones y avisos en un lugar."
                : "Te mandamos un código al email o celular de tu ficha para elegir un PIN."}
          </T>
        </View>

        {step === "login" && (
          <View style={{ gap: 14 }}>
            <Field
              label="DNI o email"
              value={identifier}
              onChangeText={setIdentifier}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="username"
              textContentType="username"
              returnKeyType="next"
            />
            <Field
              label="PIN"
              value={pin}
              onChangeText={(v) => setPin(v.replace(/\D/g, "").slice(0, 4))}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={4}
              autoComplete="password"
              textContentType="password"
              onSubmitEditing={() => void enter.run()}
            />
            {!!enter.error && <ErrorText>{enter.error}</ErrorText>}
            <Button title="Entrar" onPress={() => void enter.run()} loading={enter.busy} disabled={!id || pin.length !== 4} />
            {link("Primera vez u olvidé mi PIN", () => {
              setPin("");
              setStep("forgot");
            })}
          </View>
        )}

        {step === "org" && (
          <View style={{ gap: 10 }}>
            {orgs.map((o) => (
              <Card key={o.id} onPress={() => void enter.run(o.id)}>
                <T v="h2">{o.name}</T>
                <T v="small" muted>
                  {o.role === "medico" ? "Profesional" : "Secretaría"}
                </T>
              </Card>
            ))}
            {!!enter.error && <ErrorText>{enter.error}</ErrorText>}
            {link("Volver", () => setStep("login"))}
          </View>
        )}

        {step === "forgot" && (
          <View style={{ gap: 14 }}>
            <Field
              label="DNI o email"
              value={identifier}
              onChangeText={setIdentifier}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {!!requestCode.error && <ErrorText>{requestCode.error}</ErrorText>}
            <Button title="Enviarme un código" onPress={() => void requestCode.run()} loading={requestCode.busy} disabled={!id} />
            {link("Volver", () => setStep("login"))}
          </View>
        )}

        {step === "code" && (
          <View style={{ gap: 14 }}>
            {!!notice && (
              <T v="small" muted>
                {notice}
              </T>
            )}
            <Field
              label="Código"
              value={code}
              onChangeText={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))}
              keyboardType="number-pad"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
            />
            <Field
              label="PIN nuevo (4 números)"
              value={pin}
              onChangeText={(v) => setPin(v.replace(/\D/g, "").slice(0, 4))}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={4}
            />
            {!!(confirmCode.error || enter.error) && <ErrorText>{confirmCode.error || enter.error}</ErrorText>}
            <Button
              title="Guardar PIN y entrar"
              onPress={() => void confirmCode.run()}
              loading={confirmCode.busy || enter.busy}
              disabled={code.length !== 6 || pin.length !== 4}
            />
            {link("Pedir otro código", () => setStep("forgot"))}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
