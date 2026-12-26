# Releases and in-app updates

Every push to `main` that changes more than documentation becomes a release. Nothing is published by hand.

1. `.github/workflows/installers.yml` builds the Linux `.AppImage` and `.deb` and the Windows setup file.
2. It signs them and publishes a GitHub release with those files and `latest.json`.
3. Installed copies read `latest.json` from the newest release, a few seconds after launch and from the "Check for Updates…" menu item. They ask before downloading or installing anything.

## Version numbers

The version is `major.minor` from `package.json` plus the workflow's run number, such as `0.2.31`. The number always goes up but can skip. Raise `minor` in `package.json` when a checkpoint is finished. Never lower `major.minor` or rename the workflow file (that restarts the run number): installed copies only move to a higher version.

## Signing key

Installed copies refuse any package that was not signed with the project's key. The public half is `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`. The private half is the repository secret `TAURI_SIGNING_PRIVATE_KEY` and must never be committed.

- **Secret missing:** the release is published without `latest.json`, so installed copies are not offered it.
- **Key lost:** make a new pair with `npx tauri signer generate`, replace both halves, and install the next version by hand once. Older copies cannot update to it.

## How each package updates

- **Windows:** the app closes, the setup file runs with a progress bar, and the app opens again.
- **AppImage:** the file is replaced where it is, so it must be somewhere the user can write.
- **.deb:** the system asks for the administrator password, then installs the package.

The flow is in `src/platform/appUpdate.ts`. It never installs over unsaved work without asking.
