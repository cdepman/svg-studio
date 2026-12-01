# Radial Repeat Studio

A drawing app for radial-repeat art, built for iPad and Apple Pencil. It runs in Safari from a URL and can be added to the Home Screen, where it works offline. Your documents are stored on the device.

## What it does

- **Draw** with the Pencil: filled shapes from a loop, pressure brush strokes, open lines, a pen tool for Bézier paths, and ellipses, rectangles, stars and polygons.
- **Repeat** anything with a stack of modifiers: Radial (copies around a center), Echo (offset, scaled, color-ramped stacks), Mirror and Scatter. Stack them: Echo then Radial makes a ring of echo stacks. Drag the crosshair on the canvas to move a ring's center.
- **Monads**: turn a selection into a reusable component. Place it as often as you like; editing the monad updates every copy. A starter library of motifs is under Layers > Monads.
- **Shape operations**: unite, minus front, intersect, exclude, divide, compound paths.
- **Motion**: spin the whole ring, spin each copy, radiate outward, pulse, ripple around the ring. Export as an animated SVG that plays in any browser.
- **Import and export**: open or place SVGs, export still or animated SVG, PNG, and `.rrs` project files. Documents from the first version of the app can be brought over from the gallery.

## Gestures

| Gesture | Does |
| --- | --- |
| Pencil | Uses the current tool |
| One finger | Pans (or moves a shape with Select) |
| Pinch | Zooms |
| Two-finger tap | Undo |
| Three-finger tap | Redo |

Turn on **Finger draws** in the Pencil tool's bar to draw without a Pencil.

## Bringing in Illustrator files

Modern `.ai` files contain a PDF, which converts cleanly to SVG. On a Mac:

```sh
brew install poppler
npm run convert:archive -- ~/path/to/ai-files ~/path/to/svg-output
```

Then open the SVGs from the app (Import > Open as new document), or use Import > SVG to monads to turn a motif sheet into a library.

## Development

```sh
npm install
npm run dev      # local server
npm test         # unit tests
npm run build    # production build into dist/
```

Pushing to `main` deploys to GitHub Pages through `.github/workflows/deploy.yml`.

Stack: React, TypeScript, Vite, zustand, paper.js (geometry only), perfect-freehand.
