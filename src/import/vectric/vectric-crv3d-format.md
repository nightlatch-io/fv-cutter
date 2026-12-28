# Vectric `.crv3d` & `.crv` Binary Format Specification

- **Scope**: Binary specification derived from inspecting self-created `.crv3d` files (Aspire `10.5`–`12.010`) and `.crv` files (VCarve / Cut2D `12.5`–`12.7`).
- **Container**: Microsoft OLE2 Compound File Binary (**MS-CFB**), **NOT** `.3dClip`'s 10-byte `<HHHI` TLV container.
- **Byte Order**: Little-endian (`<`) throughout all streams.
- **Coordinate Units**: Determined by the `MaterialSize` header byte 4 (`0x00` = inches, `0x01` = millimeters), present both in top-level `VectorData/MaterialSize` and embedded inside each `vcCadSheet` (`<I ver=8><B isMetric><B flag><6d bbox>`). Sheet dimensions, `2dDataV2` vectors, 3D scene transforms, and `ModelObjects/ObjectData` pool reliefs (`rlfModelRelief` and `cmMeshModel`) all use the sheet/document's native units (both classes write `u32[1] = 1` in both inch and metric files). The parser and `PoolReliefCache` normalize all parsed coordinates to canonical inches.
- **Double-Sided Flip Direction**: `VectorData/MaterialSize` `u32@0x42` (and `vcCadSheet` `tailBytes` `+12`) encodes `flipDirection`: `1` = Horizontal (left-to-right flip about Y), `0` = Vertical (top-to-bottom flip about X). Bottom-side 2D contours and 3D reliefs are un-mirrored / half-turned into canonical stock space using this axis.
- **Aspire 9.0–10.5 Schema Deltas**: `2dDataV2` uses `u1=4` and `vcCadSheet` `ver=2` (single sheet); `vcCadObject` `ver=8` (Aspire 9.0–9.5) omits `bb4` and `mat3`, while `ver=9` (Aspire 10.0–10.5) omits per-entity `sheet_uuid`. `ModelObjects/ObjectData` uses `sdModelManager` `ver=1` (single-sheet Part B without `sheet_cnt`/`sheet_uuid`), `cmNode` `ver=13` (omits `<I meta_cnt>`), `ver_grp=4|5|6`, and `level_ver=2|3|4`.
- **Aspire 6.5–8.0 Schema Deltas**: Single-sided only (no `SideData/Sides`). `2dDataV2` uses `u1=2` (`6.5`) or `u1=3` (`7.5`/`8.0`), `vcCadObject` `baseVer=5|6|7` (no `sideUuid`, `bb4`/`mat3`, or `sheetUuid`; `baseVer=5` skips `4B`, `6` skips `24B`, `7` skips `28B`), `vdContour` `ver=3|4` with MFC polymorphic span objects (`vdLineSpan`, `vdArcSpan`, `vdBezierSpan`, `vdTabLineSpan`, and base `vdSpan` `subSpanVer=5` with 48B endpoints and no 4B `spanFlags`; `ver=3` omits 2B `aux` before `tabCount`), `txtBlock` (`charVer=3` 73B tail, `lineVer=1` 32B/line + 20B pre-`txtBaseCurve`), and a `116B` bbox/transform block before `<I sheet_cnt=1><vcCadSheet ver=2>`. `ModelObjects/ObjectData` writes the scene graph first (`<I 2>` + `VectricModelManager` `vmmVer=2|3`, `cmNodeVer=11` `29B` post / `12` `45B` post, `ver_grp=3` `1B` trailer; Aspire 8.0 adds `cmLevelNode` `level_ver=1` + cyclic `cmRootNode`), followed by `<I pool_count>` × (`vmmObjectNode` + `cmModelNode` + `<I model_ver=2|3>` + `9B` + LZMA + `3B`/`45B` trailer), `rlfDrawableRelief`, and the stream-end `modelingPlaneZ` footer (`01 00*8 ff ff ff 00 <f64> <CStringW>`). Pre-Aspire 6.5 files (`2dDataV2` `u1 < 2`) are rejected with `unsupported-version`.

