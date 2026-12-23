import { importSvgText, thinStops } from "./importSvg";

const svg = (body: string, attrs = 'viewBox="0 0 100 100"') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attrs}>${body}</svg>`;

describe("importSvgText", () => {
  it("imports shapes with fills and transforms", () => {
    const r = importSvgText(svg('<g transform="translate(10 0)"><rect x="0" y="0" width="10" height="10" fill="#ff0000"/><circle cx="50" cy="50" r="5" style="fill:#00ff00"/></g>'));
    expect(r.nodes.length).toBe(1);
    const g = r.nodes[0];
    expect(g.type).toBe("group");
    if (g.type !== "group") return;
    expect(g.transform[4]).toBe(10);
    expect(g.children.map((c) => (c.type === "path" && c.style.fill.kind === "solid" ? c.style.fill.color : null))).toEqual(["#ff0000", "#00ff00"]);
  });

  it("applies Illustrator class stylesheets", () => {
    const r = importSvgText(svg('<defs><style>.cls-1{fill:#123456;}</style></defs><path class="cls-1" d="M0 0L10 0L10 10Z"/>'));
    const p = r.nodes[0];
    expect(p.type === "path" && p.style.fill.kind === "solid" && p.style.fill.color).toBe("#123456");
  });

  it("keeps the shape when cairo wraps a gradient shape in a second, bounding-box clip", () => {
    const body = `<defs><radialGradient id="g" gradientUnits="userSpaceOnUse" cx="50" cy="50" r="50"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></radialGradient>
      <clipPath id="box"><path d="M 10 10 L 90 10 L 90 90 L 10 90 Z M 10 10 "/></clipPath>
      <clipPath id="shape"><path d="M10.4 10.2L89.7 10.3L50 89.6Z"/></clipPath></defs>
      <g clip-path="url(#box)"><g clip-path="url(#shape)"><path fill="url(#g)" d="M 0 0 L 100 0 L 100 100 L 0 100 Z M 0 0 "/></g></g>`;
    const r = importSvgText(svg(body));
    expect(r.nodes.length).toBe(1);
    const p = r.nodes[0];
    expect(p.type).toBe("path");
    if (p.type !== "path") return;
    expect(p.style.fill.kind).toBe("radial");
    expect(p.paths[0].segs.length).toBe(3); // the triangle, not its bounding box
    expect(p.clip).toBeUndefined();
  });

  it("folds cairo's clipped gradient rects back into gradient-filled shapes", () => {
    const body = `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="0"><stop offset="0" stop-color="#000"/><stop offset="0.5" stop-color="#808080"/><stop offset="1" stop-color="#fff"/></linearGradient>
      <clipPath id="c"><path d="M10 10L90 10L50 90Z"/></clipPath></defs>
      <g clip-path="url(#c)"><rect x="0" y="0" width="100" height="100" fill="url(#g)"/></g>`;
    const r = importSvgText(svg(body));
    expect(r.nodes.length).toBe(1);
    const p = r.nodes[0];
    expect(p.type).toBe("path");
    if (p.type !== "path") return;
    expect(p.style.fill.kind).toBe("linear");
    expect(p.paths[0].segs.length).toBe(3);
    // The midpoint stop is a straight blend, so it is thinned away.
    if (p.style.fill.kind === "linear") expect(p.style.fill.stops.length).toBe(2);
  });

  it("drops a page-sized clip that cuts nothing and reads the background", () => {
    const body = `<defs><clipPath id="page"><path d="M0 0H100V100H0Z"/></clipPath></defs><rect width="100" height="100" fill="#224466"/><path clip-path="url(#page)" d="M20 20L30 20L30 30Z" fill="#fff"/>`;
    const r = importSvgText(svg(body));
    expect(r.background).toBe("#224466");
    expect(r.nodes.length).toBe(1);
    expect(r.nodes[0].clip).toBeUndefined();
  });

  it("keeps images as raw markup and strips scripts", () => {
    const r = importSvgText(svg('<script>alert(1)</script><image x="0" y="0" width="10" height="10" href="data:image/png;base64,AAAA"/>'));
    expect(r.nodes.length).toBe(1);
    expect(r.nodes[0].type).toBe("raw");
    expect(JSON.stringify(r)).not.toContain("alert");
  });
});

describe("thinStops", () => {
  it("keeps real color changes", () => {
    const stops = [
      { offset: 0, color: "#000000", opacity: 1 },
      { offset: 0.5, color: "#ff0000", opacity: 1 },
      { offset: 1, color: "#000000", opacity: 1 },
    ];
    expect(thinStops(stops).length).toBe(3);
  });

  it("keeps a lone shape that fills the file instead of taking it for the background", () => {
    const r = importSvgText('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M0 0C80 0 100 20 100 100C20 100 0 80 0 0Z" fill="#123456"/></svg>');
    expect(r.nodes).toHaveLength(1);
    expect(r.background).toBeNull();
  });
});
