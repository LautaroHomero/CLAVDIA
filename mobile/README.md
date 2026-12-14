# Klavdia — app móvil (Expo)

App nativa para **pacientes** y **profesionales**. La secretaría sigue en la web.

| Rol | Pestañas |
| --- | --- |
| Paciente | **Inicio** (turno de hoy con demora en vivo, «Estoy en camino», cancelar, «ya me atendieron / no pude ir»; o el próximo con el link para confirmar y la pre-consulta, y «avisame si se libera antes»; seña pendiente con pago en Mercado Pago) · **Turnos** (próximos con cambiar horario y cancelar según la política del profesional, pedidos en revisión, anteriores, sacar turno con seña y lista de espera) · **Indicaciones** · **Historial** (+ con qué consultorios comparte su historia) |
| Profesional | **Hoy** (reloj del consultorio, en atención, próximo con briefing, sala de espera, "Abrir consulta", hacer pasar / terminé / no vino) · **Agenda** (próximos días, huecos libres) · **Pacientes** (buscar, ficha, historia clínica firmada) · **Consulta** (grabar, transcribir, revisar la nota y firmar) |

Habla con el mismo backend Next.js que la web, con el token de sesión en `Authorization: Bearer`.
No hay lógica de negocio en la app: reservar, cancelar y la política de reserva se resuelven en el servidor.

## Correr

```bash
npm install
# backend, en otra terminal del repo: npm run dev -- -H 0.0.0.0
# la app lo encuentra sola en la IP de la Mac, puerto 3000 (o fijalo con EXPO_PUBLIC_API_URL en .env)
npx expo run:android          # o run:ios — hace falta build nativo (push no anda en Expo Go)
npm run typecheck
```

Primer build en la nube: `npx eas-cli@latest init` (agrega el `projectId`, que el push necesita) y
después `npx eas-cli@latest build -p android --profile preview`. Completar las URLs en `eas.json`.

## Tamaño

Decisiones para que la descarga sea chica:

- **Sin librerías de UI, íconos ni navegación** (`src/ui.tsx` son ~380 líneas propias; la navegación es un
  `useState` de pestañas + `BackHandler`). Dependencias nativas: solo `secure-store`, `notifications`,
  `device`, `safe-area-context` y, para la consulta, `audio` (`file-system` y `keep-awake` ya venían con Expo).
- **Fechas sin `Intl`** (`src/format.ts`).
- **Release Android:** R8 + shrink de recursos, solo ABIs `arm64-v8a` y `armeabi-v7a` (sin x86 de
  emuladores), GIF/WebP de `<Image>` desactivados (`expo-build-properties` en `app.json`).
- **Play Store en AAB**: cada teléfono baja solo su ABI y densidad.
- Bundle JS (Hermes bytecode): **1,8 MB** sin comprimir (`npm run bundle-size`); casi todo es React Native.

## Consulta asistida

Mismo flujo y mismos endpoints que la web (`/api/consultations`, `/audio`, `/note`, `/sign`): grabar → nota → revisar → firmar.
Nada se ejecuta (recetas, órdenes, mensajes) hasta firmar.

- `src/recorder.ts` graba AAC mono 16 kHz / 32 kbps por tramos de 25–70 s cortados en un silencio, y los sube con
  `File.upload` (binario, sin pasar por JS). Cada archivo se borra apenas se sube: el audio no queda en el teléfono.
- Tramos sin voz no se suben. A diferencia de la web no se pausa en los silencios (el medidor de nivel se congela
  con el grabador en pausa); el servidor igual filtra el silencio y el minuto de Whisper cuesta ~USD 0,0005.
- La pantalla no se apaga mientras graba (`expo-keep-awake`). Si se bloquea el teléfono o se cambia de app, la
  grabación se pausa: no pedimos permiso de grabación en segundo plano (menos fricción en la revisión de las tiendas).
- La consulta queda montada al cambiar de pestaña, así se puede mirar la ficha o la agenda sin cortar.
- Sin STT configurado en el servidor, se puede escribir lo conversado a mano y redactar la nota igual.

## Avisos

- **Push remoto** (confirmación, cancelación, recordatorio de 24 h): el servidor ya los mandaba a la PWA;
  ahora `sendPushToPatient` también los manda por Expo a los tokens de `mobile_push_tokens`.
- **Recordatorio local 2 h antes**, programado en el teléfono al abrir la app y cada vez que cambia un turno.
  No depende de la red ni del cron.

## Cambios en el backend

| Archivo | Qué |
| --- | --- |
| `src/lib/auth/session.ts` | Acepta `Authorization: Bearer`; claim `client: "mobile"` con vida de 30 días (se revoca igual con `sessions_valid_after`). |
| `src/app/api/auth/login/route.ts` | Con `client: "mobile"` devuelve `token` en el cuerpo en vez de cookie. |
| `src/lib/db/migrations/0016_mobile_push_tokens.sql` | Tabla de tokens Expo (con RLS). |
| `src/lib/db/mobile-repo.ts` | Tokens + indicaciones del paciente. |
| `src/app/api/push/mobile/route.ts` | Alta/baja del token del teléfono. |
| `src/lib/notify/push.ts` | Envía también por Expo; borra tokens `DeviceNotRegistered`. |
| `src/app/api/indications/route.ts` | Resumen de la consulta firmada, recetas aprobadas y órdenes de estudios. Solo el paciente, solo sus consultorios, auditado. |
| `src/app/api/calendar/route.ts` | Cada ítem suma `id` y `start` (para cancelar y programar recordatorios). |

Variables nuevas (opcionales): `EXPO_ACCESS_TOKEN` en el servidor, solo si se activa "enhanced push security" en Expo.
