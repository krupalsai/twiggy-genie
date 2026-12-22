"use client";
// Chat bubbles render a small, safe subset of markdown instead of raw text:
// bold/italic/inline code, pipe tables and dash bullets. Built as React nodes
// (never innerHTML), so model or tool text cannot inject markup.
import type { ReactNode } from "react";

function inline(text: string, keyBase: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let last = 0;
  let i = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**")) parts.push(<strong key={`${keyBase}-b${i}`}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith("`")) parts.push(<code key={`${keyBase}-c${i}`}>{tok.slice(1, -1)}</code>);
    else parts.push(<em key={`${keyBase}-i${i}`}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
    i += 1;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function parseTableCells(line: string): string[] | null {
  if (!line.includes("|")) return null;
  const trimmed = line.replace(/^\|/, "").replace(/\|$/, "");
  const cells = trimmed.split("|").map((c) => c.trim());
  return cells.length >= 2 ? cells : null;
}

function isSeparatorRow(cells: string[]): boolean {
  return cells.every((c) => /^:?-{2,}:?$/.test(c));
}

export function renderRich(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let table: string[][] = [];
  let listType: "ul" | "ol" | null = null;
  let listItems: string[] = [];

  const flushTable = (k: string) => {
    if (!table.length) return;
    const [head, ...body] = table;
    out.push(
      <div key={`tw-${k}`} className="md-table-wrap">
        <table className="md-table">
          <thead>
            <tr>{head.map((c, i) => <th key={i}>{inline(c, `h${k}${i}`)}</th>)}</tr>
          </thead>
          <tbody>
            {body.map((row, ri) => (
              <tr key={ri}>{row.map((c, ci) => <td key={ci}>{inline(c, `d${k}${ri}${ci}`)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>,
    );
    table = [];
  };

  const flushList = (k: string) => {
    if (!listType || !listItems.length) return;
    const items = listItems.map((item, i) => <li key={i}>{inline(item, `li${k}${i}`)}</li>);
    out.push(listType === "ol"
      ? <ol key={`ol-${k}`} className="md-list">{items}</ol>
      : <ul key={`ul-${k}`} className="md-list">{items}</ul>);
    listType = null;
    listItems = [];
  };

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let lastWasBlank = false;
  lines.forEach((line, idx) => {
    const raw = line.trim();
    const cells = raw.startsWith("|") || (raw.includes("|") && (table.length > 0 || (lines[idx + 1] && isSeparatorRow(parseTableCells(lines[idx + 1].trim()) ?? []))))
      ? parseTableCells(raw)
      : null;
    if (cells) {
      flushList(String(idx));
      lastWasBlank = false;
      if (isSeparatorRow(cells)) return;
      table.push(cells);
      return;
    }
    flushTable(String(idx));

    if (!raw) {
      flushList(String(idx));
      if (!lastWasBlank && out.length > 0) {
        out.push(<div key={`s${idx}`} className="md-gap" />);
        lastWasBlank = true;
      }
      return;
    }
    lastWasBlank = false;

    const heading = /^#{1,3}\s+(.*)$/.exec(raw);
    if (heading) {
      flushList(String(idx));
      out.push(<div key={`hd${idx}`} className="md-h">{inline(heading[1], `hd${idx}`)}</div>);
      return;
    }
    const ul = /^[-*\u2022]\s+(.*)$/.exec(raw);
    if (ul) {
      if (listType !== "ul") { flushList(String(idx)); listType = "ul"; }
      listItems.push(ul[1]);
      return;
    }
    const ol = /^\d+[.)]\s+(.*)$/.exec(raw);
    if (ol) {
      if (listType !== "ol") { flushList(String(idx)); listType = "ol"; }
      listItems.push(ol[1]);
      return;
    }
    flushList(String(idx));
    out.push(<p key={`p${idx}`} className="md-p">{inline(raw, `p${idx}`)}</p>);
  });
  flushTable("end");
  flushList("end");
  return out;
}
