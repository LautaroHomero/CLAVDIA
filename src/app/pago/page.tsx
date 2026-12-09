import { Wordmark } from "../ui";

/** Vuelta de Mercado Pago para quien pagó un link (sin login). El cobro lo registra el aviso de Mercado Pago. */
export default async function PagoPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { pago } = await searchParams;
  const [title, text] =
    pago === "ok"
      ? ["¡Listo, pago recibido!", "El consultorio ya lo ve registrado. Podés cerrar esta ventana."]
      : pago === "pendiente"
        ? ["Pago en proceso", "Mercado Pago todavía lo está acreditando. Cuando se apruebe, el consultorio lo verá solo."]
        : ["El pago no se completó", "No se te cobró nada. Podés volver a abrir el link o consultar en el consultorio."];
  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-bg px-6 text-center">
      <Wordmark size={20} />
      <h1 className="font-display text-[24px] font-medium">{title}</h1>
      <p className="max-w-sm text-[14px] text-neutral-400">{text}</p>
    </main>
  );
}
