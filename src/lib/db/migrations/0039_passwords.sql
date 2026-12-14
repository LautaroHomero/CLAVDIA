-- De PIN de 4 dígitos a contraseña. `password_hash` guarda `scrypt$logN$r$p$salt$hash` (ver
-- src/lib/auth/password.ts); la sal va adentro, así que `pin_salt` ya no hace falta.
ALTER TABLE users RENAME COLUMN pin_hash TO password_hash;

-- Un PIN de 4 dígitos son 10.000 combinaciones: si la base se filtrara, se rompería en segundos.
-- El código nuevo nunca los acepta; se borran para que no queden guardados. Cada persona elige su
-- contraseña con «Olvidé mi contraseña» (código de un solo uso al email o teléfono de su ficha).
UPDATE users SET password_hash = '' WHERE password_hash NOT LIKE 'scrypt$%';
ALTER TABLE users DROP COLUMN IF EXISTS pin_salt;

-- Sesiones abiertas con la credencial vieja: se cierran todas.
UPDATE users SET sessions_valid_after = now();
