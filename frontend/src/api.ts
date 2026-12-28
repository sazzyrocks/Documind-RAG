import type {
  ChatMessage,
  Citation,
  ConversationItem,
  DocumentItem,
  HealthResponse,
  RetrievalMeta,
  User,
} from "./types";

const BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
const TOKEN_KEY = "documind_token";
let memoryToken: string | null = null;

export function getToken(): string | null {
  try {
    const stored = localStorage.getItem(TOKEN_KEY);
    if (stored) return stored;
  } catch {
    // ignore storage access errors
  }
  try {
    const session = sessionStorage.getItem(TOKEN_KEY);
    if (session) return session;
  } catch {
    // ignore storage access errors
  }
  return memoryToken;
}

export function setToken(token: string | null): void {
  memoryToken = token;
  if (token) {
    try {
      localStorage.setItem(TOKEN_KEY, token);
      return;
    } catch {
      // Fall back when localhost origin storage quota is full (e.g. old dev apps)
    }
    try {
      sessionStorage.setItem(TOKEN_KEY, token);
    } catch {
      // Keep token in memory for the current session
    }
  } else {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      // ignore
    }
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // ignore
    }
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const resp = await fetch(`${BASE}${path}`, { ...init, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${resp.status})`);
  }
  return data as T;
}

export const api = {
  health: () => request<HealthResponse>("/api/health"),

  register: (payload: { name: string; email: string; password: string }) =>
    request<{ token: string; user: User }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    request<{ token: string; user: User }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  me: () => request<{ user: User }>("/api/auth/me"),

  listDocuments: () => request<{ documents: DocumentItem[] }>("/api/documents"),

  uploadDocument: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<{ document: DocumentItem }>("/api/documents/upload", {
      method: "POST",
      body: form,
    });
  },

  deleteDocument: (id: string) =>
    request<{ deleted: boolean; id: string }>(`/api/documents/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  listConversations: () => request<{ conversations: ConversationItem[] }>("/api/conversations"),

  createConversation: (title?: string) =>
    request<{ conversation: ConversationItem }>("/api/conversations", {
      method: "POST",
      body: JSON.stringify({ title }),
    }),

  getMessages: (conversationId: string) =>
    request<{ messages: ChatMessage[] }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`
    ),

  deleteConversation: (conversationId: string) =>
    request<{ deleted: boolean; id: string }>(
      `/api/conversations/${encodeURIComponent(conversationId)}`,
      { method: "DELETE" }
    ),

  async streamChat(
    payload: {
      conversationId?: string;
      question: string;
      documentIds?: string[];
      model?: string;
    },
    handlers: {
      onMeta?: (data: { conversationId: string; userMessageId: string }) => void;
      onCitations?: (data: {
        citations: Citation[];
        retrieval_meta: RetrievalMeta;
        model?: string;
      }) => void;
      onToken?: (text: string) => void;
      onDone?: (data: { conversationId: string; assistantMessageId: string; model?: string }) => void;
      onError?: (message: string) => void;
    },
    signal?: AbortSignal
  ): Promise<void> {
    const token = getToken();
    const resp = await fetch(`${BASE}/api/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
      signal,
    });

    if (!resp.ok || !resp.body) {
      const text = await resp.text();
      let message = text || `Stream failed (${resp.status})`;
      try {
        const parsed = JSON.parse(text) as { error?: string };
        if (parsed.error) message = parsed.error;
      } catch {
        // keep text
      }
      throw new Error(message);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() || "";

      for (const block of blocks) {
        if (!block.trim()) continue;
        let eventName = "message";
        let dataLine = "";
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) eventName = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
        }
        if (!dataLine) continue;
        let data: Record<string, unknown> = {};
        try {
          data = JSON.parse(dataLine) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (eventName === "meta") {
          handlers.onMeta?.(data as { conversationId: string; userMessageId: string });
        } else if (eventName === "citations") {
          handlers.onCitations?.(
            data as {
              citations: Citation[];
              retrieval_meta: RetrievalMeta;
              model?: string;
            }
          );
        } else if (eventName === "token") {
          handlers.onToken?.(typeof data.text === "string" ? data.text : "");
        } else if (eventName === "done") {
          handlers.onDone?.(
            data as { conversationId: string; assistantMessageId: string; model?: string }
          );
        } else if (eventName === "error") {
          handlers.onError?.(typeof data.message === "string" ? data.message : "Streaming error.");
        }
      }
    }
  },
};
