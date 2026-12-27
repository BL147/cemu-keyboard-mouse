# Cemu Keyboard & Mouse → DSU Virtual Controller

A lightweight, driver-free Python bridge that translates **mouse movement** into the **Right Analog Stick** and **keyboard/mouse buttons** into a full virtual controller for **Cemu** using the built-in **DSUController (Cemuhook UDP)** protocol.

Works on **macOS**, **Windows**, and **Linux** without needing `vJoy`, `ViGEmBus`, or kernel drivers.

---

## 1. Install

```bash
pip3 install -r requirements.txt
```

> **macOS note:** Because this program reads global keyboard and mouse events to forward them to Cemu, macOS will ask you to grant **Input Monitoring** (and **Accessibility** for mouse-lock cursor centering) to your Terminal / Python app in **System Settings → Privacy & Security**.

---

## 2. Run

```bash
python3 cemu_kbm_dsu.py
```

- Press **`F1`** to toggle **Mouse Lock** ON/OFF (locks the cursor for 360° camera control; press `F1` again to free the cursor for menus).
- Edit `config.json` to customize key bindings, mouse sensitivity, `invert_y`, or the toggle key.

---

## 3. Configure Cemu

1. Keep `cemu_kbm_dsu.py` running in the background.
2. Open **Cemu** → **Options** → **Input settings**.
3. Set **Emulated controller** to **Wii U GamePad** or **Wii U Pro Controller**.
4. Next to the Controller dropdown, click **`+` (Add)**:
   - **API:** `DSUController`
   - **IP / Port:** `127.0.0.1` / `26760` (Cemu's default)
   - Select **Controller 1**.
5. Map your buttons and sticks in Cemu (or press the corresponding keys/move the mouse while binding), then **Save** the profile.
# cemu-keyboard-mouse
