# FV cutter

An open source CNC design and toolpath program for Linux and Windows. The goal is an open alternative to Vectric Aspire: draw or import a design, turn pictures into vectors, model 3D reliefs, create toolpaths, and check them in simulation before cutting.

FV cutter is **based on [PureCutCNC](https://github.com/PureCutCNC/purecutcnc)** by Franja (Frank) Povazanj, used under the Apache License 2.0. Most of what works today is that project's work. FV cutter is not affiliated with PureCutCNC or Vectric.

## Get it

Installers for Linux and Windows are built automatically and appear under [Releases](https://github.com/nightlatch-io/fv-cutter/releases). Installed copies offer new versions themselves, so you only download it once.

## Run it from source

Needs Node.js 20 or newer.

```bash
npm install
npm run dev
```

Then open http://localhost:5173. For the desktop app, install [Tauri's prerequisites](https://tauri.app/start/prerequisites/) and run `npm run tauri:dev`.

## Safety

Simulation helps catch mistakes but does not prove a job is safe. FV cutter has not been tested on a real machine yet. Do an air cut first.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
