# Brief: Evolución con fotos (antes / después y seguimiento)

Para el agente de desarrollo. Diseño aprobado en el canvas, página «Menú nuevo (aprobado)», sección
«Evolución con fotos» (`N-Fotos-*`, con su gemela `Claro-N-Fotos-*`). Paciente de ejemplo: Martín Gómez.

## Problema

Un médico que trata algo visible (botox, peeling, una lesión) saca fotos en cada control y hoy no tiene
dónde compararlas. Necesita ver la evolución en el tiempo, comparar dos momentos con el mismo encuadre,
y poder mostrárselo al paciente. Responde a: mejora la experiencia del paciente y ahorra tiempo al médico.

## Qué existe hoy (MVP en `dev`)

- Migración `0029_progress_photos.sql`: tabla `progress_photos`, imagen y miniatura en `BYTEA`.
- Dominio: `src/lib/domain/progress.ts` (validación y permisos). Repo: `src/lib/db/progress-repo.ts`.
- Endpoints: `GET/POST /api/patients/[id]/progress`, `GET/PATCH/DELETE /api/progress/[id]`, `GET /api/history/progress` (paciente).
- UI: `src/app/progress-tab.tsx`, pestaña «Evolución con fotos» en la ficha (solo médico). Seguimientos agrupados por
  texto de tratamiento, línea de tiempo A/B, comparador (deslizar / lado a lado / superponer), alta de foto con consentimiento.
- Tests: `tests/progress.test.ts` (permisos y validación).

## Qué falta respecto del diseño

| Diseño | Estado |
| --- | --- |
| Almacenamiento fuera de la base | Falta (hoy `BYTEA`) |
| Seguimiento como entidad (`caso`) | Falta (hoy se agrupa por texto) |
| Cámara guiada con contorno de la foto anterior | Falta (hoy `<input capture>`) |
| QR para sacar la foto desde el celular en plena consulta | Falta |
| Medidas en mm y evaluación peor / igual / mejor | Falta |
| Compartir con el paciente por enlace con vencimiento / PDF | Falta (solo el interruptor «visible») |

## Decisiones técnicas

1. **Almacenamiento: Supabase Storage, bucket privado por entorno.** Ruta `{org}/{paciente}/{foto}.jpg`.
   Postgres guarda solo metadatos y `sha256`. Nunca URLs públicas: cada lectura pasa por nuestro endpoint, que valida rol y
   organización y devuelve una URL firmada de ~60 s. La subida va directo al bucket con URL firmada (evita el límite de
   cuerpo de las funciones).
2. **Procesado en el navegador antes de subir.** Reducir a 1600 px y miniatura de 320 px; JPEG. Al recodificar con canvas se
   borran los EXIF (incluido GPS). HEIC del iPhone se convierte a JPEG. La fecha de la foto vive en la base.
3. **Cámara guiada.** `getUserMedia` con la foto anterior en transparencia (~35 %) y guía de encuadre, para que el antes y el
   después sean comparables. Pasar del escritorio al celular con un QR que abre la cámara y deja la foto en la consulta abierta;
   reutilizar los enlaces con token de `src/app/t/[token]`.
4. **Comparador.** Ya hecho en CSS (`clip-path`). Fase 2: alineación automática con detección facial **en el navegador**
   (MediaPipe Face Landmarker); la foto no sale del dispositivo.
5. **Medidas.** Se saca la foto con una regla o etiqueta de largo conocido; el médico toca dos puntos e indica el largo real;
   se calculan los mm. Guardar los puntos en JSON para poder recalcular.
6. **La evaluación peor / igual / mejor la elige el médico.** El agente de IA no la propone ni la infiere: no damos criterio
   clínico (regla de `CLAUDE.md`). Las fotos no pasan por ningún modelo.

## Modelo de datos (migración nueva, no editar la 0029)

- `progress_cases`: `id`, `organization_id`, `patient_id`, `provider_id`, `treatment`, `area`, `started_on`, `status`.
- `progress_photos`: agregar `case_id`, `consultation_id` (opcional), `storage_path`, `sha256`; mantener los campos actuales.
  Migrar los datos existentes: crear un caso por `(paciente, tratamiento)` y subir los bytes al bucket.
  Quitar `data` y `thumb` solo cuando la migración de datos esté verificada.
- `photo_measurements`: `photo_id`, `kind`, `value_mm`, `points` (JSON), `created_by`, `created_at`.
- `photo_assessments` (o campo en el caso por control): `case_id`, `on`, `value` (`peor|igual|mejor`), `note`.
- `photo_consents`: `patient_id`, `organization_id`, `scope` (`clinico` por defecto; `compartir_paciente`; `marketing` nunca por defecto),
  `given_at`, `recorded_by`.

Todo lleva `organization_id` y se filtra por él en `repo.ts` (multi-consultorio). Las fotos son por paciente pero cada
profesional ve solo las que sacó en su consultorio, como hoy.

## Permisos, seguridad y legal

- Servidor siempre: ver y gestionar solo el profesional que cargó la foto; el paciente solo ve las marcadas como visibles.
  Mantener `canManagePhoto` / `canViewPhoto` y sus tests.
- Sin consentimiento registrado no se puede cargar la primera foto.
- Auditar cada vista, descarga y compartida con el audit existente.
- Borrado lógico + purga programada. **Confirmar con un abogado** el plazo de retención de historia clínica (Ley 26.529) y la
  regla de datos sensibles (Ley 25.326) antes de fijar la purga.
- Enlace para compartir: opt-in por foto, con vencimiento y marca de agua. Fase posterior: cifrado propio por foto (AES-256-GCM).

## Fases

1. Storage con URLs firmadas + `progress_cases` + `photo_consents` + migración de datos.
2. Cámara guiada + QR al celular.
3. Medidas y evaluación.
4. Alineación automática, enlace/PDF para compartir.

## Criterios de aceptación

- Ninguna foto es accesible por una URL pública ni sin sesión; un paciente no ve fotos no marcadas como visibles.
- Subir una foto de 12 MP desde el celular termina en segundos y deja el archivo sin EXIF.
- Con una foto anterior, la cámara muestra el contorno y la nueva foto queda con el mismo encuadre.
- El comparador funciona en celular y escritorio, en oscuro y claro.
- Tests nuevos para permisos, consentimiento y la migración de datos; `npm test`, `tsc` y `lint` pasan.

## Fuera de alcance

Cualquier análisis de la imagen por IA para opinar sobre la evolución. Eso es criterio clínico y se escala al médico.
