import type { UIMsg } from "./messages";

/** Estado del hilo de chat con el agente, compartido entre la barra fija y la vista del paciente. */
export interface ThreadProps {
  messages: UIMsg[];
  status: string;
  error: Error | undefined;
  input: string;
  setInput: (s: string) => void;
  send: (text: string) => void;
  reset: () => void;
}
