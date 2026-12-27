import { Controller3D } from './controller3d.js';

const { invoke } = window.__TAURI__.core;

const MOVEMENT_FIELDS = [
  { group: 'mouse', key: 'toggle_lock_key', label: 'Mouse Lock Toggle', desc: 'Toggle F1 gameplay lock' },
  { group: 'mouse', key: 'emergency_unlock_key', label: 'Emergency Unlock', desc: 'Force release cursor' },
  { group: 'left_stick', key: 'up', label: 'Left Stick Up', desc: 'Move Forward' },
  { group: 'left_stick', key: 'down', label: 'Left Stick Down', desc: 'Move Backward' },
  { group: 'left_stick', key: 'left', label: 'Left Stick Left', desc: 'Move Left' },
  { group: 'left_stick', key: 'right', label: 'Left Stick Right', desc: 'Move Right' },
];

const BUTTON_FIELDS = [
  { key: 'a', label: 'A Button', desc: 'Interact / Confirm' },
  { key: 'b', label: 'B Button', desc: 'Sprint / Dodge / Cancel' },
  { key: 'x', label: 'X Button', desc: 'Jump / Paraglider' },
  { key: 'y', label: 'Y Button', desc: 'Melee Attack' },
  { key: 'l', label: 'L Bumper', desc: 'Use Rune' },
  { key: 'r', label: 'R Bumper', desc: 'Throw Weapon' },
  { key: 'zl', label: 'ZL Trigger', desc: 'Shield / Lock-on' },
  { key: 'zr', label: 'ZR Trigger', desc: 'Fire Bow' },
  { key: 'l3', label: 'L3 (Left Stick)', desc: 'Crouch' },
  { key: 'r3', label: 'R3 (Right Stick)', desc: 'Scope / Zoom' },
  { key: 'dpad_up', label: 'D-Pad Up', desc: 'Switch Runes' },
  { key: 'dpad_down', label: 'D-Pad Down', desc: 'Whistle (Horse)' },
  { key: 'dpad_left', label: 'D-Pad Left', desc: 'Switch Shield' },
  { key: 'dpad_right', label: 'D-Pad Right', desc: 'Switch Weapon' },
  { key: 'plus', label: 'Plus (+)', desc: 'Inventory / Pause' },
  { key: 'minus', label: 'Minus (-)', desc: 'Map' },
  { key: 'home', label: 'Home Button', desc: 'System / Overlay' },
];

const MOUSE_PRESETS = {
  precision: {
    sensitivity: 2.0,
    horizontal_sensitivity: 1.0,
    vertical_sensitivity: 0.85,
    xy_multiplier: 1.0,
    deadzone_boost: 0.18,
    smoothing: 0.36,
    decay: 0.55,
    max_output: 0.9,
    acceleration: 1.15,
  },
  balanced: {
    sensitivity: 3.2,
    horizontal_sensitivity: 1.0,
    vertical_sensitivity: 0.9,
    xy_multiplier: 1.0,
    deadzone_boost: 0.22,
    smoothing: 0.22,
    decay: 0.48,
    max_output: 1.0,
    acceleration: 1.0,
  },
  snappy: {
    sensitivity: 4.8,
    horizontal_sensitivity: 1.15,
    vertical_sensitivity: 1.0,
    xy_multiplier: 1.1,
    deadzone_boost: 0.26,
    smoothing: 0.1,
    decay: 0.36,
    max_output: 1.0,
    acceleration: 0.85,
  },
};

const DEFAULT_CONFIG = {
  host: '127.0.0.1',
  port: 26760,
  tick_rate_hz: 120,
  mouse: {
    preset: 'balanced',
    toggle_lock_key: 'f1',
    emergency_unlock_key: 'f12',
    start_locked: false,
    unlock_on_focus_loss: true,
    ...MOUSE_PRESETS.balanced,
    invert_x: false,
    invert_y: false,
    lock_center_x: 640,
    lock_center_y: 400,
  },
  left_stick: { up: 'w', down: 's', left: 'a', right: 'd' },
  buttons: {
    a: 'e',
    b: 'shift',
    x: 'space',
    y: 'mouse_left',
    l: 'q',
    r: 'g',
    zl: 'mouse_right',
    zr: 'r',
    l3: 'c',
    r3: 'v',
    home: 'h',
    plus: 'enter',
    minus: 'tab',
    dpad_up: '1',
    dpad_down: '2',
    dpad_left: '3',
    dpad_right: '4',
  },
};

