# Clavdia — System Design

> Estado: rama `feature/stock-insumos`. Fuente de verdad de detalle: [`README.md`](../README.md).
> Este documento es la vista de arquitectura: qué problema resuelve, qué piezas hay,
> cómo se hablan, qué decisiones se tomaron y qué falta para producción.

## 1. Problema y alcance

**Problema.** Un consultorio médico pierde horas en tareas administrativas repetitivas:
agendar, cancelar, reprogramar, pedir recetas, cobrar, avisar demoras, controlar insumos.
El paciente espera respuesta y el profesional no quiere ser interrumpido para todo.

**Solución.** Una agenda inteligente multi-consultorio con un agente de IA (secretario/a)
que resuelve lo administrativo y **pausa para pedir aprobación humana** ante todo lo sensible.
Además, una vista **Sistema sin IA** que hace las mismas mutaciones a mano.

**Fuera de alcance (por diseño).** El agente **no da indicaciones clínicas**: las escala.

### Requerimientos funcionales
- Agenda: slots generados desde horarios configurables, reservar / cancelar / reprogramar.
- Tres roles con vistas y permisos distintos: profesional, secretaría, paciente.
- Human-in-the-loop durable (panel de la app) para acciones sensibles.
- Consulta con dictado: transcripción → nota clínica propuesta → el profesional firma.
- Caja, precios, ventas y finanzas por consultorio.
- Stock de insumos por lote con vencimiento (FEFO).
- Avisos al paciente: push (PWA), email, SMS/WhatsApp.

### Requerimientos no funcionales
| Atributo | Objetivo |
| --- | --- |
| Seguridad | Autorización siempre en el servidor; aislamiento por consultorio; fail-closed sin `AUTH_SECRET` |
| Durabilidad | Una aprobación puede esperar días y sobrevivir a deploys |
| Costo | Costo del LLM acotado y medible por consultorio |
| Mantenibilidad | El criterio del agente se cambia editando Markdown, sin deploy de lógica |
| Escala objetivo | Cientos de consultorios, decenas de usuarios concurrentes por consultorio (tráfico bajo, picos en horario de atención) |

## 2. Vista general

```mermaid
flowchart LR
  subgraph Clientes
    P[Paciente<br/>PWA instalada]
    S[Secretaría<br/>web]
    M[Profesional<br/>web]
  end

  subgraph Next["Next.js 16 (App Router) en Vercel"]
    UI[UI React<br/>Asistente · Sistema · Hoy · Caja · Stock · Consulta]
    API[Route Handlers<br/>/api/*]
    QA[Quick answers<br/>sin IA]
    WF[Workflow DevKit<br/>secretaryWorkflow + DurableAgent]
    DOM[Dominio<br/>scheduling · billing · stock · consultation]
    CRON[Vercel Cron<br/>reminders · regenerate-schedules]
  end

  subgraph Externos
    LLM[Anthropic API<br/>Claude]
    DB[(Postgres<br/>Neon us-east-1)]
    MAIL[Resend email]
    SMS[Twilio SMS / WhatsApp]
    PUSH[Web Push<br/>VAPID]
  end

  P & S & M --> UI --> API
  API --> QA --> DB
  API -->|start / resumeHook| WF
  WF --> LLM
  WF --> DOM
  API --> DOM
  DOM --> DB
  DOM --> MAIL & SMS & PUSH
  CRON --> API
```

**Idea central:** dos puertas de entrada (agente y vista Sistema) comparten **un solo dominio**.
Las dos terminan en los mismos módulos de `src/lib/domain/`; la autorización se chequea en cada
caller, no adentro.

## 3. Componentes

