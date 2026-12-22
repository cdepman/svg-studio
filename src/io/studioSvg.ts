// The studio's save format: a plain SVG that any app can open, with the full
// editable document (monads, modifiers, motion) tucked into its <metadata>.
// Other apps ignore the metadata; this app reads it back and reopens the
// design exactly as it was, instead of importing flattened shapes.
import type { Doc } from "../model/types";
import { exportSvg } from "./exportSvg";
import { parseRrs } from "./rrsFile";
import { STUDIO_NS, embedDoc, embedJson } from "./studioFormat";

export { STUDIO_NS, embedJson, embedDoc };

/**
 * Read back JSON stored with embedJson. Done on the text itself, not with an XML
 * parser: big designs run to tens of megabytes, more than parsers allow in one piece.
 */
export function extractJson(text: string, tag: string): { json: string; id: string | null } | null {
  if (!text.includes(STUDIO_NS)) return null;
  const open = new RegExp(`<rrs:${tag}\\b[^>]*>`).exec(text);
  if (!open) return null;
  const from = open.index + open[0].length;
  const to = text.indexOf(`</rrs:${tag}>`, from);
  if (to < 0) return null;
  const body = text.slice(from, to);
  // Either CDATA sections (what we write) or escaped text (if another tool rewrote the file).
  let json: string;
  if (body.includes("<![CDATA[")) {
    const parts = body.split("<![CDATA[").slice(1);
    const out: string[] = [];
    for (const part of parts) {
      const end = part.lastIndexOf("]]>");
      if (end < 0) return null;
      out.push(part.slice(0, end));
    }
    json = out.join("");
  } else {
    json = body.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  }
  if (!json.trim()) return null;
  return { json, id: /\bid="([^"]*)"/.exec(open[0])?.[1] ?? null };
}

/** The file a design is saved as: a still drawing plus the editable document. */
export function studioSvg(doc: Doc, id?: string): string {
  return embedDoc(exportSvg(doc, { animated: false, background: true }), doc, id);
}

/** If this SVG was saved by the studio, return its editable document (and the id it was saved with). */
export function extractDoc(text: string): { doc: Doc; id: string | null } | null {
  const found = extractJson(text, "document");
  return found && { doc: parseRrs(found.json), id: found.id };
}
