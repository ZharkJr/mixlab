# Mixlab

A DJ trainer for the desktop. It reads your rekordbox collection, plays your own tracks, and works with your controller (built around the Pioneer XDJ-RX3 over USB).

## What it does
- **Train mode**: beatmatching rounds. Deck A plays; you match Deck B by ear and by hand, then lock in for a score. There are three levels: Guided, Club and Ears only.
- **Mix mode**: two decks, a 2-channel mixer (3-band EQ with kills, channel faders, crossfader) and Master Tempo (key lock). Record a mix and get a review of every transition: beat lock, bass clashes, key compatibility and phrasing.
- **Progress**: XP and levels, a daily streak, practice time, score trends and your recorded mixes.

## Run from source
```
npm install
npm start
```

## Build
```
npm run dist:win
```
The Windows app ends up in `dist/Mixlab-win32-x64/Mixlab.exe`. Mac builds use `--platform=darwin --arch=arm64` (or `x64`) with `@electron/packager`, signed ad hoc with `entitlements.mac.plist`.

## First run
1. In rekordbox: File > Export Collection in xml format.
2. In Mixlab: Setup > Choose rekordbox XML.
3. Close rekordbox, keep the RX3 connected by USB, then in Setup pick it under Controller and press **Learn all**.
4. Pick the RX3 under Audio output to hear Mixlab through it.

## Code layout
- `main.js`, `preload.js`: Electron shell, file access and mix storage
- `app/app.js`: the main screen
- `app/engine.js`, `app/deck-worklet.js`: audio engine and time-stretching deck player
- `app/core.js`: beatgrids, keys, analysis and rekordbox XML parsing
- `app/midi.js`: controller learning
- `app/review.js`, `app/progress.js`: mix review and progress
