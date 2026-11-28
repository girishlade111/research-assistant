"use client";

import React, { useState } from "react";
import ReactMarkdown, { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy, ArrowUpRight } from "lucide-react";
import type { ResponseSection } from "@/lib/engine/types";

interface ResponseAreaProps {
  sections: ResponseSection[];
  isStreaming: boolean;
}

function CodeBlockInner({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  };

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-border bg-[#171717]">
      <div className="flex items-center justify-between border-b border-border bg-[#212121] px-4 py-2">
        <span className="font-mono text-xs text-muted-foreground">
          {language || "text"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy code</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 text-[13px] leading-relaxed">
        <code className="font-mono text-foreground">{code}</code>
      </pre>
    </div>
  );
}

const markdownComponents: Components = {
  p: ({ ...props }) => (
    <p className="mb-3.5 last:mb-0 leading-[1.7] text-[15px] text-foreground" {...props} />
  ),
  a: ({ ...props }) => (
    <a
      {...props}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-0.5 font-medium text-foreground underline decoration-white/30 underline-offset-4 hover:decoration-white"
    >
      <span>{props.children}</span>
      <ArrowUpRight className="h-3 w-3 inline shrink-0" />
    </a>
  ),
  strong: ({ ...props }) => <strong {...props} className="font-semibold text-foreground" />,
  em: ({ ...props }) => <em {...props} className="italic text-foreground/90" />,
  ul: ({ ...props }) => (
    <ul {...props} className="list-disc pl-5 my-3 space-y-1.5 text-[15px] text-foreground" />
  ),
  ol: ({ ...props }) => (
    <ol {...props} className="list-decimal pl-5 my-3 space-y-1.5 text-[15px] text-foreground" />
  ),
  li: ({ ...props }) => <li {...props} className="leading-[1.65]" />,
  h1: ({ ...props }) => (
    <h1 {...props} className="text-xl font-semibold text-foreground mt-6 mb-3" />
  ),
  h2: ({ ...props }) => (
    <h2 {...props} className="text-lg font-semibold text-foreground mt-5 mb-2.5" />
  ),
  h3: ({ ...props }) => (
    <h3 {...props} className="text-base font-semibold text-foreground mt-4 mb-2" />
  ),
  h4: ({ ...props }) => (
    <h4 {...props} className="text-sm font-semibold text-foreground mt-3 mb-1.5" />
  ),
  blockquote: ({ ...props }) => (
    <blockquote
      {...props}
      className="my-3 rounded-xl border border-border bg-[#1a1a1a] px-4 py-2.5 text-sm text-muted-foreground"
    />
  ),
  hr: ({ ...props }) => <hr {...props} className="my-5 border-border" />,
  code: ({ className, children, ...props }) => {
    const isInline = !className;
    if (isInline) {
      return (
        <code
          {...props}
          className="rounded-md bg-white/[0.08] px-1.5 py-0.5 text-[13px] font-mono text-foreground"
        >
          {children}
        </code>
      );
    }
    const language = className.replace("language-", "") || "text";
    if (language.toLowerCase() === "markdown" || language.toLowerCase() === "md") {
      return <div className="my-2">{renderContent(String(children))}</div>;
    }

    return <CodeBlockInner language={language} code={String(children).replace(/\n$/, "")} />;
  },
  pre: ({ children }) => <>{children}</>,
  table: ({ ...props }) => (
    <div className="my-4 overflow-x-auto rounded-xl border border-border">
      <table {...props} className="w-full text-sm text-left" />
    </div>
  ),
  thead: ({ ...props }) => <thead {...props} className="bg-[#1a1a1a] border-b border-border" />,
  tbody: ({ ...props }) => <tbody {...props} className="divide-y divide-border" />,
  tr: ({ ...props }) => <tr {...props} className="hover:bg-white/[0.02]" />,
  th: ({ ...props }) => (
    <th {...props} className="px-3.5 py-2.5 text-xs font-semibold text-foreground" />
  ),
  td: ({ ...props }) => <td {...props} className="px-3.5 py-2.5 text-foreground/90" />,
  del: ({ ...props }) => <del {...props} className="text-muted-foreground line-through" />,
  input: ({ ...props }) => <input {...props} disabled className="mr-1.5" />,
};

export function renderContent(text: string) {
  if (!text) return text;
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
      {text}
    </ReactMarkdown>
  );
}

export function ResponseArea({ sections, isStreaming }: ResponseAreaProps) {
  if (sections.length === 0) return null;

  return (
    <div className="space-y-4">
      {sections.map((section, i) => {
        if (section.type === "heading") {
          return (
            <h3 key={i} className="text-base font-semibold text-foreground mt-4">
              {section.content}
            </h3>
          );
        }
        if (section.type === "paragraph") {
          return (
            <div key={i} className="markdown-content">
              {renderContent(section.content)}
            </div>
          );
        }
        if (section.type === "bullets" && section.items) {
          return (
            <ul key={i} className="list-disc pl-5 space-y-1.5 text-[15px] text-foreground">
              {section.items.map((item, idx) => (
                <li key={idx}>{renderContent(item)}</li>
              ))}
            </ul>
          );
        }
        if (section.type === "code") {
          const match = section.content.match(/^```(\w*)\n([\s\S]*?)```/);
          const language = match ? match[1] || "text" : "text";
          const code = match ? match[2] : section.content;
          return <CodeBlockInner key={i} language={language} code={code} />;
        }
        return (
          <div key={i} className="rounded-xl border border-border bg-[#1a1a1a] p-4 text-sm">
            {renderContent(section.content)}
          </div>
        );
      })}

      {isStreaming && (
        <span className="inline-block h-4 w-0.5 animate-pulse bg-foreground align-middle" />
      )}
    </div>
  );
}
