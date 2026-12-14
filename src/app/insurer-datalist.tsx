"use client";

import { useEffect, useState } from "react";

/**
 * Sugerencias de obras sociales y prepagas para cualquier campo de cobertura: se le pone
 * `list={INSURER_LIST}` al input y se monta `<InsurerDatalist />` una vez en la pantalla.
 * Se puede escribir otra cosa: el servidor reconoce la obra social al guardar ("osde 310" → OSDE).
 */
export const INSURER_LIST = "klavdia-insurers";

export type CatalogInsurer = { id: string; name: string; kind: "obra_social" | "prepaga" };

let cache: Promise<CatalogInsurer[]> | null = null;

/** El catálogo, pedido una sola vez por página. */
export function loadInsurers(): Promise<CatalogInsurer[]> {
  cache ??= fetch("/api/insurers", { cache: "no-store" })
    .then((r) => r.json())
    .then((d) => (d.insurers as CatalogInsurer[]) ?? [])
    .catch(() => {
      cache = null;
      return [];
    });
  return cache;
}

/** Vuelve a pedir el catálogo (después de que el consultorio agrega una propia). */
export function reloadInsurers() {
  cache = null;
  return loadInsurers();
}

export function useInsurers(): CatalogInsurer[] {
  const [list, setList] = useState<CatalogInsurer[]>([]);
  useEffect(() => {
    let alive = true;
    loadInsurers().then((l) => alive && setList(l));
    return () => {
      alive = false;
    };
  }, []);
  return list;
}

export function InsurerDatalist() {
  const list = useInsurers();
  return (
    <datalist id={INSURER_LIST}>
      <option value="Particular" />
      {list.map((i) => (
        <option key={i.id} value={i.name} />
      ))}
    </datalist>
  );
}
