# INDEX — src/components/drawing/

Drawing tools opened from the toolbar's **Drawing tools** menu and the tablet rail. `SketchCanvas` renders `DrawingToolHost`; everything on the drawing is an SVG laid over the canvas, so the canvas's own gestures are untouched.

- `drawingToolStore.ts` — which tool is open and the features it was opened on. View state only.
- `drawingMenu.ts` — the menu entries, and whether the selection can be reshaped.
- `DrawingToolHost.tsx` — picks the panel, closes it when its shapes or project go away, and Esc for distort and smooth.
- `LayersPanel.tsx`, `GuidelinesPanel.tsx`, `DistortPanel.tsx`, `SmoothPanel.tsx`, `CheckPanel.tsx` — one panel each. `GuidelineLayer` draws the guidelines at all times; they can be dragged only while their panel is open.
- `toolSubject.ts` — the outlines a tool works on. `canvasFrame.ts`, `DrawingOverlay.tsx`, `useOverlayDrag.ts` — the overlay and dragging in drawing coordinates.
- `DrawingFields.tsx`, `panelTypes.ts` — shared fields and props.

The geometry is in `src/sketch/` (`distort.ts`, `smoothOutline.ts`, `outlineCheck.ts`). The project edits are in `src/store/helpers/` (`drawingLayers.ts`, `outlineEdits.ts`) and go through the store's `applyDrawingEdit`, one undo step each. Browser test: `e2e/drawingTools.smoke.spec.ts`.