let config = null;
let bridgeRunning = false;
let activeBindTarget = null;
let selectedInspector = null;
let controller3d = null;
let saveDebounceTimer = null;

function setToast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.style.color = isError ? 'var(--red)' : 'var(--accent)';
}

function findFieldMeta(group, key) {
  if (group === 'buttons') {
    return BUTTON_FIELDS.find((f) => f.key === key) || { label: key.toUpperCase(), desc: 'Controller Button' };
  }
  return MOVEMENT_FIELDS.find((f) => f.group === group && f.key === key) || { label: key, desc: '' };
}

function eventToToken(e) {
  if (e.type === 'mousedown') {
    if (e.button === 0) return 'mouse_left';
    if (e.button === 1) return 'mouse_middle';
    if (e.button === 2) return 'mouse_right';
    return null;
  }

  const code = e.code;
  if (code.startsWith('Key')) return code.slice(3).toLowerCase();
  if (code.startsWith('Digit')) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code.toLowerCase();

  const map = {
    Space: 'space',
    ShiftLeft: 'shift',
    ShiftRight: 'shift',
    ControlLeft: 'ctrl',
    ControlRight: 'ctrl',
    AltLeft: 'alt',
    AltRight: 'alt',
    MetaLeft: 'cmd',
    MetaRight: 'cmd',
    Enter: 'enter',
    Tab: 'tab',
    Escape: 'esc',
    ArrowUp: 'up',
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right',
    Backspace: 'backspace',
  };
  return map[code] || (e.key && e.key.length === 1 ? e.key.toLowerCase() : null);
}

function getBindingConflicts() {
  if (!config) return new Set();
  const counts = {};
  const values = [
    config.mouse.toggle_lock_key,
    config.mouse.emergency_unlock_key,
    ...Object.values(config.left_stick),
    ...Object.values(config.buttons),
  ];
  for (const v of values) {
    if (!v) continue;
    counts[v] = (counts[v] || 0) + 1;
  }
  return new Set(Object.keys(counts).filter((k) => counts[k] > 1));
}

function renderAllBindings() {
  if (!config) return;
  const conflicts = getBindingConflicts();
  document.getElementById('conflict-badge').classList.toggle('hidden', conflicts.size === 0);

  const moveEl = document.getElementById('mapping-movement');
  const btnEl = document.getElementById('mapping-buttons');
  moveEl.innerHTML = '';
  btnEl.innerHTML = '';

  for (const item of MOVEMENT_FIELDS) {
    const val = config[item.group][item.key] || '';
    moveEl.appendChild(createBindCard(item.label, item.desc, val, item.group, item.key, conflicts.has(val)));
  }
  for (const item of BUTTON_FIELDS) {
    const val = config.buttons[item.key] || '';
    btnEl.appendChild(createBindCard(item.label, item.desc, val, 'buttons', item.key, conflicts.has(val)));
  }

  // Quick list in Studio Inspector
  const quickEl = document.getElementById('studio-quick-list');
  quickEl.innerHTML = '';
  for (const key of ['y', 'zl', 'x', 'b', 'a', 'zr', 'l', 'r']) {
    const meta = findFieldMeta('buttons', key);
    const item = document.createElement('div');
    item.className = 'quick-item';
    item.innerHTML = `<span>${meta.label}</span><span class="mono">${config.buttons[key]}</span>`;
    item.addEventListener('click', () => {
      if (controller3d) controller3d.setSelected(`buttons.${key}`);
      selectInInspector('buttons', key);
    });
    quickEl.appendChild(item);
  }

  document.getElementById('sidebar-lock-key').textContent = (config.mouse.toggle_lock_key || 'f1').toUpperCase();
  document.getElementById('sidebar-emerg-key').textContent = (config.mouse.emergency_unlock_key || 'f12').toUpperCase();

  if (selectedInspector) {
    selectInInspector(selectedInspector.group, selectedInspector.key);
  }
}

