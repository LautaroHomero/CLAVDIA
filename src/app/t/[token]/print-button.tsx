"use client";

export function PrintButton() {
  return (
    <button
      onClick={() => window.print()}
      className="w-full rounded-md border border-neutral-800 px-4 py-3 text-[15px] text-neutral-300 hover:border-accent-700 print:hidden light:rounded-full"
    >
      Imprimir o guardar como PDF
    </button>
  );
}
