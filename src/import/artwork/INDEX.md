# INDEX — src/import/artwork/

PDF, Illustrator (.ai) and EPS files as editable outlines (FV cutter).

## Subfolders
- `postscript/` — a PostScript interpreter that runs EPS and old Illustrator files: `objects.ts` (values), `scanner.ts` (text to values, ASCII85/hex), `filters.ts` (compressed data), `pictures.ts` (picture samples as pixels), `interpreter.ts` (stacks, running, step limit), `dataOperators.ts`, `graphics.ts` (paths, painting, state, pictures skipped), `fontOperators.ts` (Type 1, CFF, TrueType and drawn fonts), `illustratorOperators.ts` (the commands Illustrator 8 and older leave to its own header, and its layers). Works in thousandths of a point because programs round to device units

## Files
- `artwork.ts` — what a page holds (`Artwork`: outlines in points, y down, layers, notes on what is left out), `ArtworkRecorder` (both readers paint onto it: drops the white paper and invisible parts, joins fill and stroke twins, takes the shape of a mask color is poured through), `artworkShapes` (to `ImportedShape` at real size)
- `readArtwork.ts` — tells PDF from PostScript by content, not extension
- `pdfArtwork.ts` — PDF and PDF-based .ai through pdf.js's operator list, letters as outlines, optional content as layers
- `epsArtwork.ts` — EPS: preview header, page box, runs the interpreter and starts over once a missing font is loaded
- `clipOutlines.ts` — cuts shapes and lines along a mask; compares fine polygons, then rebuilds each piece from the curve it came from
- `pagePictures.ts` — traces the pictures of a page and puts the outlines in the picture's place, turned and masked like it
- `glyphs.ts` — letter outlines from Type 1, CFF and TrueType programs, encodings
- `artworkFonts.ts` — which of pdf.js's fonts stands in for one the file does not carry
- `artwork.worker.ts` / `artworkClient.ts` — one worker per file, stopped by an abort signal

## Known limits
See-through (soft) masks are ignored, with a note. Fax-packed (CCITT) pictures in EPS are left out, with a note. Composite (Type 0) fonts in EPS are not read.
