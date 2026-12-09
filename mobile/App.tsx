import { StatusBar } from "expo-status-bar";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Login } from "./src/screens/Login";
import { AccountButton } from "./src/screens/Account";
import { MedicoApp } from "./src/screens/medico/MedicoApp";
import { PatientApp } from "./src/screens/patient/PatientApp";
import { SessionProvider, useSession } from "./src/session";
import { Card, Loading, Screen, T, ThemeProvider, TopBar, useTheme } from "./src/ui";

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <SessionProvider>
          <Root />
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Root() {
  const t = useTheme();
  const { status, actor } = useSession();
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <StatusBar style={t.bg === "#0a0a0a" ? "light" : "dark"} />
      {status === "loading" ? (
        <View style={{ flex: 1, justifyContent: "center" }}>
          <Loading />
        </View>
      ) : status === "out" || !actor ? (
        <Login />
      ) : actor.role === "paciente" ? (
        <PatientApp />
      ) : actor.role === "medico" ? (
        <MedicoApp />
      ) : (
        <StaffOnWeb />
      )}
    </View>
  );
}

/** Secretaría trabaja en la web (calendario, caja, stock): la app es para profesionales y pacientes. */
function StaffOnWeb() {
  return (
    <View style={{ flex: 1 }}>
      <TopBar right={<AccountButton />} />
      <Screen>
        <Card>
          <T v="h2">La secretaría trabaja desde la web</T>
          <T v="small" muted>
            Calendario, caja y stock están en Klavdia web, desde la computadora. Esta app es para profesionales y
            pacientes.
          </T>
        </Card>
      </Screen>
    </View>
  );
}
