# AGENTS.md — FV cutter

FV cutter is a fork of PureCutCNC (remote `upstream`: https://github.com/PureCutCNC/purecutcnc). Keep its LICENSE, NOTICE and file headers.

- Start with `INDEX.md`; read a folder's `INDEX.md` before working in it, and update it when files are added, renamed or removed. `PROJECT.md` holds the product and CNC safety contract, `ARCHITECTURE.md` the technical one.
- Verify with `npm run build:gates` (lint, types, bundle) and `npm test`. Never skip or weaken a test to pass.
- Changes to `src/engine/toolpaths`, `src/engine/gcode`, `src/machine` or the `.camj` format affect machine output or saved projects: cover them with tests.
- Strict TypeScript (no `any`), React and plain CSS. New engine features and fixes need unit tests.
- Every `src/**/*.ts(x)` file starts with the Apache 2.0 header.
- User-visible text goes in `src/i18n/locales/*`, in all five languages.
- Keep fork changes in new files where practical, so upstream merges stay easy.
- `PureCutCNC` remains in file-format ids, G-code headers, the post-processor converter and credits on purpose.