---

## 1. MS-CFB Container & Stream Catalog

A `.crv3d` file begins with the standard 8-byte OLE2 signature `D0 CF 11 E0 A1 B1 1A E1`. Read `ObjectData` relief payloads lazily via sector-aligned stream slices and read `Toolpaths/ToolpathData` only when a sheet is imported, up to a size cap, so large files stay within browser memory budgets.

| Stream Path | Role |
| :--- | :--- |
| `VersionData/Version` | Product name (`Aspire`, `VCarve Pro`, `VCarve Desktop`, `Cut2D Pro`, `Cut2D Desktop`), version (`12.010`, `12.511`, `12.70261107 Beta`), build date, license info |
| `PreviewData/Preview2D_GIF` | Embedded 2D sheet thumbnail (`GIF89a`) |
| `PreviewData/Preview3D_PNG` | Embedded 3D viewport thumbnail (`PNG`; omitted in 2D-only / `.crv` files) |
| `AssemblyData/Meshes` | Optional V13 assembly metadata stream (ignored on import) |
| `SideData/Sides` | `sdSideManager` -> `sdSidePair` -> `sdMaterialSide` (`"Top"`, `"Bottom"` UUIDs) |
| `VectorData/MaterialSize` | Active material dimensions and origin metadata |
| `VectorData/DocumentData` | Document-level settings |
| `VectorData/2dDataV2` | `vcCadLayer` layers, 2D vectors (`vdContour`), and `vcCadSheet` definitions |
| `ModelObjects/ObjectData` | Part A (shared relief pool) + Part B (per-sheet × per-side scene graphs) |
| `ModelSettings/Settings` | Modeling resolution / settings header |
| `Toolpaths/ToolpathData` | Toolpath settings, tools, targets and precomputed moves (section 6) |
| `Toolpaths/ToolpathDataEx` | Extended toolpath metadata |
| `Toolpaths/Simulation` | Toolpath simulation state |

---

## 2. Stateful Microsoft MFC `CArchive` Serialization

Both `ModelObjects/ObjectData` and `VectorData/2dDataV2` are serialized via Microsoft MFC `CArchive` with a **1-based unified `m_pLoadArray`** (slot `0` reserved for `NULL`) that indexes **both** `CRuntimeClass` definitions and `CObject*` instance back-pointers in stream order.

| Tag (`<H`) | Meaning | Action on `m_pLoadArray` |
| :--- | :--- | :--- |
| `0x0000` | `NULL` pointer | None |
| `0xFFFF` | `NewClassTag`: `<H schema><H len><ASCII>` | Append `("class", name)` then `("obj", name)`; return `("new", name, obj_slot)` |
| `0x8000 \| idx` | `wClassTag` (`idx < 0x7FFF`) | Lookup class at `load_array[idx]`; append `("obj", name)`; return `("new", name, obj_slot)` |
| `0x7FFF` | `wBigObjectTag`: followed by `<I dw>` | If `dw & 0x80000000`: new instance of class `dw & 0x7FFFFFFF`; else `("ref", name, dw)` |
| `1..0x7FFE` | `OB_REF` back-pointer | Return `("ref", name, w)` |

### Primitive Helpers Interleaved in `CArchive`
- **`CStringW`**: `FF FE FF` prefix + `u8 len` (if `0xFF`, `u16 len`; if `0xFFFF`, `u32 len`) + `len * 2` UTF-16LE bytes.
- **`Vectric__Version`**: `<I 16>` `"Vectric__Version"` + `<I version>`.
- **`utUuid`**: `<I 6>` `"utUuid"` + `Vectric__Version(1)` + `<I 36>` ASCII UUID string (or inline 16B UUID in newer variants).