| Capa | Dónde | Responsabilidad |
| --- | --- | --- |
| UI | `src/app/*.tsx`, `assistant/`, `consulta/` | Chat con `useChat` (SSE), vista Sistema (calendario, fichas), Hoy, Caja, Stock, PWA del paciente |
| API | `src/app/api/**` | Endpoints REST; repiten chequeos de rol y organización |
| Respuestas rápidas | `src/lib/quick-answers/` | Contesta consultas de solo lectura desde la base **antes** de llamar al LLM |
| Agente | `src/workflows/secretary/` | `DurableAgent`, tools, hooks de aprobación |
| Criterio del agente | `src/lib/agent/*.md`, `roles/*.md`, `scribe.md` | Prompts base, por rol y de redacción de notas |
| Dominio | `src/lib/domain/` | Reglas de negocio: turnos, precios, stock, consulta, notificaciones |
| Acceso a datos | `src/lib/db/repo.ts`, `billing-repo.ts`, `stock-repo.ts`, `slots.ts` | Queries async con `postgres.js`, siempre filtradas por `organization_id` |
| Auth | `src/lib/auth/` | Sesión HMAC, contraseña scrypt, `Actor`, secreto de cron |
| Notificaciones | `src/lib/notify/` | Proveedor elegido por canal; cae a consola sin credenciales |

## 4. Flujos clave

### 4.1 Mensaje al agente con aprobación humana

```mermaid
sequenceDiagram
  actor U as Usuario
  participant API as POST /api/chat
  participant QA as Quick answers
  participant WF as secretaryWorkflow
  participant LLM as Claude
  participant DB as Postgres
  actor H as Profesional

  U->>API: mensaje + cookie de sesión
  API->>QA: ¿es consulta simple de lectura?
  alt coincide con vocabulario cerrado
    QA->>DB: lee
    QA-->>U: respuesta directa (0 tokens)
  else va al agente
    API->>WF: start(messages, actor)
    WF->>LLM: step (prompt cacheado + tools del rol)
    LLM-->>WF: tool call requestHumanApproval
    WF->>DB: INSERT pending_requests
    WF--)WF: await hook(token = toolCallId) ⏸ suspendido
    H->>API: Aprobar (panel)
    API->>WF: resumeHook(token, approved)
    WF->>DB: UPDATE status = resolved
    WF->>LLM: continúa con la respuesta
    WF-->>U: stream SSE
  end
```

Por qué funciona: el `toolCallId` es el token del hook, así que no hace falta tabla de
correlación. `pending_requests` en Postgres es la fuente de verdad compartida entre workflow
y panel (cada `use step` corre aislado; un `Map` en memoria no se compartiría).

### 4.2 Consulta con dictado
1. Transcripción, dos modos:
   - **Servidor** (con `DEEPGRAM_API_KEY`): el navegador graba audio por tramos de ~1 min cortados en
     un silencio (`use-recorder.ts`) y los sube a `POST /api/consultations/[id]/audio`. El servidor
     transcribe con voces separadas (`src/lib/stt/`), descarta el audio y agrega el texto al borrador
     (si se cae la página, lo dicho no se pierde). Cada frase lleva `voice = bN-K` (tramo N, voz K).
   - **Navegador** (sin clave): Web Speech API (`use-speech.ts`), como fallback.
2. El modelo, con `scribe.md`, ordena la transcripción en nota (`motivo/subjetivo/examen/plan`) y
   **propone** acciones (receta, orden, turno, mensaje). Solo lo que se dijo.
3. El profesional revisa y **firma**. Hasta la firma no se ejecuta nada.
4. Se guarda en `consultations` con `proposals` y `executed`.

### 4.3 Reserva de turno (sin IA o con IA)
UI o tool → `scheduling.bookAppointment` → marca `slots.taken`, calcula `price` desde la lista de
precios, envía confirmación (push → email) → `refreshWaitingNotices` reacomoda avisos de demora.

### 4.4 Tareas programadas
| Cron | Hora (UTC) | Qué hace |
| --- | --- | --- |
| `/api/cron/reminders` | 12:00 | Recordatorios de turno; idempotente por `reminder_sent_at` |
| `/api/cron/regenerate-schedules` | 05:00 | Regenera slots de los próximos 30 días desde reglas semanales y excepciones |

