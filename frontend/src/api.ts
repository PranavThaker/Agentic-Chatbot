import { getClientId } from "./clientId";
import type { ChatEvent, ChatMessage, Memory, Thread } from "./types";

const BASE = "/api";

async function errorText(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
  } catch {
    /* not JSON */
  }
  return `Request failed (${res.status})`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { ...(init?.headers as Record<string, string>), "X-Client-Id": getClientId() },
  });
  if (!res.ok) throw new Error(await errorText(res));
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const listThreads = () => request<Thread[]>("/threads");

export const getMessages = (threadId: string) =>
  request<{ messages: ChatMessage[]; document: string | null }>(
    `/threads/${threadId}/messages`,
  );

export const deleteThread = (threadId: string) =>
  request<void>(`/threads/${threadId}`, { method: "DELETE" });

/**
 * Same request as a plain fetch, but XMLHttpRequest can report how much of the
 * file has been sent. progress reaching 1 means the server now has the file and
 * is indexing it; the promise resolves only when indexing has finished.
 */
export function uploadDocument(
  threadId: string,
  file: File,
  onProgress: (fraction: number) => void,
): { done: Promise<{ name: string; chunks: number }>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const done = new Promise<{ name: string; chunks: number }>((resolve, reject) => {
    xhr.open("POST", `${BASE}/threads/${threadId}/document`);
    xhr.setRequestHeader("X-Client-Id", getClientId());
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.upload.onload = () => onProgress(1);
    xhr.onload = () => {
      let body: any = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300 && body) resolve(body);
      else {
        const detail = typeof body?.detail === "string" ? body.detail : "";
        reject(new Error(detail || `Upload failed (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("Network error while uploading."));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
  return { done, abort: () => xhr.abort() };
}

export const removeDocument = (threadId: string) =>
  request<void>(`/threads/${threadId}/document`, { method: "DELETE" });

export const listMemories = () => request<Memory[]>("/memories");

export const deleteMemory = (id: number) =>
  request<void>(`/memories/${id}`, { method: "DELETE" });

/**
 * Send a message and call onEvent for every server-sent event as it arrives.
 * (EventSource only supports GET, so this reads the response stream directly.)
 */
export async function streamChat(
  threadId: string,
  message: string,
  onEvent: (event: ChatEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch(`${BASE}/threads/${threadId}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Client-Id": getClientId() },
    body: JSON.stringify({ message }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(await errorText(res));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (block.startsWith("data: ")) {
        onEvent(JSON.parse(block.slice(6)) as ChatEvent);
      }
    }
  }
}
