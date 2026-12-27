const { invoke } = window.__TAURI__.core;

const MOVEMENT_FIELDS = [
  { group: "mouse", key: "toggle_lock_key", label: "Mouse Lock Toggle", desc: "Lock / free cursor" },
  { group: "left_stick", key: "up", label: "Left Stick Up", desc: "Move Forward" },
  { group: "left_stick", key: "down", label: "Left Stick Down", desc: "Move Backward" },
  { group: "left_stick", key: "left", label: "Left Stick Left", desc: "Move Left" },
  { group: "left_stick", key: "right", label: "Left Stick Right", desc: "Move Right" },
];

const BUTTON_FIELDS = [
  { key: "y", label: "Y Button", desc: "Melee Attack" },
  { key: "zl", label: "ZL Trigger", desc: "Shield / Lock-on" },
  { key: "x", label: "X Button", desc: "Jump / Paraglider" },
  { key: "b", label: "B Button", desc: "Sprint / Dodge / Cancel" },
  { key: "a", label: "A Button", desc: "Interact / Confirm" },
  { key: "zr", label: "ZR Trigger", desc: "Fire Bow" },
  { key: "l", label: "L Bumper", desc: "Use Rune" },
  { key: "r", label: "R Bumper", desc: "Throw Weapon" },
  { key: "l3", label: "L3 (Left Stick Click)", desc: "Crouch" },
  { key: "r3", label: "R3 (Right Stick Click)", desc: "Scope / Zoom" },
  { key: "dpad_up", label: "D-Pad Up", desc: "Switch Runes" },
  { key: "dpad_down", label: "D-Pad Down", desc: "Whistle (Horse)" },
  { key: "dpad_left", label: "D-Pad Left", desc: "Switch Shield" },
  { key: "dpad_right", label: "D-Pad Right", desc: "Switch Weapon" },
  { key: "plus", label: "+ (Plus)", desc: "Inventory / Pause" },
  { key: "minus", label: "- (Minus)", desc: "Map" },
];

const MOUSE_PRESETS = {
  precision: { sensitivity: 1.5, deadzone_boost: 0.16, smoothing: 0.45, decay: 0.55 },
  balanced: { sensitivity: 2.4, deadzone_boost: 0.20, smoothing: 0.30, decay: 0.50 },
  snappy: { sensitivity: 3.6, deadzone_boost: 0.24, smoothing: 0.15, decay: 0.35 },
};

const APPLE_MOUSE_DEFAULTS = {
  host: "127.0.0.1",
  port: 26760,
  tick_rate_hz: 120,
  mouse: {
    toggle_lock_key: "f1",
    start_locked: false,
    sensitivity: 2.4,
    invert_y: false,
    deadzone_boost: 0.2,
    smoothing: 0.3,
    decay: 0.5,
    lock_center_x: 640,
    lock_center_y: 400,
  },
  left_stick: { up: "w", down: "s", left: "a", right: "d" },
  buttons: {
    a: "e",
    b: "shift",
    x: "space",
    y: "mouse_left",
    l: "q",
    r: "g",
    zl: "mouse_right",
    zr: "r",
    l3: "c",
    r3: "v",
    plus: "enter",
    minus: "tab",
    dpad_up: "1",
    dpad_down: "2",
    dpad_left: "3",
    dpad_right: "4",
  },
};

let config = null;
let bridgeRunning = false;
let activeBindTarget = null;

function setToast(msg, isError = false) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.style.color = isError ? "var(--red)" : "var(--accent)";
}

function eventToToken(e) {
  if (e.type === "mousedown") {
    if (e.button === 0) return "mouse_left";
    if (e.button === 1) return "mouse_middle";
    if (e.button === 2) return "mouse_right";
    return null;
  }

  const code = e.code;
  if (code.startsWith("Key")) return code.slice(3).toLowerCase();
  if (code.startsWith("Digit")) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code.toLowerCase();

  const map = {
    Space: "space",
    ShiftLeft: "shift",
    ShiftRight: "shift",
    ControlLeft: "ctrl",
    ControlRight: "ctrl",
    AltLeft: "alt",
    AltRight: "alt",
    MetaLeft: "cmd",
    MetaRight: "cmd",
    Enter: "enter",
    Tab: "tab",
    Escape: "esc",
    ArrowUp: "up",
    ArrowDown: "down",
    ArrowLeft: "left",
    ArrowRight: "right",
    Backspace: "backspace",
  };
  return map[code] || (e.key && e.key.length === 1 ? e.key.toLowerCase() : null);
}