Además, `closeStaleAppointments` marca "ausente" un turno 1 h después de su hora, de forma
perezosa al leer la agenda.

## 5. Modelo de datos

Postgres en Neon (`aws-us-east-1`, junto a Vercel `iad1`), un branch por entorno. Migraciones versionadas (`NNNN_*.sql`), aplicadas con
`npm run db:migrate` por la conexión directa.

```mermaid
erDiagram
  organizations ||--o{ memberships : tiene
  users ||--o{ memberships : pertenece
  organizations ||--o{ patient_organizations : atiende
  patients ||--o{ patient_organizations : se_atiende_en
  users |o--o| patients : ficha
  organizations ||--o{ providers : emplea
  providers ||--o{ provider_schedule_rules : horario
  providers ||--o{ provider_schedule_overrides : excepciones
  providers ||--o{ slots : genera
  slots ||--o| appointments : reservado_por
  patients ||--o{ appointments : tiene
  appointments ||--o| consultations : origina
  appointments ||--o{ invoices : factura
  organizations ||--o{ pending_requests : aprobaciones
  organizations ||--o{ price_list_items : precios
  price_list_items ||--o{ price_history : historial
  organizations ||--o{ sales : ventas
  organizations ||--o{ stock_items : insumos
  stock_items ||--o{ stock_lots : lotes
  stock_lots ||--o{ stock_movements : movimientos
  users ||--o{ push_subscriptions : dispositivos
  users ||--o{ pin_reset_codes : recuperacion
```

**Global vs. por consultorio**
- **Globales:** `patients`, `medications`, `users`. Una persona = una ficha, compartida entre consultorios.
- **Por consultorio (`organization_id`):** todo lo transaccional. `repo.ts` filtra siempre por él.

**Decisiones de datos**
- Identidad anclada en **DNI**, no en email (índice único normalizado).
- El stock es un **libro de movimientos**: la cantidad de un lote solo cambia junto con un movimiento.
- Lo cobrado no se reescribe: `price_history` guarda cada cambio de importe.
- Fechas como `TEXT` ISO (heredado de la versión inicial; ver deuda técnica).

## 6. Seguridad y multi-tenancy

```mermaid
flowchart TD
  L[Login: email o DNI + contraseña] --> C[Cookie HttpOnly firmada HMAC]
  C --> A[Actor: userId, role, patientId?, activeOrg?]
  A --> T[TOOLS_BY_ROLE → activeTools<br/>el modelo no ve lo que no puede usar]
  A --> S[scopePatientId: fuerza patientId del paciente]
  A --> R[Chequeos de rol y organización<br/>en cada endpoint REST]
  R --> Q[repo.ts: WHERE organization_id = ...]
```

Defensa en capas, ninguna depende del prompt:
1. **Tools por rol:** el paciente no tiene `findPatient` ni `refundInvoice`.
2. **Scoping de datos:** `scopePatientId()` en el servidor.
3. **Endpoints REST** repiten los mismos controles que las tools.
4. **Queries** filtradas por organización.
5. **Aprobaciones:** el prompt indica cuándo pedirlas; el código no las fuerza (decisión del challenge).
   Ver riesgos.

Autenticación: contraseña (12+ caracteres, política NIST 800-63B) con scrypt versionado; recuperación con código de un solo uso hasheado
(TTL 10 min, 5 intentos, cooldown 60 s, respuesta idéntica exista o no la cuenta). Producción: la app **no arranca** sin `AUTH_SECRET` fuerte.

## 7. Agente y control de costo

- Modelo por defecto `claude-haiku-4-5` (`AGENT_MODEL` lo cambia).
- `maxSteps: 10` y `maxOutputTokens: 2048` acotan el loop.
- **Prompt caching:** system prompt + tools como prefijo cacheado 1 h; cola de conversación 5 min.
- **Quick answers** evita el LLM para lecturas típicas (agenda, próximo paciente, caja, demora).
- Contabilidad por step (`input/output/cacheRead/cacheWrite`) por consultorio y rol.
- Observabilidad de runs: `npx workflow web`.

