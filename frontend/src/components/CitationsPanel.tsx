import { useState } from "react";
import { BookOpenCheck, Check, Copy, FileText, X } from "lucide-react";
import type { Citation, RetrievalMeta } from "../types";

interface CitationsPanelProps {
  citations: Citation[];
  retrievalMeta?: RetrievalMeta | null;
  activeCitationIndex: number | null;
  isOpen: boolean;
  onSelectCitation: (index: number) => void;
  onClose: () => void;
}

export function CitationsPanel({
  citations,
  retrievalMeta,
  activeCitationIndex,
  isOpen,
  onSelectCitation,
  onClose,
}: CitationsPanelProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!isOpen) return null;

  async function handleCopy(cit: Citation, key: string) {
    try {
      await navigator.clipboard.writeText(
        `${cit.excerpt}\n${cit.source_file}, Page ${cit.page_number}`
      );
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1600);
    } catch {
      // clipboard unavailable
    }
  }

  const maxScore = Math.max(...citations.map((c) => c.score), 0.001);

  return (
    <aside className="citations-panel" aria-label="Verified source citations">
      <div className="citations-header">
        <div className="citations-title-row">
          <BookOpenCheck size={16} aria-hidden="true" />
          <h2>Sources &amp; Evidence</h2>
          <span className="count-pill">{citations.length}</span>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="Close sources panel"
        >
          <X size={16} />
        </button>
      </div>

      {retrievalMeta &&
        (retrievalMeta.dense_hits !== undefined || retrievalMeta.bm25_hits !== undefined) && (
          <dl className="retrieval-stats" aria-label="Retrieval summary">
            <div className="retrieval-stat">
              <dt>Dense</dt>
              <dd>{retrievalMeta.dense_hits ?? 0}</dd>
            </div>
            <div className="retrieval-stat">
              <dt>BM25</dt>
              <dd>{retrievalMeta.bm25_hits ?? 0}</dd>
            </div>
            <div className="retrieval-stat">
              <dt>Ranked</dt>
              <dd>{retrievalMeta.returned_chunks ?? citations.length}</dd>
            </div>
          </dl>
        )}

      <div className="citations-scroll">
        {citations.length === 0 ? (
          <div className="citations-empty">
            <FileText size={24} aria-hidden="true" />
            <p>
              Select an answer or click an inline badge such as{" "}
              <span className="citation-pill demo">1</span> to inspect its source excerpt and page
              number.
            </p>
          </div>
        ) : (
          <ol className="citation-list">
            {citations.map((cit) => {
              const itemKey = `${cit.chunk_id}-${cit.index}`;
              const active = activeCitationIndex === cit.index;
              const ratio = Math.min(1, Math.max(0.12, cit.score / maxScore));
              return (
                <li
                  key={itemKey}
                  id={`citation-card-${cit.index}`}
                  className={active ? "citation-card active" : "citation-card"}
                  tabIndex={0}
                  onClick={() => onSelectCitation(cit.index)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      onSelectCitation(cit.index);
                    }
                  }}
                >
                  <div className="citation-card-top">
                    <span className="citation-badge">[{cit.index}]</span>
                    <span className="citation-file" title={cit.source_file}>
                      {cit.source_file}
                    </span>
                    <span className="page-tag">p. {cit.page_number}</span>
                  </div>

                  <p className="citation-excerpt">{cit.excerpt}</p>

                  <div className="citation-card-bottom">
                    <div
                      className="score-wrap"
                      title={`Relevance score: ${cit.score.toFixed(4)}`}
                    >
                      <div className="score-bar" aria-hidden="true">
                        <div
                          className="score-fill"
                          style={{ transform: `scaleX(${ratio.toFixed(3)})` }}
                        />
                      </div>
                      <span className="score-num">{cit.score.toFixed(3)}</span>
                    </div>
                    <button
                      type="button"
                      className="copy-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCopy(cit, itemKey);
                      }}
                      aria-label={`Copy excerpt ${cit.index}`}
                    >
                      {copiedKey === itemKey ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copiedKey === itemKey ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </aside>
  );
}
