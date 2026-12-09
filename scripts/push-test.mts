import { config } from "dotenv";

// Manda una notificación de prueba a los dispositivos suscriptos de un paciente.
//   npm run push:test -- pat_fernandez "Demora de 15 min" "Tu turno de las 09:00 se estima ~09:15"
config({ path: ".env" });
config({ path: ".env.local", override: true });

const [patientId = "pat_fernandez", title = "Prueba de Klavdia", body = "Si ves esto, los avisos funcionan."] = process.argv.slice(2);
const { sendPushToPatient, pushConfigured } = await import("../src/lib/notify/push");
const { listPushSubscriptionsForPatient } = await import("../src/lib/db/repo");

if (!pushConfigured()) {
  console.error("Faltan NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY en .env.local.");
  process.exit(1);
}
const subs = await listPushSubscriptionsForPatient(patientId);
console.log(`${patientId}: ${subs.length} dispositivo(s) suscripto(s).`);
const n = await sendPushToPatient(patientId, { title, body, url: "/", tag: "prueba" });
console.log(`Entregadas: ${n}`);
process.exit(0);
