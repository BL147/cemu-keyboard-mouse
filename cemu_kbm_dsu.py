#!/usr/bin/env python3
"""Keyboard & Mouse -> DSU (Cemuhook UDP) Virtual Controller for Cemu.

Translates mouse movement into the Right Analog Stick (camera) and
keyboard/mouse buttons into standard controller inputs over Cemu's native
DSUController UDP protocol (127.0.0.1:26760) with no kernel drivers required.
"""

from __future__ import annotations

import json
import math
import random
import socket
import struct
import sys
import threading
import time
import zlib
from pathlib import Path
from typing import Dict, Optional, Set, Tuple

try:
    from pynput import keyboard, mouse
except ImportError:
    print(
        "Missing dependency: pynput\n"
        "Install it with:\n"
        "    pip3 install pynput\n",
        file=sys.stderr,
    )
    sys.exit(1)

DSU_MAGIC_SERVER = b"DSUS"
DSU_MAGIC_CLIENT = b"DSUC"
DSU_VERSION = 1001
MSG_VERSION = 0x100000
MSG_PORT_INFO = 0x100001
MSG_PAD_DATA = 0x100002

MAC_ADDR = bytes([0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0x01])


def load_config(path: Path) -> dict:
    """Load configuration from JSON, falling back to sensible BotW defaults."""
    if path.exists():
        with path.open("r", encoding="utf-8") as f:
            return json.load(f)
    raise FileNotFoundError(f"Config file not found: {path}")


def normalize_key(key: keyboard.Key | keyboard.KeyCode | str) -> str:
    """Convert a pynput key object into a lowercase config token."""
    if isinstance(key, str):
        return key.lower()
    if isinstance(key, keyboard.KeyCode):
        if key.char:
            return key.char.lower()
        if key.vk in (56, 60, 16, 160, 161):
            return "shift"
        return f"vk_{key.vk}"
    if isinstance(key, keyboard.Key):
        name = key.name.lower()
        if name in ("shift_l", "shift_r"):
            return "shift"
        if name in ("ctrl_l", "ctrl_r"):
            return "ctrl"
        if name in ("alt_l", "alt_r"):
            return "alt"
        if name in ("cmd_l", "cmd_r"):
            return "cmd"
        return name
    return str(key).lower()


def normalize_mouse_button(btn: mouse.Button) -> str:
    """Convert a pynput mouse button into a config token."""
    mapping = {
        mouse.Button.left: "mouse_left",
        mouse.Button.right: "mouse_right",
        mouse.Button.middle: "mouse_middle",
    }
    return mapping.get(btn, f"mouse_{btn.name}")


def build_dsu_packet(server_id: int, msg_type: int, body: bytes) -> bytes:
    """Pack a DSU server packet with length and IEEE CRC32 checksum."""
    payload = struct.pack("<I", msg_type) + body
    header_zero_crc = struct.pack(
        "<4sHHII", DSU_MAGIC_SERVER, DSU_VERSION, len(payload), 0, server_id
    )
    raw = header_zero_crc + payload
    crc = zlib.crc32(raw) & 0xFFFFFFFF
    return raw[:8] + struct.pack("<I", crc) + raw[12:]


