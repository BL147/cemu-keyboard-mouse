# Cemu Keyboard & Mouse → DSU Virtual Controller

A lightweight, driver-free **Keyboard & Mouse → DSU (Cemuhook UDP)** virtual controller bridge for **Cemu**, paired with a **Tauri Web UI** desktop app for visual keybinding, live mouse tuning, and one-click Cemu profile setup.

Works on **macOS**, **Windows**, and **Linux** without needing `vJoy`, `ViGEmBus`, or kernel drivers.

---

## Features

- **Interactive Wii U Pro Controller UI**: Click any button, trigger, stick, or D-Pad direction on the controller model (or binding cards) to rebind with any key or mouse click.
- **Duplicate Key Detection**: Automatically highlights conflicting bindings.
- **Live Mouse Curve & Presets**: Tune `sensitivity`, `deadzone_boost`, `smoothing`, `decay`, and polling rate (`60–240 Hz`) with a real-time response curve preview and one-click presets (*Precision Bow*, *Balanced*, *Fast / Snappy*).
- **One-Click Cemu Auto-Setup**: Writes `BotW_KBM.xml` and `controller0.xml` directly to Cemu's `controllerProfiles` folder.
- **Apple Mouse Ready**: Optimized default BotW bindings with Left Click = Attack (`Y`), Right Click = Shield/Lock-on (`ZL`), `Space` = Jump (`X`), `Shift` = Sprint (`B`), and `1–4` = D-Pad quick-switch.

---

## 1. Prerequisites

1. **Python 3.8+** with `pynput`:
   ```bash
   pip3 install -r requirements.txt
   ```
2. **macOS Permissions**: Grant **Accessibility** and **Input Monitoring** to your Terminal (and/or the built app) in **System Settings → Privacy & Security** so global key/mouse capture and `F1` mouse-lock cursor centering work.

---

## 2. Run with the Tauri Desktop App (Recommended)

Requires Node.js and Rust (`~/.cargo/env`):

```bash
source "$HOME/.cargo/env"
cd cemu-kbm-dsu
npm install
npm run tauri dev
```

To build a standalone `.app` / installer:
```bash
npm run tauri build
```

---

## 3. Run Headless (CLI Only)

```bash
python3 cemu_kbm_dsu.py
```

- Press **`F1`** to toggle **Mouse Lock** ON/OFF (locks the cursor for 360° camera control; press `F1` again to free the cursor for menus).
- Pass `--debug` to print raw key/mouse tokens in the terminal.
- Edit `config.json` directly (or use the Tauri UI) to customize bindings and mouse settings.

---

## 4. Connect to Cemu

1. Click **Auto-Configure Cemu** in the **Cemu Setup & Logs** tab (or manually in Cemu: **Options → Input settings → API: `DSUController` → `+` → `127.0.0.1:26760` → Controller 1**).
2. Click **Start Bridge** in the app (or run `python3 cemu_kbm_dsu.py`).
3. Launch BotW, press **`F1`** to lock the mouse for camera control, and press **`F1`** again when using menus.