## 8. Despliegue y entornos

```mermaid
flowchart LR
  DEV[Local<br/>npm run dev] --> SBD[(Neon branch dev)]
  TEST[Test] --> SBT[(Neon branch test)]
  PROD[Vercel prod iad1] --> SBP[(Neon branch main)]
```

- El código no conoce el entorno: solo cambia `DATABASE_URL` y `DATABASE_URL_DIRECT`.
- Runtime por el **pooler** (host `-pooler`, modo transacción, `prepare: false`); migraciones por la conexión directa.
- `outputFileTracingIncludes` empaqueta los `.md` del agente en el bundle serverless.
- Dev y test escalan a cero solos tras 5 min sin uso y vuelven en < 1 s (no se pausan).

## 9. Trade-offs principales

| Decisión | Ganamos | Costo |
| --- | --- | --- |
| Criterio del agente en Markdown | Cambiar reglas sin deploy de lógica | Sin tests ni tipos sobre el prompt; el control es probabilístico |
| Workflow DevKit durable | Esperas largas gratis, reintentos, sobrevive a deploys | Dependencia de un SDK joven; replay exige código determinístico |
| Una sola implementación de dominio | Sin divergencia entre chat y vista Sistema | La autorización se repite en cada caller |
| Postgres + `organization_id` (multi-tenant lógico) | Simple y barato | Un olvido de filtro filtra datos entre consultorios |
| Pacientes globales | Una ficha por persona | Datos clínicos cruzan consultorios; requiere consentimiento y auditoría |
| Quick answers por vocabulario cerrado | Latencia y costo cero | Cobertura limitada; cualquier palabra rara va al agente |
| PWA + Web Push | Sin App Store | iOS exige "agregar a inicio" |

## 10. Riesgos y deuda técnica (priorizada)

1. **Aprobaciones solo por prompt.** Un modelo puede saltearse `requestHumanApproval`. Para
   reembolsos, recetas y mensajes clínicos, mover el control a código (la tool exige un token de
   aprobación válido) o a una regla de política en servidor.
2. **Aislamiento por consultorio sin red de seguridad.** Evaluar **Row Level Security** de Postgres
   como segunda barrera, además de los filtros en `repo.ts`.
3. **Sin tests automatizados.** Empezar por `scheduling.ts` y el scoping por rol/organización.
4. **Datos clínicos reales.** Falta auditoría de accesos, cifrado de campos sensibles, retención y
   consentimiento (Ley 25.326 de Argentina; HIPAA/HDS según mercado).
5. **Autenticación para producción.** Contraseña fuerte y bloqueo por cuenta/IP, con segundo factor (TOTP + códigos de recuperación) opcional, obligatorio para el equipo con `MFA_REQUIRED=on`; los pacientes todavía no lo tienen; el reclamo
   de ficha por email + teléfono no verifica el canal.
6. **Fechas como `TEXT`.** Migrar a `timestamptz` evita bugs de zona horaria.
7. **Prod en Neon Launch** solo tiene 7 días de restore: pasar a Scale (30 días) antes de datos reales.
8. **Reloj simulado** en la jornada del médico; en prod, workflow con `sleep()` y detección real de demoras.
9. **Contabilidad de tokens solo a `console.info`:** falta métrica agregada y límites por consultorio.
10. **Migraciones con número repetido** (`0006_consultations` y `0006_org_whatsapp`): conviene un
    chequeo en CI para evitar choques entre ramas.

## 11. Evolución sugerida

| Etapa | Foco |
| --- | --- |
| Ahora | Migrar a Neon, tests de `scheduling.ts`, política de aprobación en servidor |
| Siguiente | RLS, rate-limit, auditoría de accesos, métricas de tokens por consultorio |
| Después | Reloj real y cierre de día con workflow, WhatsApp como canal principal, facturación electrónica |
| Escala | Pooler y réplicas de lectura, cola para notificaciones, particionado de `appointments` por fecha |