class ControllerState:
    """Thread-safe virtual gamepad state fed by keyboard and mouse listeners."""

    def __init__(self, config: dict, debug: bool = False) -> None:
        self.cfg = config
        self.debug = debug
        self.lock = threading.Lock()
        self.pressed_tokens: Set[str] = set()

        mouse_cfg = config["mouse"]
        self.mouse_locked: bool = bool(mouse_cfg.get("start_locked", False))
        self.toggle_key: str = mouse_cfg.get("toggle_lock_key", "f1").lower()
        self.sensitivity: float = float(mouse_cfg.get("sensitivity", 1.8))
        self.invert_y: bool = bool(mouse_cfg.get("invert_y", False))
        self.deadzone_boost: float = float(mouse_cfg.get("deadzone_boost", 0.18))
        self.smoothing: float = float(mouse_cfg.get("smoothing", 0.35))
        self.decay: float = float(mouse_cfg.get("decay", 0.55))
        self.center_x: int = int(mouse_cfg.get("lock_center_x", 640))
        self.center_y: int = int(mouse_cfg.get("lock_center_y", 400))

        self._dx_accum: float = 0.0
        self._dy_accum: float = 0.0
        self._rx_smooth: float = 0.0
        self._ry_smooth: float = 0.0
        self._last_mouse_pos: Optional[Tuple[int, int]] = None
        self._ignore_next_warp: bool = False
        self._mouse_ctrl = mouse.Controller()

    def on_key_press(self, key: keyboard.Key | keyboard.KeyCode) -> None:
        token = normalize_key(key)
        if self.debug:
            print(f"\n[DEBUG] Key: {token} (raw={key!r})")
        with self.lock:
            if token == self.toggle_key and token not in self.pressed_tokens:
                self.mouse_locked = not self.mouse_locked
                self._dx_accum = 0.0
                self._dy_accum = 0.0
                self._rx_smooth = 0.0
                self._ry_smooth = 0.0
                self._last_mouse_pos = None
                state_str = "LOCKED (camera active)" if self.mouse_locked else "UNLOCKED (cursor free)"
                print(f"\r[Mouse] {state_str:<35}", end="", flush=True)
                if self.mouse_locked:
                    self._warp_to_center()
            self.pressed_tokens.add(token)

    def on_key_release(self, key: keyboard.Key | keyboard.KeyCode) -> None:
        token = normalize_key(key)
        with self.lock:
            self.pressed_tokens.discard(token)

    def on_mouse_click(self, _x: int, _y: int, button: mouse.Button, pressed: bool) -> None:
        token = normalize_mouse_button(button)
        if self.debug and pressed:
            print(f"\n[DEBUG] Mouse button: {token} (raw={button})")
        with self.lock:
            if pressed:
                self.pressed_tokens.add(token)
            else:
                self.pressed_tokens.discard(token)

    def on_mouse_move(self, x: int, y: int) -> None:
        with self.lock:
            if not self.mouse_locked:
                self._last_mouse_pos = (x, y)
                return

            if self._ignore_next_warp:
                # Ignore the synthetic move event generated by warping to center.
                if abs(x - self.center_x) <= 4 and abs(y - self.center_y) <= 4:
                    self._ignore_next_warp = False
                    self._last_mouse_pos = (x, y)
                    return

            if self._last_mouse_pos is not None:
                dx = x - self._last_mouse_pos[0]
                dy = y - self._last_mouse_pos[1]
                self._dx_accum += dx
                self._dy_accum += dy

            self._last_mouse_pos = (x, y)

            # Re-center cursor if it drifts too far so it never hits screen edges.
            if abs(x - self.center_x) > 40 or abs(y - self.center_y) > 40:
                self._warp_to_center()

    def _warp_to_center(self) -> None:
        self._ignore_next_warp = True
        self._last_mouse_pos = (self.center_x, self.center_y)
        try:
            self._mouse_ctrl.position = (self.center_x, self.center_y)
        except Exception:
            self._ignore_next_warp = False

    def step_and_snapshot(self) -> dict:
        """Advance mouse-to-stick smoothing/decay and return current gamepad state."""
        with self.lock:
            tokens = set(self.pressed_tokens)
            dx = self._dx_accum
            dy = self._dy_accum
            self._dx_accum = 0.0
            self._dy_accum = 0.0

            if self.mouse_locked:
                scale = self.sensitivity / 25.0
                target_x = max(-1.0, min(1.0, dx * scale))
                y_sign = 1.0 if self.invert_y else -1.0
                target_y = max(-1.0, min(1.0, dy * scale * y_sign))

                # Blend toward target when moving, decay toward 0 when stationary.
                if abs(dx) > 0.01 or abs(dy) > 0.01:
                    alpha = 1.0 - self.smoothing
                    self._rx_smooth = self._rx_smooth * self.smoothing + target_x * alpha
                    self._ry_smooth = self._ry_smooth * self.smoothing + target_y * alpha
                else:
                    self._rx_smooth *= self.decay
                    self._ry_smooth *= self.decay
                    if abs(self._rx_smooth) < 0.005:
                        self._rx_smooth = 0.0
                    if abs(self._ry_smooth) < 0.005:
                        self._ry_smooth = 0.0
            else:
                self._rx_smooth = 0.0
                self._ry_smooth = 0.0

            rx_norm = self._apply_deadzone_boost(self._rx_smooth)
            ry_norm = self._apply_deadzone_boost(self._ry_smooth)

        # Left stick from WASD
        ls_cfg = self.cfg["left_stick"]
        lx_f = (1.0 if ls_cfg["right"].lower() in tokens else 0.0) - (
            1.0 if ls_cfg["left"].lower() in tokens else 0.0
        )
        ly_f = (1.0 if ls_cfg["up"].lower() in tokens else 0.0) - (
            1.0 if ls_cfg["down"].lower() in tokens else 0.0
        )
        # Normalize diagonal so stick magnitude stays <= 1.0
        mag = math.hypot(lx_f, ly_f)
        if mag > 1.0:
            lx_f /= mag
            ly_f /= mag

        btn_cfg = self.cfg["buttons"]
        pressed = {name: (key.lower() in tokens) for name, key in btn_cfg.items()}

        return {
            "lx": self._norm_to_u8(lx_f),
            "ly": self._norm_to_u8(ly_f),
            "rx": self._norm_to_u8(rx_norm),
            "ry": self._norm_to_u8(ry_norm),
            "buttons": pressed,
        }

    def _apply_deadzone_boost(self, val: float) -> float:
        if abs(val) < 0.01:
            return 0.0
        sign = 1.0 if val > 0 else -1.0
        boosted = self.deadzone_boost + (1.0 - self.deadzone_boost) * abs(val)
        return max(-1.0, min(1.0, sign * boosted))

    @staticmethod
    def _norm_to_u8(val: float) -> int:
        return max(0, min(255, int(round(128.0 + val * 127.0))))


