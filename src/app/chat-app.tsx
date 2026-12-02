"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import type { Actor } from "@/lib/domain/types";
import { PatientApp } from "./patient-app";
import { StaffShell } from "./staff-shell";
import type { ThreadProps } from "./assistant/thread";
import type { UIMsg } from "./assistant/messages";

export function ChatApp({ actor, aiEnabled }: { actor: Actor; aiEnabled: boolean }) {
  const router = useRouter();
  const transport = useMemo(() => new DefaultChatTransport({ api: "/api/chat" }), []);
  const chat = useChat({ transport });
  const [input, setInput] = useState("");

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  const thread: ThreadProps = {
    messages: chat.messages as UIMsg[],
    status: chat.status,
    error: chat.error,
    input,
    setInput,
    send: (text: string) => {
      const t = text.trim();
      if (!t || chat.status === "submitted" || chat.status === "streaming") return;
      chat.sendMessage({ text: t });
      setInput("");
    },
    reset: () => {
      chat.stop();
      chat.setMessages([]);
      setInput("");
    },
  };

  if (actor.role === "paciente") return <PatientApp actor={actor} thread={thread} aiEnabled={aiEnabled} onLogout={logout} />;
  return <StaffShell actor={actor} thread={thread} aiEnabled={aiEnabled} onLogout={logout} />;
}
