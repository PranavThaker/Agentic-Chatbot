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

/** The PDF attached to a conversation (indexed and ready to search). */
export interface Doc {
  name: string;
  /** Known only for files uploaded in this browser session. */
  size?: number;
  removing?: boolean;
}

/** A PDF on its way to being attached, or one that failed. */
export interface Upload {
  file: File;
  phase: "uploading" | "processing" | "failed";
  progress: number;
  error?: string;
  canRetry?: boolean;
}
