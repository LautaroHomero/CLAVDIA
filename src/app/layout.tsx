import type { Metadata, Viewport } from "next";
import { Inter, Inter_Tight, Unbounded } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-inter" });
// Títulos del tema claro (estilo Mobbin): grotesca apretada.
const interTight = Inter_Tight({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-inter-tight" });
// Fuente de marca: el wordmark кlavdia y los títulos grandes. El subset cyrillic es obligatorio (la к).
const unbounded = Unbounded({ subsets: ["latin", "cyrillic"], weight: ["500"], variable: "--font-unbounded" });

export const metadata: Metadata = {
  title: "Klavdia · Клавдия — Secretario médico",
  description:
    "Agente de secretaría médica (DurableAgent + Workflow DevKit) con pasos human-in-the-loop por Slack. Klavdia es la forma latina de Клавдия (Claudia).",
  // PWA: al agregarla a la pantalla de inicio se abre como app (iPhone y Android).
  appleWebApp: { capable: true, title: "Klavdia", statusBarStyle: "black-translucent" },
  icons: { apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#0a0a0a",
  viewportFit: "cover",
  width: "device-width",
  initialScale: 1,
};

// Aplica el tema guardado antes del primer pintado (evita el destello claro/oscuro).
const THEME_BOOT = `try{var t=localStorage.getItem("clavdia_theme");document.documentElement.dataset.theme=t==="light"?"light":"dark"}catch(e){document.documentElement.dataset.theme="dark"}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`h-full ${inter.variable} ${interTight.variable} ${unbounded.variable}`} data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
