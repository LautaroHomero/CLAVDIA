// Corre los tests con Node puro (sin dependencias): el tipado lo saca Node (--experimental-strip-types,
// por defecto desde Node 22.18) y este hook resuelve el alias "@/…" y los imports sin extensión como
// lo hace Next/TypeScript.
import { register } from "node:module";

register("./resolve-hook.mjs", import.meta.url);
