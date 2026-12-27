const { invoke } = window.__TAURI__.core;

const MOVEMENT_FIELDS = [
  { group: "mouse", key: "toggle_lock_key", label: "Mouse Lock", desc: "Lock / free cursor" },
  { group: "left_stick", key: "up", label: "Stick Up", desc: "Forward" },
  { group: "left_stick", key: "down", label: "Stick Down", desc: "Backward" },
  { group: "left_stick", key: "left", label: "Stick Left", desc: "Strafe left" },
  { group: "left_stick", key: "right", label: "Stick Right", desc: "Strafe right" },
];

const BUTTON_FIELDS = [
  { key: "y", label: "Y", desc: "Melee Attack" },
  { key: "zl", label: "ZL", desc: "Shield / Lock-on" },
  { key: "x", label: "X", desc: "Jump / Paraglider" },
  { key: "b", label: "B", desc: "Sprint / Dodge" },
  { key: "a", label: "A", desc: "Interact / Confirm" },
  { key: "zr", label: "ZR", desc: "Fire Bow" },
  { key: "l", label: "L", desc: "Use Rune" },
  { key: "r", label: "R", desc: "Throw Weapon" },
  { key: "l3", label: "L3", desc: "Crouch" },
  { key: "r3", label: "R3", desc: "Scope / Zoom" },
  { key: "dpad_up", label: "D-Pad Up", desc: "Switch Runes" },
  { key: "dpad_down", label: "D-Pad Down", desc: "Whistle" },
  { key: "dpad_left", label: "D-Pad Left", desc: "Switch Shield" },
  { key: "dpad_right", label: "D-Pad Right", desc: "Switch Weapon" },
  { key: "plus", label: "+", desc: "Inventory / Pause" },
  { key: "minus", label: "-", desc: "Map" },
];

const CONTROL_META = Object.fromEntries([
  ...MOVEMENT_FIELDS.map((f) => [`${f.group}.${f.key}`, f]),
  ...BUTTON_FIELDS.map((f) => [`buttons.${f.key}`, { group: "buttons", ...f }]),
]);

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
let mouseSaveTimer = null;
let clearedLogCount = 0;
let lastLogs = [];

function setToast(msg, tone = "muted") {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.style.color =
    tone === "error" ? "var(--red)" : tone === "accent" ? "var(--text)" : "var(--muted)";
}

function setInspector(group, key, mode = "idle") {
  const bar = document.getElementById("inspector-bar");
  if (!group || !key) {
    bar.innerHTML =
      '<span class="inspector-muted">Click any control on the diagram to rebind &middot; <kbd>Esc</kbd> cancels</span>';
    return;
  }

  const meta = CONTROL_META[`${group}.${key}`];
  const current = config?.[group]?.[key] ?? "";
  if (mode === "listening") {
    bar.innerHTML = `<strong>${meta?.label || key}</strong> <span class="inspector-muted">${meta?.desc || ""}</span> &rarr; <kbd style="border-color:var(--amber);color:var(--amber)">Press any key or click...</kbd>`;
    return;
  }

  bar.innerHTML = `<strong>${meta?.label || key}</strong> <span class="inspector-muted">${meta?.desc || ""}</span> <kbd>${current}</kbd>`;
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
    const dup = counts[val] > 1;
    if (dup) hasConflict = true;
    const row = document.querySelector(`.bind-item[data-group="${group}"][data-key="${key}"]`);
    if (row) row.classList.toggle("conflict", dup);
    const hotspot = document.querySelector(`.ctrl-hotspot[data-group="${group}"][data-key="${key}"]`);
    if (hotspot) hotspot.classList.toggle("conflict", dup);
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
    moveGrid.appendChild(createBindRow(item.label, item.desc, config[item.group][item.key], item.group, item.key));
  }

  for (const item of BUTTON_FIELDS) {
    btnGrid.appendChild(createBindRow(item.label, item.desc, config.buttons[item.key], "buttons", item.key));
  }

  syncControllerSvg();
  checkConflicts();
}

function createBindRow(label, desc, value, group, key) {
  const row = document.createElement("div");
  row.className = "bind-item";
  row.dataset.group = group;
  row.dataset.key = key;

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
    btn.textContent = "Press key...";
  }

  const hotspot = document.querySelector(`.ctrl-hotspot[data-group="${group}"][data-key="${key}"]`);
  if (hotspot) hotspot.classList.add("listening");

  const tag = document.querySelector(`[data-bind-tag="${group}.${key}"]`);
  if (tag) tag.textContent = "...";

  setInspector(group, key, "listening");
  setToast(`Listening for ${key} (Esc to cancel)`, "accent");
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
  setInspector(null, null);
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
  setInspector(group, key);
  await persistConfig(`Bound ${key} -> ${token}`);
}

