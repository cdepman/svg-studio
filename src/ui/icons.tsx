// Inline icon set (24px grid, stroke icons).
const P = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

function I({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <g {...P}>{children}</g>
    </svg>
  );
}

export const Icon = {
  select: () => (
    <I>
      <path d="M5 3l14 8-6 2-3 6z" fill="currentColor" stroke="none" />
    </I>
  ),
  direct: () => (
    <I>
      <path d="M5 3l14 8-6 2-3 6z" />
    </I>
  ),
  pencil: () => (
    <I>
      <path d="M4 20l4-1 11-11-3-3L5 16z" />
      <path d="M14 6l3 3" />
    </I>
  ),
  pen: () => (
    <I>
      <path d="M12 3l5 9-5 9-5-9z" />
      <circle cx="12" cy="12" r="1.6" />
    </I>
  ),
  shape: () => (
    <I>
      <circle cx="9" cy="9" r="5" />
      <rect x="11" y="11" width="9" height="9" rx="1" />
    </I>
  ),
  undo: () => (
    <I>
      <path d="M9 7H4V2" />
      <path d="M4 7a8 8 0 1 1-1 7" />
    </I>
  ),
  redo: () => (
    <I>
      <path d="M15 7h5V2" />
      <path d="M20 7a8 8 0 1 0 1 7" />
    </I>
  ),
  play: () => (
    <I>
      <path d="M7 4l13 8-13 8z" fill="currentColor" />
    </I>
  ),
  pause: () => (
    <I>
      <path d="M7 4v16M17 4v16" strokeWidth="3" />
    </I>
  ),
  layers: () => (
    <I>
      <path d="M12 3l9 5-9 5-9-5z" />
      <path d="M3 13l9 5 9-5" />
    </I>
  ),
  sliders: () => (
    <I>
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </I>
  ),
  grid: () => (
    <I>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </I>
  ),
  eye: () => (
    <I>
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </I>
  ),
  eyeOff: () => (
    <I>
      <path d="M3 3l18 18" />
      <path d="M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6C3.9 8.4 2 12 2 12s4 7 10 7a9.7 9.7 0 0 0 4.4-1" />
    </I>
  ),
  lock: () => (
    <I>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </I>
  ),
  unlock: () => (
    <I>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 7.5-2" />
    </I>
  ),
  plus: () => (
    <I>
      <path d="M12 5v14M5 12h14" />
    </I>
  ),
  page: () => (
    <I>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
    </I>
  ),
  more: () => (
    <I>
      <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />
    </I>
  ),
  trash: () => (
    <I>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
    </I>
  ),
  move: () => (
    <I>
      <path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" />
    </I>
  ),
  copy: () => (
    <I>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
    </I>
  ),
  group: () => (
    <I>
      <rect x="3" y="3" width="18" height="18" rx="2" strokeDasharray="3 3" />
      <rect x="7" y="7" width="6" height="6" />
      <rect x="11" y="11" width="6" height="6" />
    </I>
  ),
  ungroup: () => (
    <I>
      <rect x="4" y="4" width="7" height="7" />
      <rect x="13" y="13" width="7" height="7" />
    </I>
  ),
  unite: () => (
    <I>
      <path d="M3 5h10v4h8v10H11v-4H3z" fill="currentColor" fillOpacity=".35" />
    </I>
  ),
  subtract: () => (
    <I>
      <path d="M3 3h12v6H9v6H3z" fill="currentColor" fillOpacity=".35" />
      <rect x="9" y="9" width="12" height="12" strokeDasharray="2 2" />
    </I>
  ),
  intersect: () => (
    <I>
      <rect x="3" y="3" width="12" height="12" strokeDasharray="2 2" />
      <rect x="9" y="9" width="12" height="12" strokeDasharray="2 2" />
      <rect x="9" y="9" width="6" height="6" fill="currentColor" fillOpacity=".5" />
    </I>
  ),
  exclude: () => (
    <I>
      <path d="M3 3h12v6H9v6H3zM15 9h6v12H9v-6h6z" fill="currentColor" fillOpacity=".35" />
    </I>
  ),
  divide: () => (
    <I>
      <rect x="3" y="3" width="12" height="12" />
      <rect x="9" y="9" width="12" height="12" />
    </I>
  ),
  compound: () => (
    <I>
      <circle cx="12" cy="12" r="9" fill="currentColor" fillOpacity=".35" />
      <circle cx="12" cy="12" r="4" fill="var(--bg-1)" />
    </I>
  ),
  monad: () => (
    <I>
      <path d="M12 2c3 4 3 6 0 10-3-4-3-6 0-10z" />
      <path d="M12 22c-3-4-3-6 0-10 3 4 3 6 0 10zM2 12c4-3 6-3 10 0-4 3-6 3-10 0zM22 12c-4 3-6 3-10 0 4-3 6-3 10 0z" opacity=".5" />
    </I>
  ),
  radial: () => (
    <I>
      <circle cx="12" cy="12" r="2" />
      <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8" />
    </I>
  ),
  echo: () => (
    <I>
      <circle cx="9" cy="9" r="5" />
      <circle cx="12" cy="12" r="5" opacity=".7" />
      <circle cx="15" cy="15" r="5" opacity=".4" />
    </I>
  ),
  mirror: () => (
    <I>
      <path d="M12 2v20" strokeDasharray="2 2" />
      <path d="M9 6L3 18h6zM15 6l6 12h-6z" />
    </I>
  ),
  scatter: () => (
    <I>
      <circle cx="6" cy="7" r="2" />
      <circle cx="17" cy="5" r="1.5" />
      <circle cx="12" cy="13" r="2.5" />
      <circle cx="5" cy="18" r="1.5" />
      <circle cx="18" cy="17" r="2" />
    </I>
  ),
  up: () => (
    <I>
      <path d="M6 15l6-6 6 6" />
    </I>
  ),
  down: () => (
    <I>
      <path d="M6 9l6 6 6-6" />
    </I>
  ),
  close: () => (
    <I>
      <path d="M6 6l12 12M18 6L6 18" />
    </I>
  ),
  check: () => (
    <I>
      <path d="M5 12l5 5 9-10" />
    </I>
  ),
  import: () => (
    <I>
      <path d="M12 3v12M7 10l5 5 5-5M4 21h16" />
    </I>
  ),
  cloudUp: () => (
    <I>
      <path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5a3.8 3.8 0 0 1-.5 7.5" />
      <path d="M12 20v-8M8.8 14.8 12 11.6l3.2 3.2" />
    </I>
  ),
  export: () => (
    <I>
      <path d="M12 15V3M7 8l5-5 5 5M4 21h16" />
    </I>
  ),
  multi: () => (
    <I>
      <path d="M4 4l8 4.5-3.5 1.2L7 13z" fill="currentColor" />
      <path d="M12 11l8 4.5-3.5 1.2L15 20z" fill="currentColor" />
    </I>
  ),
  fit: () => (
    <I>
      <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
    </I>
  ),
  front: () => (
    <I>
      <rect x="8" y="8" width="12" height="12" fill="currentColor" fillOpacity=".4" />
      <path d="M4 16V4h12" />
    </I>
  ),
  back: () => (
    <I>
      <rect x="4" y="4" width="12" height="12" />
      <path d="M8 20h12V8" fill="currentColor" fillOpacity=".4" />
    </I>
  ),
  smooth: () => (
    <I>
      <path d="M3 18c4-12 14-12 18 0" />
      <circle cx="12" cy="9" r="2" fill="currentColor" />
    </I>
  ),
  corner: () => (
    <I>
      <path d="M3 18L12 6l9 12" />
      <rect x="10" y="4" width="4" height="4" fill="currentColor" />
    </I>
  ),
  grip: () => (
    <I>
      <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth="3" />
    </I>
  ),
  folder: () => (
    <I>
      <path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </I>
  ),
  edit: () => (
    <I>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
    </I>
  ),
};
