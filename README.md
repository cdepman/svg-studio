# Radial Repeat Studio

A drawing app for radial-repeat art, built for iPad and Apple Pencil. It runs in Safari from a URL and can be added to the Home Screen, where it works offline. Your documents are stored on the device.

## What it does

- **Draw** with the Pencil: filled shapes from a loop, pressure brush strokes, open lines, a pen tool for Bézier paths, and ellipses, rectangles, stars and polygons.
- **Repeat** anything with a stack of modifiers: Radial (copies around a center), Echo (offset, scaled, color-ramped stacks), Mirror and Scatter. Stack them: Echo then Radial makes a ring of echo stacks. Drag the crosshair on the canvas to move a ring's center.
- **Monads**: turn a selection into a reusable component. Drag it from the Monads panel onto the canvas (or tap it) as often as you like; editing the monad updates every copy. The panel also holds your library and a set of starter motifs.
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

## The selection bar

Select something and a small bar appears beside it. Everything on it works with the Pencil alone.

- **Move**: tap it, then drag anywhere to move the selection, even if it is tiny or buried. Tap again to turn it off.
- **Copy**: tap it, then drag anywhere to pull out one copy.
- **Order**: opens a slider from back to front. It steps through the layers the selection overlaps, and the canvas updates as you slide.
- **Delete**.

You can also drag straight off the Move or Copy button.

## Finding your way around

- The app opens on your work in progress, or on the start screen when there is none: a blank canvas, a file, a ready-made ring, or any saved design. **Home** brings it back.
- Tools are on the left. On the right, filing tabs open **Monads**, **Layers**, **Style** (color, repeats, motion) and **Document**. Tap the open tab to close it.

## Dragging things in

- **From the Monads panel**: with a finger or the Pencil, pull a picture sideways, or hold it a moment and drag any way. Swiping up and down scrolls. With a mouse, just drag.
- **From Finder or Files**: drop an `.svg` or `.ai` on the canvas and it lands there as a monad. Drop it on the Monads panel to add it without placing. A `.rrs` project opens.

## Bringing in Illustrator files

The app opens `.ai` files directly (Import > Open as new document, Place artwork, or Artwork to monads). It reads Illustrator's own data inside the file, so layers and groups arrive as they were, and radial, mirror and grid repeats stay live. Placed photos, text and a few Illustrator-only effects are left out.

To convert a whole folder on a Mac:

```sh
brew install poppler librsvg imagemagick
npm run convert:archive -- ~/path/to/ai-files ~/path/to/svg-output
```

Each file is read natively and checked against the picture Illustrator saved alongside it. When they match, the result is a studio SVG that reopens as an editable design. When they don't, the exact but flat picture is kept instead. Every artboard becomes its own SVG, and `_conversion.json` lists what happened to each file.

## Development

```sh
npm install
npm run dev      # local server
npm test         # unit tests
npm run build    # production build into dist/
```

Pushing to `main` deploys on Netlify (build `npm run build`, publish `dist`).

Stack: React, TypeScript, Vite, zustand, paper.js (geometry only), perfect-freehand.
