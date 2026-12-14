import { config } from "dotenv";

// Solo para PRUEBAS en tu base de desarrollo: le pone una contraseña a un usuario (por DNI o email)
// para poder entrar sin pasar por «Olvidé mi contraseña» (cuyo código sale por mail).
//   npm run user:set-password -- 30111222 "una frase larga de prueba"
//   npm run user:set-password -- paciente@ejemplo.com "una frase larga de prueba"
// Cumple la misma política que la app (12+ caracteres, nada obvio ni con tus datos).
config({ path: ".env" });
config({ path: ".env.local", override: true });

const [who, password] = process.argv.slice(2);
if (!who || !password) {
  console.error('Uso: npm run user:set-password -- <DNI o email> "<contraseña de 12+ caracteres>"');
  process.exit(1);
}
const { getUserByDni, getUserByEmail, updateUserPassword } = await import("../src/lib/db/repo");
const { checkPassword, hashPassword } = await import("../src/lib/auth/password");

const user = who.includes("@") ? await getUserByEmail(who) : await getUserByDni(who);
if (!user) {
  console.error(`No encontré a nadie con "${who}". Primero registralo (alta de paciente) y probá de nuevo.`);
  process.exit(1);
}
const policy = checkPassword(password, { dni: user.dni, email: user.email, name: user.name, phone: user.phone });
if (!policy.ok) {
  console.error(policy.error);
  process.exit(1);
}
await updateUserPassword(user.id, await hashPassword(password));
console.log(`Listo: ${user.name} (${user.role}) ya puede entrar con ${who} y esa contraseña.`);
process.exit(0);