### Critical Cyclic `m_pParent` <-> `m_children` Rule
Inside `ObjectData` Part B, `VectricModelManager`'s first child (`cmLevelNode`) serializes `m_pParent`, which triggers **inline** serialization of `cmRootNode` and all sibling `cmLevelNode`s before returning to `VectricModelManager`'s remaining children (which are emitted as `OB_REF` back-pointers). **Always register `objects[obj_slot] = node` immediately upon reading `m_guid`, before recursing into `m_pParent`.**

---

## 3. `ModelObjects/ObjectData` Binary Layout

### 3.1 Part A: `sdModelManager` Shared Asset Pool
1. **Preamble**: `<I` (`3`), `16B` GUID, `<IB`, `"sdModelManager"`, `Vectric__Version(2)`, `<I pool_count>`.
2. **Per Pool Entry (`0..pool_count-1`)**:
   - `vmmObjectNode` (`<II` ver/flags) -> `cmModelNode` (`ver=14`, `meta_cnt`).
   - Optional metadata (`meta_cnt` entries), e.g. `"ModelImport"` or `"CreateShape"`.
   - `<IBIIB>` + `<I len><ASCII rcls>` (`"rlfModelRelief"` for sculpted Aspire reliefs, or `"cmMeshModel"` for embedded 3D clipart meshes in `.crv` and `.crv3d` — **both** embed an EOS-less LZMA1 `float32` relief heightfield).
   - **LZMA Relief Block**: `<III>` (`u0=0`, `uncomp_len`, `props_len=5`) + `5B props` + `<I comp_len>` + `comp_len` EOS-less `FORMAT_ALONE` LZMA bytes.
   - Post-LZMA trailer: `45B` (`cmMeshModel`) or `78B` (`rlfModelRelief`).
   - 2D-only `.crv` files (e.g. Cut2D) have `pool_count = 0` in `ModelObjects/ObjectData`.

### 3.2 Decompressed 64-Byte Relief Header & Sentinel
Every decompressed pool relief begins with a 64-byte header followed by `nx * ny` little-endian `float32` heights (row-major `Y` outer, `X` inner):

| Offset | Type | Field | Description |
| :--- | :--- | :--- | :--- |
| `0x00` | `<4I` | `ver, flags, nx, ny` | Grid version (`2` for `.3dClip` and `cmMeshModel`; `2` or `5` for `rlfModelRelief`), flags/units word (`1` in both inch and metric `.crv3d`/`.crv` pools; uses sheet `MaterialSize` units), width `nx`, height `ny` |
| `0x10` | `<4f` | `x_min, y_min, x_max, y_max` | Local bounding box (`x_min=0, y_min=0`) |
| `0x20` | `<2f` | `dx, dy` | Native pool pixel pitch (`(x_max - x_min) / nx`, `(y_max - y_min) / ny`) |
| `0x28` | `<2f` | `ox, oy` | Pool local origin offset (`pool_x = ox + x_min + ix * dx`) |
| `0x30` | `<f` | `r2` | Optional internal Z reference |
| `0x34` | `<2f` | `z_min, z_max` | Raw height bounds in pool space (`cmMeshModel` commonly writes `z_max = 9999999.0f`; recomputed from valid non-sentinel samples) |
| `0x3C` | `<I` | `tail_flag` | Flags (`0` or `1`) |
| `0x40` | `<f4[ny,nx]` | `z_grid` | **`0x4B18967F` (`9999999.0f`) = outside-footprint transparent sentinel**; `0.0f` = valid material height |

### 3.3 Part B: Per-Sheet Scene Graph & `cmNode` (`ver=14`) Layout
After the pool: `<I sheet_cnt>`, then per sheet `<IB>`, `utUuid` (`sheet_uuid`), `<I side_cnt>`, and per side a `VectricModelManager` tree followed by a side footer containing `<d side_d_val>` (Material Setup modeling-plane Z position).

