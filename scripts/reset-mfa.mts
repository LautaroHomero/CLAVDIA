import { config } from "dotenv";

// SOPORTE: quita el segundo factor de una cuenta (teléfono perdido y sin códigos de recuperación).
// Cierra sus sesiones; en el próximo ingreso la persona tiene que volver a activarlo.
//   npm run user:reset-mfa -- 30111222
//   npm run user:reset-mfa -- persona@ejemplo.com
// Antes de correrlo, confirmá por otro canal que es la persona (llamada al consultorio, en persona):
// quien pide esto es justo lo que el segundo factor intenta frenar.
config({ path: ".env" });
config({ path: ".env.local", override: true });

const [who] = process.argv.slice(2);
if (!who) {
  console.error("Uso: npm run user:reset-mfa -- <DNI o email>");
  process.exit(1);
}
const { getUserByDni, getUserByEmail } = await import("../src/lib/db/repo");
const { resetTotp } = await import("../src/lib/db/mfa-repo");
const { audit } = await import("../src/lib/audit");

const user = who.includes("@") ? await getUserByEmail(who) : await getUserByDni(who);
if (!user) {
  console.error(`No encontré a nadie con "${who}".`);
  process.exit(1);
}
await resetTotp(user.id);
await audit({ action: "auth.mfa_reset", userId: user.id, detail: "reset por soporte (script)" });
console.log(`Listo: ${user.name} (${user.role}) ya no tiene segundo factor. En su próximo ingreso lo vuelve a activar.`);
process.exit(0);
