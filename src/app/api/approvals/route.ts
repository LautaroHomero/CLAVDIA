import { resumeHook } from "workflow/api";
import { getPendingRequest, listPendingRequests } from "@/lib/approvals/registry";
import type { HumanResponse } from "@/lib/approvals/types";
import { actorFromRequest } from "@/lib/auth/actor";

/** Pending human-in-the-loop requests, scoped to the caller's role and org. */
export async function GET(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });

  const pending =
    actor.role === "paciente"
      ? (await listPendingRequests()).filter((r) => r.requestedBy === actor.name)
      : await listPendingRequests(actor.activeOrg?.id);

  return Response.json({
    role: actor.role,
    pending,
  });
}

interface DecisionBody {
  token: string;
  approved?: boolean;
  answer?: string;
  note?: string;
}

/** Resume a suspended workflow with a human decision (used by the web UI). */
export async function POST(req: Request) {
  const actor = await actorFromRequest(req);
  if (!actor) return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });

  const body = (await req.json()) as DecisionBody;
  if (!body?.token) {
    return Response.json({ ok: false, error: "Falta 'token'." }, { status: 400 });
  }

  // Solo el equipo del consultorio resuelve pedidos: un paciente ve el
  // toolCallId en su propio stream y no debe poder aprobarse a sí mismo.
  if (actor.role === "paciente") {
    return Response.json({ ok: false, error: "Solo el equipo del consultorio responde estos pedidos." }, { status: 403 });
  }

  const pending = await getPendingRequest(body.token);
  if (pending && pending.organizationId !== actor.activeOrg?.id) {
    return Response.json({ ok: false, error: "Ese pedido es de otro consultorio." }, { status: 403 });
  }
  if (!pending) {
    return Response.json(
      { ok: false, error: "Esa solicitud ya no está pendiente (resuelta o expirada)." },
      { status: 409 },
    );
  }

  const payload: HumanResponse = {
    approved: pending.kind === "approval" ? Boolean(body.approved) : undefined,
    answer: pending.kind === "input" ? (body.answer ?? "") : undefined,
    note: body.note,
    respondedBy: `${actor.name} (${actor.role})`,
    responderUserId: actor.userId,
    responderRole: actor.role,
    responderIsAdmin: Boolean(actor.activeOrg?.canAdmin),
  };

  try {
    await resumeHook(body.token, payload);
    return Response.json({ ok: true });
  } catch (err) {
    return Response.json(
      { ok: false, error: (err as Error).message ?? "No se pudo reanudar el flujo." },
      { status: 500 },
    );
  }
}