## 12. Reserva de turnos por pacientes (decisión)

**Requisito.** Los pacientes pueden buscar y elegir horarios para prácticas o atenciones. Es
**opcional por consultorio**: si la clínica no quiere, solo la secretaría maneja los horarios.
La secretaría siempre puede reservar, esté o no habilitado el paciente.

**Decisión.** Dos modos, sin modo intermedio de "pedido con confirmación":
`off` (solo secretaría) y `open` (el paciente reserva directo). El modo `request` queda fuera
hasta que un consultorio lo pida; agregarlo después es un valor más del mismo campo.

### Modelo
| Cambio | Detalle |
| --- | --- |
| `organizations.patient_booking` | `'off' \| 'open'`, default `'open'` desde `0034` (cualquier paciente puede reservar en un consultorio nuevo; cerrarlo es la excepción). Antes de `0034` nacía en `'off'`. |
| `provider_settings.patient_booking` | Override opcional por profesional (`NULL` = hereda). Solo puede **restringir**: con la clínica en `off` ningún override abre nada. |
| `price_list_items` como catálogo de prácticas | Se reutiliza (`kind` = `consulta` \| `tratamiento`) en vez de crear `services`. Se agrega `duration_minutes` y `patient_bookable BOOLEAN` (hay prácticas que solo agenda la secretaría). |
| `appointments.item_id` | FK a `price_list_items`; `reason` queda como nota libre. El precio deja de deducirse del texto (`priceForReason`) cuando hay `item_id`. |
| Slots | Siguen siendo grilla por profesional. Una práctica de N minutos necesita slots contiguos libres; `bookSlot` debe tomarlos en **una sola transacción**. |

Migración `0011_patient_booking.sql` (implementada): solo la política. Las clínicas existentes quedan en `open` (conservan lo que ya hacían) y las nuevas nacen en `off`; los profesionales con `who_can_change = 'staff_only'` pasan a override `off`. El catálogo de prácticas va en `0012_service_catalog.sql` (implementada): `price_list_items.duration_minutes` (NULL = un slot), `price_list_items.patient_bookable` (default `true`) y `appointments.item_id` (NULL = motivo libre / histórico). Una práctica más larga que un slot toma slots contiguos en una sola transacción (`bookSlot`), `cancelAppointmentById` los libera todos, y si una reprogramación falla el turno original se restaura. Sin `itemId` la práctica se deduce del motivo (mismo criterio que el precio), así que `patient_bookable = false` no se esquiva escribiendo el nombre. Búsqueda: `GET /api/search/availability` (solo rol paciente).

Implementación: `src/lib/domain/booking-policy.ts`, `PATCH /api/organizations/booking` (solo `canAdmin`) y panel en la vista Sistema.

### Política efectiva
```
puedeReservarElPaciente(org, provider, item) =
    org.patient_booking = 'open'
  AND (provider.patient_booking IS NULL OR provider.patient_booking = 'open')
  AND item.patient_bookable
```
Una sola función en `src/lib/domain/`, usada por todos los callers. Se aplica en el **servidor**:

| Punto | Comportamiento con la política en contra |
| --- | --- |
| `GET /api/slots` | El rol `paciente` no recibe horarios (hoy ya filtra por `staff_only`; se reemplaza por esta función). |
| `POST /api/appointments` | `403` para el rol `paciente`. Recepción y médico no se ven afectados. |
| Tools del agente (`TOOLS_BY_ROLE`) | `TOOLS_BY_ROLE` es estático por rol y un paciente puede tener varias clínicas, así que las tools `availableSlots` / `scheduleAppointment` devuelven el mensaje de política y el agente deriva a recepción. |
| `joinOrganization` | Un paciente no se suma por su cuenta a una clínica en `off`; la secretaría lo da de alta (flujo DNI-first ya existente). |
| Búsqueda | Solo devuelve clínicas con `open`. |

