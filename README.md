# ScriptSketch

A sparse, artist-focused vector storyboard thumbnail app for **Windows**, **macOS**, and **iOS** — paired with a **Blender 4.3 VSE Addon**.

## Key Features
- **Vector Drawing Engine** with Wacom pen pressure sensitivity (toggleable ON/OFF), Lasso Fill (fills always render behind lines), Whole-Vector Eraser, Lasso Select, Copy/Paste (selected vectors or whole panels), and smooth Zoom/Pan.
- **Hollywood Aspect Ratios** (HD 16:9, 1.85 Flat, 2.39 Cinemascope, 2.35 Scope, 2.00 Univisium, 4:3 Academy, 1.43 IMAX) with a **90% black Passepartout** and permanent overscan scratch area around the frame that you can draw into.
- **Project Palette**: 6 shades of grey + 6 colors saved with your `.scriptsketch` project (double-click or right-click any swatch to customize).
- **Screenplay Import (`.fountain` & `.fdx`)**:
  - Every slugline gets its own panel.
  - Every action line gets its own panel.
  - Dialogue: Character name + first line gets its own panel, each additional line gets its own panel.
  - Color-coded dialogue per character.
  - Automatically ignores asterisk change marks (`*`), line numbers, and email addresses.
- **Revised Script Diff + Scrap Bin**: Re-import a revised script to keep existing drawings attached to matching lines, insert new lines in place, and safely move orphaned drawings to the **Scrap Bin**.
- **Onion Skin**: Previous (pink default) and Next (green default) with customizable colors and opacity.
- **Record Timing Mode**: Tap through drawings in real time to record timing, plus live playback preview.
- **Sparse UI (`Tab`)**, **Full Screen (`F11`)**, **Multi-Frame Grid View (`G`)**, and a **Hideable, Moveable Scratch Pad**.
- **Save / Save As / Version Up (`_v001` -> `_v002`)**.
- **Miyazaki-Style PDF Export**: Script text on the left column, drawings on the right with black letterbox bars at top and bottom.
- **Blender 4.3 Export & VSE Addon**: Exports timed PNG panels + `scriptsketch_export.json` for one-click import into Blender 4.3's Video Sequence Editor with bottom-centered Courier text strips.

## Running & Building

### Windows (Electron Desktop App)
```bash
npm install
npm run electron:start
```
To build a standalone Windows portable `.exe`:
```bash
npm run dist:win
```

### macOS (Electron Desktop App)
```bash
npm install
npm run dist:mac
```

### iOS (Capacitor)
```bash
npm install
npm run build
npm install @capacitor/core @capacitor/cli @capacitor/ios
npx cap add ios
npx cap sync ios
npx cap open ios
```

## Installing the Blender 4.3 Addon
1. Open **Blender 4.3**.
2. Go to **Edit -> Preferences -> Add-ons -> Install from Disk...**
3. Select `blender_addon/scriptsketch_vse_importer.py`.
4. Enable **Import-Export: ScriptSketch Storyboard VSE Importer**.
5. In the **Video Sequencer**, press `N` to open the sidebar -> **ScriptSketch** tab -> click **Import ScriptSketch (.json)** (or use **File -> Import -> ScriptSketch Storyboard (.json)**).
