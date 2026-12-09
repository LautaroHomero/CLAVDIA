/** Constantes de la evolución con fotos, seguras para importar desde el navegador (sin base de datos). */
export const ANGLES = ["frente", "perfil-izq", "perfil-der", "tres-cuartos-izq", "tres-cuartos-der", "otro"] as const;
export const STAGES = ["antes", "despues", "control"] as const;
export type Angle = (typeof ANGLES)[number];
export type Stage = (typeof STAGES)[number];

export const ANGLE_LABEL: Record<Angle, string> = {
  frente: "Frente",
  "perfil-izq": "Perfil izquierdo",
  "perfil-der": "Perfil derecho",
  "tres-cuartos-izq": "3/4 izquierdo",
  "tres-cuartos-der": "3/4 derecho",
  otro: "Otro",
};
export const STAGE_LABEL: Record<Stage, string> = { antes: "Antes", despues: "Después", control: "Control" };
