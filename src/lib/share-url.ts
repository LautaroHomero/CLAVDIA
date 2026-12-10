import { linkUrl, signLink } from "@/lib/auth/action-link";

/** URL pública del enlace de una foto compartida. El token vence cuando vence el enlace; la fila decide si sigue vigente. */
export function shareUrl(share: { id: string; expiresAt: string }, req?: Request): string {
  const token = signLink({ k: "share", i: share.id, exp: Date.parse(share.expiresAt) });
  return process.env.APP_URL || !req ? linkUrl(token) : `${new URL(req.url).origin}/t/${token}`;
}
