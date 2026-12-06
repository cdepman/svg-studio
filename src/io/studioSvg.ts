// The studio's save format: a plain SVG that any app can open, with the full
// editable document (monads, modifiers, motion) tucked into its <metadata>.
// Other apps ignore the metadata; this app reads it back and reopens the
// design exactly as it was, instead of importing flattened shapes.
import type { Doc } from "../model/types";
import { exportSvg } from "./exportSvg";
import { parseRrs, serializeDoc } from "./rrsFile";

export const STUDIO_NS = "https://github.com/cdepman/svg-studio/ns/1";

/** Wrap text in CDATA, splitting any "]]>" so the section can't end early. */
function cdata(text: string): string {
  return `<![CDATA[${text.replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
}

/** Tuck JSON into an SVG's <metadata> as <rrs:{tag}>. */
export function embedJson(svg: string, tag: string, json: string, id?: string): string {
  const idAttr = id ? ` id="${id.replace(/[^\w-]/g, "")}"` : "";
  const meta = `<metadata><rrs:${tag} xmlns:rrs="${STUDIO_NS}"${idAttr}>${cdata(json)}</rrs:${tag}></metadata>`;
  const open = /<svg\b[^>]*>/.exec(svg);
  if (!open) throw new Error("Not an SVG.");
  const at = open.index + open[0].length;
  return svg.slice(0, at) + meta + svg.slice(at);
}

/** Read back JSON stored with embedJson. */
export function extractJson(text: string, tag: string): { json: string; id: string | null } | null {
  if (!text.includes(STUDIO_NS)) return null;
  const xml = new DOMParser().parseFromString(text, "image/svg+xml");
  const el = xml.getElementsByTagNameNS(STUDIO_NS, tag)[0];
  if (!el?.textContent) return null;
  return { json: el.textContent, id: el.getAttribute("id") };
}

/** Add the editable document to an exported SVG string. */
export function embedDoc(svg: string, doc: Doc, id?: string): string {
  return embedJson(svg, "document", serializeDoc(doc), id);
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
