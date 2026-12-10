/* Procesado de fotos en el navegador antes de subirlas: reducir, pasar a JPEG y sacar los EXIF (incluido el GPS). */

export async function shrink(file: Blob, max: number, quality: number): Promise<{ blob: Blob; width: number; height: number }> {
  // `imageOrientation: from-image` respeta la rotación del EXIF antes de que el canvas lo descarte.
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k));
  const h = Math.max(1, Math.round(bmp.height * k));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", quality));
  if (!blob) throw new Error("No se pudo procesar la imagen.");
  return { blob, width: w, height: h };
}

/** La foto grande (1600 px) y su miniatura (320 px). */
export async function prepareImages(file: Blob) {
  const [full, thumb] = await Promise.all([shrink(file, 1600, 0.82), shrink(file, 320, 0.7)]);
  return { full, thumb };
}

/** Sube a las URLs firmadas del bucket, directo desde el navegador. */
export async function putToBucket(uploads: { full: string; thumb: string }, full: Blob, thumb: Blob): Promise<void> {
  const put = (url: string, blob: Blob) => fetch(url, { method: "PUT", headers: { "content-type": "image/jpeg" }, body: blob });
  const [a, b] = await Promise.all([put(uploads.full, full), put(uploads.thumb, thumb)]);
  if (!a.ok || !b.ok) throw new Error("No se pudo subir la imagen. Probá de nuevo.");
}
