import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // App móvil (Expo): tiene su propio tsconfig y lint.
    "mobile/**",
    // wasm de MediaPipe copiado de node_modules (scripts/mediapipe-setup.mjs).
    "public/mediapipe/**",
  ]),
]);

export default eslintConfig;