| `cmNode` Field | Size / Type | Notes |
| :--- | :--- | :--- |
| `ver` | `<I` (`14`) | Node schema version |
| `guid` | `16B` | Little-endian GUID |
| `f5` | `5B` | `<B flag><I combine_mode>` (`0`=Add, `1`=Subtract, `2`=Merge High, `3`=Merge Low, `4`=Multiply) |
| `m1`, `m2` | `9d`, `9d` | Row-major `3x3` `float64` affine (`m1`: pool -> sheet; `m2`: inverse) |
| `m_pParent` | `ob_tag` | Cyclic parent pointer (pre-register `objects[slot]` first!) |
| `bb1`, `bb2` | `4d`, `4d` | Pre-transform pool bbox and post-transform sheet bbox |
| `f_scale1`, `f_base_z` | `<f`, `<f` | Shape height multiplier `f_scale1` + unscaled base Z height `f_base_z` |
| `params` | `utParameterList*` | Variable-length parameter list (`0x0000` if NULL) |
| `tail94` | `94B` | `+8:<f f_zscale>`, `+12:<B tilt_on>`, `+13:<5d tilt_deg, tx0, ty0, tx1, ty1>`, `+53:<B fade_on>`, `+54:<d fade_amt>`, `+62:<4d>` |
| `name` | `CStringW` | Component / Level / Group display name |
| `post45` | `45B` | `+0:<B vis>`, `+1:<I node_kind>`, `+5:16B guid`, `+21:<2f p45_ff>` (placed `[z_min, z_max]`), `+29:<2d>` |
| `b_meta, meta_cnt` | `<BI` | Metadata count |

Class-specific suffixes:
- **Container nodes** (`VectricModelManager`, `cmRootNode`, `cmLevelNode`, `cmGroupNode`): `<II ver_grp=6, child_cnt>` + `child_cnt` child tags, plus:
  - `cmLevelNode`: `<HIBI>` (`effect_cnt`) + effects (`LevelEffectDefault` `ver=1`, `LevelEffectMirror` `ver=1` `<II ma, mb>`, or `LevelEffectCrop` `ver=1` `<II>` + `vdContourGroup` + 17B trailer + `veEntityGroup`).
  - `cmGroupNode`: `<H>` (`2B`).
  - `cmRootNode`: `<HI>` (`6B`).
- **`cmInstanceNode`**: `<I 5>`, `16B ref_guid` (pool `cmModelNode` GUID), `<fB f_inst, b_inst>`.

---

## 4. Exact Compositing & Coordinate Math

1. **Sheet -> Pool Pixel Mapping**:
   Given sheet sample `(xs, ys)` and effective instance transform `M = M_parent * m1`, invert `M` to map `(xs, ys)` into pool coordinates `(px, py)`, then sample at `fx = (px - (ox + x_min)) / dx`, `fy = (py - (oy + y_min)) / dy`. Composited sheet reliefs are clipped to the active sheet material bounds `[x0, x1] × [y0, y1]`.
2. **Sentinel-Safe Bilinear Interpolation**:
   Exclude any of the 4 neighbor samples with `z >= 1e6` (`0x4B18967F`) from the weight sum `wsum`; if `wsum < 0.5`, return transparent.
3. **Z Scaling, Base Height & Tilt**:
   `z_placed = z_raw * f_zscale * f_scale1 + f_base_z * f_zscale + delta_z_tilt`.
4. **Combine Modes (`f5[1:5]`)**:
   - `0`: `Add` (`A + B`)
   - `1`: `Subtract` (`A - B`)
   - `2`: `Merge High` (`max(A, B)`)
   - `3`: `Merge Low` (`min(A, B)`)
   - `4`: `Multiply` (`A * B`; multiplying against transparent remains transparent)
5. **`LevelEffectMirror(ma, mb)` & `LevelEffectCrop`**:
   `LevelEffectMirror` reflects sheet query coordinates across sheet center (`ma=1`: X mirror; `ma=2`: Y mirror) and combines the mirrored level pass using `combineModeFromCode(mb)` (e.g., `mb=2` = `Merge High`). `LevelEffectCrop` is parsed in the `CArchive` stream to preserve alignment, not applied to composited relief pixels, and flagged in the conversion report (`level-crop-omitted`).