La política `who_can_change` (cancelar/reprogramar) sigue siendo independiente: se puede dejar
reservar a un paciente y exigir que los cambios los haga la secretaría.

### Búsqueda del paciente
`GET /api/search/availability?item=&specialty=&city=&from=&to=`
1. Resuelve las organizaciones del paciente y las `open` de la localidad pedida.
2. Filtra prácticas `patient_bookable` y profesionales habilitados.
3. Devuelve los próximos slots libres agrupados por clínica y profesional, con precio.
Las queries siguen filtrando por `organization_id`; la búsqueda cruza clínicas, así que se arma
como una consulta por organización habilitada, no como un `SELECT` global.

### Login y altas (sin cambios de fondo)
Los tres roles ya entran con DNI/email + contraseña. Pacientes dados de alta desde la clínica quedan sin
contraseña y la eligen con "Olvidé mi contraseña". Lo único nuevo: el copy del alta le avisa al paciente si
puede reservar solo (según la política de esa clínica).

### Pendiente de decidir
- ¿La política se edita desde la vista Sistema solo por `canAdmin`? (propuesta: sí).
- Antelación mínima y máxima de reserva para el paciente (hoy hay 24 h para cambios).
- ¿Límite de turnos futuros abiertos por paciente para evitar acaparar slots?

## 13. Recorrido completo: del turno a la consulta (dic 2026)

| Etapa | Qué hay | Dónde |
| --- | --- | --- |
| Reserva | Lista de espera: "avisame si se libera algo antes". Al cancelar o reprogramar, el horario se ofrece a los 3 primeros; el primero que lo toma se lo queda | `domain/waitlist.ts`, `domain/patient-journey.ts`, `POST /api/waitlist` |
| Recordatorio | Link de un toque (firmado, sin login, vence): confirmar, "no puedo ir" (mismas reglas que la app), pre-consulta. Aviso extra el mismo día a quien suele faltar y no confirmó | `auth/action-link.ts`, `app/t/[token]`, `POST /api/t`, cron `reminders` |
| Pre-consulta | El paciente cuenta motivo, síntomas, medicación, estudios y preguntas. Lo ve el médico y lo recibe el modelo | `appointments.intake` (cifrado) |
| Agenda del día | Confirmó / contó cómo está / suele faltar, por turno. Sugerencia de duración de turno desde lo medido | `/api/today`, `domain/agenda-insights.ts` |
| Consulta | Transcripción en servidor con voces separadas; historia previa (propia + otros consultorios con consentimiento) antes de escuchar | `lib/stt/`, `use-recorder.ts`, `consultationView` |
| Nota | + antecedentes, diagnóstico dicho (CIE-10 sugerido), "a tener en cuenta" (hechos, no interpretaciones) | `scribe.md` |
| Firma | + actualizar ficha (alergias, antecedentes, medicación), interconsulta con resumen para el colega. Alergias e interacciones sin IA: bloquean hasta reconocerlas | `domain/rx-safety.ts`, `referrals` |
| Aprobaciones | Atadas al paciente/factura (`subject_id`): no se reutilizan para otro | `approvals/registry.ts` |
| Consentimiento | El paciente elige qué consultorio ve su historia de los demás | `patient_organizations.share_history` |

Migraciones 0017–0021. Tests: `npm test`.

**Pendiente, fuera del código:**
- Recetas y órdenes **no son válidas legalmente** hasta integrar un recetario registrado en ReNaPDiS (CUIR).
- Acuerdo de confidencialidad con el proveedor de transcripción antes de usarlo con pacientes reales.
- `rx-safety.ts` es una red mínima: reemplazar las tablas por un vademécum con API.
- El copiloto clínico (hipótesis diagnósticas) no está: es una decisión de producto y regulatoria (ANMAT).