function createBindCard(label, desc, value, group, key, hasConflict) {
  const row = document.createElement('div');
  row.className = `bind-item${hasConflict ? ' conflict' : ''}`;
  row.dataset.group = group;
  row.dataset.key = key;

  row.addEventListener('mouseenter', () => {
    if (controller3d) controller3d.setHovered(`${group}.${key}`);
  });
  row.addEventListener('mouseleave', () => {
    if (controller3d) controller3d.setHovered(null);
  });

  const info = document.createElement('div');
  info.className = 'bind-info';
  info.innerHTML = `<span class="bind-name">${label}</span><span class="bind-desc">${desc}</span>`;

  const btn = document.createElement('button');
  btn.className = 'bind-btn';
  btn.dataset.bindBtn = `${group}.${key}`;
  btn.textContent = value;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    startListening(group, key);
  });

  row.appendChild(info);
  row.appendChild(btn);
  return row;
}

function selectInInspector(group, key) {
  selectedInspector = { group, key };
  const meta = findFieldMeta(group, key);
  const val = config[group][key] || '-';
  const conflicts = getBindingConflicts();

  document.getElementById('insp-title').textContent = meta.label;
  document.getElementById('insp-desc').textContent = meta.desc;
  document.getElementById('insp-current-key').textContent = val;
  document.getElementById('insp-body').classList.remove('hidden');
  document.getElementById('insp-conflict').classList.toggle('hidden', !conflicts.has(val));
}

async function startListening(group, key) {
  await cancelListening();
  activeBindTarget = { group, key };

  try {
    await invoke('set_binding_mode', { active: true });
  } catch (_e) {}

  const btn = document.querySelector(`[data-bind-btn="${group}.${key}"]`);
  if (btn) {
    btn.classList.add('listening');
    btn.textContent = 'Press key...';
  }
  if (selectedInspector && selectedInspector.group === group && selectedInspector.key === key) {
    document.getElementById('insp-current-key').textContent = 'Listening...';
  }
  setToast(`Press any key or mouse click to bind ${key.toUpperCase()} (Esc cancels)`);
}

async function cancelListening() {
  if (!activeBindTarget) return;
  const { group, key } = activeBindTarget;
  activeBindTarget = null;
  try {
    await invoke('set_binding_mode', { active: false });
  } catch (_e) {}

  const btn = document.querySelector(`[data-bind-btn="${group}.${key}"]`);
  if (btn) {
    btn.classList.remove('listening');
    btn.textContent = config[group][key];
  }
  if (selectedInspector && selectedInspector.group === group && selectedInspector.key === key) {
    document.getElementById('insp-current-key').textContent = config[group][key];
  }
}

async function commitBinding(token) {
  if (!activeBindTarget) return;
  const { group, key } = activeBindTarget;
  activeBindTarget = null;
  try {
    await invoke('set_binding_mode', { active: false });
  } catch (_e) {}

  config[group][key] = token;
  renderAllBindings();
  await persistConfig(`Bound ${key} -> ${token}`);
}

async function persistConfig(msg = 'Configuration saved') {
  try {
    await invoke('save_config', { config });
    setToast(bridgeRunning ? `${msg} (live-reloaded)` : msg);
  } catch (err) {
    setToast(`Save error: ${err}`, true);
  }
}

function scheduleConfigSave(msg) {
  clearTimeout(saveDebounceTimer);
  saveDebounceTimer = setTimeout(() => persistConfig(msg), 120);
}

/* Mouse Lab & Curve */
const SLIDER_MAP = [
  ['m-sensitivity', 'sensitivity', 2],
  ['m-h_sens', 'horizontal_sensitivity', 2],
  ['m-v_sens', 'vertical_sensitivity', 2],
  ['m-xy_mult', 'xy_multiplier', 2],
  ['m-accel', 'acceleration', 2],
  ['m-deadzone', 'deadzone_boost', 2],
  ['m-max_out', 'max_output', 2],
  ['m-smoothing', 'smoothing', 2],
  ['m-decay', 'decay', 2],
];

function populateMouseUI() {
  const m = config.mouse;
  for (const [id, key, dec] of SLIDER_MAP) {
    const val = m[key] ?? DEFAULT_CONFIG.mouse[key];
    document.getElementById(id).value = val;
    document.getElementById(`val-${id}`).textContent = Number(val).toFixed(dec);
  }
  const hz = config.tick_rate_hz || 120;
  document.getElementById('m-tick_hz').value = hz;
  document.getElementById('val-m-tick_hz').textContent = String(hz);

  document.getElementById('m-invert_x').checked = Boolean(m.invert_x);
  document.getElementById('m-invert_y').checked = Boolean(m.invert_y);
  document.getElementById('m-focus_unlock').checked = m.unlock_on_focus_loss !== false;

  updatePresetHighlight(m.preset || 'custom');
  drawResponseCurve();
}