6. **Mixed-resolution sheet compositing**:
   When a multi-component sheet combines large reliefs with high-DPI `cmMeshModel` clipart whose union grid exceeds 16M cells, compositing resamples onto a sheet-budgeted grid within 16M cells and reports `reliefs-resampled` in the conversion report.

---

## 5. `SideData/Sides` & `VectorData/2dDataV2`

- **`SideData/Sides`**: `sdSideManager` -> `sdSidePair` -> 2 × `sdMaterialSide` mapping `"top"` and `"bottom"` UUIDs.
- **`VectorData/2dDataV2`**:
  - `<III>` (`2, 5, layer_cnt`) -> `layer_cnt` × `vcCadLayer` (`guid`, `CStringW name`, `9B`, `u8 visible`, `ent_cnt` × `vcCadObject`, `3B`).
  - `vcCadObject` (`ver=10`): `ent_guid`, `layer_guid`, `24B`, `utParameterList*`, `side_uuid`, `bb4`, `mat3` (`3x3` `f64`), `sheet_uuid`, `sub_ver`, followed by class-specific payload:
    - `vcCadPolyline` (`sub_ver=2`) / `vcCadContour` (`sub_ver=2`, or V13 `sub_ver=5`): `vdContour` (`ver=7`, `<id>` + `u8 closed` + `9B` + `span_cnt` spans: `0`=line, `1`=bulge arc, `2`=cubic bezier, `baseSpanVer=2` or V13 `baseSpanVer=3` with +8B header field, plus `16B` GUID + `<iH>` — or V13 `<u16 1>` + `16B` aux GUID — + `tab_cnt` `vcToolpathTab`s). Span coordinates are already stored in sheet space.
    - `vcCadObjectGroup` (`sub_ver=1`): `child_cnt` nested `vcCadObject`s.
    - `txtBlock` (`sub_ver=6`): `txtLine` -> `txtWord` -> `txtChar` (`vdContourGroup` glyph outlines + advance/origin/kerning metrics) + `txtBaseCurve` (`vdContour` baseline or curve guide), placed with `utParameterList` (`_txtblk*`) and `vcCadObject.mat3`.
      - Each `txtLine` ends with its step down from the line above (`f64`), a font string and 32 bytes of letter heights (40 since `baseVer` 8). 20 bytes follow the last line, before `txtBaseCurve`. A `txtChar` is drawn about its middle, `originX` from the pen.
    - `vcCadModelPreview` (`sub_ver=6`) / `vcCadToolpathPreview` (`sub_ver=4`): preview proxy bitmaps/contours (excluded from 2D CAD design vectors).
  - Footer: `16B active_layer_guid`, `<II u2=2|3, sheet_cnt>`, `sheet_cnt` × `vcCadSheet` (`ver=3|4`, `sheet_uuid`, `CStringW name`, `<I mat_ver=8><B is_metric><B flag>`, `bbox6 = [x0, y0, -thickness, x1, y1, 0.0]`, `16B`, `side_cnt` × `mcMaterialSideData`, `mcRotaryMaterialData`), and active sheet UUID.

## 6. `Toolpaths/ToolpathData`

An MFC `CArchive` stream. Move blocks differ per toolpath class, so the reader locates records by their strings instead of walking every object. Findings come from Aspire and VCarve files (versions 8 to 12) with V-carve, profile, pocket, drilling and 3D toolpaths, checked against their saved moves or G-code; points marked *unverified* had no sample.

Each toolpath writes its name (`CStringW`), its tool, its target vectors, its settings, then the calculated sub-passes.