function checkConflicts() {
  if (!config) return;
  const counts = {};
  const entries = [
    ["mouse", "toggle_lock_key", config.mouse.toggle_lock_key],
    ...Object.entries(config.left_stick).map(([k, v]) => ["left_stick", k, v]),
    ...Object.entries(config.buttons).map(([k, v]) => ["buttons", k, v]),
  ];

  for (const [, , val] of entries) {
    counts[val] = (counts[val] || 0) + 1;
  }

  let hasConflict = false;
  for (const [group, key, val] of entries) {
    const row = document.querySelector(`.bind-item[data-group="${group}"][data-key="${key}"]`);
    if (row) {
      const dup = counts[val] > 1;
      row.classList.toggle("conflict", dup);
      if (dup) hasConflict = true;
    }
  }
  document.getElementById("conflict-pill").classList.toggle("hidden", !hasConflict);
}

function syncControllerSvg() {
  if (!config) return;
  document.querySelectorAll("[data-bind-tag]").forEach((el) => {
    const [group, key] = el.dataset.bindTag.split(".");
    if (config[group] && config[group][key] !== undefined) {
      el.textContent = config[group][key];
    }
  });
}

function renderBindings() {
  const moveGrid = document.getElementById("movement-grid");
  const btnGrid = document.getElementById("buttons-grid");
  moveGrid.innerHTML = "";
  btnGrid.innerHTML = "";

  for (const item of MOVEMENT_FIELDS) {
    const val = config[item.group][item.key];
    moveGrid.appendChild(createBindRow(item.label, item.desc, val, item.group, item.key));
  }

  for (const item of BUTTON_FIELDS) {
    const val = config.buttons[item.key];
    btnGrid.appendChild(createBindRow(item.label, item.desc, val, "buttons", item.key));
  }

  syncControllerSvg();
  checkConflicts();
}

function createBindRow(label, desc, value, group, key) {
  const row = document.createElement("div");
  row.className = "bind-item";
  row.dataset.group = group;
  row.dataset.key = key;

  row.addEventListener("mouseenter", () => {
    const hotspot = document.querySelector(`.ctrl-hotspot[data-group="${group}"][data-key="${key}"]`);
    if (hotspot) hotspot.classList.add("hovered");
  });
  row.addEventListener("mouseleave", () => {
    const hotspot = document.querySelector(`.ctrl-hotspot[data-group="${group}"][data-key="${key}"]`);
    if (hotspot) hotspot.classList.remove("hovered");
  });

  const info = document.createElement("div");
  info.className = "bind-info";
  info.innerHTML = `<span class="bind-name">${label}</span><span class="bind-desc">${desc}</span>`;

  const btn = document.createElement("button");
  btn.className = "bind-btn";
  btn.dataset.bindBtn = `${group}.${key}`;
  btn.textContent = value;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    startListening(group, key);
  });

  row.appendChild(info);
  row.appendChild(btn);
  return row;
}

function startListening(group, key) {
  cancelListening();
  activeBindTarget = { group, key };

  const btn = document.querySelector(`[data-bind-btn="${group}.${key}"]`);
  if (btn) {
    btn.classList.add("listening");
    btn.textContent = "Press key/click...";
  }

  const hotspot = document.querySelector(`.ctrl-hotspot[data-group="${group}"][data-key="${key}"]`);
  if (hotspot) hotspot.classList.add("listening");

  const tag = document.querySelector(`[data-bind-tag="${group}.${key}"]`);
  if (tag) tag.textContent = "...";

  setToast(`Listening for ${key.toUpperCase()} — press any key or mouse button (Esc to cancel)`);
}

function cancelListening() {
  if (!activeBindTarget) return;
  const { group, key } = activeBindTarget;
  const btn = document.querySelector(`[data-bind-btn="${group}.${key}"]`);
  if (btn) {
    btn.classList.remove("listening");
    btn.textContent = config[group][key];
  }
  const hotspot = document.querySelector(`.ctrl-hotspot[data-group="${group}"][data-key="${key}"]`);
  if (hotspot) hotspot.classList.remove("listening");
  syncControllerSvg();
  activeBindTarget = null;
}

