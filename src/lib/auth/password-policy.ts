/**
 * Política de contraseñas — pura (sin node:crypto) para que el navegador muestre en vivo qué falta y el
 * servidor aplique EXACTAMENTE la misma regla. Según NIST 800-63B: largo mínimo de 8 y se permiten frases
 * con espacios; en vez de "una mayúscula y un símbolo", se rechazan las obvias (comunes, repetidas, con
 * tu DNI/email/nombre).
 */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

const fold = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Raíces que la gente usa con un número o signo al final ("clave2024!"). Todo comparado sin tildes. */
const COMMON_BASES = new Set([
  "password", "contrasena", "contrasenia", "clave", "claves", "secreto", "admin", "administrador", "administrator",
  "qwerty", "qwertyuiop", "asdfgh", "asdfghjkl", "zxcvbn", "zxcvbnm", "abcdef", "abcdefgh", "abcdefghijkl", "letmein", "welcome",
  "bienvenido", "bienvenida", "hola", "holamundo", "pass", "passw0rd", "iloveyou", "teamo", "tequiero", "monkey", "dragon",
  "medico", "doctor", "doctora", "paciente", "consultorio", "clinica", "hospital", "secretaria", "recepcion", "salud",
  "clavdia", "clavdiaapp", "decles", "boca", "bocajuniors", "river", "riverplate", "argentina", "buenosaires", "messi",
  "diegomaradona", "maradona", "futbol", "familia", "princesa", "superman", "batman",
]);

const SEQUENCES = ["0123456789", "9876543210", "abcdefghijklmnopqrstuvwxyz", "qwertyuiopasdfghjklzxcvbnm", "1qaz2wsx3edc"];

function looksLikeRunOrRepeat(pw: string): boolean {
  const s = fold(pw).replace(/\s+/g, "");
  if (new Set(s).size <= 3) return true; // "aaaaaaaa", "12121212"
  // Tramos de 8+ caracteres del teclado o del abecedario/numeración.
  return SEQUENCES.some((seq) => {
    for (let i = 0; i + 8 <= s.length; i++) if (seq.includes(s.slice(i, i + 8))) return s.replace(/[^a-z0-9]/g, "").length <= 16;
    return false;
  });
}

export interface PasswordContext {
  dni?: string;
  email?: string;
  name?: string;
  phone?: string;
}

export type PasswordCheck = { ok: true } | { ok: false; error: string };

/**
 * `context` = datos de la propia persona: una contraseña hecha con tu DNI, tu email o tu nombre se
 * adivina a la primera. El mensaje explica qué cambiar, sin revelar nada de otra cuenta.
 */
export function checkPassword(password: unknown, context: PasswordContext = {}): PasswordCheck {
  if (typeof password !== "string") return { ok: false, error: "Elegí una contraseña." };
  const len = [...password].length;
  if (len < PASSWORD_MIN) {
    return { ok: false, error: `La contraseña tiene que tener al menos ${PASSWORD_MIN} caracteres. Una frase larga sirve: es más fácil de recordar y más segura.` };
  }
  if (len > PASSWORD_MAX) return { ok: false, error: `La contraseña no puede pasar de ${PASSWORD_MAX} caracteres.` };
  if (password !== password.trim()) return { ok: false, error: "La contraseña no puede empezar ni terminar con espacios." };

  const f = fold(password);
  const letters = f.replace(/[^a-z]/g, "");
  const base = f.replace(/^[^a-z]+|[^a-z]+$/g, "").replace(/[^a-z]/g, "");
  if (COMMON_BASES.has(base) || COMMON_BASES.has(letters)) {
    return { ok: false, error: "Esa contraseña es de las primeras que se prueban. Elegí una frase propia, de varias palabras." };
  }
  if (looksLikeRunOrRepeat(password)) {
    return { ok: false, error: "Esa contraseña es una repetición o una secuencia fácil de adivinar." };
  }

  const digits = f.replace(/\D/g, "");
  const dni = (context.dni ?? "").replace(/\D/g, "");
  if (dni.length >= 7 && digits.includes(dni)) return { ok: false, error: "No uses tu DNI en la contraseña." };
  const phone = (context.phone ?? "").replace(/\D/g, "").slice(-8);
  if (phone.length === 8 && digits.includes(phone)) return { ok: false, error: "No uses tu teléfono en la contraseña." };
  const local = fold(context.email ?? "").split("@")[0].replace(/[^a-z0-9]/g, "");
  if (local.length >= 4 && f.replace(/[^a-z0-9]/g, "").includes(local)) {
    return { ok: false, error: "No uses tu email en la contraseña." };
  }
  const nameTokens = fold(context.name ?? "").split(/[^a-z]+/).filter((t) => t.length >= 4);
  if (nameTokens.some((t) => letters.includes(t))) {
    return { ok: false, error: "No uses tu nombre o apellido en la contraseña." };
  }
  return { ok: true };
}