- **Setting** (`utParameter`): name (`CStringW`), `u32` type, value. Types: `0`=`f64`, `1`=`i32`, `2`=`u8` bool, `3`=`CStringW`, `4`=16-byte GUID. Consecutive settings are 6 bytes apart (`<u16 class tag><u32 2>`), or 10 with a big class tag.
- **Tool**, after the toolpath name and a class tag: `<u32 2><u32 type><f32 radius><f32 cone height><u32 ver 7|8><u8 in_mm><f64 diameter, stepdown, stepover, feed, plunge><u32 rate unit><u32 rpm><u32 number><u32 length><ASCII name>`. Type `1`=`mcEndMillTool`, `3`=`mcVBitTool`; the class is named only at its first use. V-bit angle is `2·atan(radius / cone height)`. Type `5`=`mcRadiusedEngravingTool`, a tapered ball nose: the archive holds its shank radius and cone height but no tip size, so that is read from the name. Rate unit `4` is inches per minute; the rest are read as mm/s, mm/min, m/min, in/s, in/min, ft/min for `0`–`5` (*unverified* except `4`).
- **Targets** (`veEntityGroup`): `<u32 2><u8 0><u32 count>` and `count` 16-byte GUIDs of `vcCadObject`s, which may be groups.
- **Moves**: `<u32 0x20><u32 type><3f from><3f to>`, centred on the sheet with Z 0 at the surface, in the sheet's units. Type `3` is a line, `4` an arc, `7` a plunge, `8` a lift. They come before the toolpath's settings. A toolpath on the bottom face is mirrored, with Z from the bottom surface. Not imported.

Setting prefixes: `_vcpd` V-carve, `_ppd` profile, `_pkpd` pocket (also saved inside a V-carve, for its flat areas), `_mctdd` pass depths, `_mcrd` ramps, `_mcld` leads, `tabs` holding tabs. A page's `InMM` flag gives the unit of its lengths. `ToolpathType` names the kind, such as `VCarveToolpath`, `Profile Outside` or `Profile On`. `_ppdCutDirection` is `0` for climb and `1` for conventional. `_mcrdRampingConstraint` `0` is a ramp of fixed length.

How the settings turn into motion:

