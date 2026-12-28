import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  ArrowUp,
  BookOpenCheck,
  Layers,
  Menu,
  Moon,
  ShieldCheck,
  Square,
  Sun,
} from "lucide-react";
import { api, getToken, setToken } from "./api";
import { AuthView } from "./components/AuthView";
import { CitationsPanel } from "./components/CitationsPanel";
import { MessageContent } from "./components/MessageContent";
import { Sidebar } from "./components/Sidebar";
import type {
  ChatMessage,
  Citation,
  ConversationItem,
  DocumentItem,
  HealthResponse,
  RetrievalMeta,
  User,
} from "./types";

const STARTER_PROMPTS = [
  "Summarize the main conclusions across my uploaded documents.",
  "List every key metric, date, or requirement mentioned with citations.",
  "What gaps or unanswered questions exist in these sources?",
];

type ThemeChoice = "light" | "dark";

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [theme, setTheme] = useState<ThemeChoice>(() => {
    try {
      const saved = localStorage.getItem("documind_theme");
      return saved === "light" || saved === "dark" ? saved : "dark";
    } catch {
      return "dark";
    }
  });

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [health, setHealth] = useState<HealthResponse | null>(null);

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [citationsOpen, setCitationsOpen] = useState(true);

  const [inspectedMessageId, setInspectedMessageId] = useState<string | null>(null);
  const [activeCitationIndex, setActiveCitationIndex] = useState<number | null>(null);
  const [messageErrors, setMessageErrors] = useState<Record<string, string>>({});

  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Always mirror active Ribbon colourway onto <html data-theme>
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("documind_theme", theme);
    } catch {
      // ignore storage quota/access errors
    }
  }, [theme]);

  // Restore session on load
  useEffect(() => {
    async function restore() {
      const token = getToken();
      if (!token) {
        setBooting(false);
        return;
      }
      try {
        const { user: me } = await api.me();
        setUser(me);
      } catch {
        setToken(null);
      } finally {
        setBooting(false);
      }
    }
    restore();
  }, []);

  // Poll health status periodically
  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const h = await api.health();
        if (active) setHealth(h);
      } catch {
        if (active) setHealth(null);
      }
    };
    poll();
    const timer = window.setInterval(poll, 25000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  // Load workspace data when authenticated
  useEffect(() => {
    if (!user) return;
    Promise.all([api.listDocuments(), api.listConversations()])
      .then(([docsRes, convRes]) => {
        setDocuments(docsRes.documents);
        setConversations(convRes.conversations);
      })
      .catch((err) => console.error("Failed loading workspace:", err));
  }, [user]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, streaming]);

  function toggleTheme() {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  }

  function handleLogout() {
    abortRef.current?.abort();
    setToken(null);
    setUser(null);
    setDocuments([]);
    setSelectedDocIds([]);
    setConversations([]);
    setActiveConversationId(null);
    setMessages([]);
    setMessageErrors({});
    setInspectedMessageId(null);
    setActiveCitationIndex(null);
  }

  async function handleUploadFile(file: File) {
    setUploadError(null);
    setUploading(true);
    try {
      const { document } = await api.uploadDocument(file);
      setDocuments((prev) => [document, ...prev]);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  function handleToggleDoc(id: string) {
    setSelectedDocIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function handleDeleteDoc(id: string) {
    try {
      await api.deleteDocument(id);
      setDocuments((prev) => prev.filter((d) => d.id !== id));
      setSelectedDocIds((prev) => prev.filter((item) => item !== id));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Delete failed.");
    }
  }

  function handleNewChat() {
    abortRef.current?.abort();
    setActiveConversationId(null);
    setMessages([]);
    setMessageErrors({});
    setInspectedMessageId(null);
    setActiveCitationIndex(null);
    setSidebarOpen(false);
    textareaRef.current?.focus();
  }

  async function handleSelectConversation(id: string) {
    abortRef.current?.abort();
    setActiveConversationId(id);
    setSidebarOpen(false);
    setActiveCitationIndex(null);
    setMessageErrors({});
    try {
      const { messages: loaded } = await api.getMessages(id);
      setMessages(loaded);
      const lastAssistant = [...loaded].reverse().find((m) => m.role === "assistant" && m.citations.length > 0);
      setInspectedMessageId(lastAssistant?.id || null);
    } catch (err) {
      console.error("Failed loading conversation:", err);
    }
  }

  async function handleDeleteConversation(id: string) {
    try {
      await api.deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConversationId === id) handleNewChat();
    } catch (err) {
      console.error("Failed deleting conversation:", err);
    }
  }

  function handleCitationClick(messageId: string, index: number) {
    setInspectedMessageId(messageId);
    setActiveCitationIndex(index);
    setCitationsOpen(true);
    window.setTimeout(() => {
      document
        .getElementById(`citation-card-${index}`)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 60);
  }

  async function submitQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || streaming) return;

    setInput("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";

    const tempUserId = `u-${Date.now()}`;
    const tempAssistantId = `a-${Date.now()}`;

    const userMessage: ChatMessage = {
      id: tempUserId,
      role: "user",
      content: trimmed,
      citations: [],
    };
    const assistantPlaceholder: ChatMessage = {
      id: tempAssistantId,
      role: "assistant",
      content: "",
      citations: [],
      streaming: true,
    };

    setMessages((prev) => [...prev, userMessage, assistantPlaceholder]);
    setInspectedMessageId(tempAssistantId);
    setActiveCitationIndex(null);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    let finalConvId = activeConversationId;
    let liveCitations: Citation[] = [];
    let liveMeta: RetrievalMeta = {};

    try {
      await api.streamChat(
        {
          conversationId: activeConversationId || undefined,
          question: trimmed,
          documentIds: selectedDocIds.length > 0 ? selectedDocIds : undefined,
        },
        {
          onMeta: (data) => {
            finalConvId = data.conversationId;
            setActiveConversationId(data.conversationId);
          },
          onCitations: (data) => {
            liveCitations = data.citations || [];
            liveMeta = data.retrieval_meta || {};
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? { ...m, citations: liveCitations, retrievalMeta: liveMeta, model: data.model }
                  : m
              )
            );
          },
          onToken: (token) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId ? { ...m, content: m.content + token } : m
              )
            );
          },
          onDone: (data) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? {
                      ...m,
                      id: data.assistantMessageId || m.id,
                      model: data.model || m.model,
                      streaming: false,
                    }
                  : m
              )
            );
            setInspectedMessageId(data.assistantMessageId || tempAssistantId);
          },
          onError: (message) => {
            setMessageErrors((prev) => ({ ...prev, [tempAssistantId]: message }));
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? {
                      ...m,
                      content: m.content || message,
                      streaming: false,
                    }
                  : m
              )
            );
          },
        },
        controller.signal
      );

      // Refresh conversation list so new titles and ordering stay synced
      const { conversations: refreshed } = await api.listConversations();
      setConversations(refreshed);
      if (finalConvId && !activeConversationId) {
        setActiveConversationId(finalConvId);
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        const message = err instanceof Error ? err.message : "Failed to generate answer.";
        setMessageErrors((prev) => ({ ...prev, [tempAssistantId]: message }));
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempAssistantId
              ? { ...m, content: m.content || message, streaming: false }
              : m
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((m) => (m.id === tempAssistantId ? { ...m, streaming: false } : m))
        );
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(input);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitQuestion(input);
    }
  }

  if (booting) {
    return (
      <div className="boot-screen">
        <ShieldCheck size={24} aria-hidden="true" />
        <span>Loading DocuMind AI</span>
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthenticated={setUser} />;
  }

  const inspectedMessage =
    messages.find((m) => m.id === inspectedMessageId) ||
    [...messages].reverse().find((m) => m.role === "assistant" && m.citations.length > 0) ||
    null;

  const isDarkActive = theme === "dark";

  const indexedCount = documents.filter((d) => d.status === "indexed").length;

  return (
    <div className="workspace">
      <Sidebar
        user={user}
        documents={documents}
        selectedDocIds={selectedDocIds}
        conversations={conversations}
        activeConversationId={activeConversationId}
        uploading={uploading}
        uploadError={uploadError}
        health={health}
        isOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        onUploadFile={handleUploadFile}
        onToggleDoc={handleToggleDoc}
        onDeleteDoc={handleDeleteDoc}
        onNewChat={handleNewChat}
        onSelectConversation={handleSelectConversation}
        onDeleteConversation={handleDeleteConversation}
        onLogout={handleLogout}
      />

      {sidebarOpen && (
        <div
          className="mobile-backdrop"
          aria-hidden="true"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <div className="main-column">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-only"
              aria-label="Open sidebar"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu size={18} />
            </button>
            <div className="scope-indicator">
              <span className="topbar-title">
                {activeConversationId
                  ? conversations.find((c) => c.id === activeConversationId)?.title || "Conversation"
                  : "Ask your knowledge base"}
              </span>
              <span className="topbar-sub">
                {selectedDocIds.length > 0
                  ? `Searching ${selectedDocIds.length} selected document${selectedDocIds.length > 1 ? "s" : ""}`
                  : indexedCount > 0
                    ? `Searching all ${indexedCount} indexed document${indexedCount > 1 ? "s" : ""}`
                    : "Upload documents on the left to begin"}
              </span>
            </div>
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="btn-ghost theme-toggle"
              onClick={toggleTheme}
              aria-label={isDarkActive ? "Switch to Dawn light theme" : "Switch to Night dark theme"}
              title={isDarkActive ? "Switch to Dawn" : "Switch to Night"}
            >
              {isDarkActive ? (
                <Sun size={15} aria-hidden="true" />
              ) : (
                <Moon size={15} aria-hidden="true" />
              )}
              <span>{isDarkActive ? "Dawn" : "Night"}</span>
            </button>
            <button
              type="button"
              className={citationsOpen ? "btn-ghost active" : "btn-ghost"}
              onClick={() => setCitationsOpen((v) => !v)}
              aria-expanded={citationsOpen}
            >
              <BookOpenCheck size={15} aria-hidden="true" />
              <span>Sources</span>
            </button>
          </div>
        </header>

        <main className="chat-scroll" aria-live="polite">
          {messages.length === 0 ? (
            <div className="welcome">
              <div className="welcome-badge">
                <Layers size={14} aria-hidden="true" />
                <span>Hybrid RAG with BGE-M3, Qdrant, and Gemma 3</span>
              </div>
              <h1>Ask clearly. Verify every claim.</h1>
              <p>
                Search uploaded documents with hybrid retrieval and verify every answer inline.
              </p>

              <div className="starter-grid">
                {STARTER_PROMPTS.map((prompt, idx) => (
                  <button
                    key={prompt}
                    type="button"
                    className="starter-card"
                    onClick={() => void submitQuestion(prompt)}
                  >
                    <span className="starter-index" aria-hidden="true">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span>{prompt}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="message-list">
              {messages.map((msg) => {
                const isInspected = inspectedMessage?.id === msg.id;
                const msgError = messageErrors[msg.id];
                const showBodyContent = Boolean(msg.content) && msg.content !== msgError;
                return (
                  <article
                    key={msg.id}
                    className={
                      msg.role === "user"
                        ? "msg-row user"
                        : isInspected
                          ? "msg-row assistant inspected"
                          : "msg-row assistant"
                    }
                    onClick={() => {
                      if (msg.role === "assistant" && msg.citations.length > 0) {
                        setInspectedMessageId(msg.id);
                      }
                    }}
                  >
                    {msg.role === "assistant" && (
                      <div className="msg-avatar" aria-hidden="true">
                        <ShieldCheck size={16} />
                      </div>
                    )}
                    <div className="msg-body">
                      {msg.role === "user" ? (
                        <p className="user-text">{msg.content}</p>
                      ) : (
                        <>
                          {showBodyContent ? (
                            <MessageContent
                              content={msg.content}
                              citations={msg.citations}
                              activeCitationIndex={isInspected ? activeCitationIndex : null}
                              onCitationClick={(idx) => handleCitationClick(msg.id, idx)}
                            />
                          ) : msgError ? null : (
                            <p className="thinking-text">
                              Searching documents and generating answer
                            </p>
                          )}

                          {msgError && (
                            <div className="msg-error" role="alert">
                              <AlertTriangle size={15} aria-hidden="true" />
                              <span>{msgError}</span>
                            </div>
                          )}

                          {msg.streaming && <span className="cursor-blink" aria-hidden="true" />}

                          {!msg.streaming && msg.citations.length > 0 && (
                            <div className="msg-footer">
                              <button
                                type="button"
                                className="sources-chip"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setInspectedMessageId(msg.id);
                                  setCitationsOpen(true);
                                }}
                              >
                                <BookOpenCheck size={13} aria-hidden="true" />
                                <span>
                                  {msg.citations.length} verified source
                                  {msg.citations.length > 1 ? "s" : ""}
                                </span>
                              </button>
                              {msg.model && <span className="model-tag">{msg.model}</span>}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
              <div ref={endRef} />
            </div>
          )}
        </main>

        <form className="composer-wrap" onSubmit={handleFormSubmit}>
          <div className="composer">
            <label htmlFor="chat-input" className="sr-only">
              Ask a question about your documents
            </label>
            <textarea
              id="chat-input"
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                e.target.style.height = "auto";
                e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
              }}
              onKeyDown={handleKeyDown}
              placeholder="Ask a question about your documents"
              disabled={streaming}
            />
            {streaming ? (
              <button
                type="button"
                className="send-btn stop"
                aria-label="Stop generating"
                onClick={() => abortRef.current?.abort()}
              >
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button
                type="submit"
                className="send-btn"
                aria-label="Send message"
                disabled={!input.trim()}
              >
                <ArrowUp size={17} />
              </button>
            )}
          </div>
          <p className="composer-note">
            Grounded strictly in retrieved excerpts. Verify details in Sources.
          </p>
        </form>
      </div>

      <CitationsPanel
        citations={inspectedMessage?.citations || []}
        retrievalMeta={inspectedMessage?.retrievalMeta}
        activeCitationIndex={activeCitationIndex}
        isOpen={citationsOpen}
        onSelectCitation={(idx) => setActiveCitationIndex(idx)}
        onClose={() => setCitationsOpen(false)}
      />
    </div>
  );
}
