// The pure text side of the studio's file formats: no DOM and no drawing code, so
// command-line scripts can write studio files too.
import type { Doc } from "../model/types";

export const RRS_KIND = "radial-repeat-studio";
export const STUDIO_NS = "https://github.com/cdepman/svg-studio/ns/1";

export function serializeDoc(doc: Doc): string {
  return JSON.stringify({ kind: RRS_KIND, schemaVersion: 2, doc });
}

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

/** Add the editable document to an exported SVG string. */
export function embedDoc(svg: string, doc: Doc, id?: string): string {
  return embedJson(svg, "document", serializeDoc(doc), id);
}
