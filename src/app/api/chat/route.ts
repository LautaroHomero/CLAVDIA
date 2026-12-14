import {
  consumeStream,
  createUIMessageStream,
  createUIMessageStreamResponse,
  generateId,
  type UIMessage,
} from "ai";
import { start } from "workflow/api";
import { aiEnabled } from "@/lib/ai-flag";
import { actorFromRequest } from "@/lib/auth/actor";
import { quickAnswer } from "@/lib/quick-answers";
import { secretaryWorkflow } from "@/workflows/secretary/workflow";

// The agent can pause for a human for a long time; keep the function alive.
export const maxDuration = 800;

function lastUserText(messages: UIMessage[]): string {
  const last = messages.at(-1);
  if (last?.role !== "user") return "";
  return last.parts
    .map((p) => (p.type === "text" ? p.text : ""))
    .join(" ")
    .trim();
}

export async function POST(req: Request) {
  if (!aiEnabled()) return Response.json({ error: "El asistente no está habilitado." }, { status: 404 });
  const actor = await actorFromRequest(req);
  if (!actor) {
    return Response.json({ error: "Tu sesión se cerró. Volvé a entrar." }, { status: 401 });
  }

  const { messages }: { messages: UIMessage[] } = await req.json();

  // Consultas típicas de solo lectura ("¿cómo es mi agenda hoy?"): se contestan
  // desde la base, sin arrancar el agente — no gastan tokens. Ver
  // src/lib/quick-answers. Cualquier otra cosa sigue al workflow.
  const quick = await quickAnswer(actor, lastUserText(messages)).catch((err) => {
    console.error("[chat] quick-answer error:", err);
    return null;
  });
  if (quick) {
    console.info("[chat] quick-answer", { role: actor.role, intent: quick.intent });
    const stream = createUIMessageStream({
      execute: ({ writer }) => {
        const id = generateId();
        writer.write({ type: "start", messageMetadata: { quick: true } });
        writer.write({ type: "text-start", id });
        writer.write({ type: "text-delta", id, delta: quick.text });
        writer.write({ type: "text-end", id });
        writer.write({ type: "finish" });
      },
    });
    return createUIMessageStreamResponse({ stream, headers: { "x-quick-answer": quick.intent } });
  }

  // Start a durable run. It keeps executing (and streaming) even if this
  // request's connection drops.
  const run = await start(secretaryWorkflow, [messages, actor]);

  return createUIMessageStreamResponse({
    stream: run.readable,
    headers: { "x-workflow-run-id": run.runId },
    consumeSseStream: async ({ stream }) => {
      try {
        await consumeStream({ stream });
      } catch {
        // client aborted — the durable run continues regardless
      }
    },
  });
}
