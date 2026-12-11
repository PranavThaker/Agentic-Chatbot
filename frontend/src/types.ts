export interface Thread {
  id: string;
  title: string;
}

export interface ToolUse {
  name: string;
  done: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools?: ToolUse[];
  error?: string;
  streaming?: boolean;
}

export interface Memory {
  id: number;
  fact: string;
}

/** Events sent by POST /api/threads/{id}/chat (server-sent events). */
export type ChatEvent =
  | { type: "start" }
  | { type: "token"; text: string }
  | { type: "tool_start"; name: string }
  | { type: "tool_end"; name: string }
  | { type: "error"; message: string }
  | { type: "done" };
