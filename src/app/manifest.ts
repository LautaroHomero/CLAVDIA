import type { MetadataRoute } from "next";

/** Klavdia instalable (PWA): ícono en la pantalla de inicio y pantalla completa, sin App Store. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Klavdia",
    short_name: "Klavdia",
    description: "La secretaría de tu consultorio: tu turno, avisos y chat.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0a0a0a",
    theme_color: "#0a0a0a",
    lang: "es-AR",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
