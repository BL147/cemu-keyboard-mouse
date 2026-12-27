# Cemu KBM → DSU

A driver-free **Keyboard & Mouse → Virtual Controller** bridge for **Cemu** (built for *The Legend of Zelda: Breath of the Wild*), featuring a **Tauri v2 Desktop App** with an interactive Wii U Pro Controller map, live mouse response curve tuning, and one-click Cemu profile setup.

Works on **macOS**, **Windows**, and **Linux** using Cemu's native **DSUController (Cemuhook UDP)** protocol (`127.0.0.1:26760`) — no `vJoy`, `ViGEmBus`, or kernel drivers required.

---

## Highlights

- **Interactive Wii U Pro Controller UI**: Click any trigger, bumper, stick, D-Pad, or face button directly on the SVG controller (or binding cards) to rebind with any keyboard key or mouse click.
- **Bidirectional Hover Sync & Conflict Detection**: Hovering a control on the controller highlights its binding card (and vice versa), and duplicate keybindings are flagged automatically.
- **Live Mouse Curve & Presets**: Tune `sensitivity`, `deadzone_boost`, `smoothing`, `decay`, and polling rate (`60–240 Hz`) with a real-time `<canvas>` response curve preview and one-click presets (*Precision Bow*, *Balanced*, *Fast / Snappy*).
- **One-Click Cemu Auto-Setup**: Writes `BotW_KBM.xml` and `controller0.xml` directly to Cemu's `controllerProfiles` directory.
- **Apple Mouse Ready**: Out-of-the-box BotW bindings designed for mice without a scroll wheel or side buttons.
- **Live Bridge Logs & Status**: Real-time indicators for Bridge state, Cemu UDP connection, and Mouse Lock (`F1`) state.

---

## Default BotW Controls (Apple Mouse Optimized)

| BotW Action | Default Key / Mouse | Virtual Controller Input |
| :--- | :--- | :--- |
| **Move** | `W` `A` `S` `D` | Left Stick |
| **Camera / Aim** | Mouse move (`F1` to lock/unlock) | Right Stick |
| **Melee Attack** | **Left Click** (`mouse_left`) | `Y` |
| **Shield / Z-Target** | **Right Click** (`mouse_right`) | `ZL` |
| **Jump / Paraglider** | `Space` | `X` |
| **Sprint / Dodge / Cancel** | `Shift` | `B` |
| **Interact / Confirm** | `E` | `A` |
| **Fire Bow** | `R` | `ZR` |
| **Use Rune** | `Q` | `L` |
| **Throw Weapon** | `G` | `R` |
| **Crouch** | `C` | `L3` |
| **Scope / Zoom** | `V` | `R3` |
| **Switch Runes** | `1` | D-Pad Up |
| **Whistle (Call Horse)** | `2` | D-Pad Down |
| **Switch Shield** | `3` | D-Pad Left |
| **Switch Weapon / Bow** | `4` | D-Pad Right |
| **Inventory / Pause** | `Enter` | `+` (Plus) |
| **Map** | `Tab` | `-` (Minus) |

---

## Architecture

```text
cemu-kbm-dsu/
├── cemu_kbm_dsu.py          # Python DSU (Cemuhook UDP v1001) server & global input listener
├── config.json              # Shared keybindings, polling rate, and mouse tuning config
├── requirements.txt         # Python dependency (pynput)
└── cemu-kbm-dsu/            # Tauri v2 Desktop App (HTML/CSS/JS frontend + Rust backend)
    ├── src/
    │   ├── index.html       # 3-tab UI: Controller Map, Mouse & Sensitivity, Cemu Setup & Logs
    │   ├── styles.css       # Dark hardware theme & interactive SVG styles
    │   └── main.js          # Rebinding, conflict detection, live curve canvas, Tauri IPC
    └── src-tauri/
        └── src/lib.rs       # Process manager, config I/O, Cemu XML profile writer
```

---

## Getting Started

### Prerequisites

- **Python 3.8+** (`python3 -m pip install -r requirements.txt`)
- **Node.js** & **Rust** (only required if running/building the Tauri desktop app from source)

### macOS Permissions (Required)

Because `pynput` captures global keyboard/mouse events and centers the cursor when Mouse Lock (`F1`) is active, macOS requires permissions for your Terminal (or built `.app`):

1. Open **System Settings → Privacy & Security → Accessibility** and enable your Terminal app (and `python3` if needed).
2. Open **System Settings → Privacy & Security → Input Monitoring** and enable the same app.
3. Quit (`Cmd + Q`) and reopen your Terminal.
4. *(Apple Magic Mouse)* Enable **System Settings → Mouse → Secondary Click** so Right Click works.

---

## Running the App

### Option A: Tauri Desktop App (Recommended)

```bash
source "$HOME/.cargo/env"
cd cemu-kbm-dsu
npm install
npm run tauri dev
```

### Option B: CLI / Headless Only

```bash
python3 cemu_kbm_dsu.py
```

- Press **`F1`** to toggle **Mouse Lock** ON/OFF (locks cursor for camera control; press `F1` again to free cursor for menus).
- Run `python3 cemu_kbm_dsu.py --debug` to print raw captured key/mouse tokens.

---

## Connecting to Cemu

1. Close Cemu if open, then click **Auto-Configure Cemu** inside the **Cemu Setup & Logs** tab (this writes `BotW_KBM.xml` and `controller0.xml` into Cemu's `controllerProfiles/` folder).
   - *Manual alternative:* In Cemu, go to **Options → Input settings → API: `DSUController` → `+` → `127.0.0.1:26760` → Controller 1**.
2. Click **Start Bridge** in the top bar.
3. Launch BotW, press **`F1`** to lock your mouse for camera control, and press **`F1`** again whenever you open menus.

> **Tip for BotW Camera Speed:** In-game, set **System → Options → Camera Sensitivity** to **Very Fast**, or enable Cemu's **Camera Sensitivity** Graphic Pack mod.

---

## Building a Standalone Installer

```bash
source "$HOME/.cargo/env"
cd cemu-kbm-dsu
npm run tauri build
```

Built bundles are output to `cemu-kbm-dsu/src-tauri/target/release/bundle/`.

---

## Configuration (`config.json`)

All settings can be edited via the UI or directly in `config.json`:

- `mouse.sensitivity`: Multiplier for mouse delta → Right Stick deflection (default `2.4`)
- `mouse.deadzone_boost`: Minimum stick output when moving the mouse slowly to overcome BotW's deadzone (default `0.20`)
- `mouse.smoothing`: Exponential smoothing factor (`0.0` = raw/snappy, higher = smoother)
- `mouse.decay`: Rate the virtual stick returns to center when the mouse stops moving
- `tick_rate_hz`: DSU UDP packet rate (`120` Hz default)

---

## License

MIT
