import { useRef, useState, type DragEvent } from "react";
import {
  FileText,
  LogOut,
  MessageSquare,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  X,
} from "lucide-react";
import type { ConversationItem, DocumentItem, HealthResponse, User } from "../types";

interface SidebarProps {
  user: User;
  documents: DocumentItem[];
  selectedDocIds: string[];
  conversations: ConversationItem[];
  activeConversationId: string | null;
  uploading: boolean;
  uploadError: string | null;
  health: HealthResponse | null;
  isOpen: boolean;
  onCloseMobile: () => void;
  onUploadFile: (file: File) => void;
  onToggleDoc: (id: string) => void;
  onDeleteDoc: (id: string) => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onLogout: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function Sidebar({
  user,
  documents,
  selectedDocIds,
  conversations,
  activeConversationId,
  uploading,
  uploadError,
  health,
  isOpen,
  onCloseMobile,
  onUploadFile,
  onToggleDoc,
  onDeleteDoc,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
  onLogout,
}: SidebarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  function handleFiles(fileList: FileList | null) {
    const file = fileList?.[0];
    if (file) onUploadFile(file);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    handleFiles(e.dataTransfer.files);
  }

  const allOk = health?.status === "ok";

  return (
    <aside className={isOpen ? "sidebar open" : "sidebar"} aria-label="Workspace navigation">
      <div className="sidebar-header">
        <div className="brand-row">
          <span className="brand-mark" aria-hidden="true">
            <ShieldCheck size={18} />
          </span>
          <span className="brand-name">DocuMind AI</span>
        </div>
        <button
          type="button"
          className="icon-btn mobile-only"
          onClick={onCloseMobile}
          aria-label="Close sidebar"
        >
          <X size={18} />
        </button>
      </div>

      <button type="button" className="btn-new-chat" onClick={onNewChat}>
        <Plus size={16} aria-hidden="true" />
        <span>New conversation</span>
      </button>

      <div className="sidebar-scroll">
        <section className="sidebar-section" aria-labelledby="docs-heading">
          <div className="section-label-row">
            <h2 id="docs-heading" className="section-label">
              Documents ({documents.length})
            </h2>
            {selectedDocIds.length > 0 && (
              <span className="scope-chip">{selectedDocIds.length} scoped</span>
            )}
          </div>

          <div
            className={dragging ? "dropzone dragging" : "dropzone"}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            role="button"
            tabIndex={0}
            aria-label="Upload PDF, TXT, Markdown, or DOCX document"
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".pdf,.txt,.md,.docx"
              className="sr-only"
              onChange={(e) => {
                handleFiles(e.target.files);
                e.target.value = "";
              }}
            />
            {uploading ? (
              <Loader2 size={18} className="spin" aria-hidden="true" />
            ) : (
              <Upload size={18} aria-hidden="true" />
            )}
            <span className="dropzone-text">
              {uploading ? "Indexing document…" : "Drop file or click to upload"}
            </span>
            <span className="dropzone-hint">PDF, DOCX, TXT, MD up to 20 MB</span>
          </div>

          {uploadError && (
            <p className="sidebar-error" role="alert">
              <AlertCircle size={14} aria-hidden="true" />
              <span>{uploadError}</span>
            </p>
          )}

          {documents.length === 0 ? (
            <p className="empty-hint">No documents indexed yet.</p>
          ) : (
            <ul className="doc-list">
              {documents.map((doc) => {
                const checked = selectedDocIds.includes(doc.id);
                return (
                  <li key={doc.id} className="doc-item">
                    <label className="doc-select" title={doc.filename}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={doc.status !== "indexed"}
                        onChange={() => onToggleDoc(doc.id)}
                      />
                      <FileText size={15} className="doc-icon" aria-hidden="true" />
                      <div className="doc-meta">
                        <span className="doc-name">{doc.filename}</span>
                        <span className="doc-sub">
                          {doc.status === "indexed"
                            ? `${doc.page_count} ${doc.page_count === 1 ? "page" : "pages"}, ${doc.chunk_count} ${doc.chunk_count === 1 ? "chunk" : "chunks"}, ${formatSize(doc.size_bytes)}`
                            : doc.status === "failed"
                              ? "Failed"
                              : "Processing"}
                        </span>
                      </div>
                    </label>
                    <button
                      type="button"
                      className="icon-btn danger-hover"
                      aria-label={`Delete ${doc.filename}`}
                      onClick={() => onDeleteDoc(doc.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="sidebar-section" aria-labelledby="chats-heading">
          <h2 id="chats-heading" className="section-label">
            Conversations
          </h2>
          {conversations.length === 0 ? (
            <p className="empty-hint">Your saved chats appear here.</p>
          ) : (
            <nav aria-label="Conversation history">
              <ul className="conv-list">
                {conversations.map((conv) => (
                  <li
                    key={conv.id}
                    className={conv.id === activeConversationId ? "conv-item active" : "conv-item"}
                  >
                    <button
                      type="button"
                      className="conv-select"
                      aria-current={conv.id === activeConversationId ? "true" : undefined}
                      onClick={() => onSelectConversation(conv.id)}
                    >
                      <MessageSquare size={14} aria-hidden="true" />
                      <span className="conv-title">{conv.title}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger-hover conv-delete"
                      aria-label={`Delete conversation ${conv.title}`}
                      onClick={() => onDeleteConversation(conv.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </section>
      </div>

      <div className="sidebar-footer">
        <div
          className="health-summary"
          title={
            health
              ? Object.entries(health.components)
                  .map(([k, v]) => `${k}: ${v.ok ? "ok" : v.detail}`)
                  .join("\n")
              : "Checking stack"
          }
        >
          {health ? (
            allOk ? (
              <CheckCircle2 size={14} className="status-icon ok" aria-hidden="true" />
            ) : (
              <AlertTriangle size={14} className="status-icon warn" aria-hidden="true" />
            )
          ) : (
            <Loader2 size={14} className="spin status-icon" aria-hidden="true" />
          )}
          <span>
            {health
              ? allOk
                ? "All services online"
                : "Services degraded"
              : "Checking stack"}
          </span>
        </div>

        <div className="user-row">
          <div className="user-avatar" aria-hidden="true">
            {user.name.slice(0, 1).toUpperCase()}
          </div>
          <div className="user-info">
            <span className="user-name">{user.name}</span>
            <span className="user-email">{user.email}</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Sign out"
            title="Sign out"
            onClick={onLogout}
          >
            <LogOut size={15} />
          </button>
        </div>
      </div>
    </aside>
  );
}
