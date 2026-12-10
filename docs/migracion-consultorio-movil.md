# Plan: migrar médicos desde Consultorio Móvil a Klavdia

Estado: propuesta (diciembre 2026). No hay código todavía.

## Problema

Los médicos que queremos sumar usan **ConsultorioMOVIL** (consultoriomovil.net, de Cormos). Para
pasarse hoy tienen que:

1. Exportar el padrón de pacientes (Excel/CSV) — esto es fácil.
2. Sacar **una por una** las historias clínicas en PDF y cargarlas a mano en Klavdia — esto es lo que
   frena el cambio. Un médico con 1.500 pacientes son horas de clics y, después, de tipeo.

Si migrar cuesta un fin de semana, el médico no se pasa. Responde a: **ahorra tiempo** y **reduce
tarea manual**; es también la puerta de entrada comercial.

Objetivo: que un médico pase de ConsultorioMOVIL a atender en Klavdia en **un día**, sin perder su
historia, y que lo que se carga con IA quede siempre revisado por él.

## Qué ofrece ConsultorioMOVIL (lo que pudimos verificar)

Fuente: su centro de ayuda público ([ayuda.cormos.com.ar/consultoriomovil](https://ayuda.cormos.com.ar/consultoriomovil/historia-cl%C3%ADnica)).

| Qué | Cómo sale | Notas |
| --- | --- | --- |
| Padrón de pacientes | CSV (también Excel) | 19 columnas. Detalle verificado con un archivo real en la sección 1. |
| HC completa de un paciente | PDF, **de a un paciente**: HC & Resumen → PDF | Incluye **solo las evoluciones escritas por quien exporta**, en orden cronológico, con adjuntos como miniaturas. |
| Una evolución | PDF, botón Exportar en la evolución | |
| Reporte de Atendidos | Excel / PDF por rango de fechas | Columnas: Fecha, Paciente, Médico, Financiador. Sirve para reconstruir "cuándo vino" sin abrir cada HC. |
| Reporte de Pacientes por diagnóstico | Excel / PDF | Apellido, Nombres, Teléfono, Email, Financiador, Diagnóstico (con filtro CIE-10). |
| Export masivo / backup / API | **No documentado** | No aparece en la ayuda. Hay que preguntarle a Cormos (comercial@consultoriomovil.net). |

Estructura de una evolución en ConsultorioMOVIL (campos de la pantalla, ninguno obligatorio):
Antecedentes · Motivo de consulta / Evolución · Examen físico, cuestionarios y scores · Resultados de
estudios / Imágenes · Diagnósticos (texto libre o CIE-10) · Estudios / Prácticas a realizar ·
Medicamentos / Recetas · Otras indicaciones · Cito control dentro de · Adjuntos.

Dos consecuencias prácticas:

- **En un consultorio con varios médicos, cada uno tiene que exportar lo suyo**: el PDF de HC trae solo
  las evoluciones de quien lo baja. Un admin no puede sacar todo de una.
- ConsultorioMOVIL tiene "unificar pacientes duplicados": conviene pedirle al médico que lo use antes de
  exportar, nos ahorra deduplicar a ciegas.

Referencia de mercado: **MediFlow** ya resolvió esto ([su guía](https://mediflow.com.ar/soporte/importar-pacientes-historias-clinicas)):
importa el Excel de ConsultorioMOVIL deduplicando por DNI, y los PDFs de HC en tandas de 20 con un visor
de doble panel (PDF a la izquierda, evoluciones propuestas a la derecha) donde el médico acepta, edita o
rechaza, y lo aceptado queda como borrador hasta su firma. No hace OCR de escaneados. Es el piso: si
nuestra migración es más trabajosa que la de ellos, perdemos.

## Cómo encaja en el modelo de Klavdia

- `patients` es **global** (una ficha por persona, compartida entre consultorios) y se vincula al
  consultorio por `patient_organizations`. `allergies`, `active_conditions` y `notes` van cifrados
  (`src/lib/crypto/field.ts`).
- **No hay índice único sobre `patients.dni`**. `getPatientByDni` normaliza (saca puntos y espacios),
  pero dos altas concurrentes del mismo DNI crearían dos fichas. Un importador masivo lo vuelve un
  riesgo real → hace falta el índice antes de importar (ver Fase 1).
- `coverage` es un solo texto: ahí va `financiador + plan + nro. de afiliado`.
- La HC vive en `consultations` (org + profesional + paciente, `note` JSON `{ motivo, subjetivo, examen, plan }`,
  `status` `draft | signed`, `signed_by/at`). Por defecto cada consultorio ve solo lo suyo
  (`patient_organizations.share_history`, 0018).
- Archivos: hoy las fotos de evolución van a un bucket privado de **Supabase Storage**
  (`src/lib/storage/progress-storage.ts`). Con la mudanza a **Neon**, que es solo Postgres, esto se queda
  sin casa: los PDFs de la migración (y las fotos) necesitan un storage S3-compatible (Cloudflare R2 o S3)
  en la misma decisión. No guardar PDFs en `BYTEA`.

## Recorrido de un consultorio que llega desde ConsultorioMOVIL

Cómo lo vive quien entra por primera vez. Reusa lo que ya existe (wizard de alta de consultorio,
"+ Agregar al equipo", editor de horarios, "Olvidé mi PIN") y suma una sola pantalla nueva: **Mudanza**.

### Quién hace qué

| Paso | Secretaria (admin) | Médico |
| --- | --- | --- |
| Alta del consultorio y del equipo | ✓ | ✓ si trabaja solo |
| Horarios | ✓ | ✓ los suyos |
| Padrón de pacientes (CSV) | ✓ | ✓ |
| Turnos ya dados en ConsultorioMOVIL | ✓ | — |
| Historias clínicas (PDF) | ✗ no ve HC | ✓ **cada uno las suyas** |

La secretaria no puede importar HC: son datos de salud y en Klavdia recepción no ve notas clínicas.
Además ConsultorioMOVIL solo deja exportar a cada médico sus propias evoluciones.

### Paso a paso

**0. Registrarse (existe).** En `/login` → "Registrar un consultorio": el wizard de 3 pasos
(consultorio → mi cuenta con DNI → confirmar). Se agrega una pregunta en el paso 1:
*"¿Usás otro sistema hoy?"* → ConsultorioMOVIL / Otro / Empiezo de cero. Si elige ConsultorioMOVIL,
al entrar ve la Mudanza. Elige su PIN con "Olvidé mi PIN", como siempre.

**1. Pantalla Mudanza** (Sistema → Mudanza, y una tarjeta fija en "Hoy" hasta terminar). Es una lista
de pasos con estado, en el orden en que conviene hacerlos; se puede cortar y seguir otro día:

1. **Tu equipo** → abre "+ Agregar al equipo" (existe). Por cada médico: DNI, nombre, email, celular,
   especialidad. Cada uno recibe el aviso para elegir su PIN.
2. **Horarios** → abre el editor de horario semanal de cada médico (existe). Sin esto no hay agenda.
3. **Pacientes** → importador del padrón (sección 1 de la propuesta):
   - Instrucciones con capturas de dónde se baja el listado en ConsultorioMOVIL (ruta exacta a
     confirmar con un archivo real; el listado tiene las 19 columnas ya verificadas).
   - Sube el archivo → ve la **vista previa**: "9.950 nuevos · 120 ya estaban en Klavdia · 1.943 sin
     documento (no se importan) · 160 con problemas". Puede abrir cada grupo y corregir filas.
   - "Importar" → corre en segundo plano con barra de progreso; puede seguir usando el sistema.
   - Al terminar: resumen y botón para **descargar el listado de los que quedaron afuera** (sin
     documento y con problemas), para darlos de alta a mano cuando vuelvan.
4. **Turnos ya dados** → los turnos futuros que el consultorio tiene en ConsultorioMOVIL. No hay
   export conocido, así que: la secretaria los carga desde la agenda de Klavdia con la de
   ConsultorioMOVIL al lado (con el padrón ya importado, es buscar por DNI o nombre y elegir horario),
   empezando por los de esta semana. Si Cormos entrega un export, se importa acá.
5. **Historias clínicas** → este paso aparece **en el usuario de cada médico**, no en el de la
   secretaria. Le ofrece, en este orden:
   - *Pedirle todo a ConsultorioMOVIL*: un texto listo para copiar y mandar a Cormos pidiendo el
     export completo de sus HC.
   - *Descarga asistida*: instalar el asistente y dejarlo bajando los PDFs (sección 3).
   - *Subir PDFs*: arrastrar una carpeta o un .zip → asociación automática por DNI → cola de revisión
     (sección 2), ordenada por los pacientes que tiene que ver primero.
6. **Avisar a los pacientes** (opcional, al final) → invitación a la app por DNI + celular, a quienes
   el consultorio elija.

**2. El primer día de atención.** No hace falta haber terminado las HC. Con equipo, horarios,
padrón y turnos de la semana cargados, el consultorio ya funciona. Cuando el médico abre la ficha de
un paciente cuya HC todavía no se migró, ve un aviso: *"Historia de ConsultorioMOVIL sin cargar —
arrastrá el PDF acá"*. Lo suelta, se asocia solo a ese paciente, y en unos segundos tiene las
evoluciones para revisar al lado del PDF. Así la migración avanza sola con la agenda.

**3. Cuándo termina.** La Mudanza se da por terminada cuando el admin la cierra. Las HC que falten
siguen pudiéndose subir desde la ficha de cada paciente, sin fecha límite.

### Qué hay que construir para este recorrido

- Pregunta "¿Usás otro sistema?" en el wizard (chico).
- Pantalla Mudanza con los pasos y su estado (chica: casi todo enlaza a pantallas que existen).
- Importador del padrón (Fase 1) y carga de PDFs con revisión (Fase 2).
- Aviso + zona para soltar el PDF en la ficha del paciente (chico, va con la Fase 2).

## Propuesta

### 1. Importador del padrón (CSV/Excel)

Pantalla en Sistema → Pacientes → **Importar**, solo para admin del consultorio.

#### Qué trae el archivo real

Revisamos un `ListadoPacientes.csv` real exportado de ConsultorioMOVIL (10.613 pacientes de un
consultorio; el archivo **no** está en el repo, son datos de salud). Formato: CSV UTF-8 con BOM,
separado por comas, fin de línea CRLF, 19 columnas:

| Columna de ConsultorioMOVIL | Cómo viene | → Klavdia |
| --- | --- | --- |
| `Apellido`, `Nombres` | siempre completos | `full_name` = "Nombres Apellido" (con mayúsculas normalizadas) |
| `Tipo de documento` + `Número de documento` | 82 % con documento (casi todo DNI de 7–8 dígitos; unos pocos pasaportes y cédulas extranjeras). **18 % (1.943) sin documento.** | `dni` (solo dígitos). Tipo ≠ DNI → se guarda igual y se marca. |
| `Fecha de nacimiento` | `dd-mm-aaaa`; 13 % vacía. **`09-09-2000` (386 veces) y `09-09-2023` (102) son valores de relleno**, no fechas reales. | `date_of_birth` ISO; los rellenos se importan como vacío |
| `Financiador / Seguro` | **vacío en el 99,8 %** | — |
| `Nro. Afiliado` | 24 % completo, y **ahí adentro está la obra social**: "OSMECON 1234 567890 12", "OSDE", "SWISS MEDICAL …" | se parte en financiador (texto inicial) + número → `coverage` ("OSMECON · 1234 567890 12"). Si no hay nada: "Particular". |
| `Celular / Otro` | casi siempre completo. Dos formatos: 66 % `549…` (internacional sin `+`) y 27 % `011 15…`/`011 …` (local) | `phone` normalizado a `+54 9 …`; lo que no se pueda normalizar se guarda tal cual y se marca |
| `Teléfono de casa` | 19 % completo | si no hay celular, va a `phone`; si no, a `notes` |
| `Email` | 81 % completo, 5 inválidos. **913 emails los comparten 2.126 pacientes** (familias: padres con hijos) | `email` (en `patients` no es único, está bien) |
| `Género` | Mujer / Hombre, 2 % vacío | no tenemos columna; por ahora no se importa |
| `Dirección`, `Localidad`, `Provincia`, `País` | 80 % con calle y localidad; `Número`, `Piso`, `Departamento`, `Código Postal` **siempre vacíos** | no tenemos columnas; por ahora no se importa (o va a `notes` si el consultorio lo pide) |

Problemas de forma que el parser tiene que tolerar:

- 2.062 filas vienen con una columna menos al final (falta `Provincia`): es normal, no es error.
- 15 filas están rotas (faltan entre 3 y 14 columnas) y 149 tienen el nombre en guiones (`----`): son
  basura de la carga original → van a *con problemas*.
- 10 documentos traen letras o símbolos, 3 son dígitos repetidos (`11111111`) → *con problemas*.
- 1.101 pacientes son menores (nacidos desde 2008): muchas veces comparten email y celular con el
  adulto a cargo. ConsultorioMOVIL tiene la figura de "cuidador"; nosotros todavía no.
- Casi no hay duplicados internos: 6 pares con el mismo nombre y nacimiento, y 2 pacientes sin
  documento que coinciden con uno que sí lo tiene.

#### Cómo se importa

1. Sube el archivo (`.csv`, `.xlsx` o `.xls`). Se parsea **en el servidor**, no se guarda el archivo.
2. **Mapeo de columnas**: preset "ConsultorioMOVIL" con los encabezados de arriba, reconocidos por
   nombre (sin depender del orden). Si un encabezado no matchea, el admin lo asigna a mano y el mapeo
   queda guardado.
3. **Vista previa antes de grabar**, con cuatro grupos: *nuevos*, *ya existen en Klavdia* (mismo DNI),
   *sin documento (no se importan)* y *con problemas* (filas rotas, nombre basura, documento inválido, DNI repetido en
   el archivo).
4. **Dedupe por DNI**, nunca por email ni por nombre (§4.1 del README):
   - DNI nuevo → `createPatient` + vínculo con el consultorio.
   - DNI existente → **no se pisa la ficha global** (es de la persona y la comparten otros consultorios):
     se vincula al consultorio y solo se completan campos vacíos. Si nombre o nacimiento no coinciden,
     va a *con problemas* para que lo resuelva una persona.
   - **Sin documento (18 %)**: **no se importan** (decidido por Lautaro, 2026-12-10). Se listan aparte
     en un archivo descargable para que el consultorio los dé de alta a mano, con DNI, cuando el
     paciente vuelva. Su HC en PDF queda pendiente hasta ese alta.
5. Grabado idempotente: volver a subir el mismo archivo no duplica nada. Todo queda en `audit_log`.
6. **No se crean usuarios ni se mandan mensajes** a los pacientes en la importación. La invitación a la
   app es un paso aparte y explícito del consultorio. Como hay emails compartidos por familias y
   `users.email` es único, la invitación tiene que ir por DNI + celular, no por email.

Para 10.000 filas, el grabado va por tandas (ej. 500 por transacción) en segundo plano, con progreso en
pantalla; no en un solo request.

Bonus barato: importar también el **Reporte de Atendidos** (Fecha, Paciente, Médico) para tener "última
visita" y frecuencia sin tocar ningún PDF.

### 2. Ingesta masiva de HC en PDF, con revisión del médico

Pantalla en Sistema → **Migración** (solo médico, para sus propias HC).

1. **Arrastrar una carpeta o un .zip** con todos los PDFs (cientos de una vez, no de a 20). Subida directa
   al bucket privado con URL firmada, igual que las fotos. Se guarda el `sha256` para no procesar dos veces
   el mismo archivo.
2. **Asociar cada PDF a su paciente** automáticamente: el encabezado del PDF trae nombre y, normalmente,
   DNI. Si el DNI coincide con un paciente del consultorio → asociado. Si solo coincide nombre (+ fecha de
   nacimiento) → *sugerido*, lo confirma el médico. Si nada → *sin asociar*, se elige a mano. El nombre de
   archivo también ayuda (si lo generamos nosotros con el asistente de descarga, trae el DNI).
3. **Extracción con IA** en segundo plano (cola, no en el request): un PDF de HC completa se parte en
   evoluciones (una por fecha) y cada una se mapea a nuestra nota:
   - Motivo de consulta / Evolución → `motivo` + `subjetivo`
   - Examen físico + Resultados de estudios → `examen`
   - Diagnósticos (con CIE-10 si viene), Estudios a realizar, Medicamentos, Otras indicaciones, Cito
     control → `plan`
   - Además, **propuestas para la ficha**: alergias, antecedentes / condiciones activas y medicación
     crónica que aparezcan.

   Modelo: Haiku 5.5 con salida estructurada y reintento con Sonnet si no valida, igual que la nota de la
   consulta (`SCRIBE_MODEL`). Claude lee PDFs directamente, incluidos los escaneados, así que no hace
   falta un OCR aparte (MediFlow no los procesa: es una ventaja nuestra). Costo: hay que medirlo con PDFs
   reales en el piloto; es un costo único por paciente, no mensual.
4. **Revisión del médico** en un visor de doble panel: PDF original a la izquierda, evoluciones propuestas
   a la derecha, con aceptar / editar / descartar por evolución y "aceptar todas" por paciente. Las
   propuestas para la ficha global (alergias, condiciones, medicación) **se confirman una por una**, porque
   afectan lo que ven otros consultorios.
5. Lo aceptado se guarda como `consultations` con origen importado (ver modelo abajo), con la fecha
   original de la evolución, no la de hoy. **Hasta la revisión no se ve en la ficha** ni en la app del
   paciente.
6. **El PDF original queda siempre adjunto a la ficha**, cifrado, como fuente de verdad. La transcripción
   es una ayuda de lectura; ante cualquier duda manda el PDF.

Priorización para que el médico pueda arrancar **el mismo día**: primero se procesan los pacientes con
turno en las próximas dos semanas; el resto se procesa de fondo y se revisa cuando el paciente vuelve
(la ficha avisa "hay HC importada sin revisar"). No hace falta revisar 1.500 historias antes de atender.

Esto es una tarea administrativa (pasar texto de un formato a otro), no clínica: el modelo no interpreta,
no resume diagnósticos ni sugiere nada. El prompt va en un `.md` en `src/lib/agent/`, como el resto del
criterio del agente.

#### Modelo de datos (migración nueva, a definir)

- `import_batches`: org, quién, tipo (`padron` | `hc_pdf` | `atendidos`), estado, contadores, fecha.
- `imported_documents`: org, batch, profesional, `storage_path`, `sha256`, `patient_id` (null = sin
  asociar), `match` (`dni` | `nombre` | `manual`), `status` (`subido` | `extraido` | `revisado` |
  `descartado` | `error`), `extraction` (JSON cifrado con las evoluciones propuestas).
- `consultations`: sumar `source` (`klavdia` | `import`), `source_document_id` y `occurred_at` (fecha
  original). Para las importadas, `signed_by/at` registran **quién revisó la transcripción y cuándo**; la
  autoría clínica sigue siendo la del PDF.

### 3. Sacar a los médicos del "uno por uno"

Escala real: el consultorio del archivo de prueba tiene **10.613 pacientes**. A un minuto por PDF son
más de 170 horas de clics; bajar todo a mano no es una opción. En orden de preferencia:

1. **Pedirle a Cormos un export completo.** El médico es el responsable de esos datos y ConsultorioMOVIL
   es quien los trata por cuenta de él: tiene derecho a pedir su base completa. Le damos al médico un
   pedido escrito listo para mandar (todas las HC en PDF o en datos, padrón, turnos futuros). Es lo más
   limpio; puede tardar o no salir.
2. **Asistente de descarga en el navegador del médico.** Una extensión de Chrome (o un script) que corre
   en *su* sesión de ConsultorioMOVIL, recorre la lista de pacientes y aprieta "HC & Resumen → PDF" por
   cada uno, guardando `DNI_Apellido.pdf` en una carpeta. Las credenciales nunca salen de su compu y
   nosotros no tocamos ConsultorioMOVIL. Hay que revisar sus términos de uso antes y hacerlo despacio
   (sin martillar su servidor). Un consultorio con varios médicos: cada uno lo corre con su usuario.
3. **Migración perezosa.** Si nada de lo anterior sale, el médico no baja todo: baja la HC de cada
   paciente el día antes de su turno (Klavdia le arma la lista con la agenda de mañana) y la arrastra.
   La mayoría de los pacientes inactivos nunca necesitan migrarse.

### 4. Lo legal (Argentina) — validar con un abogado antes del piloto

Esto es una lectura de la normativa, no asesoramiento legal. La Ley 25.326 sigue vigente (la reforma
sigue en proyecto a 2026).

- **Quién es quién.** El médico/consultorio es el **responsable** de la base y depositario de la HC;
  Klavdia es **encargado del tratamiento** (Ley 25.326, art. 25). Cambiar de un encargado (ConsultorioMOVIL)
  a otro (Klavdia) para la misma finalidad, la atención, no requiere en principio un nuevo consentimiento
  del paciente, pero sí:
  - un **contrato de encargo de tratamiento** Klavdia–consultorio (finalidad, confidencialidad, medidas de
    seguridad de la Res. AAIP 47/2018, qué pasa al terminar, subencargados);
  - que el consultorio tenga **inscripta su base** en el Registro Nacional de Bases de Datos de la AAIP.
- **Datos sensibles.** Los datos de salud son sensibles (arts. 2, 7 y 8): solo los tratan profesionales y
  quienes trabajan para ellos bajo secreto. Por eso: solo el médico ve y revisa sus HC importadas, la
  recepción no; acceso registrado en `audit_log`; cifrado en reposo (ya lo tenemos para notas).
- **La HC es del paciente.** Ley 26.529: el paciente es titular de su HC (art. 14) y hay que conservarla
  al menos **10 años** (art. 18). Por eso guardamos el PDF original íntegro y no solo lo que extrajo la IA,
  y nada se borra al terminar la migración. La HC digital además tiene que garantizar integridad y
  autoría (art. 13; Ley 27.706 y Decreto 393/2023 de HC digital): de ahí el `sha256`, la fecha original y
  separar "autor clínico" de "quien revisó la transcripción".
- **Transferencia internacional.** Neon en Virginia y la API de Anthropic están en EE.UU., que no es país
  adecuado para la AAIP: hace falta firmar **cláusulas modelo** (Disposición 60-E/2016) con Neon (ya
  estaba pendiente), con Anthropic y con el storage que elijamos. Revisar los términos de retención de
  datos de la API para los PDFs.
- **Transparencia con el paciente** (buena práctica, barata): aviso del consultorio de que cambió de
  sistema, y en la app el paciente ve sus datos y puede pedir acceso o rectificación.
- **Términos de ConsultorioMOVIL**: revisar qué dicen de exportación y de automatizar su web antes de
  publicar el asistente de descarga.

## Fases

| Fase | Qué | Esfuerzo | Sale cuando |
| --- | --- | --- | --- |
| 0. Descubrimiento | Conseguir de un médico real un Excel de pacientes y 10 PDFs de HC (anonimizados o bajo contrato). Mandar el pedido de export masivo a Cormos. Contrato de encargo + cláusulas modelo con el abogado. | 1 semana, en paralelo | Tenemos archivos reales y respuesta de Cormos |
| 1. Padrón | Índice único por DNI normalizado (migración nueva, después de limpiar duplicados), importador con mapeo y vista previa, Reporte de Atendidos. Tests de dedupe y de scoping por org. | 3–5 días | Un médico importa su padrón solo, sin duplicados |
| 2. HC en PDF | Storage S3-compatible (decisión junto con Neon), subida masiva, asociación por DNI, extracción en cola, visor de revisión, priorización por agenda. | 2–3 semanas | Un médico revisa la HC de sus pacientes de la semana en menos de 1 minuto cada una |
| 3. Descarga asistida | Extensión/script, solo si Cormos no da el export. | 1 semana | Bajar 1.000 HC es dejar la compu andando |
| 4. Piloto | 1 médico completo, medir: tiempo total, % de PDFs asociados solos, % de evoluciones aceptadas sin editar, costo de IA por paciente. Ajustar y abrir a más médicos. | 1–2 semanas | Métricas aceptables |

Queda fuera por ahora: turnos futuros (ConsultorioMOVIL no documenta export de agenda; el consultorio
los carga o se los pedimos a Cormos), saldos y facturación, recetas emitidas.

## Preguntas abiertas para decidir

1. ¿Tenemos un médico dispuesto a darnos su Excel y algunos PDFs reales para la Fase 0?
2. ¿Quién le escribe a Cormos, nosotros o el médico? (Pesa más si lo pide el médico como responsable.)
3. Storage para los PDFs con la mudanza a Neon: ¿Cloudflare R2 (ya usamos Cloudflare para la
   transcripción) o S3?
4. ¿La HC importada se muestra al paciente en su app como las consultas nuevas, o solo al médico?