function drawResponseCurve() {
  const canvas = document.getElementById("curve-canvas");
  if (!canvas) return;

  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const w = rect.width || 340;
  const h = rect.height || 220;

  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }

  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const pad = 22;
  const plotW = w - pad * 2;
  const plotH = h - pad * 2;

  const sens = parseFloat(document.getElementById("sensitivity").value) || 2.4;
  const dz = parseFloat(document.getElementById("deadzone_boost").value) || 0.2;

  ctx.clearRect(0, 0, w, h);

  // Subtle grid
  ctx.strokeStyle = "#22252c";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = pad + (plotH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(w - pad, y);
    ctx.stroke();
  }

  // Deadzone threshold line
  const dzY = h - pad - dz * plotH;
  ctx.strokeStyle = "rgba(245, 158, 11, 0.45)";
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(pad, dzY);
  ctx.lineTo(w - pad, dzY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Axis labels
  ctx.fillStyle = "#8b909a";
  ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillText("100%", 4, pad + 4);
  ctx.fillText("DZ", 4, dzY + 3);
  ctx.fillText("0%", 4, h - pad + 3);

  // Area under curve + Curve stroke
  ctx.beginPath();
  for (let i = 0; i <= 100; i++) {
    const normDx = i / 100;
    const raw = Math.min(1, normDx * (sens / 2.2));
    const boosted = raw < 0.01 ? 0 : Math.min(1, dz + (1 - dz) * raw);
    const x = pad + normDx * plotW;
    const y = h - pad - boosted * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = "#3b82f6";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.lineTo(w - pad, h - pad);
  ctx.lineTo(pad, h - pad);
  ctx.closePath();
  ctx.fillStyle = "rgba(59, 130, 246, 0.12)";
  ctx.fill();
}

function populateMouseSettings() {
  const m = config.mouse;
  setSlider("sensitivity", m.sensitivity, 2);
  setSlider("deadzone_boost", m.deadzone_boost, 2);
  setSlider("smoothing", m.smoothing, 2);
  setSlider("decay", m.decay, 2);
  setSlider("tick_rate_hz", config.tick_rate_hz, 0, " Hz");
  document.getElementById("invert_y").checked = Boolean(m.invert_y);
  document.getElementById("start_locked").checked = Boolean(m.start_locked);
  drawResponseCurve();
}

function setSlider(id, value, decimals, suffix = "") {
  const input = document.getElementById(id);
  const label = document.getElementById(`val-${id}`);
  input.value = value;
  label.textContent = `${Number(value).toFixed(decimals)}${suffix}`;
}

function syncMouseToConfig() {
  config.mouse.sensitivity = parseFloat(document.getElementById("sensitivity").value);
  config.mouse.deadzone_boost = parseFloat(document.getElementById("deadzone_boost").value);
  config.mouse.smoothing = parseFloat(document.getElementById("smoothing").value);
  config.mouse.decay = parseFloat(document.getElementById("decay").value);
  config.tick_rate_hz = parseInt(document.getElementById("tick_rate_hz").value, 10);
  config.mouse.invert_y = document.getElementById("invert_y").checked;
  config.mouse.start_locked = document.getElementById("start_locked").checked;
}

function scheduleMouseSave() {
  const state = document.getElementById("mouse-save-state");
  state.textContent = "Saving...";
  clearTimeout(mouseSaveTimer);
  mouseSaveTimer = setTimeout(async () => {
    syncMouseToConfig();
    await persistConfig("Mouse settings saved");
    state.textContent = bridgeRunning ? "Saved (restart bridge to apply)" : "Saved";
  }, 200);
}

async function persistConfig(msg = "Saved config.json") {
  try {
    await invoke("save_config", { config });
    setToast(bridgeRunning ? `${msg} (restart bridge to apply)` : msg, "accent");
  } catch (err) {
    setToast(`Save failed: ${err}`, "error");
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

    bridgeBadge.querySelector(".stat-label").textContent = status.running ? "Running" : "Off";
    bridgeBadge.className = `stat ${status.running ? "stat-on" : "stat-off"}`;

    cemuBadge.querySelector(".stat-label").textContent = status.cemu_connected ? "Cemu" : "Waiting";
    cemuBadge.className = `stat ${status.cemu_connected ? "stat-on" : "stat-off"}`;

    mouseBadge.querySelector(".stat-label").textContent = status.mouse_locked ? "Locked" : "Unlocked";
    mouseBadge.className = `stat ${status.mouse_locked ? "stat-warn" : "stat-off"}`;

    toggleBtn.textContent = status.running ? "Stop Bridge" : "Start Bridge";
    toggleBtn.className = `btn ${status.running ? "btn-danger" : "btn-primary"}`;

    if (status.logs && status.logs.length > 0) {
      lastLogs = status.logs;
      const visible = status.logs.slice(clearedLogCount);
      const logBox = document.getElementById("log-box");
      const atBottom = logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 20;
      logBox.textContent = visible.length > 0 ? visible.join("\n") : "Waiting for new output...";
      if (atBottom) logBox.scrollTop = logBox.scrollHeight;
    }
  } catch (err) {
    console.error(err);
  }
}

window.addEventListener("DOMContentLoaded", async () => {
  // Top-level tab switching
  document.querySelectorAll(".topbar .seg-btn").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".topbar .seg-btn").forEach((t) => {
        t.classList.remove("active");
        t.setAttribute("aria-selected", "false");
      });
      document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
      tab.classList.add("active");
      tab.setAttribute("aria-selected", "true");
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add("active");
      if (tab.dataset.tab === "mouse") drawResponseCurve();
    });
  });

  // Visual / List toggle on Controller tab
  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-view]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const isVisual = btn.dataset.view === "visual";
      document.getElementById("view-visual").classList.toggle("hidden", !isVisual);
      document.getElementById("view-list").classList.toggle("hidden", isVisual);
    });
  });

  // Wire SVG controller hotspots + inspector preview
  document.querySelectorAll(".ctrl-hotspot").forEach((hotspot) => {
    const { group, key } = hotspot.dataset;
    hotspot.addEventListener("click", (e) => {
      e.stopPropagation();
      startListening(group, key);
    });
    hotspot.addEventListener("mouseenter", () => {
      if (!activeBindTarget) setInspector(group, key);
    });
    hotspot.addEventListener("mouseleave", () => {
      if (!activeBindTarget) setInspector(null, null);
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
    setToast(`Failed to load config: ${err}`, "error");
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

  // Live slider value readouts + curve redraw + auto-save
  for (const [id, dec, suffix] of [
    ["sensitivity", 2, ""],
    ["deadzone_boost", 2, ""],
    ["smoothing", 2, ""],
    ["decay", 2, ""],
    ["tick_rate_hz", 0, " Hz"],
  ]) {
    document.getElementById(id).addEventListener("input", (e) => {
      document.getElementById(`val-${id}`).textContent = `${Number(e.target.value).toFixed(dec)}${suffix}`;
      drawResponseCurve();
      scheduleMouseSave();
    });
  }

  for (const id of ["invert_y", "start_locked"]) {
    document.getElementById(id).addEventListener("change", () => {
      scheduleMouseSave();
    });
  }

  // Mouse presets (apply + save immediately)
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const p = MOUSE_PRESETS[btn.dataset.preset];
      if (!p) return;
      setSlider("sensitivity", p.sensitivity, 2);
      setSlider("deadzone_boost", p.deadzone_boost, 2);
      setSlider("smoothing", p.smoothing, 2);
      setSlider("decay", p.decay, 2);
      drawResponseCurve();
      syncMouseToConfig();
      await persistConfig(`Applied ${btn.textContent} preset`);
      document.getElementById("mouse-save-state").textContent = "Saved";
    });
  });

  document.getElementById("btn-reset-defaults").addEventListener("click", async () => {
    config = structuredClone(APPLE_MOUSE_DEFAULTS);
    renderBindings();
    populateMouseSettings();
    await persistConfig("Reset to defaults");
  });

  document.getElementById("btn-toggle-bridge").addEventListener("click", async () => {
    try {
      if (bridgeRunning) {
        await invoke("stop_bridge");
        setToast("Bridge stopped");
      } else {
        await invoke("start_bridge");
        setToast("Bridge started", "accent");
      }
      await refreshStatus();
    } catch (err) {
      setToast(`Error: ${err}`, "error");
    }
  });

  document.getElementById("btn-auto-cemu").addEventListener("click", async () => {
    try {
      const msg = await invoke("auto_setup_cemu");
      const el = document.getElementById("cemu-setup-msg");
      el.textContent = msg;
      el.classList.remove("hidden");
      setToast("Cemu profile written", "accent");
    } catch (err) {
      setToast(`Cemu setup failed: ${err}`, "error");
    }
  });

  document.getElementById("btn-clear-logs").addEventListener("click", () => {
    clearedLogCount = lastLogs.length;
    document.getElementById("log-box").textContent = "Logs cleared.";
  });

  document.getElementById("btn-copy-logs").addEventListener("click", async () => {
    const text = document.getElementById("log-box").textContent;
    await navigator.clipboard.writeText(text);
    setToast("Logs copied", "accent");
  });

  window.addEventListener("resize", drawResponseCurve);

  await refreshStatus();
  setInterval(refreshStatus, 600);
});