function updatePresetHighlight(presetName) {
  document.querySelectorAll('#preset-buttons .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === presetName);
  });
  document.getElementById('pill-mode').textContent = `Preset: ${presetName[0].toUpperCase()}${presetName.slice(1)}`;
}

function drawResponseCurve() {
  const canvas = document.getElementById('curve-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const pad = 24;

  const sens = parseFloat(document.getElementById('m-sensitivity').value) || 3.2;
  const xyMult = parseFloat(document.getElementById('m-xy_mult').value) || 1.0;
  const accel = parseFloat(document.getElementById('m-accel').value) || 1.0;
  const dz = parseFloat(document.getElementById('m-deadzone').value) || 0.22;
  const maxOut = parseFloat(document.getElementById('m-max_out').value) || 1.0;

  ctx.clearRect(0, 0, w, h);

  // Grid
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 4; i++) {
    const y = pad + ((h - 2 * pad) * i) / 4;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(w - pad, y);
    ctx.stroke();
  }

  // Raw linear reference
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(pad, h - pad);
  ctx.lineTo(w - pad, pad);
  ctx.stroke();
  ctx.setLineDash([]);

  // Deadzone boost floor
  const dzY = h - pad - dz * (h - 2 * pad);
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(pad, dzY);
  ctx.lineTo(w - pad, dzY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Processed curve matching cemu_kbm_dsu.py math
  ctx.strokeStyle = '#a3e635';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let i = 0; i <= 100; i++) {
    const normInput = i / 100; // 0..15 px/tick normalized
    const px = normInput * 15.0;
    const raw = Math.min(1.0, (px * sens * xyMult * 2.0) / 14.0);
    const shaped = raw < 1e-4 ? 0 : Math.pow(raw, accel);
    const boosted = shaped < 0.01 ? 0 : Math.min(maxOut, dz + (1 - dz) * shaped);

    const x = pad + normInput * (w - 2 * pad);
    const y = h - pad - boosted * (h - 2 * pad);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

/* Status, Cemu & Diagnostics */
async function refreshStatus() {
  try {
    const st = await invoke('get_status');
    bridgeRunning = st.running;

    const pBridge = document.getElementById('pill-bridge');
    const pCemu = document.getElementById('pill-cemu');
    const pLock = document.getElementById('pill-lock');
    const toggleBtn = document.getElementById('btn-toggle-bridge');

    pBridge.innerHTML = `<span class="dot"></span>${st.running ? 'Bridge Active' : 'Bridge Offline'}`;
    pBridge.className = `pill ${st.running ? 'pill-on' : 'pill-idle'}`;

    pCemu.innerHTML = `<span class="dot"></span>${st.cemu_connected ? 'Cemu Connected' : 'Cemu Waiting'}`;
    pCemu.className = `pill ${st.cemu_connected ? 'pill-cyan' : 'pill-idle'}`;

    pLock.innerHTML = `<span class="dot"></span>${st.mouse_locked ? 'Mouse LOCKED' : 'Mouse Unlocked'}`;
    pLock.className = `pill ${st.mouse_locked ? 'pill-warn' : 'pill-idle'}`;

    toggleBtn.textContent = st.running ? 'Stop Bridge' : 'Start Bridge';
    toggleBtn.className = `btn ${st.running ? 'btn-danger' : 'btn-accent'}`;

    document.getElementById('d-pid').textContent = st.pid ? String(st.pid) : 'Not running';

    const t = st.telemetry || { lx: 0, ly: 0, rx: 0, ry: 0, btns: [] };
    document.getElementById('telem-ls').textContent = `${t.lx.toFixed(2)}, ${t.ly.toFixed(2)}`;
    document.getElementById('telem-rs').textContent = `${t.rx.toFixed(2)}, ${t.ry.toFixed(2)}`;
    document.getElementById('bar-lx').style.width = `${Math.min(100, Math.hypot(t.lx, t.ly) * 100)}%`;
    document.getElementById('bar-rx').style.width = `${Math.min(100, Math.hypot(t.rx, t.ry) * 100)}%`;

    const activeStrip = document.getElementById('active-inputs-strip');
    activeStrip.textContent = t.btns && t.btns.length > 0 ? `Active: ${t.btns.join(', ').toUpperCase()}` : 'No active inputs';

    if (controller3d) {
      controller3d.updateTelemetry(t, st.running, st.mouse_locked);
    }

    const logBox = document.getElementById('log-box');
    if (st.logs && st.logs.length > 0) {
      const atBottom = logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 20;
      logBox.textContent = st.logs.join('\n');
      if (atBottom) logBox.scrollTop = logBox.scrollHeight;
    }
  } catch (err) {
    console.error(err);
  }
}

async function scanCemu() {
  try {
    const info = await invoke('detect_cemu_install');
    document.getElementById('cemu-app-status').textContent = info.app_found ? info.app_path : 'Not detected in /Applications';
    document.getElementById('cemu-dir-status').textContent = info.profiles_dir;
    document.getElementById('cemu-botw-status').textContent = info.botw_profile_exists ? 'Installed' : 'Missing';
    document.getElementById('cemu-slot0-status').textContent = info.controller0_exists ? 'Installed' : 'Missing';
  } catch (err) {
    setToast(`Cemu scan failed: ${err}`, true);
  }
}

async function runDiagnostics() {
  try {
    const d = await invoke('get_diagnostics');
    document.getElementById('d-os').textContent = `${d.os} (${d.arch})`;
    document.getElementById('d-py').textContent = d.python_version || 'Missing';
    document.getElementById('d-pynput').textContent = d.pynput_ok ? 'Installed' : 'Missing';
    document.getElementById('d-quartz').textContent = d.quartz_ok ? 'Available' : 'Unavailable';
    document.getElementById('d-udp').textContent = d.udp_port_free || bridgeRunning ? 'Ready (26760)' : 'In Use';
  } catch (err) {
    setToast(`Diagnostics error: ${err}`, true);
  }
}

window.addEventListener('DOMContentLoaded', async () => {
  // Navigation
  document.querySelectorAll('.nav-item').forEach((item) => {
    item.addEventListener('click', () => {
      document.querySelectorAll('.nav-item').forEach((n) => {
        n.classList.remove('active');
        n.setAttribute('aria-selected', 'false');
      });
      document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
      item.classList.add('active');
      item.setAttribute('aria-selected', 'true');
      document.getElementById(`view-${item.dataset.tab}`).classList.add('active');
    });
  });

  // Load config
  try {
    config = await invoke('get_config');
    renderAllBindings();
    populateMouseUI();
  } catch (err) {
    setToast(`Failed to load config: ${err}`, true);
  }

  // Initialize 3D Controller
  const mount = document.getElementById('controller-3d-mount');
  controller3d = new Controller3D(mount, {
    onSelect: (data) => selectInInspector(data.group, data.key),
    onHover: (data) => {
      const readout = document.getElementById('hover-readout');
      if (!data) {
        readout.textContent = 'Hover a button on the 3D controller';
        return;
      }
      const bound = config?.[data.group]?.[data.key] || '-';
      readout.textContent = `${data.label} — bound to [${bound}]`;
    },
    onWebGLUnavailable: () => {
      mount.classList.add('hidden');
      document.getElementById('controller-fallback').classList.remove('hidden');
    },
  });

  document.getElementById('btn-reset-camera').addEventListener('click', () => {
    if (controller3d) controller3d.resetView();
  });

  document.getElementById('btn-insp-capture').addEventListener('click', () => {
    if (selectedInspector) {
      startListening(selectedInspector.group, selectedInspector.key);
    }
  });

  // Key capture listeners
  window.addEventListener('keydown', (e) => {
    if (!activeBindTarget) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code === 'Escape') {
      cancelListening();
      setToast('Rebind cancelled');
      return;
    }
    const token = eventToToken(e);
    if (token) commitBinding(token);
  }, true);

  window.addEventListener('mousedown', (e) => {
    if (!activeBindTarget) return;
    e.preventDefault();
    e.stopPropagation();
    const token = eventToToken(e);
    if (token) commitBinding(token);
  }, true);

  window.addEventListener('contextmenu', (e) => {
    if (activeBindTarget) e.preventDefault();
  });

  // Mouse Lab live sliders
  for (const [id, key, dec] of SLIDER_MAP) {
    document.getElementById(id).addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      document.getElementById(`val-${id}`).textContent = val.toFixed(dec);
      config.mouse[key] = val;
      config.mouse.preset = 'custom';
      updatePresetHighlight('custom');
      drawResponseCurve();
      scheduleConfigSave('Mouse tuning updated');
    });
  }

  document.getElementById('m-tick_hz').addEventListener('input', (e) => {
    const val = parseInt(e.target.value, 10);
    document.getElementById('val-m-tick_hz').textContent = String(val);
    config.tick_rate_hz = val;
    scheduleConfigSave('Polling rate updated');
  });

  for (const [id, key] of [
    ['m-invert_x', 'invert_x'],
    ['m-invert_y', 'invert_y'],
    ['m-focus_unlock', 'unlock_on_focus_loss'],
  ]) {
    document.getElementById(id).addEventListener('change', (e) => {
      config.mouse[key] = e.target.checked;
      scheduleConfigSave('Mouse option updated');
    });
  }

  document.querySelectorAll('#preset-buttons .seg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.preset;
      if (MOUSE_PRESETS[name]) {
        Object.assign(config.mouse, MOUSE_PRESETS[name]);
      }
      config.mouse.preset = name;
      populateMouseUI();
      await persistConfig(`Applied ${name} preset`);
    });
  });

  document.getElementById('btn-reset-mouse').addEventListener('click', async () => {
    config.mouse = structuredClone(DEFAULT_CONFIG.mouse);
    config.tick_rate_hz = DEFAULT_CONFIG.tick_rate_hz;
    populateMouseUI();
    await persistConfig('Reset mouse settings to defaults');
  });

  document.getElementById('btn-reset-defaults').addEventListener('click', async () => {
    config = structuredClone(DEFAULT_CONFIG);
    renderAllBindings();
    populateMouseUI();
    await persistConfig('Reset all bindings & mouse settings');
  });

  // Import / Export JSON
  document.getElementById('btn-export-cfg').addEventListener('click', async () => {
    try {
      const raw = await invoke('export_config');
      await navigator.clipboard.writeText(raw);
      setToast('Exported config.json to clipboard');
    } catch (err) {
      setToast(`Export failed: ${err}`, true);
    }
  });

  document.getElementById('btn-import-cfg').addEventListener('click', () => {
    document.getElementById('import-textarea').value = JSON.stringify(config, null, 2);
    document.getElementById('import-modal').classList.remove('hidden');
  });
  document.getElementById('btn-import-cancel').addEventListener('click', () => {
    document.getElementById('import-modal').classList.add('hidden');
  });
  document.getElementById('btn-import-apply').addEventListener('click', async () => {
    try {
      const raw = document.getElementById('import-textarea').value;
      config = await invoke('import_config', { jsonStr: raw });
      renderAllBindings();
      populateMouseUI();
      document.getElementById('import-modal').classList.add('hidden');
      setToast('Imported configuration');
    } catch (err) {
      setToast(`Import failed: ${err}`, true);
    }
  });

  // Bridge Start/Stop
  document.getElementById('btn-toggle-bridge').addEventListener('click', async () => {
    try {
      if (bridgeRunning) {
        await invoke('stop_bridge');
        setToast('Bridge stopped');
      } else {
        await invoke('start_bridge');
        setToast('Bridge started');
      }
      await refreshStatus();
    } catch (err) {
      setToast(`Bridge error: ${err}`, true);
    }
  });

  // Cemu & Diagnostics
  document.getElementById('btn-refresh-cemu').addEventListener('click', scanCemu);
  document.getElementById('btn-auto-cemu').addEventListener('click', async () => {
    try {
      const msg = await invoke('auto_setup_cemu');
      document.getElementById('cemu-action-msg').textContent = msg;
      await scanCemu();
      setToast('Cemu profile installed');
    } catch (err) {
      setToast(`Cemu setup failed: ${err}`, true);
    }
  });

  document.getElementById('btn-run-diag').addEventListener('click', runDiagnostics);
  document.getElementById('btn-copy-logs').addEventListener('click', async () => {
    await navigator.clipboard.writeText(document.getElementById('log-box').textContent);
    setToast('Logs copied to clipboard');
  });

  await Promise.all([scanCemu(), runDiagnostics(), refreshStatus()]);
  setInterval(refreshStatus, 200);
});