async function commitBinding(token) {
  if (!activeBindTarget) return;
  const { group, key } = activeBindTarget;
  config[group][key] = token;

  const btn = document.querySelector(`[data-bind-btn="${group}.${key}"]`);
  if (btn) {
    btn.classList.remove("listening");
    btn.textContent = token;
  }
  const hotspot = document.querySelector(`.ctrl-hotspot[data-group="${group}"][data-key="${key}"]`);
  if (hotspot) hotspot.classList.remove("listening");

  activeBindTarget = null;
  syncControllerSvg();
  checkConflicts();
  await persistConfig(`Bound ${key} -> ${token}`);
}

function drawResponseCurve() {
  const canvas = document.getElementById("curve-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const pad = 20;

  const sens = parseFloat(document.getElementById("sensitivity").value) || 2.4;
  const dz = parseFloat(document.getElementById("deadzone_boost").value) || 0.2;

  ctx.clearRect(0, 0, w, h);

  // Grid lines
  ctx.strokeStyle = "#1f2536";
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const y = pad + ((h - 2 * pad) * i) / 4;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(w - pad, y);
    ctx.stroke();
  }

  // Deadzone threshold line
  const dzY = h - pad - dz * (h - 2 * pad);
  ctx.strokeStyle = "rgba(245, 158, 11, 0.35)";
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(pad, dzY);
  ctx.lineTo(w - pad, dzY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Curve
  ctx.strokeStyle = "#4f8cff";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let i = 0; i <= 100; i++) {
    const normDx = i / 100; // 0..1 mouse delta range
    const raw = Math.min(1, normDx * (sens / 2.2));
    const boosted = raw < 0.01 ? 0 : Math.min(1, dz + (1 - dz) * raw);
    const x = pad + normDx * (w - 2 * pad);
    const y = h - pad - boosted * (h - 2 * pad);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function populateMouseSettings() {
  const m = config.mouse;
  setSlider("sensitivity", m.sensitivity, 2);
  setSlider("deadzone_boost", m.deadzone_boost, 2);
  setSlider("smoothing", m.smoothing, 2);
  setSlider("decay", m.decay, 2);
  setSlider("tick_rate_hz", config.tick_rate_hz, 0);
  document.getElementById("invert_y").checked = Boolean(m.invert_y);
  document.getElementById("start_locked").checked = Boolean(m.start_locked);
  drawResponseCurve();
}

function setSlider(id, value, decimals) {
  const input = document.getElementById(id);
  const label = document.getElementById(`val-${id}`);
  input.value = value;
  label.textContent = Number(value).toFixed(decimals);
}

async function persistConfig(msg = "Saved config.json") {
  try {
    await invoke("save_config", { config });
    setToast(bridgeRunning ? `${msg} (restart bridge to apply)` : msg);
  } catch (err) {
    setToast(`Save failed: ${err}`, true);
  }
}

async function refreshStatus() {
  try {
    const status = await invoke("get_status");
    bridgeRunning = status.running;

    const bridgeBadge = document.getElementById("badge-bridge");
    const cemuBadge = document.getElementById("badge-cemu");
    const mouseBadge = document.getElementById("badge-mouse");
    const toggleBtn = document.getElementById("btn-toggle-bridge");

    bridgeBadge.innerHTML = `<span class="status-dot"></span>${status.running ? "Bridge: Running" : "Bridge: Stopped"}`;
    bridgeBadge.className = `badge ${status.running ? "badge-on" : "badge-off"}`;

    cemuBadge.innerHTML = `<span class="status-dot"></span>${status.cemu_connected ? "Cemu: Connected" : "Cemu: Waiting"}`;
    cemuBadge.className = `badge ${status.cemu_connected ? "badge-on" : "badge-off"}`;

    mouseBadge.innerHTML = `<span class="status-dot"></span>${status.mouse_locked ? "Mouse: Locked" : "Mouse: Unlocked"}`;
    mouseBadge.className = `badge ${status.mouse_locked ? "badge-warn" : "badge-off"}`;

    toggleBtn.textContent = status.running ? "Stop Bridge" : "Start Bridge";
    toggleBtn.className = `btn ${status.running ? "btn-danger" : "btn-primary"}`;

    const logBox = document.getElementById("log-box");
    if (status.logs && status.logs.length > 0) {
      const atBottom = logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 20;
      logBox.textContent = status.logs.join("\n");
      if (atBottom) logBox.scrollTop = logBox.scrollHeight;
    }
  } catch (err) {
    console.error(err);
  }
}

window.addEventListener("DOMContentLoaded", async () => {
  // Tab switching
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
      document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add("active");
    });
  });

  // Wire SVG controller hotspots + bidirectional hover sync
  document.querySelectorAll(".ctrl-hotspot").forEach((hotspot) => {
    const { group, key } = hotspot.dataset;
    hotspot.addEventListener("click", (e) => {
      e.stopPropagation();
      startListening(group, key);
    });
    hotspot.addEventListener("mouseenter", () => {
      const row = document.querySelector(`.bind-item[data-group="${group}"][data-key="${key}"]`);
      if (row) row.classList.add("hovered");
    });
    hotspot.addEventListener("mouseleave", () => {
      const row = document.querySelector(`.bind-item[data-group="${group}"][data-key="${key}"]`);
      if (row) row.classList.remove("hovered");
    });
  });

  // Load config & Cemu path
  try {
    config = await invoke("get_config");
    renderBindings();
    populateMouseSettings();
    const profilesDir = await invoke("get_cemu_profiles_dir");
    document.getElementById("cemu-path-text").textContent = profilesDir;
  } catch (err) {
    setToast(`Failed to load config: ${err}`, true);
  }

  // Global key/mouse capture when binding
  window.addEventListener("keydown", (e) => {
    if (!activeBindTarget) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code === "Escape") {
      cancelListening();
      setToast("Binding cancelled");
      return;
    }
    const token = eventToToken(e);
    if (token) commitBinding(token);
  }, true);

  window.addEventListener("mousedown", (e) => {
    if (!activeBindTarget) return;
    e.preventDefault();
    e.stopPropagation();
    const token = eventToToken(e);
    if (token) commitBinding(token);
  }, true);

  window.addEventListener("contextmenu", (e) => {
    if (activeBindTarget) e.preventDefault();
  });

  // Live slider value readouts + curve redraw
  for (const [id, dec] of [
    ["sensitivity", 2],
    ["deadzone_boost", 2],
    ["smoothing", 2],
    ["decay", 2],
    ["tick_rate_hz", 0],
  ]) {
    document.getElementById(id).addEventListener("input", (e) => {
      document.getElementById(`val-${id}`).textContent = Number(e.target.value).toFixed(dec);
      drawResponseCurve();
    });
  }

  // Mouse presets
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = MOUSE_PRESETS[btn.dataset.preset];
      if (!p) return;
      setSlider("sensitivity", p.sensitivity, 2);
      setSlider("deadzone_boost", p.deadzone_boost, 2);
      setSlider("smoothing", p.smoothing, 2);
      setSlider("decay", p.decay, 2);
      drawResponseCurve();
      setToast(`Applied ${btn.textContent} preset (click Save Settings to persist)`);
    });
  });

  document.getElementById("btn-save-mouse").addEventListener("click", async () => {
    config.mouse.sensitivity = parseFloat(document.getElementById("sensitivity").value);
    config.mouse.deadzone_boost = parseFloat(document.getElementById("deadzone_boost").value);
    config.mouse.smoothing = parseFloat(document.getElementById("smoothing").value);
    config.mouse.decay = parseFloat(document.getElementById("decay").value);
    config.tick_rate_hz = parseInt(document.getElementById("tick_rate_hz").value, 10);
    config.mouse.invert_y = document.getElementById("invert_y").checked;
    config.mouse.start_locked = document.getElementById("start_locked").checked;
    await persistConfig("Mouse settings saved");
  });

  document.getElementById("btn-reset-defaults").addEventListener("click", async () => {
    config = structuredClone(APPLE_MOUSE_DEFAULTS);
    renderBindings();
    populateMouseSettings();
    await persistConfig("Reset to Apple Mouse BotW defaults");
  });

  document.getElementById("btn-toggle-bridge").addEventListener("click", async () => {
    try {
      if (bridgeRunning) {
        await invoke("stop_bridge");
        setToast("Bridge stopped");
      } else {
        await invoke("start_bridge");
        setToast("Bridge started");
      }
      await refreshStatus();
    } catch (err) {
      setToast(`Error: ${err}`, true);
    }
  });

  document.getElementById("btn-auto-cemu").addEventListener("click", async () => {
    try {
      const msg = await invoke("auto_setup_cemu");
      document.getElementById("cemu-setup-msg").textContent = msg;
      setToast("Cemu profile written!");
    } catch (err) {
      setToast(`Cemu setup failed: ${err}`, true);
    }
  });

  document.getElementById("btn-copy-logs").addEventListener("click", async () => {
    const text = document.getElementById("log-box").textContent;
    await navigator.clipboard.writeText(text);
    setToast("Logs copied to clipboard");
  });

  await refreshStatus();
  setInterval(refreshStatus, 600);
});
