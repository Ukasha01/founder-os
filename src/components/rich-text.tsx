import { Fragment, type ReactNode } from "react";

// Shows the assistant's answer with light formatting (**bold**, bullet and numbered lists, paragraphs) without ever inserting HTML:
// everything is built as React elements, so nothing the model writes can run as markup.
function inline(text: string, key: string): ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((p, i) => /^\*\*[^*]+\*\*$/.test(p) ? <strong key={`${key}${i}`} className="font-semibold">{p.slice(2, -2)}</strong> : <Fragment key={`${key}${i}`}>{p.replace(/`/g, "")}</Fragment>);
}

export function RichText({ text, className = "" }: { text: string; className?: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const L = list; list = null;
    const items = L.items.map((t, i) => <li key={i} className="pl-0.5">{inline(t, `li${i}`)}</li>);
    blocks.push(L.ordered ? <ol key={`b${blocks.length}`} className="ml-5 list-decimal space-y-1">{items}</ol> : <ul key={`b${blocks.length}`} className="ml-5 list-disc space-y-1">{items}</ul>);
  };
  for (const raw of text.replace(/```[\s\S]*?```/g, " ").split("\n")) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line), num = /^\s*\d+[.)]\s+(.*)$/.exec(line), head = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
    if (bullet || num) { const ordered = !!num; if (list && list.ordered !== ordered) flush(); list ??= { ordered, items: [] }; list.items.push((bullet ?? num)![1]); continue; }
    flush();
    if (!line.trim()) continue;
    if (head) blocks.push(<p key={`b${blocks.length}`} className="font-semibold">{inline(head[1], "h")}</p>);
    else blocks.push(<p key={`b${blocks.length}`}>{inline(line, "p")}</p>);
  }
  flush();
  return <div dir="auto" className={`space-y-2 ${className}`}>{blocks}</div>;
}
