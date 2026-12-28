import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Citation } from "../types";

interface MessageContentProps {
  content: string;
  citations: Citation[];
  activeCitationIndex: number | null;
  onCitationClick: (index: number) => void;
}

const CITATION_RE = /\[(\d+)\]/g;
const SKIP_RECURSION_TAGS = new Set(["code", "pre", "a", "button"]);

function renderWithCitations(
  node: ReactNode,
  validIndices: Set<number>,
  activeIndex: number | null,
  onClick: (idx: number) => void
): ReactNode {
  return Children.map(node, (child) => {
    if (typeof child === "string") {
      const parts: ReactNode[] = [];
      let lastIndex = 0;
      CITATION_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = CITATION_RE.exec(child)) !== null) {
        const num = Number(match[1]);
        if (match.index > lastIndex) {
          parts.push(child.slice(lastIndex, match.index));
        }
        if (validIndices.has(num)) {
          parts.push(
            <button
              key={`${match.index}-${num}`}
              type="button"
              className={activeIndex === num ? "citation-pill active" : "citation-pill"}
              onClick={() => onClick(num)}
              aria-label={`Jump to source citation ${num}`}
            >
              {num}
            </button>
          );
        } else {
          parts.push(match[0]);
        }
        lastIndex = match.index + match[0].length;
      }
      if (lastIndex < child.length) {
        parts.push(child.slice(lastIndex));
      }
      return parts.length > 0 ? parts : child;
    }

    if (isValidElement<{ children?: ReactNode }>(child)) {
      if (typeof child.type === "string" && SKIP_RECURSION_TAGS.has(child.type)) {
        return child;
      }
      if (child.props.children) {
        return cloneElement(child, {
          children: renderWithCitations(child.props.children, validIndices, activeIndex, onClick),
        });
      }
    }
    return child;
  });
}

export function MessageContent({
  content,
  citations,
  activeCitationIndex,
  onCitationClick,
}: MessageContentProps) {
  const validIndices = new Set(citations.map((c) => c.index));
  const decorate = (children: ReactNode) =>
    renderWithCitations(children, validIndices, activeCitationIndex, onCitationClick);

  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p>{decorate(children)}</p>,
          li: ({ children }) => <li>{decorate(children)}</li>,
          strong: ({ children }) => <strong>{decorate(children)}</strong>,
          em: ({ children }) => <em>{decorate(children)}</em>,
          blockquote: ({ children }) => <blockquote>{decorate(children)}</blockquote>,
          td: ({ children }) => <td>{decorate(children)}</td>,
          th: ({ children }) => <th>{decorate(children)}</th>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