class DsuServer:
    """UDP server implementing Cemuhook DSU protocol v1001."""

    def __init__(self, host: str, port: int, tick_hz: int, state: ControllerState) -> None:
        self.host = host
        self.port = port
        self.tick_interval = 1.0 / max(30, tick_hz)
        self.state = state
        self.server_id = random.randint(1, 0xFFFFFFFF)
        self.packet_counter = 0
        self.clients: Dict[Tuple[str, int], float] = {}
        self.clients_lock = threading.Lock()
        self.running = True
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.bind((self.host, self.port))
        self.sock.settimeout(0.5)

    def start(self) -> None:
        recv_thread = threading.Thread(target=self._recv_loop, daemon=True)
        recv_thread.start()
        self._send_loop()

    def stop(self) -> None:
        self.running = False
        try:
            self.sock.close()
        except OSError:
            pass

    def _recv_loop(self) -> None:
        while self.running:
            try:
                data, addr = self.sock.recvfrom(1024)
            except socket.timeout:
                continue
            except OSError:
                break

            if len(data) < 20 or data[:4] != DSU_MAGIC_CLIENT:
                continue

            msg_type = struct.unpack_from("<I", data, 16)[0]
            if msg_type == MSG_VERSION:
                body = struct.pack("<H", DSU_VERSION)
                self.sock.sendto(build_dsu_packet(self.server_id, MSG_VERSION, body), addr)
            elif msg_type == MSG_PORT_INFO:
                self._handle_port_info(data[20:], addr)
            elif msg_type == MSG_PAD_DATA:
                with self.clients_lock:
                    if addr not in self.clients:
                        print(f"\n[DSU] Cemu connected from {addr[0]}:{addr[1]}")
                    self.clients[addr] = time.monotonic()

    def _handle_port_info(self, payload: bytes, addr: Tuple[str, int]) -> None:
        if len(payload) < 4:
            return
        count = struct.unpack_from("<I", payload, 0)[0]
        slots = payload[4 : 4 + count]
        for slot in slots:
            if slot == 0:
                body = struct.pack("<BBBB6sBB", 0, 2, 2, 1, MAC_ADDR, 0x05, 0)
            else:
                body = struct.pack("<BBBB6sBB", slot, 0, 0, 0, b"\x00" * 6, 0, 0)
            self.sock.sendto(build_dsu_packet(self.server_id, MSG_PORT_INFO, body), addr)

    def _send_loop(self) -> None:
        start_us = time.monotonic_ns() // 1000
        while self.running:
            t0 = time.monotonic()
            snap = self.state.step_and_snapshot()
            now_us = (time.monotonic_ns() // 1000) - start_us

            with self.clients_lock:
                # Expire clients that stopped polling for > 5 seconds
                active = [a for a, ts in self.clients.items() if t0 - ts < 5.0]
                for a in list(self.clients.keys()):
                    if a not in active:
                        del self.clients[a]

            if active:
                pkt = self._build_pad_data_packet(snap, now_us)
                for addr in active:
                    try:
                        self.sock.sendto(pkt, addr)
                    except OSError:
                        pass

            elapsed = time.monotonic() - t0
            sleep_for = self.tick_interval - elapsed
            if sleep_for > 0:
                time.sleep(sleep_for)

    def _build_pad_data_packet(self, snap: dict, timestamp_us: int) -> bytes:
        b = snap["buttons"]
        self.packet_counter = (self.packet_counter + 1) & 0xFFFFFFFF

        btn1 = (
            (128 if b.get("dpad_left") else 0)
            | (64 if b.get("dpad_down") else 0)
            | (32 if b.get("dpad_right") else 0)
            | (16 if b.get("dpad_up") else 0)
            | (8 if b.get("plus") else 0)
            | (4 if b.get("r3") else 0)
            | (2 if b.get("l3") else 0)
            | (1 if b.get("minus") else 0)
        )
        btn2 = (
            (128 if b.get("y") else 0)
            | (64 if b.get("b") else 0)
            | (32 if b.get("a") else 0)
            | (16 if b.get("x") else 0)
            | (8 if b.get("r") else 0)
            | (4 if b.get("l") else 0)
            | (2 if b.get("zr") else 0)
            | (1 if b.get("zl") else 0)
        )

        def u8(flag: bool) -> int:
            return 255 if flag else 0

        body = struct.pack(
            "<BBBB6sBBIBBBBBBBB12B12xQ3f3f",
            0,  # slot
            2,  # state: connected
            2,  # model: full gyro
            1,  # connection: USB
            MAC_ADDR,
            0x05,  # battery: full
            1,  # connected flag
            self.packet_counter,
            btn1,
            btn2,
            0,  # home
            0,  # touch click
            snap["lx"],
            snap["ly"],
            snap["rx"],
            snap["ry"],
            u8(b.get("dpad_left", False)),
            u8(b.get("dpad_down", False)),
            u8(b.get("dpad_right", False)),
            u8(b.get("dpad_up", False)),
            u8(b.get("y", False)),
            u8(b.get("b", False)),
            u8(b.get("a", False)),
            u8(b.get("x", False)),
            u8(b.get("r", False)),
            u8(b.get("l", False)),
            u8(b.get("zr", False)),
            u8(b.get("zl", False)),
            timestamp_us,
            0.0, 0.0, 1.0,  # neutral accelerometer (1g Z)
            0.0, 0.0, 0.0,  # gyro pitch, yaw, roll
        )
        return build_dsu_packet(self.server_id, MSG_PAD_DATA, body)


def main() -> None:
    debug = "--debug" in sys.argv
    cfg_path = Path(__file__).with_name("config.json")
    cfg = load_config(cfg_path)
    state = ControllerState(cfg, debug=debug)

    kb_listener = keyboard.Listener(
        on_press=state.on_key_press,
        on_release=state.on_key_release,
    )
    ms_listener = mouse.Listener(
        on_move=state.on_mouse_move,
        on_click=state.on_mouse_click,
    )
    kb_listener.start()
    ms_listener.start()

    host = cfg.get("host", "127.0.0.1")
    port = int(cfg.get("port", 26760))
    tick_hz = int(cfg.get("tick_rate_hz", 120))
    toggle_key = cfg["mouse"].get("toggle_lock_key", "f1").upper()

    print("=== Cemu Keyboard & Mouse -> DSU Controller ===")
    print(f"Listening on UDP {host}:{port} @ {tick_hz} Hz")
    print(f"Press [{toggle_key}] to toggle Mouse Lock (camera control).")
    print("In Cemu: Options -> Input settings -> API: DSUController -> Add (+) -> Controller 1")
    print("Press Ctrl+C in this terminal to quit.\n")

    server = DsuServer(host, port, tick_hz, state)
    try:
        server.start()
    except KeyboardInterrupt:
        print("\nShutting down...")
    finally:
        server.stop()
        kb_listener.stop()
        ms_listener.stop()


if __name__ == "__main__":
    main()