- **Nested outlines** alternate. A `Profile Outside` runs on the inner side of an outline that lies inside another selected one, and a pocket leaves it standing. For `Profile Inside` the mirrored rule is *unverified*.
- **Pocket**: before version 11 the page is `_pkpd`, later `_mtpkpd` (shared) plus `_mtpkptpd` (per tool: `CutDirection`, `DoRamping`, `RampDistance`). `_mctddNumPasses` may be numbered by tool (`_mctddNumPasses_Tool_1`). `ToolpathIndex` above 0 is a further tool of the same pocket, which cuts what the tools before it left; with several tools the first one's type is `AreaClearToolpath`.
- **Allowance** (`_ppdAllowance`, `_pkpdAllowance`, `_mtpkpdAllowance`) below zero cuts past the line. Islands of a pocket get narrower by as much.
- **Leads** (`_mcld`), checked against saved moves: `DoRamping` is the box that turns leads on. `DoLeadOut` may stay ticked under it, and then nothing is cut. `LeadType` `0` is a line of `LeadLength` at `LinearAngle` to the cut, on every pass and from the side the cutter runs on. `1` is an arc of `CircularRadius` (*unverified*, no sample uses one). `OvercutDistance` runs on past the start point.
- **V-carve clearance** (`AreaClearToolpath`, named `<name> [Clear n]`): `mcBaseToolpathName` links it to its `VCarveToolpath`. At the flat depth the tool stays `depth * tan(V angle / 2)` inside the outline; higher levels may go wider.
- **Drilling** (`_dpd`): `StartDepth`, `CutDepth`, `PeckDrill` (by the tool's stepdown), `UseDwell`, `DwellTime`.
- **3D roughing** (`RoughMachine`): `_pkpdDoZLevelRoughing`, `_pkpdZLevelStrategy` (`0` = offset, others *unverified*), `_pkpdRoughingAllowance`. The tool centre goes `_pkpdAllowance` past the boundary vector.
- **3D finishing** (`FinishMachine`): `_pkpdDoRaster`, `_pkpdRasterAngle`; without the raster it works in rings from the boundary. The stepover is the tool's.
- `ProjectToolpath` drops the cut onto the 3D model. It has no effect on a sheet without one.
- A V-carve can save **further passes** as records with a tool and moves, whose only setting is `EditingDialog` = `?`. They belong to the toolpath before them.
- **Fluting** (`Fluting`, dialog `uiFlutingForm`), page `_mcfpd`: `StartDepth`, `CutDepth`, `FluteType` (`0` = over the whole length, `1` = at the start, `2` = at both ends; `2` is *unverified*), `RampType` (`0` = linear, `1` = smooth), `UseRampRatio` with `RampRatio` (a share of the longest possible ramp), otherwise `RampLength`. The smooth ramp is the parabola `1 - (1 - t)^2`. The page has no unit flag; `_vcgfInMM` gives the unit. A closed or open vector starts at the start depth and gets deeper along its direction.
- **V-carve inlay** (Aspire 12): a pocket and a plug, each a `VCarveToolpath` with its `AreaClearToolpath`. `VInlayType` is `1` for the pocket and `2` for the plug, whose name ends in ` - Plug`. `VInlayPocketDepth`, `VInlayGlueGap` (plug to pocket floor) and `VInlaySurfaceClearance` (between the boards) are in the unit of `_vcpdInMM`. The plug has its own mirrored vectors, often on another sheet, and its last target is the border to clear up to. In the saved moves the plug has the drawn outline at `pocket depth - glue gap` below its face and is cut `surface clearance` deeper.
- **Straight inlay**: no sample. `_ppdInlayStepDepth` and `_ppdInlayStepWidth` appear in every profile page; their meaning is *unverified*. Such a cut comes in as an ordinary profile or pocket, and the report says that settings were left out.
- **Arc moves** have type `4` and carry the centre as `<2f>` 52 bytes after the start of the move.
- **Chamfer** (`uiChamferDialog`), page `_chpd`: `StartDepth`, `ChamferDepth`, `Angle` (from vertical), `VectorsAtTop`, `Inside`, `CutDirection`, `Overcut`, in the unit of `_vcgfInMM`. `Inside` is the side the slope falls towards, and the left side of an open vector counts as inside. So the slope lies inside the vector when `Inside` equals `VectorsAtTop`. The saved passes follow as a `Profile Outside` of the same name without targets. They go down in the tool's stepdowns; each level is cleared from the slope's deep edge up to the slope with passes at most 1.4 times the level's width on the slope apart.
- **Texture** (`EditingDialog` = `TextureForm`), page `_tpd`: every groove is cut in one pass, whatever the tool's stepdown. The groove's depth curve and the ramped pattern shape match `texture.ts` point for point. The random seed is not saved, so the grooves of an import differ from the saved ones. The sign of the angle is *unverified* (all samples use 0).
- **Moulding** (`uiExtrudedToolpathForm`), page `_spd`: a `RoughingToolpath` and a `FinishingToolpath` of the same name. The targets are the rails, then the cross-section last; the clearing cut's list is the reliable one. The boundary offset (automatic: 1.01 times the tool radius) goes past both edges of the moulding, on closed rails too, and the surface continues level there. The clearing allowance is vertical and is ignored on flat parts. Clearing levels are whole multiples of the stepdown and what is left goes to the finish. Files with `_spdVersion` 3 also clear the inside of a closed rail; that is not copied.
- **Quick engrave** (`uiQuickEngraveDialog`): an outline is a `Profile On` with `_ppdDoEngraving`, a fill is a `Pocket` with `_pkpdDoEngraving`. Fill settings: `DoRaster`, `Do2ndRaster` (crossed lines), `RasterAngle`, `EngravingStepover`, `ProfilePassType` (`2` = no outline; `0` first and `1` last are *unverified*), `UseNoseCone`, `NumNoseConePasses`. The tool class is `mcDiamondDragTool`; its line width is read from the name.
- **Prism**: no sample. A dialog with "prism" in its name is reported as left out and never read as a V-carve.
