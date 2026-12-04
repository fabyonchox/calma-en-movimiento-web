import * as THREE from './libs/three.module.min.js';
import { FairScene } from './feria_escena.js';
import { Guide, GuideVoice } from './guia.js';
import { Sfx } from './sfx.js';
import { Spatial } from './audio3d.js';
import { buildHandVisuals, updateHandBones, setHandLook } from './manos.js';
import { SpaceScene } from './espacio.js';
import { LandscapeScene } from './paisaje360.js';
import { BreathScene } from './respira.js';
import { NatureAmbience } from './musica.js';
import { grassTexture, barkTexture, leafTexture, stoneTexture, waterTexture, wickerTexture, softShadow, organicSphere, addClouds, addGrassTufts, tintGround, addHorizon, addMeadowFlowers } from './ambiente.js';
import {
  DEFAULTS, ZONES, SIZES, MESSAGES, normalizeConfig, mergeConfig, REMOTE_KEYS, effectiveDistances, pickTarget,
  horizontalDistance, distance, formatTime, newRecord, buildCSV, buildSummary, sustainedReach,
  MEASURE_LABELS, MEASURE_KEY, sustainedPeak, validateMeasure, buildMeasure, describeMeasure,
  APPLE_SPEEDS, APPLE_GROUND_Y, moveWaypoint, stepToward, stepApple, fallStep, fallStart, warnShake,
} from './logic.js';
import { VRPanel } from './vrui.js';
import { Critters } from './critters.js';
import { HeadsetSyncClient } from './sync-client.js';

const $ = (id) => document.getElementById(id);
const STORE_KEY = 'cem_sessions_v1';
const CFG_KEY = 'cem_config_v1';
const SETTLE_MS = 1200;
const DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug');
const f2 = (n) => n.toFixed(2);
const ORB_COLORS = [0xfff3a0, 0xa0e3ff, 0xa8f0cf]; // amarillo claro, celeste, verde menta

let renderer, scene, camera, anchor, menuPanel, hudPanel, orb, popRing, session, audioCtx, ambient;
let critters = null; // animalitos de la pantalla de espera
let fairScene = null; // escenario Feria de juegos
let guide = null; // guía: luz con carita que acompaña al paciente
let sfx = null; // sonidos de interacción
let spatial = null; // audio 3D (posición de cada sonido + cabeza del paciente)
let breathScene = null; // Respira: estrella que respira y pajaritos (relajación)
let hemiLight = null; let sunLight = null; // luces (Respira las atenúa a un atardecer)
let treeGroup, basketGroup, targetAppleGroup, harvestedApplesGroup, basketRimGlow;
const baskets = []; // canasto izquierdo y derecho

let syncClient = null;
let lastMetricsBroadcast = 0;
let lastBroadcastedPhase = null;

function broadcastState() {
  if (!syncClient) return;
  const pm = phaseModel();
  syncClient.sendState(S.phase, pm.model, S.cfg ? S.cfg.gameMode : 'apples');
}

// Configuración activa en el visor (solo los campos que la tablet puede cambiar).
function activeConfig() {
  const out = {};
  if (S.cfg) REMOTE_KEYS.forEach((k) => { out[k] = S.cfg[k]; });
  return out;
}

// Qué manos ve el visor en este momento (para que el evaluador sepa si la mano de trabajo está detectada).
function handsSeen() {
  const seen = { left: false, right: false };
  for (const c of controllers) {
    const side = ctrlSide(c);
    const active = !!((c.hand && c.hand.visible) || (c.grip && c.grip.visible));
    if (active && (side === 'left' || side === 'right')) seen[side] = true;
  }
  return seen;
}

function broadcastMetrics() {
  if (!syncClient) return;
  syncClient.sendMetrics({
    phase: S.phase,
    sessionEnded: S.phase === 'idle' && S.ended,
    endReason: S.endReason || '',
    config: activeConfig(),
    handsSeen: handsSeen(),
    inVR: !!session,
    resolved: S.resolved,
    hits: S.hits,
    spawned: S.spawned,
    reps: S.cfg ? S.cfg.reps : DEFAULTS.reps,
    minutes: S.cfg ? S.cfg.minutes : DEFAULTS.minutes,
    activeSec: S.activeMs / 1000,
    maxReach: S.maxReach,
    avgReach: S.hits ? S.reachSum / S.hits : 0,
    painBefore: S.rec ? S.rec.painBefore : null,
    painAfter: S.rec ? S.rec.painAfter : null,
    satisfaction: S.rec ? S.rec.satisfaction : null,
    pauses: S.pauses,
    adverse: S.rec ? S.rec.adverse : null,
    uid: S.rec ? S.rec.uid : '',
    comfortReach: S.reach || null,
    measures: S.measures || {},
    reactAvgMs: S.reactTimes && S.reactTimes.length ? S.reactTimes.reduce((a, b) => a + b, 0) / S.reactTimes.length : 0,
    reactN: S.reactTimes ? S.reactTimes.length : 0,
    version: APP_VERSION,
  });
}

let fireflies = null;
let sparkPoints = null;
const SPARK_COUNT = 16;
const sparkVel = [];
let initialized = false;
let last = performance.now();
const controllers = [];
const hands = [];
const raycaster = new THREE.Raycaster();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

const S = {
  phase: 'idle', // idle settle calib painBefore ready play pause painAfter satisfaction adverse results bye
  cfg: null, rec: null, runRecords: [], committed: false,
  hasFloor: true, eyeH: 1.2, reach: null, measures: {}, calibHint: '', dist: null,
  activeMs: 0, spawned: 0, resolved: 0, hits: 0, pauses: 0, reachSum: 0, maxReach: 0,
  target: null, prevPos: null, age: 0, popT: -1, popDur: 0.3, nextSpawnAt: 0, msgIdx: 0,
  endedEarly: false, endReason: '', settleUntil: 0, byeAt: 0, ended: false, orbOpacity: 0.95,
  targetPoints: [], sparkT: -1,
  heldApple: null, droppingApple: null, harvestedCount: 0, basketPos: new THREE.Vector3(),
};

/* ================= Pantalla 2D del kinesiólogo ================= */

function loadRecords() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); } catch (e) { return []; }
}
function saveRecords(all) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); } catch (e) { /* sin almacenamiento */ }
}

const FIELDS = ['gameMode', 'code', 'zone', 'side', 'position', 'minH', 'maxH', 'minD', 'maxD', 'lateral', 'reps', 'minutes', 'size', 'dwell', 'feedback'];
const CHECKS = ['ambient', 'limitReach'];

function readForm() {
  if (!$('zone')) {
    return S.cfg || normalizeConfig();
  }
  const raw = {};
  FIELDS.forEach((k) => { if ($(k)) raw[k] = $(k).value; });
  CHECKS.forEach((k) => { if ($(k)) raw[k] = $(k).checked; });
  return raw;
}

function writeForm(cfg) {
  if (!$('zone')) return;
  FIELDS.forEach((k) => { if ($(k)) $(k).value = cfg[k]; });
  CHECKS.forEach((k) => { if ($(k)) $(k).checked = cfg[k]; });
  if ($('repsOut')) $('repsOut').textContent = cfg.reps;
  if ($('dwellOut')) $('dwellOut').textContent = cfg.dwell + ' s';
}

function initForm() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(CFG_KEY) || '{}'); } catch (e) { saved = {}; }
  delete saved.code;
  S.cfg = normalizeConfig(saved);

  if ($('zone')) {
    ZONES.forEach((z) => { const o = document.createElement('option'); o.value = z; o.textContent = z; $('zone').appendChild(o); });
    writeForm(S.cfg);
    if ($('reps') && $('repsOut')) $('reps').addEventListener('input', () => { $('repsOut').textContent = $('reps').value; });
    if ($('dwell') && $('dwellOut')) $('dwell').addEventListener('input', () => { $('dwellOut').textContent = $('dwell').value + ' s'; });
    if ($('consent') && $('enterBtn')) $('consent').addEventListener('change', () => { $('enterBtn').disabled = !$('consent').checked; });
    if ($('copyBtn')) $('copyBtn').addEventListener('click', copySummary);
    if ($('downloadBtn')) $('downloadBtn').addEventListener('click', downloadCSV);
    if ($('clearBtn')) $('clearBtn').addEventListener('click', () => {
      if (confirm('¿Borrar el historial de sesiones guardado en este dispositivo? Descarga el CSV antes si lo necesitas.')) {
        saveRecords([]);
        refreshCounts();
      }
    });
  }

  if ($('enterBtn')) {
    $('enterBtn').disabled = false;
    $('enterBtn').addEventListener('click', enterVR);
  }

  refreshCounts();

  // Inicializar cliente WebSocket invisible para el paciente
  if (!syncClient) {
    syncClient = new HeadsetSyncClient({
      onCommand: (buttonId, isRemote) => {
        onButton(buttonId, null, isRemote);
        chime();
      },
      onConfigUpdate: (newCfg) => {
        const wasApples = S.cfg ? S.cfg.gameMode === 'apples' : true;
        const wasMode = S.cfg ? S.cfg.gameMode : 'apples';
        const wasSide = S.cfg ? S.cfg.side : 'right';
        // La tablet manda: solo se aceptan los campos permitidos y se normalizan (rangos, textos válidos).
        S.cfg = mergeConfig(S.cfg, newCfg);
        try { localStorage.setItem(CFG_KEY, JSON.stringify({ ...S.cfg, code: '' })); } catch (e) { /* ok */ }
        // El registro de la sesión en curso debe reflejar lo realmente programado.
        if (S.rec && !S.committed) {
          ['zone', 'side', 'position', 'gameMode', 'minutes', 'reps'].forEach((k) => { S.rec[k] = S.cfg[k]; });
        }
        if (S.reach) S.dist = effectiveDistances(S.cfg, S.reach);

        const isApples = S.cfg.gameMode === 'apples';
        // Feria: se rearma con el lado/tamaño nuevos, pero nunca en pleno juego (se cambia al terminar).
        if (isFair() && !['idle', 'settle', 'play', 'pause'].includes(S.phase)) layoutFair();
        if (wasMode !== S.cfg.gameMode && (wasMode === 'fair' || isFair()) && S.phase === 'play') {
          // Cambiar desde o hacia la feria a mitad del juego: se cierra la ronda limpiamente.
          if (fairScene) fairScene.clear();
          if (isFair() && !layoutFair()) S.cfg.gameMode = wasMode;
          else if (isFair()) fairScene.start();
        }
        if (wasApples !== isApples) {
          if (treeGroup) treeGroup.visible = isApples;
          if (basketGroup) basketGroup.visible = isApples;
          if (targetAppleGroup) targetAppleGroup.visible = false;
          if (orb) orb.visible = false;
          S.target = null;
          S.popT = -1;
          S.nextSpawnAt = performance.now() + 500;
        }
        // Si la tablet cambió la actividad o el lado mientras el paciente está en "listo", el guía lo vuelve a explicar.
        if (guide && S.phase === 'ready' && (wasMode !== S.cfg.gameMode || wasSide !== S.cfg.side)) { guide.clear(); guideInstruction(); }

        broadcastState();
        broadcastMetrics();
        if (syncClient) syncClient.sendConfigApplied(activeConfig());
      },
      onRequestSync: () => {
        broadcastState();
        broadcastMetrics();
      },
      onSessionReset: () => {
        // La tablet pidió partir de cero. Nunca se borra una sesión en curso: solo si el visor está fuera de VR.
        if (S.phase !== 'idle' || !S.cfg) return;
        resetCounters();
        S.ended = false;
        S.endReason = '';
        broadcastMetrics();
        broadcastState();
      },
    });
    syncClient.connect();
  }
}

function setStatus(msg) { if ($('status')) $('status').textContent = msg; }
function refreshCounts() { if ($('storedCount')) $('storedCount').textContent = String(loadRecords().length); }

function downloadCSV() {
  const blob = new Blob([buildCSV(loadRecords())], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'calma_en_movimiento_metricas.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function copySummary() {
  if (!$('summaryText')) return;
  try {
    await navigator.clipboard.writeText($('summaryText').value);
    $('copyBtn').textContent = 'Copiado';
  } catch (e) {
    $('summaryText').select();
    $('copyBtn').textContent = 'Selecciona y copia manualmente';
  }
}

function drawReachMap(points, reach) {
  const canvas = $('reachCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const cx = W / 2;
  const cy = H - 35;
  const scale = 220; // 1 metro = 220 px

  // Círculos concéntricos de distancia
  [0.4, 0.8, 1.2].forEach((r) => {
    ctx.strokeStyle = 'rgba(82, 107, 100, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r * scale, Math.PI, 0, false);
    ctx.stroke();

    ctx.fillStyle = 'rgba(82, 107, 100, 0.65)';
    ctx.font = '11px sans-serif';
    ctx.fillText(r.toFixed(1) + ' m', cx + 4, cy - r * scale + 12);
  });

  // Arco del alcance confortable
  if (reach) {
    ctx.strokeStyle = 'rgba(30, 123, 94, 0.6)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(cx, cy, reach * scale, Math.PI, 0, false);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Posición del paciente
  ctx.fillStyle = '#1e7b5e';
  ctx.beginPath();
  ctx.arc(cx, cy, 7, 0, Math.PI * 2);
  ctx.fill();

  // Puntos alcanzados y no alcanzados
  points.forEach((p) => {
    const px = cx + p.x * scale;
    const py = cy + p.z * scale;
    ctx.fillStyle = p.hit ? '#38b88f' : '#f0be5c';
    ctx.beginPath();
    ctx.arc(px, py, p.hit ? 6 : 4.5, 0, Math.PI * 2);
    ctx.fill();

    if (p.hit) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  });

  // Leyenda
  ctx.font = '12px sans-serif';
  ctx.fillStyle = '#38b88f';
  ctx.beginPath(); ctx.arc(16, 18, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'var(--ink, #142823)';
  ctx.fillText('Alcanzado', 28, 22);

  ctx.fillStyle = '#f0be5c';
  ctx.beginPath(); ctx.arc(110, 18, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'var(--ink, #142823)';
  ctx.fillText('No tocado', 122, 22);
}

function showResults2D() {
  if (!$('resultsBody')) return;
  const tb = $('resultsBody');
  tb.textContent = '';
  S.runRecords.forEach((r, i) => {
    const tr = document.createElement('tr');
    const cells = [
      String(i + 1), r.time, r.hits + ' de ' + r.spawned, formatTime(r.activeSec),
      r.painBefore === null ? '-' : r.painBefore, r.painAfter === null ? '-' : r.painAfter,
      r.satisfaction === null ? '-' : r.satisfaction, r.adverse === null ? '-' : r.adverse ? 'Sí' : 'No',
    ];
    cells.forEach((v) => { const td = document.createElement('td'); td.textContent = String(v); tr.appendChild(td); });
    tb.appendChild(tr);
  });
  const lastRec = S.runRecords[S.runRecords.length - 1];
  if ($('adverseDesc')) $('adverseDesc').value = lastRec ? lastRec.adverseDesc : '';
  if ($('summaryText')) $('summaryText').value = lastRec ? buildSummary(lastRec) : 'No se registraron datos en esta ocasión.';
  if ($('copyBtn')) $('copyBtn').textContent = 'Copiar resumen para la ficha';
  if ($('resultsSection')) $('resultsSection').hidden = false;
  refreshCounts();

  if (lastRec) {
    if ($('chipHits')) $('chipHits').textContent = lastRec.hits + ' / ' + lastRec.spawned;
    if ($('chipTime')) $('chipTime').textContent = formatTime(lastRec.activeSec);
    if ($('chipReach')) $('chipReach').textContent = (lastRec.maxReach ? lastRec.maxReach.toFixed(2) : '0.00') + ' m';
    if ($('chipPain')) {
      if (lastRec.painBefore !== null && lastRec.painAfter !== null) {
        const diff = lastRec.painAfter - lastRec.painBefore;
        if (diff < 0) {
          $('chipPain').textContent = diff + ' (Alivio)';
          $('chipPain').style.color = '#38b88f';
        } else if (diff === 0) {
          $('chipPain').textContent = '0 (Estable)';
          $('chipPain').style.color = '#1e7b5e';
        } else {
          $('chipPain').textContent = '+' + diff + ' (Aumento)';
          $('chipPain').style.color = diff >= 2 ? '#d9534f' : '#f0be5c';
        }
      } else {
        $('chipPain').textContent = '-';
        $('chipPain').style.color = 'var(--ink, #142823)';
      }
    }
  }

  if (lastRec && lastRec.targetPoints) {
    drawReachMap(lastRec.targetPoints, lastRec.comfortReach);
  }
  $('resultsSection').scrollIntoView();
}

/* ================= Retroalimentación Háptica ================= */

function triggerHaptic(duration = 40, intensity = 0.35) {
  if (!session || !session.inputSources) return;
  for (const source of session.inputSources) {
    if (source.gamepad && source.gamepad.hapticActuators && source.gamepad.hapticActuators.length > 0) {
      try {
        source.gamepad.hapticActuators[0].pulse(intensity, duration);
      } catch (e) { /* sin soporte háptico */ }
    }
  }
}

/* ================= Escena y Entorno 3D ================= */



/* ================= Sistema de Cosecha del Manzano Zen ================= */

function snapStem() {
  if (!audioCtx) return;
  try {
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(460, t);
    osc.frequency.exponentialRampToValueAtTime(150, t + 0.05);
    gain.gain.setValueAtTime(0.14, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.07);
  } catch (e) { /* audio protegido */ }
}

function thudBasket() {
  if (!audioCtx) return;
  try {
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.16);
    gain.gain.setValueAtTime(0.26, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.20);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.22);
  } catch (e) { /* audio protegido */ }
}

function addBranch(parent, mat, from, to, r0, r1) {
  const dir = new THREE.Vector3().subVectors(to, from);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(r1, r0, 1, 14);
  const m = new THREE.Mesh(geo, mat);
  m.scale.set(1, len, 1);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  m.position.copy(from).add(to).multiplyScalar(0.5);
  parent.add(m);
  return m;
}

// Manzana sin halo (decorativa o guardada en el canasto)
function makeAppleMesh(scale = 1) {
  const g = new THREE.Group();
  const geo = new THREE.SphereGeometry(0.06, 18, 14);
  geo.scale(1.0, 0.9, 1.0);
  g.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xd92534, roughness: 0.32, metalness: 0.08, emissive: 0x3a0508 })));
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.005, 0.03, 6), new THREE.MeshStandardMaterial({ color: 0x4a3319 }));
  stem.position.y = 0.06;
  g.add(stem);
  g.scale.setScalar(scale);
  return g;
}

// Copa ALTA (sobre 1,75 m) para que las manzanas cuelguen visibles debajo, nunca dentro del follaje
const CANOPY_BOTTOM = 1.8;

function buildAppleTree() {
  treeGroup = new THREE.Group();
  treeGroup.position.set(0, 0, -1.6);

  const trunkMat = new THREE.MeshLambertMaterial({ color: 0xd8c3ad, map: barkTexture(THREE, 0x7a5a3f) });
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.25, 2.1, 24), trunkMat);
  trunk.position.y = 1.05;
  treeGroup.add(trunk);
  treeGroup.add(softShadow(THREE, 1.5, 0.55)); // sombra suave del follaje sobre el pasto

  for (let r = 0; r < 4; r++) {
    const ang = (r * Math.PI) / 2 + 0.35;
    addBranch(treeGroup, trunkMat, new THREE.Vector3(0, 0.25, 0), new THREE.Vector3(Math.cos(ang) * 0.45, 0.0, Math.sin(ang) * 0.45), 0.08, 0.03);
  }

  // Ramas que se extienden hacia el paciente, por encima de la zona de alcance
  const top = new THREE.Vector3(0, 1.95, 0);
  [[0.75, 2.0, 0.9], [-0.75, 2.0, 0.9], [0, 2.05, 1.05], [0.6, 2.1, 0.2], [-0.6, 2.1, 0.2]].forEach(([x, y, z]) => {
    addBranch(treeGroup, trunkMat, top, new THREE.Vector3(x, y, z), 0.07, 0.035);
  });

  const leafMats = [0x488b4f, 0x5ba363, 0x3d7844].map((c) => new THREE.MeshLambertMaterial({ color: 0xffffff, map: leafTexture(THREE, c) }));
  const clusters = [
    [0, 2.55, 0, 0.75], [0.55, 2.4, 0.35, 0.55], [-0.55, 2.4, 0.35, 0.55],
    [0.7, 2.35, 0.9, 0.5], [-0.7, 2.35, 0.9, 0.5], [0, 2.4, 1.0, 0.55], [0, 2.75, 0.5, 0.6],
  ];
  clusters.forEach(([x, y, z, r], i) => {
    const s = organicSphere(THREE, r, leafMats[i % 3], { seed: i + 3, bump: 0.12 });
    s.scale.y = 0.75;
    s.position.set(x, Math.max(y, CANOPY_BOTTOM + r * 0.75), z);
    treeGroup.add(s);
  });

  // Manzanas decorativas colgando por FUERA del follaje (fuera del alcance, solo ambiente)
  const twigMat = new THREE.MeshLambertMaterial({ color: 0x4a3319 });
  [[0.9, 0.6], [-0.9, 0.55], [0.35, -0.2], [-0.4, -0.25], [1.1, 1.1], [-1.1, 1.05]].forEach(([x, z], i) => {
    const y = CANOPY_BOTTOM - 0.12 - (i % 3) * 0.06;
    const a = makeAppleMesh(0.8);
    a.position.set(x, y, z);
    treeGroup.add(a);
    addBranch(treeGroup, twigMat, new THREE.Vector3(x, y + 0.04, z), new THREE.Vector3(x, CANOPY_BOTTOM + 0.15, z), 0.004, 0.004);
  });

  anchor.add(treeGroup);
}

function buildOneBasket(x) {
  const group = new THREE.Group();
  const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.6, 28), new THREE.MeshLambertMaterial({ color: 0xa08a78, map: barkTexture(THREE, 0x584332) }));
  group.add(softShadow(THREE, 0.32, 0.5));
  stump.position.y = 0.3;
  group.add(stump);

  const rattan = new THREE.MeshStandardMaterial({ color: 0xffffff, map: wickerTexture(THREE, 0xb58451), roughness: 0.75, metalness: 0.0, side: THREE.DoubleSide });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.13, 0.22, 40, 1, true), rattan);
  body.position.y = 0.71;
  const bottom = new THREE.Mesh(new THREE.CircleGeometry(0.13, 24), rattan);
  bottom.rotation.x = -Math.PI / 2;
  bottom.position.y = 0.61;
  group.add(body, bottom);

  const rimMat = new THREE.MeshStandardMaterial({ color: 0xc9945b, roughness: 0.5 });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.016, 16, 64), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.82;
  group.add(rim);
  [-0.19, 0.19].forEach((hx) => {
    const h = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.008, 8, 16), rimMat);
    h.position.set(hx, 0.79, 0);
    h.rotation.y = Math.PI / 2;
    group.add(h);
  });

  const glow = new THREE.Mesh(
    new THREE.RingGeometry(0.12, 0.18, 32),
    new THREE.MeshBasicMaterial({ color: 0x56e2b6, transparent: true, opacity: 0.25, side: THREE.DoubleSide })
  );
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.83;
  group.add(glow);

  group.position.set(x, 0, -0.45);
  basketGroup.add(group);
  baskets.push({ group, glow, x, pos: new THREE.Vector3(x, 0.7, -0.45), count: 0 });
}

function buildBasket() {
  // Contenedor en el origen del anchor: sus hijos usan coordenadas del anchor
  basketGroup = new THREE.Group();
  buildOneBasket(-0.45); // izquierda
  buildOneBasket(0.45);  // derecha
  basketRimGlow = baskets[1].glow;
  harvestedApplesGroup = new THREE.Group();
  basketGroup.add(harvestedApplesGroup);
  anchor.add(basketGroup);
}

function buildTargetApple() {
  targetAppleGroup = new THREE.Group();
  const appleGeo = new THREE.SphereGeometry(0.06, 20, 16);
  appleGeo.scale(1.0, 0.9, 1.0);
  const body = new THREE.Mesh(appleGeo, new THREE.MeshStandardMaterial({ color: 0xe0293a, roughness: 0.3, metalness: 0.08, emissive: 0x4a0710 }));
  targetAppleGroup.add(body);

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.005, 0.03, 8), new THREE.MeshStandardMaterial({ color: 0x4a3319 }));
  stem.position.y = 0.06;
  targetAppleGroup.add(stem);

  const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.03, 3), new THREE.MeshStandardMaterial({ color: 0x40916c, roughness: 0.5 }));
  leaf.position.set(0.012, 0.068, 0);
  leaf.rotation.z = -0.9;
  targetAppleGroup.add(leaf);

  const aura = new THREE.Mesh(
    new THREE.SphereGeometry(0.09, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.3, depthWrite: false })
  );
  targetAppleGroup.add(aura);

  // Ramita vertical: hace que la manzana "cuelgue" de la copa
  const twigGeo = new THREE.CylinderGeometry(0.004, 0.004, 1, 6);
  twigGeo.translate(0, 0.5, 0);
  const twig = new THREE.Mesh(twigGeo, new THREE.MeshLambertMaterial({ color: 0x4a3319 }));
  twig.position.y = 0.07;
  targetAppleGroup.add(twig);

  targetAppleGroup.userData = { body, stem, leaf, aura, twig, radius: 0.07 };
  targetAppleGroup.visible = false;
  anchor.add(targetAppleGroup);
}

function updateAppleTwig(y) {
  const tw = targetAppleGroup && targetAppleGroup.userData.twig;
  if (!tw) return;
  tw.scale.y = Math.max(0.04, CANOPY_BOTTOM + 0.1 - y - 0.07);
  tw.visible = true;
}

function isControllerGrasping(c) {
  if (!c) return false;
  // 1. Manos libres (Hand Tracking)
  if (c.hand && c.hand.visible && c.hand.joints) {
    if (c.hand.inputState && c.hand.inputState.pinching) return true;
    const th = c.hand.joints['thumb-tip'];
    const idx = c.hand.joints['index-finger-tip'];
    if (th && idx && th.visible && idx.visible) {
      if (th.position.distanceTo(idx.position) < 0.042) return true;
    }
    const mid = c.hand.joints['middle-finger-tip'];
    const wr = c.hand.joints['wrist'];
    if (mid && wr && mid.visible && wr.visible) {
      if (mid.position.distanceTo(wr.position) < 0.13) return true;
    }
    return false;
  }
  // 2. Mandos Touch
  return !!c.obj.userData.triggerPressed || !!c.obj.userData.gripPressed;
}

/* ================= Articulaciones y Modelos Visuales 3D ================= */

const _headPos = new THREE.Vector3();
function buildControllerVisual(g) {
  if (g.userData.built) return;
  g.userData.built = true;
  const group = new THREE.Group();

  // Mango ergonómico mate
  const handleGeo = new THREE.CylinderGeometry(0.015, 0.019, 0.12, 16);
  handleGeo.rotateX(-0.4);
  handleGeo.translate(0, -0.04, 0.02);
  const handleMat = new THREE.MeshStandardMaterial({
    color: 0x1d2722, roughness: 0.65, metalness: 0.2
  });
  group.add(new THREE.Mesh(handleGeo, handleMat));

  // Aro Zen luminoso
  const ringGeo = new THREE.TorusGeometry(0.042, 0.005, 12, 32);
  ringGeo.rotateX(0.5);
  ringGeo.translate(0, 0.015, -0.035);
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0x56e2b6, emissive: 0x247a61, emissiveIntensity: 0.75, roughness: 0.25
  });
  group.add(new THREE.Mesh(ringGeo, ringMat));

  // Joya de toque ámbar en la punta
  const gemGeo = new THREE.SphereGeometry(0.013, 16, 12);
  gemGeo.translate(0, 0.025, -0.065);
  const gemMat = new THREE.MeshStandardMaterial({
    color: 0xffd166, emissive: 0xb58014, emissiveIntensity: 0.85, roughness: 0.2
  });
  group.add(new THREE.Mesh(gemGeo, gemMat));

  const gemAura = new THREE.Mesh(
    new THREE.SphereGeometry(0.02, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.32, depthWrite: false })
  );
  gemAura.position.set(0, 0.025, -0.065);
  group.add(gemAura);

  g.add(group);
  g.userData.visual = group;
}

function initThree() {
  if (initialized) return;
  initialized = true;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.xr.enabled = true;
  Object.assign(renderer.domElement.style, {
    display: 'none', position: 'fixed', top: '0', left: '0', width: '100%', height: '100%', zIndex: '9999',
  });
  document.body.appendChild(renderer.domElement);

  window.addEventListener('resize', () => {
    if (!renderer) return;
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xd2ebed); // Cielo zen suave permanente
  scene.fog = new THREE.Fog(0xd2ebed, 14, 60);
  camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 120);

  // Iluminación natural suave
  hemiLight = new THREE.HemisphereLight(0xfff4dc, 0x7fa274, 1.15); // luz cálida
  scene.add(hemiLight);
  const sun = new THREE.DirectionalLight(0xffe7c2, 0.95); // sol de media tarde
  sun.position.set(5, 10, 3);
  scene.add(sun);
  sunLight = sun;

  const nScene = scene.children.length;
  buildSky();
  gardenEnv = scene.children.slice(nScene); // cielo y nubes

  anchor = new THREE.Group();
  scene.add(anchor);
  const nAnchor = anchor.children.length;
  buildEnvironment();
  buildGrassTufts();
  buildFireflies();
  gardenEnv.push(...anchor.children.slice(nAnchor)); // suelo, piedras, arroyo, árboles, pasto, luciérnagas
  buildSparks();

  menuPanel = new VRPanel(THREE, { width: 1.25, height: 0.78 });
  menuPanel.mesh.position.set(0, 1.15, -1.0);
  hudPanel = new VRPanel(THREE, { width: 0.6, height: 0.3 });
  hudPanel.mesh.position.set(0, 0.72, -1.1);
  hudPanel.mesh.rotation.x = -0.35;
  menuPanel.mesh.visible = false;
  hudPanel.mesh.visible = false;
  anchor.add(menuPanel.mesh, hudPanel.mesh);

  buildOrb();
  buildAppleTree();
  buildBasket();
  buildTargetApple();
  fairScene = new FairScene(THREE, anchor, fairHost());
  // Sonidos de interacción: se apagan si la retroalimentación es "solo visual"
  sfx = new Sfx(() => audioCtx, () => !!(S.cfg && S.cfg.feedback !== 'visual'));
  spatial = new Spatial(() => audioCtx, () => anchor, THREE.Vector3);
  sfx.spatial = spatial;
  guide = new Guide(THREE, anchor, {
    sfx,
    voice: new GuideVoice('audio/guia/'),
    enabled: () => !!(S.cfg && S.cfg.guide !== 'off'),
    progressEnabled: () => !!(S.cfg && S.cfg.guideProgress === 'on'),
  });
  breathScene = new BreathScene(THREE, anchor, {
    audioCtx: () => audioCtx,
    musicOn: () => !!(S.cfg && S.cfg.feedback !== 'visual'),
    sfx,
    onCycle: (n) => { S.spawned = n; if (guide && n % 4 === 0) guide.say('resp_bien_' + (1 + (n / 4 - 1) % 3), 'coach'); },
    onWord: (name) => {
      // Las primeras respiraciones, el guía las acompaña con la voz
      const w = { inhale: 'resp_inhala', exhale: 'resp_exhala', hold: 'resp_sosten' }[name];
      if (guide && w && breathScene.cycles < 3) guide.say(w, 'coach');
    },
    onStage: (st) => { if (st === 'birds' && guide) { guide.clear(); guide.say('pajaros_intro'); } },
    onBird: (n) => { S.hits = n; if (guide) guide.say('pajaro_' + (1 + (n - 1) % 3), 'coach'); broadcastMetrics(); },
  });
  critters = new Critters(THREE, anchor, {
    // Manos activas del paciente (punta del índice o mando) y si están pellizcando/agarrando
    hands: () => controllers.filter(ctrlActive).map((c, i) => {
      const p = handLocal(c);
      return { id: ctrlSide(c) || ('h' + i), p: { x: p.x, y: p.y, z: p.z }, grasp: isControllerGrasping(c) };
    }),
    eyeH: () => S.eyeH || 1.15,
    side: () => (S.cfg && S.cfg.side) || 'right',
    reach: () => S.reach || null, // la mesita queda dentro del alcance cómodo calibrado
    haptic: (ms, k) => triggerHaptic(ms, k),
  });
  for (let i = 0; i < 2; i++) {
    const h = new THREE.Group();
    h.add(
      new THREE.Mesh(new THREE.SphereGeometry(0.032, 20, 14), new THREE.MeshLambertMaterial({ color: 0xfff4d6, emissive: 0x7a6538 })),
      new THREE.Mesh(new THREE.SphereGeometry(0.055, 20, 14), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25, depthWrite: false }))
    );
    h.visible = false;
    anchor.add(h);
    hands.push(h);
  }

  for (let i = 0; i < 2; i++) {
    const c = renderer.xr.getController(i);
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]),
      new THREE.LineBasicMaterial({ color: 0x8ff0cb, transparent: true, opacity: 0.65 })
    );
    line.visible = false;
    c.add(line);
    c.userData.line = line;
    c.userData.hoverId = null;

    // Cursor luminoso de impacto en paneles
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.012, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0x56e2b6, transparent: true, opacity: 0.95 })
    );
    dot.visible = false;
    anchor.add(dot);
    c.userData.dot = dot;

    const g = renderer.xr.getControllerGrip(i);
    const hd = renderer.xr.getHand(i);

    buildControllerVisual(g);
    buildHandVisuals(hd);

    const defaultSide = i === 0 ? 'right' : 'left';
    c.userData.handedness = defaultSide;
    hd.userData.handedness = defaultSide;

    const ctrl = { obj: c, grip: g, hand: hd, handedness: defaultSide };
    controllers.push(ctrl);

    c.addEventListener('connected', (e) => {
      const h = e.data.handedness || defaultSide;
      c.userData.handedness = h;
      ctrl.handedness = h;
    });
    c.addEventListener('disconnected', () => { c.userData.handedness = null; ctrl.handedness = null; });
    c.addEventListener('selectstart', () => {
      c.userData.triggerPressed = true;
      onSelect(c, 'selectstart');
    });
    c.addEventListener('selectend', () => {
      c.userData.triggerPressed = false;
    });
    c.addEventListener('squeezestart', () => {
      c.userData.gripPressed = true;
      // No pausar por squeezestart: el agarre se usa para las manzanas
    });
    c.addEventListener('squeezeend', () => {
      c.userData.gripPressed = false;
    });

    hd.addEventListener('connected', (e) => {
      const h = e.data.handedness || defaultSide;
      hd.userData.handedness = h;
      ctrl.handedness = h;
      buildHandVisuals(hd);
    });
    hd.addEventListener('disconnected', () => { hd.userData.handedness = null; ctrl.handedness = null; });
    hd.addEventListener('pinchstart', () => onSelect(c, 'pinchstart'));

    scene.add(c);
    scene.add(g);
    scene.add(hd);
  }

  renderer.xr.addEventListener('sessionend', onSessionEnd);
  renderer.setAnimationLoop(loop);
}

// Domo de cielo con gradiente suave zen
let gardenEnv = []; // objetos del paisaje del jardín (se desvanecen en el viaje por el espacio)
let spaceScene = null;
let landscapeScene = null; // Respira 360: paisaje 360° con respiración guiada
let paisK = 0;
let spaceK = 0;
let gardenMats = null;
let gardenFadeShown = 1;
// a: 1 = jardín normal, 0 = jardín oculto. Se desvanece bajando la opacidad de sus materiales.
function setGardenFade(a) {
  if (Math.abs(a - gardenFadeShown) < 1e-4) return;
  if (!gardenMats) {
    const seen = new Map();
    gardenEnv.forEach((o) => o.traverse((n) => {
      const ms = n.material ? (Array.isArray(n.material) ? n.material : [n.material]) : [];
      ms.forEach((m) => { if (!seen.has(m)) seen.set(m, { o: m.opacity, t: m.transparent, d: m.depthWrite }); });
    }));
    gardenMats = seen;
  }
  const wasFull = gardenFadeShown >= 1;
  gardenFadeShown = a;
  gardenMats.forEach((orig, m) => {
    if (a >= 1) { m.opacity = orig.o; if (m.transparent !== orig.t) { m.transparent = orig.t; m.needsUpdate = true; } m.depthWrite = orig.d; return; }
    if (wasFull || !m.transparent) { if (!m.transparent) { m.transparent = true; m.needsUpdate = true; } }
    m.opacity = orig.o * a;
  });
  gardenEnv.forEach((o) => { o.visible = a > 0.01 ? (o.userData.wasVisible ?? (o.userData.wasVisible = o.visible)) : false; });
  if (a >= 1) gardenEnv.forEach((o) => { if (o.userData.wasVisible !== undefined) { o.visible = o.userData.wasVisible; delete o.userData.wasVisible; } });
}
let skyMaterial = null; // se oscurece suavemente en la etapa de la estrella (cielo de noche)
function buildSky() {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, '#8cc3df'); // Cenit celeste
  grad.addColorStop(0.45, '#bcdfe9'); // Cielo medio
  grad.addColorStop(0.8, '#eaf2ea'); // Horizonte suave
  grad.addColorStop(1.0, '#ffe8c6'); // Luz dorada cálida en el horizonte
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 256);

  const tex = new THREE.CanvasTexture(canvas);
  const skyGeo = new THREE.SphereGeometry(95, 32, 16);
  const skyMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false });
  skyMaterial = skyMat;
  const sky = new THREE.Mesh(skyGeo, skyMat);
  scene.add(sky);
  addClouds(THREE, scene); // nubes suaves y lejanas
}

function buildEnvironment() {
  // Pradera zen amplia
  const groundMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: grassTexture(THREE, 0x80b878), vertexColors: true });
  const groundGeo = new THREE.CircleGeometry(65, 96, 0, Math.PI * 2);
  // Más vértices para que las manchas de color se vean suaves
  const groundFine = new THREE.RingGeometry(0.01, 65, 160, 40);
  tintGround(THREE, groundFine);
  groundGeo.dispose();
  const ground = new THREE.Mesh(groundFine, groundMat);
  ground.rotation.x = -Math.PI / 2;
  anchor.add(ground);

  // Sendero de piedras de río suaves y redondeadas
  const stoneMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: stoneTexture(THREE, 0xc4cec6) });
  const stonePositions = [
    [0, -0.75, 0.28, 0.35], [0.38, -1.05, 0.24, 0.30], [-0.36, -1.15, 0.25, 0.32],
    [0.12, -1.45, 0.26, 0.33], [-0.28, -1.65, 0.22, 0.28], [0.42, -1.85, 0.26, 0.32], [-0.38, -2.05, 0.24, 0.30]
  ];
  stonePositions.forEach(([sx, sz, rx, rz], idx) => {
    const stone = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), stoneMat);
    stone.scale.set(rx, 0.05, rz);
    stone.position.set(sx, 0.02, sz);
    stone.rotation.y = idx * 0.8;
    anchor.add(stone);
  });

  // Farolillos zen japoneses de piedra (Tōrō) con luz cálida interior
  const lanternMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: stoneTexture(THREE, 0x9ba6a0) });
  const lanternLightMat = new THREE.MeshBasicMaterial({ color: 0xffe294 });
  [[-1.4, -1.7], [1.4, -1.9]].forEach(([lx, lz]) => {
    const lantern = new THREE.Group();
    // Base y poste
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.5, 20), lanternMat);
    lantern.add(softShadow(THREE, 0.3, 0.5));
    post.position.y = 0.25;
    // Caja de luz con ranura
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.20, 0.22), lanternMat);
    box.position.y = 0.58;
    // Núcleo de luz ámbar interior
    const innerLight = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 8), lanternLightMat);
    innerLight.position.y = 0.58;
    // Tejado cónico japonés
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.12, 4), lanternMat);
    roof.position.y = 0.74;
    roof.rotation.y = Math.PI / 4;
    lantern.add(post, box, innerLight, roof);
    lantern.position.set(lx, 0, lz);
    anchor.add(lantern);
  });

  // Estanque / Arroyo sereno curvado en el plano medio
  const creekMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: waterTexture(THREE, 0x62a49b), transparent: true, opacity: 0.8 });
  const creek = new THREE.Mesh(new THREE.PlaneGeometry(18, 4.5), creekMat);
  creek.rotation.x = -Math.PI / 2;
  creek.position.set(0, 0.01, -6.8);
  anchor.add(creek);

  // Rocas zen lisas de río
  const rockMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: stoneTexture(THREE, 0x808d87) });
  [[-2.0, -2.6, 0.45], [2.3, -2.8, 0.52], [-2.8, -4.4, 0.75], [3.3, -4.8, 0.85]].forEach(([rx, rz, s], i) => {
    const rock = organicSphere(THREE, s, rockMat, { seed: 20 + i, bump: 0.16 });
    rock.scale.set(1.3, 0.62, 1.1);
    rock.position.set(rx, s * 0.32, rz);
    anchor.add(rock);
    const sh = softShadow(THREE, s * 1.6, 0.45, 1.3, 1.1);
    sh.position.set(rx, 0.006, rz);
    anchor.add(sh);
  });

  // Colinas suaves en el horizonte
  const hillMat1 = new THREE.MeshLambertMaterial({ color: 0xffffff, map: leafTexture(THREE, 0x709f7a) });
  const hillMat2 = new THREE.MeshLambertMaterial({ color: 0xffffff, map: leafTexture(THREE, 0x628f6e) });
  [
    [-22, -32, 13, hillMat1], [8, -36, 16, hillMat2], [28, -29, 11, hillMat1],
    [-12, -45, 18, hillMat2], [20, -44, 15, hillMat1], [-32, -24, 10, hillMat2]
  ].forEach(([x, z, r, mat]) => {
    const h = organicSphere(THREE, r, mat, { seed: x + z, bump: 0.05, w: 40, h: 24 });
    h.position.set(x, -r * 0.58, z);
    anchor.add(h);
  });

  // Horizonte completo (cerros con bruma y bosque lejano en 360°) y flores silvestres en la pradera
  addHorizon(THREE, anchor);
  addMeadowFlowers(THREE, anchor, { avoid: (x, z) => (Math.abs(x) < 1.2 && z > -2.6 && z < 0.8) || (z < -4.3 && z > -9.3 && Math.abs(x) < 9.3) /* arroyo */ });

  // Árboles estilizados (mezcla de bosque verde y cerezo sakura)
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0xdcc8b2, map: barkTexture(THREE, 0x87674a) });
  const leafMatGreen1 = new THREE.MeshLambertMaterial({ color: 0xffffff, map: leafTexture(THREE, 0x5a9a62) });
  const leafMatGreen2 = new THREE.MeshLambertMaterial({ color: 0xffffff, map: leafTexture(THREE, 0x6bb075) });
  const leafMatSakura = new THREE.MeshLambertMaterial({ color: 0xffffff, map: leafTexture(THREE, 0xebb1c6) });

  const treeData = [
    [-3.8, -5.5, leafMatGreen1, 1.0],
    [-6.2, -8.0, leafMatGreen2, 1.2],
    [4.2, -6.0, leafMatSakura, 1.05],
    [6.8, -9.2, leafMatGreen1, 1.25],
    [-8.5, -4.5, leafMatSakura, 1.1],
    [8.2, -5.2, leafMatGreen2, 1.0],
    [0.0, -12.5, leafMatGreen1, 1.4],
    [-2.2, -15.0, leafMatSakura, 1.3],
    [3.5, -14.2, leafMatGreen2, 1.35],
  ];

  treeData.forEach(([tx, tz, lMat, scale]) => {
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12 * scale, 0.18 * scale, 1.6 * scale, 20), trunkMat);
    trunk.position.y = 0.8 * scale;
    tree.add(trunk);
    tree.add(softShadow(THREE, 1.3 * scale, 0.5));

    const seed = Math.round((tx + tz) * 10);
    const crown1 = organicSphere(THREE, 0.9 * scale, lMat, { seed: seed + 1, bump: 0.14 });
    crown1.position.y = 1.9 * scale;
    const crown2 = organicSphere(THREE, 0.7 * scale, lMat, { seed: seed + 2, bump: 0.14 });
    crown2.position.set(0.35 * scale, 2.2 * scale, 0.15 * scale);
    const crown3 = organicSphere(THREE, 0.65 * scale, lMat, { seed: seed + 3, bump: 0.14 });
    crown3.position.set(-0.35 * scale, 2.05 * scale, -0.2 * scale);
    tree.add(crown1, crown2, crown3);

    tree.position.set(tx, 0, tz);
    anchor.add(tree);
  });

  // Flores silvestres sutiles
  const flowerStemMat = new THREE.MeshLambertMaterial({ color: 0x48754c });
  const flowerPetalMat1 = new THREE.MeshLambertMaterial({ color: 0xb5a0d6 });
  const flowerPetalMat2 = new THREE.MeshLambertMaterial({ color: 0xfff6cf });
  const flowerPetalMat3 = new THREE.MeshLambertMaterial({ color: 0xf5bfb0 });
  const flowerCenterMat = new THREE.MeshLambertMaterial({ color: 0xf2c94c });

  [
    [-1.2, -1.8, flowerPetalMat1], [1.3, -2.0, flowerPetalMat2],
    [-1.6, -3.2, flowerPetalMat3], [1.8, -3.5, flowerPetalMat1],
    [-0.8, -4.2, flowerPetalMat2], [0.9, -4.8, flowerPetalMat3],
  ].forEach(([fx, fz, pMat]) => {
    const patch = new THREE.Group();
    for (let f = 0; f < 3; f++) {
      const ox = (f - 1) * 0.12;
      const oz = ((f % 2) - 0.5) * 0.1;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.22, 10), flowerStemMat);
      stem.position.set(ox, 0.11, oz);
      // Flor de 5 pétalos redondeados con centro amarillo
      const head = new THREE.Group();
      for (let k = 0; k < 5; k++) {
        const pet = new THREE.Mesh(new THREE.SphereGeometry(0.028, 16, 12), pMat);
        const a = (k / 5) * Math.PI * 2;
        pet.scale.set(1, 0.35, 0.6);
        pet.position.set(Math.cos(a) * 0.03, 0, Math.sin(a) * 0.03);
        pet.rotation.y = -a;
        head.add(pet);
      }
      head.add(new THREE.Mesh(new THREE.SphereGeometry(0.016, 14, 10), flowerCenterMat));
      head.position.set(ox, 0.23, oz);
      patch.add(stem, head);
    }
    patch.position.set(fx, 0, fz);
    anchor.add(patch);
  });
}

// Matas de pasto alrededor del paciente, sin tapar el sendero, las mesas ni el arroyo
function buildGrassTufts() {
  addGrassTufts(THREE, anchor, {
    count: 320, rMin: 1.0, rMax: 9,
    avoid: (x, z) => (Math.abs(x) < 0.75 && z < -0.4 && z > -2.4) // sendero de piedras y manzano
      || (z < -4.4 && z > -9.2) // arroyo
      || Math.hypot(x, z) < 1.0, // zona de juego cerca del paciente
  });
}

function buildFireflies() {
  const count = 45;
  const geom = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const basePos = [];
  const speeds = [];

  for (let i = 0; i < count; i++) {
    const x = (Math.random() - 0.5) * 5.5;
    const y = 0.5 + Math.random() * 2.2;
    const z = -0.6 - Math.random() * 4.2;
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    basePos.push({ x, y, z, phase: Math.random() * Math.PI * 2 });
    speeds.push(0.35 + Math.random() * 0.55);
  }
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255, 252, 210, 1.0)');
  grad.addColorStop(0.35, 'rgba(245, 225, 130, 0.7)');
  grad.addColorStop(1, 'rgba(210, 190, 80, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(canvas);

  const mat = new THREE.PointsMaterial({
    size: 0.08,
    map: tex,
    transparent: true,
    opacity: 0.75,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  fireflies = new THREE.Points(geom, mat);
  fireflies.userData = { basePos, speeds };
  anchor.add(fireflies);
}

function buildSparks() {
  const geom = new THREE.BufferGeometry();
  const pos = new Float32Array(SPARK_COUNT * 3);
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));

  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255, 255, 255, 1)');
  g.addColorStop(0.4, 'rgba(255, 235, 140, 0.9)');
  g.addColorStop(1, 'rgba(255, 205, 70, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(canvas);

  const mat = new THREE.PointsMaterial({
    size: 0.07,
    map: tex,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  sparkPoints = new THREE.Points(geom, mat);
  sparkPoints.visible = false;
  anchor.add(sparkPoints);
}

function triggerSparks(pos) {
  if (!sparkPoints) return;
  sparkPoints.position.copy(pos);
  const positions = sparkPoints.geometry.attributes.position.array;
  sparkVel.length = 0;
  for (let i = 0; i < SPARK_COUNT; i++) {
    positions[i * 3] = 0;
    positions[i * 3 + 1] = 0;
    positions[i * 3 + 2] = 0;
    const angle = Math.random() * Math.PI * 2;
    const speed = 0.28 + Math.random() * 0.38;
    sparkVel.push({
      vx: Math.cos(angle) * speed * 0.7,
      vy: 0.22 + Math.random() * 0.45,
      vz: Math.sin(angle) * speed * 0.7,
    });
  }
  sparkPoints.geometry.attributes.position.needsUpdate = true;
  sparkPoints.material.opacity = 0.95;
  sparkPoints.visible = true;
  S.sparkT = 0;
}

// Objetivo de luz ("Espíritu de Luz con pétalos orbitales bioluminiscentes")
function buildOrb() {
  orb = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color: ORB_COLORS[0], transparent: true }));
  const halo = new THREE.Mesh(new THREE.SphereGeometry(1.6, 24, 16), new THREE.MeshBasicMaterial({ color: ORB_COLORS[0], transparent: true, opacity: 0.24, depthWrite: false }));
  orb.add(body, halo);

  // Corona de pétalos orbitales
  const petalMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.38, depthWrite: false });
  const petalGroup = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2;
    const petal = new THREE.Mesh(new THREE.SphereGeometry(0.35, 10, 8), petalMat);
    petal.scale.set(0.6, 1.2, 0.2);
    petal.position.set(Math.cos(angle) * 1.35, Math.sin(angle) * 1.35, 0);
    petalGroup.add(petal);
  }
  orb.add(petalGroup);

  const ringGeom = new THREE.RingGeometry(0.8, 1.2, 24);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  popRing = new THREE.Mesh(ringGeom, ringMat);
  popRing.visible = false;
  orb.add(popRing);

  orb.userData = { body, halo, petalGroup, popRing, radius: 0.075 };
  orb.visible = false;
  anchor.add(orb);
}

function setOrbOpacity(k) {
  S.orbOpacity = k;
  orb.userData.body.material.opacity = k;
  orb.userData.halo.material.opacity = 0.24 * k;
  if (orb.userData.petalGroup) {
    orb.userData.petalGroup.children.forEach((p) => { p.material.opacity = 0.38 * k; });
  }
}

/* ================= Sesión WebXR ================= */

async function enterVR() {
  try {
    if (!navigator.xr || !(await navigator.xr.isSessionSupported('immersive-vr'))) {
      setStatus('Este navegador o dispositivo no permite realidad virtual (WebXR). Abre esta página en el navegador del Meta Quest.');
      return;
    }
    const cfg = normalizeConfig(readForm());
    writeForm(cfg);
    try { localStorage.setItem(CFG_KEY, JSON.stringify({ ...cfg, code: '' })); } catch (e) { /* ok */ }
    S.cfg = cfg;
    S.runRecords = [];
    S.reach = null; S.measures = {};
    initThree();
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') await audioCtx.resume();

    session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'hand-tracking'] });
    S.hasFloor = session.enabledFeatures ? session.enabledFeatures.includes('local-floor') : true;
    renderer.xr.setReferenceSpaceType(S.hasFloor ? 'local-floor' : 'local');
    session.addEventListener('visibilitychange', () => {
      if (session && session.visibilityState !== 'visible' && S.phase === 'play') pausePlay();
    });
    resetCounters();
    S.ended = false;
    S.endReason = '';
    if (guide) { guide.clear(); guide.welcomed = false; }
    await renderer.xr.setSession(session);
    const mainEl = document.querySelector('main');
    if (mainEl) mainEl.style.display = 'none';
    renderer.domElement.style.display = 'block';
    renderer.setSize(window.innerWidth, window.innerHeight);
    if ($('resultsSection')) $('resultsSection').hidden = true;
    startAmbient();
    placeAnchor();
    S.phase = 'settle';
    S.settleUntil = performance.now() + SETTLE_MS;
    setStatus('Sesión en curso. Si algo no se ve bien, quita el visor.');
  } catch (err) {
    console.error('Error al iniciar WebXR:', err);
    let msg = err && err.message ? err.message : String(err);
    if (!window.isSecureContext && location.protocol !== 'https:' && location.hostname !== 'localhost') {
      msg = 'WebXR requiere conexión HTTPS segura para el visor. Abre el enlace HTTPS o túnel.';
    }
    setStatus('No se pudo iniciar VR: ' + msg);
  }
}

function resetCounters() {
  if (fairScene) fairScene.clear();
  Object.assign(S, {
    rec: newRecord(S.cfg), committed: false, activeMs: 0, spawned: 0, resolved: 0, hits: 0, pauses: 0,
    reachSum: 0, maxReach: 0, target: null, prevPos: null, age: 0, popT: -1, nextSpawnAt: 0, msgIdx: 0, endedEarly: false, endReason: '',
    targetPoints: [], sparkT: -1,
    heldApple: null, droppingApple: null, harvestedCount: 0, repsDoneAt: 0, reactTimes: [],
  });
  if (orb) orb.visible = false;
  if (targetAppleGroup) targetAppleGroup.visible = false;
  baskets.forEach((b) => { b.count = 0; });
  if (harvestedApplesGroup) {
    while (harvestedApplesGroup.children.length > 0) {
      harvestedApplesGroup.remove(harvestedApplesGroup.children[0]);
    }
  }
  if (sparkPoints) sparkPoints.visible = false;
}

function commitRecord() {
  if (S.committed || !S.rec) return;
  const r = S.rec;
  if (S.spawned === 0 && r.satisfaction === null && !Object.keys(S.measures || {}).length) return;
  r.spawned = S.spawned;
  r.hits = S.hits;
  r.activeSec = S.activeMs / 1000;
  r.avgReach = S.hits ? S.reachSum / S.hits : 0;
  r.maxReach = S.maxReach;
  r.comfortReach = S.reach;
  r.measures = JSON.parse(JSON.stringify(S.measures || {}));
  r.pauses = S.pauses;
  r.endedEarly = S.endedEarly;
  r.endReason = S.endReason;
  r.targetPoints = S.targetPoints ? [...S.targetPoints] : [];
  S.committed = true;
  S.runRecords.push(r);
  const all = loadRecords();
  all.push(r);
  saveRecords(all);
}

function onSessionEnd() {
  const mainEl = document.querySelector('main');
  if (mainEl) mainEl.style.display = 'block';
  if (renderer) renderer.domElement.style.display = 'none';
  if (!S.committed && ['settle', 'calib', 'painBefore', 'ready', 'play', 'pause'].includes(S.phase)) {
    S.endedEarly = true;
    if (!S.endReason) S.endReason = 'removed';
  }
  commitRecord();
  stopAmbient();
  S.phase = 'idle';
  session = null;
  S.ended = true;
  setStatus('Sesión terminada.');
  showResults2D();
  // Avisar a la tablet que la sesión terminó (si no, seguiría mostrando la última pantalla del visor).
  lastBroadcastedPhase = 'idle';
  broadcastMetrics();
  broadcastState();
}

// keepYaw: no cambia hacia dónde mira el juego (lo usa el recentrado automático; solo ajusta posición y altura).
const RECENTER_PHASES = ['calib', 'painBefore', 'ready', 'pause', 'play'];

// Un solo botón: centra el juego en la posición, la dirección de la mirada y la ALTURA DE OJOS actuales del paciente.
// auto = true: lo dispara el visor solo (cambio de postura); conserva hacia dónde mira el juego.
function doRecenter(auto) {
  if (!RECENTER_PHASES.includes(S.phase) || S.heldApple || S.droppingApple) return false;
  if (auto && fairScene && fairScene.holding()) return false;
  placeAnchor(auto);
  // La feria y la mesita de comida dependen de la altura: se rearman con la altura nueva (salvo con una pelota en la mano).
  if (isFair() && !(fairScene && fairScene.holding())) layoutFair();
  if (critters) critters.refreshHeight();
  autoRecenter.since = 0;
  autoRecenter.lastAt = performance.now();
  broadcastState();
  return true;
}

// Recentrado automático: si el paciente cambia de postura (se sienta o se para) o se desplaza, y se mantiene así unos
// segundos, el juego se vuelve a centrar solo. Un movimiento pasajero (inclinarse a tomar algo) no lo dispara.
const AUTO_RECENTER = { dy: 0.2, dxz: 0.45, holdMs: 2500, cooldownMs: 6000 };
const autoRecenter = { since: 0, lastAt: 0 };
function checkAutoRecenter(now) {
  if (!RECENTER_PHASES.includes(S.phase) || !S.cfg || !session) { autoRecenter.since = 0; return; }
  if (S.heldApple || S.droppingApple || (fairScene && fairScene.holding())) { autoRecenter.since = 0; return; }
  if (now - autoRecenter.lastAt < AUTO_RECENTER.cooldownMs) return;
  const head = headLocal();
  const off = Math.abs(head.y - S.eyeH) > AUTO_RECENTER.dy || Math.hypot(head.x, head.z) > AUTO_RECENTER.dxz;
  if (!off) { autoRecenter.since = 0; return; }
  if (!autoRecenter.since) { autoRecenter.since = now; return; }
  if (now - autoRecenter.since >= AUTO_RECENTER.holdMs) doRecenter(true);
}

function placeAnchor(keepYaw = false) {
  camera.updateMatrixWorld(true);
  camera.getWorldPosition(tmpA);
  const d = camera.getWorldDirection(tmpB);
  const fallback = S.cfg.position === 'standing' ? 1.6 : 1.15;
  const yaw = keepYaw ? anchor.rotation.y : Math.atan2(-d.x, -d.z);
  anchor.position.set(tmpA.x, S.hasFloor ? 0 : tmpA.y - fallback, tmpA.z);
  anchor.rotation.set(0, yaw, 0);
  anchor.updateMatrixWorld(true);
  S.eyeH = tmpA.y - anchor.position.y;
  S.cfg.eyeH = S.eyeH; // Pasar altura real del paciente a la cinemática de spawn

  menuPanel.mesh.position.set(0, S.eyeH - 0.05, -1.0);
  if (guide) guide.place(S.eyeH);
  // Botón de Pausa arriba a la derecha y bien lateral: fuera del área de juego y del recorrido de los brazos,
  // para que no se pulse por accidente (la pausa ofrece "Finalizar sesión"). Se orienta hacia la cabeza.
  hudPanel.mesh.position.set(0.8, S.eyeH + 0.3, -0.95);
  hudPanel.mesh.rotation.order = 'YXZ';
  hudPanel.mesh.rotation.set(0.2, -Math.atan2(0.8, 0.95), 0);

  // Canastos a izquierda y derecha del paciente
  for (const b of baskets) {
    b.group.position.set(b.x, 0, -0.45);
    b.pos.set(b.x, 0.7, -0.45);
  }

  // Si hay objetivo activo en juego, reubicarlo frente al nuevo centro
  if (S.target && S.phase === 'play' && S.dist) {
    const newT = pickTarget(S.cfg, S.dist, null);
    if (newT) {
      S.target = newT;
      if (S.cfg.gameMode === 'apples' && targetAppleGroup) {
        targetAppleGroup.position.set(newT.pos.x, newT.pos.y, newT.pos.z);
        updateAppleTwig(newT.pos.y);
      } else if (orb) {
        orb.position.set(newT.pos.x, newT.pos.y, newT.pos.z);
      }
    }
  }
}

function toLocal(worldVec) {
  return anchor.worldToLocal(worldVec.clone());
}

function headLocal() {
  camera.updateMatrixWorld(true);
  camera.getWorldPosition(tmpA);
  return toLocal(tmpA);
}

// Lado ('left' | 'right') que informó el visor para este control, o null si no se conoce.
function ctrlSide(c) {
  const side = c.handedness || c.obj.userData.handedness || (c.hand && c.hand.userData.handedness) || null;
  return side === 'left' || side === 'right' ? side : null;
}

// ¿Está este control (mano o mando) siendo detectado ahora?
function ctrlActive(c) {
  return !!((c.hand && c.hand.visible) || (c.grip && c.grip.visible));
}

// Controles que trabajan según el lado configurado. Con "Bilateral" se usan las dos manos.
// Nunca se usa la mano del lado contrario: si el lado pedido no se detecta, solo se aceptan controles
// activos cuyo lado el visor no pudo identificar.
function handCtrls() {
  const want = S.cfg ? S.cfg.side : 'both';
  if (want === 'both') return controllers;
  const matched = controllers.filter((c) => ctrlSide(c) === want);
  if (matched.length > 0) return matched;
  return controllers.filter((c) => ctrlSide(c) === null && ctrlActive(c));
}

const tmpC = new THREE.Vector3();
const tmpD = new THREE.Vector3();
function trackedHand(c) {
  const h = c.hand;
  if (!h || !h.visible || !h.joints) return null;
  const a = h.joints['wrist'];
  const b = h.joints['middle-finger-phalanx-proximal'];
  return a && b && a.visible && b.visible ? { a, b } : null;
}

function usingHands() {
  return controllers.some((c) => c.hand && c.hand.visible);
}

function handLocal(c) {
  // En modo manos, el punto de alcance natural es la punta del dedo índice
  if (c.hand && c.hand.visible && c.hand.joints) {
    const tip = c.hand.joints['index-finger-tip'];
    if (tip && tip.visible) {
      tip.getWorldPosition(tmpC);
      return toLocal(tmpC);
    }
    const th = trackedHand(c);
    if (th) {
      th.a.getWorldPosition(tmpC);
      th.b.getWorldPosition(tmpD);
      tmpC.add(tmpD).multiplyScalar(0.5);
      return toLocal(tmpC);
    }
  }
  if (c.grip && c.grip.visible) {
    c.grip.getWorldPosition(tmpA);
    return toLocal(tmpA);
  }
  c.obj.getWorldPosition(tmpA);
  return toLocal(tmpA);
}

function getActiveTouchPoints() {
  const points = [];
  const list = handCtrls();

  for (const c of list) {
    // 1) Si la mano está en seguimiento activo (Hand Tracking)
    if (c.hand && c.hand.visible && c.hand.joints) {
      const joints = c.hand.joints;
      // Dedo índice (prioritario y más intuitivo para tocar la luz)
      const idxTip = joints['index-finger-tip'];
      if (idxTip && idxTip.visible) {
        idxTip.getWorldPosition(tmpC);
        points.push(toLocal(tmpC));
      }
      // Dedo pulgar
      const thTip = joints['thumb-tip'];
      if (thTip && thTip.visible) {
        thTip.getWorldPosition(tmpC);
        points.push(toLocal(tmpC));
      }
      // Dedo medio
      const midTip = joints['middle-finger-tip'];
      if (midTip && midTip.visible) {
        midTip.getWorldPosition(tmpC);
        points.push(toLocal(tmpC));
      }
      // Palma (centro entre muñeca y base de dedo medio)
      const wrist = joints['wrist'];
      const midProx = joints['middle-finger-phalanx-proximal'];
      if (wrist && midProx && wrist.visible && midProx.visible) {
        wrist.getWorldPosition(tmpC);
        midProx.getWorldPosition(tmpD);
        tmpC.add(tmpD).multiplyScalar(0.5);
        points.push(toLocal(tmpC));
      }
    }
    // 2) Si el mando está activo (Controllers)
    else if (c.grip && c.grip.visible) {
      // Centro del mando
      c.grip.getWorldPosition(tmpA);
      points.push(toLocal(tmpA));

      // Punta frontal del mando (hacia adelante en la dirección del mando)
      c.obj.getWorldPosition(tmpA);
      c.obj.getWorldDirection(tmpB);
      tmpA.addScaledVector(tmpB, 0.08);
      points.push(toLocal(tmpA));
    }
  }

  return points;
}

function getModeBadge() {
  const isHands = usingHands();
  return {
    text: (S.cfg && S.cfg.gameMode === 'apples' ? '🍎 MANZANO • ' : S.cfg && S.cfg.gameMode === 'fair' ? '🎪 FERIA • ' : '🌸 LUCES • ') + (isHands ? '🖐️ MANOS' : '🎮 MANDOS'),
    bg: isHands ? 'rgba(86, 226, 182, 0.22)' : 'rgba(255, 209, 102, 0.18)',
    border: isHands ? 'rgba(86, 226, 182, 0.6)' : 'rgba(255, 209, 102, 0.55)',
    color: isHands ? '#a8f5df' : '#ffe188'
  };
}

/* ================= Paneles y Botones In-VR ================= */

function painButtons(prefix, from, to) {
  const out = [];
  for (let i = from; i <= to; i++) out.push({ id: prefix + ':' + i, label: String(i) });
  return out;
}

function eyeLine() {
  return 'Altura de ojos detectada: ' + S.eyeH.toFixed(2).replace('.', ',') + ' m (luces entre ' +
    S.cfg.minH.toFixed(2).replace('.', ',') + ' y ' + S.cfg.maxH.toFixed(2).replace('.', ',') + ' m)';
}

// Las preguntas finales nunca bloquean: se puede omitir una pregunta o terminar sin responder (queda vacío, no 0).
const SURVEY_SKIP = [
  { id: 'skipQ', label: 'Omitir pregunta', secondary: true },
  { id: 'skip_survey', label: 'Omitir y finalizar', secondary: true },
];

function phaseModel() {
  const cfg = S.cfg;
  switch (S.phase) {
    case 'settle':
      return { panel: 'menu', model: { title: 'Un momento', lines: ['Siéntate cómodo/a y mira al frente.'] } };
    case 'calib': {
      // Mediciones de alcance (todas opcionales). Se piden desde la pantalla del terapeuta y quedan en la sesión y el perfil.
      const mm = S.measures || {};
      const tick = (t) => (mm[t] ? ' ✔' : '');
      const done = Object.keys(mm).map((t) => '✔ ' + MEASURE_LABELS[t] + ': ' + describeMeasure(t, mm[t]));
      return {
        panel: 'menu',
        model: {
          badge: getModeBadge(),
          title: 'Calibración de Alcance',
          lines: [
            'Mira al frente y mantén una postura relajada.',
            'Pide que lleve el brazo hasta donde sea cómodo y sin dolor y lo mantenga; luego pulsa el movimiento que mides (se toma el máximo sostenido de los últimos 4 s). Todos son opcionales.',
            eyeLine(),
            reachLine(),
            ...done,
            S.calibHint,
          ].filter(Boolean),
          lineSize: 30,
          buttons: [
            { id: 'reach', label: MEASURE_LABELS.frontal + tick('frontal') },
            { id: 'reachM:flexion', label: MEASURE_LABELS.flexion + tick('flexion'), secondary: true },
            { id: 'reachM:abduccion', label: MEASURE_LABELS.abduccion + tick('abduccion'), secondary: true },
            { id: 'cont', label: mm.frontal ? 'Continuar →' : 'Omitir medición', secondary: !mm.frontal },
          ],
          cols: 2,
        },
      };
    }
    case 'painBefore':
      return { panel: 'menu', model: { title: '¿Cuánto dolor o molestia tienes en este momento?', lines: ['0 = Sin ningún dolor        10 = Máximo dolor imaginable'], buttons: painButtons('painB', 0, 10), cols: 6 } };
    case 'ready': {
      const next = MODE_ORDER[(MODE_ORDER.indexOf(cfg.gameMode) + 1) % MODE_ORDER.length];
      const toggle = { id: 'toggleMode', label: 'Modo: ' + MODE_NAME[cfg.gameMode] + ' (Cambiar a ' + MODE_NAME[next] + ')', secondary: true };
      const how = cfg.gameMode === 'apples'
        ? 'Toma la manzana (pellizco o gatillo) y déjala en el canasto izquierdo o derecho.'
        : cfg.gameMode === 'fair'
          ? 'Toma una pelota de la bandeja (pellizco o gatillo) y lánzala para botar los tarros. Suéltala para lanzar.'
          : cfg.gameMode === 'breath'
            ? 'Sigue a la estrella con tu respiración. Después, mira hacia las luces para llamar a los pajaritos.'
            : 'Toca las luces mágicas con tus dedos o con el mando, a tu propio ritmo.';
      if (cfg.gameMode === 'fair' && S.fairOk === false) {
        return {
          panel: 'menu',
          model: {
            badge: getModeBadge(),
            title: 'La feria no cabe con este alcance',
            lines: ['Para que tarros y bandeja queden dentro de tu alcance cómodo se necesita un poco más de espacio.', 'Elige otra actividad.'],
            buttons: [toggle, { id: 'recalib', label: 'Medir el alcance otra vez', secondary: true }],
            cols: 1,
          },
        };
      }
      return {
        panel: 'menu',
        model: {
          badge: getModeBadge(),
          title: 'Gracias, todo listo para comenzar',
          lines: [how, 'No hay prisa. Puedes pausar o descansar cuando quieras.'],
          buttons: [{ id: 'start', label: 'Comenzar experiencia' }, toggle],
          cols: 1,
        },
      };
    }
    case 'play':
      // En el visor NO se muestra progreso ni tiempo: eso lo ve solo el evaluador en la tablet.
      // Queda un único botón de Pausa (la pausa ofrece "Continuar" y "Finalizar sesión").
      return {
        panel: 'hud',
        model: {
          title: '',
          titleSize: 22,
          lineSize: 26,
          lines: [cfg.gameMode === 'breath' && cfg.breathContent === 'paisaje' ? 'Respira con la luz, a tu ritmo.' : cfg.gameMode === 'breath' ? (breathScene && breathScene.stage === 'birds' ? 'Mira hacia la luz para llamar a los pajaritos.' : 'Sigue a la estrella con tu respiración.') : S.msgIdx === 0 && cfg.gameMode === 'fair' ? 'Toma una pelota y lánzala hacia los tarros.' : S.msgIdx === 0 && cfg.gameMode === 'apples' ? 'Toma la manzana y déjala en el canasto.' : MESSAGES[S.msgIdx]],
          buttons: [{ id: 'pause', label: 'Pausa', secondary: true }],
          cols: 1,
        },
      };
    case 'pause':
      return {
        panel: 'menu',
        model: {
          badge: getModeBadge(),
          title: 'Sesión en pausa',
          lines: ['Tómate el tiempo que necesites para respirar y descansar.', 'Si sientes fatiga o molestia, puedes finalizar la sesión de forma segura.'],
          buttons: [{ id: 'resume', label: 'Continuar' }, { id: 'finish', label: 'Finalizar sesión', secondary: true }],
          cols: 2,
        },
      };
    case 'painAfter':
      return { panel: 'menu', model: { title: 'Gracias por participar. ¿Cuánto dolor tienes ahora?', lines: ['0 = Sin ningún dolor        10 = Máximo dolor imaginable'], buttons: painButtons('painA', 0, 10).concat(SURVEY_SKIP), cols: 6 } };
    case 'satisfaction':
      return { panel: 'menu', model: { title: '¿Qué tan agradable y cómoda fue la experiencia?', lines: ['1 = Nada        5 = Muy agradable'], buttons: painButtons('sat', 1, 5).concat(SURVEY_SKIP), cols: 5 } };
    case 'adverse':
      return {
        panel: 'menu',
        model: {
          title: '¿Tuviste algún malestar?',
          lines: ['Por ejemplo mareo, náuseas, dolor de cabeza o aumento de molestia.'],
          buttons: [{ id: 'adv:no', label: 'No tuve malestar' }, { id: 'adv:yes', label: 'Tuve malestar', secondary: true }, { id: 'skip_survey', label: 'Omitir y finalizar', secondary: true }],
          cols: 2,
        },
      };
    case 'results': {
      const r = S.rec;
      const avg = S.hits ? S.reachSum / S.hits : 0;
      const m = (v) => v.toFixed(2).replace('.', ',') + ' m';
      return {
        panel: 'menu',
        model: {
          title: 'Resumen de tu sesión',
          lineSize: 28,
          lines: [
            'Objetivos alcanzados: ' + S.hits + ' de ' + S.spawned + '   ·   Tiempo activo: ' + formatTime(S.activeMs / 1000),
            'Alcance promedio: ' + m(avg) + '   ·   máximo: ' + m(S.maxReach),
            r.adverse ? 'Gracias por informarlo. Tu kinesiólogo revisará cómo te sientes.' : 'Gracias por participar. Cada movimiento cuenta.',
          ],
          buttons: [{ id: 'done', label: 'Finalizar' }, { id: 'again', label: 'Repetir sesión', secondary: true }],
          cols: 2,
        },
      };
    }
    case 'rest':
      // Sala de descanso: la sesión ya terminó y quedó guardada, pero el paciente sigue dentro del jardín.
      // El evaluador puede iniciar otra sesión desde la tablet sin que nadie tenga que volver a entrar a VR.
      return {
        panel: 'menu',
        model: {
          title: 'Sesión finalizada',
          lineSize: 28,
          lines: ['Gracias por participar. Puedes descansar con calma.', 'Tu kinesiólogo continuará contigo.'],
          buttons: [{ id: 'leave', label: 'Salir de realidad virtual', secondary: true }],
          cols: 1,
        },
      };
    case 'bye':
      return { panel: 'menu', model: { title: 'Sesión finalizada', lines: ['Puedes quitarte el visor con calma. Gracias por participar.'] } };
    default:
      return { panel: null, model: null };
  }
}

function rayHit(c, panel) {
  c.updateMatrixWorld(true);
  tmpA.setFromMatrixPosition(c.matrixWorld);
  tmpB.set(0, 0, -1).transformDirection(c.matrixWorld);
  raycaster.set(tmpA, tmpB);
  raycaster.far = 4;
  const hits = raycaster.intersectObject(panel.mesh, false);
  return hits.length ? { dist: hits[0].distance, uv: hits[0].uv, point: hits[0].point } : null;
}

// Paneles visibles en este momento (menú central y, durante el juego, el botón de pausa).
function visiblePanels() {
  return [menuPanel, hudPanel].filter((p) => p && p.mesh.visible);
}

// Panel apuntado por un rayo (el más cercano) y el botón bajo el punto de impacto.
function pickPanelHit(obj, panels) {
  let best = null;
  for (const panel of panels) {
    const hit = rayHit(obj, panel);
    if (hit && (!best || hit.dist < best.hit.dist)) best = { panel, hit };
  }
  if (!best) return null;
  return { panel: best.panel, hit: best.hit, id: best.panel.hit(best.hit.uv) };
}

// Seguro contra pulsaciones accidentales del botón de pausa: el rayo debe llevar un momento sobre el botón.
// (Al agarrar una manzana con pellizco, el rayo de la mano puede cruzar por casualidad el botón de pausa.)
const HUD_HOVER_MS = 350;
const hudHover = { id: null, since: 0 };

function updatePointers() {
  const panels = visiblePanels();
  const hoverMap = new Map(panels.map((p) => [p, null]));
  for (const c of controllers) {
    const best = panels.length ? pickPanelHit(c.obj, panels) : null;
    const hit = best ? best.hit : null;
    const id = best ? best.id : null;
    c.obj.userData.hoverId = id;
    const line = c.obj.userData.line;
    const dot = c.obj.userData.dot;

    // Solo mostrar rayo y punto láser si hay impacto o si estamos usando mandos
    const isHand = c.hand && c.hand.visible;
    line.visible = !!hit && (!isHand || hit.dist > 0.4);
    if (dot) dot.visible = !!hit;

    if (hit) {
      line.scale.z = hit.dist;
      if (dot) {
        dot.position.copy(hit.point);
      }
    }
    if (id) hoverMap.set(best.panel, id);

    // Toque directo con la punta del dedo índice en el menú flotante (Hand Tracking)
    if (isHand && c.hand.joints && menuPanel && menuPanel.mesh.visible) {
      const panel = menuPanel;
      const idxTip = c.hand.joints['index-finger-tip'];
      if (idxTip && idxTip.visible) {
        idxTip.getWorldPosition(tmpC);
        panel.mesh.updateMatrixWorld(true);
        panel.mesh.worldToLocal(tmpC);
        const halfW = (panel.mesh.geometry.parameters.width || 0.8) / 2;
        const halfH = (panel.mesh.geometry.parameters.height || 0.5) / 2;
        if (Math.abs(tmpC.x) <= halfW && Math.abs(tmpC.y) <= halfH && Math.abs(tmpC.z) < 0.07) {
          const uvX = tmpC.x / (halfW * 2) + 0.5;
          const uvY = tmpC.y / (halfH * 2) + 0.5;
          const directId = panel.hit({ x: uvX, y: uvY });
          if (directId) {
            hoverMap.set(panel, directId);
            if (Math.abs(tmpC.z) < 0.02) {
              const now = performance.now();
              if (now - (c.obj.userData.lastDirectTouch || -1e9) > 450) {
                c.obj.userData.lastDirectTouch = now;
                onButton(directId, c.obj);
                chime();
              }
            }
          }
        }
      }
    }
  }
  for (const [panel, h] of hoverMap) panel.setHover(h);
  const hh = hudPanel && hudPanel.mesh.visible ? hoverMap.get(hudPanel) : null;
  if (hh !== hudHover.id) { hudHover.id = hh; hudHover.since = performance.now(); }
}

function onSelect(c, src = 'select') {
  const panels = visiblePanels();
  if (!panels.length) return;
  const best = pickPanelHit(c, panels);
  const id = best ? best.id : null;
  if (!id) return;
  const now = performance.now();
  if (best.panel === hudPanel && !(hudHover.id === id && now - hudHover.since >= HUD_HOVER_MS)) return;
  if (now - (c.userData.lastSel || -1e9) < 450) return;
  c.userData.lastSel = now;
  triggerHaptic(25, 0.25);
  onButton(id, c);
}

// Otra sesión sin salir de VR. Solo desde el resumen o la sala de descanso: nunca borra una sesión en juego.
function startAnotherSession(recalibrate) {
  if (!['results', 'rest'].includes(S.phase)) return;
  commitRecord();
  resetCounters();
  baskets.forEach((b) => { b.count = 0; if (b.glow) b.glow.material.opacity = 0.2; });
  if (harvestedApplesGroup) {
    while (harvestedApplesGroup.children.length > 0) {
      harvestedApplesGroup.remove(harvestedApplesGroup.children[0]);
    }
  }
  S.ended = false;
  if (recalibrate) {
    // Paciente nuevo: se vuelve a medir el alcance cómodo.
    S.reach = null; S.measures = {};
    S.phase = 'calib';
  } else {
    S.phase = 'ready';
  }
}

// Fases en que la tablet puede recargar el visor sin perder datos de una sesión en curso
const RELOAD_OK_PHASES = ['idle', 'settle', 'calib', 'ready', 'results', 'rest', 'bye'];

// Recargar con la versión más nueva: guarda el registro, sale de VR, borra la copia sin internet y vuelve a cargar.
// La copia sin internet se vuelve a guardar sola al cargar la página nueva.
async function reloadFresh() {
  try { commitRecord(); } catch (e) { /* ok */ }
  try { if (session) await session.end(); } catch (e) { /* ok */ }
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if (window.caches) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith('calma-')).map((k) => caches.delete(k)));
    }
  } catch (e) { /* aunque falle, se recarga igual */ }
  const u = new URL(location.href);
  u.searchParams.set('v', Date.now().toString(36)); // evita que el navegador use una copia vieja
  location.replace(u.toString());
}

let lastButtonActionTime = 0;
function onButton(id, c, isRemote = false) {
  const now = performance.now();
  // Debounce exclusivo para Hand Tracking y mandos físicos. Comandos remotos ejecutan de inmediato.
  if (!isRemote) {
    if (now - lastButtonActionTime < 400) return;
    lastButtonActionTime = now;
  } else {
    lastButtonActionTime = now;
  }

  const [k, v] = id.split(':');
  switch (k) {
    case 'reach': measureType('frontal', c); break;
    case 'reachM': measureType(v, c); break;
    case 'cont': S.phase = 'ready'; break;
    case 'painB': if (S.rec) S.rec.painBefore = Number(v); S.phase = 'ready'; break;
    case 'start': startPlay(); break;
    case 'pause': pausePlay(); break;
    case 'resume': resumePlay(); break;
    case 'toggleMode':
      S.cfg.gameMode = MODE_ORDER[(MODE_ORDER.indexOf(S.cfg.gameMode) + 1) % MODE_ORDER.length];
      if (S.rec && !S.committed) S.rec.gameMode = S.cfg.gameMode;
      if (isFair()) layoutFair();
      resetCounters();
      S.nextSpawnAt = performance.now() + 600;
      if (guide && S.phase === 'ready') { guide.clear(); guideInstruction(); } // explica la nueva actividad
      break;
    case 'exit':
    case 'finish': finishRequested(isRemote); break;
    case 'painA': if (S.rec) S.rec.painAfter = Number(v); S.phase = 'satisfaction'; break;
    case 'sat': if (S.rec) S.rec.satisfaction = Number(v); S.phase = 'adverse'; break;
    case 'adv': if (S.rec) S.rec.adverse = v === 'yes'; S.phase = 'results'; break;
    case 'again':
    case 'new_session':
      startAnotherSession(false);
      break;
    case 'recalib':
      // Desde "listo para comenzar": volver a medir el alcance (no borra datos, la sesión aún no empieza).
      if (S.phase === 'ready') { S.reach = null; S.measures = {}; S.phase = 'calib'; }
      break;
    case 'new_session_calib':
      startAnotherSession(true);
      break;
    case 'skipQ':
      // Omitir una pregunta de la encuesta final: queda vacía (no 0).
      if (S.phase === 'painAfter') S.phase = 'satisfaction';
      else if (S.phase === 'satisfaction') S.phase = 'adverse';
      else if (S.phase === 'adverse') { commitRecord(); S.phase = 'results'; }
      break;
    case 'skip_survey':
      if (['painAfter', 'satisfaction', 'adverse'].includes(S.phase)) {
        commitRecord();
        S.phase = 'results';
      }
      break;
    case 'recenter':
      // Recentrar el jardín según la posición actual de la cabeza (no mientras hay una manzana en la mano).
      doRecenter(false);
      break;
    case 'done': commitRecord(); S.phase = 'rest'; break;
    case 'reload':
      // Desde la tablet: actualizar el visor a la versión más nueva. Nunca en medio de un juego o de la encuesta.
      if (isRemote && RELOAD_OK_PHASES.includes(S.phase)) reloadFresh();
      break;
    case 'leave':
      // Salir de realidad virtual: solo desde el resumen o la sala de descanso.
      if (['results', 'rest'].includes(S.phase)) {
        commitRecord();
        S.phase = 'bye';
        S.byeAt = performance.now() + 3000;
      }
      break;
    default: break;
  }
  broadcastState();
  broadcastMetrics();
}

/* ================= Feria de juegos ================= */

const MODE_ORDER = ['apples', 'lights', 'fair', 'breath'];
const MODE_NAME = { apples: '🍎 Manzano', lights: '🌸 Luces', fair: '🎪 Feria', breath: '🌙 Respira' };
const isBreath = () => !!(S.cfg && S.cfg.gameMode === 'breath');
const isPaisaje = () => isBreath() && S.cfg.breathContent === 'paisaje';
const isFair = () => !!(S.cfg && S.cfg.gameMode === 'fair');

function fairHost() {
  return {
    controllers: () => handCtrls().filter(ctrlActive),
    handLocal: (c) => handLocal(c),
    grasping: (c) => isControllerGrasping(c),
    haptic: (ms, k) => triggerHaptic(ms, k),
    sound: (kind, info = {}) => {
      if (!sfx) return;
      if (kind === 'grab') sfx.ballGrab(info);
      else if (kind === 'throw') sfx.throwWhoosh(info, info.speed);
      else if (kind === 'clank') sfx.canHit(info, info.strength);
      else if (kind === 'land') sfx.canLand(info, info.onFloor);
      else if (kind === 'bounce') sfx.ballBounce(info, info.speed);
      else if (kind === 'rearm' || kind === 'refill') sfx.rearm(0);
    },
    // Cada pelota lanzada es un intento.
    onThrow: (info) => {
      S.spawned++;
      const pt = { x: info.pos.x, y: info.pos.y, z: info.pos.z, hit: false };
      S.targetPoints.push(pt);
      broadcastMetrics();
      return pt;
    },
    // Cada tarro derribado es un acierto. El alcance es el de la mano al soltar la pelota que lo botó.
    onCan: (info) => {
      S.hits++;
      S.reachSum += info.reach;
      S.maxReach = Math.max(S.maxReach, info.reach);
      S.msgIdx = 1 + (S.hits % (MESSAGES.length - 1));
      broadcastMetrics();
    },
    // Cuando la pelota termina su recorrido: si botó al menos un tarro, felicita; si no, anima.
    onResolved: (ball) => {
      S.resolved++;
      if (S.phase !== 'play') return;
      if (ball && ball.point && ball.point.hit) guideHit(); else guideMiss();
    },
  };
}

// Arma la feria dentro del alcance cómodo. Devuelve false si con ese alcance no cabe de forma segura.
function layoutFair() {
  if (!fairScene || !S.cfg) return false;
  // Si se omitió la calibración, se usan las distancias configuradas (igual que en el manzano y las luces).
  S.dist = effectiveDistances(S.cfg, S.reach);
  S.fairOk = fairScene.configure(S.cfg, S.dist, S.eyeH || 1.15);
  return S.fairOk;
}

// Alcance horizontal de las manos de trabajo en este instante (null si no se detecta ninguna).
function currentReach() {
  const head = headLocal();
  let r = null;
  for (const ctrl of handCtrls().filter(ctrlActive)) {
    const d = horizontalDistance(handLocal(ctrl), head);
    r = r === null ? d : Math.max(r, d);
  }
  return r;
}

// Durante la calibración se recuerda lo que la mano hizo en los últimos segundos. Así, aunque el terapeuta pulse el
// movimiento desde su pantalla un momento después de que el paciente lo haga, se toma el máximo real y MANTENIDO.
const REACH_WINDOW_MS = 4000;
const REACH_HOLD_MS = 500; // un salto de un instante del seguimiento de manos no cuenta como alcance
let reachSamples = new Map(); // mano (lado) -> muestras: así nunca se mezclan la derecha y la izquierda
let lastCalibBroadcast = 0;

function sampleReach(now) {
  const head = headLocal();
  handCtrls().filter(ctrlActive).forEach((c, i) => {
    const p = handLocal(c);
    const r = horizontalDistance(p, head);
    const d3 = distance(p, head);
    // Lecturas imposibles para un brazo (más de 1,30 m hacia adelante o 1,6 m en 3D) son errores del seguimiento.
    if (r > 1.3 || d3 > 1.6) return;
    const key = ctrlSide(c) || ('h' + i);
    let arr = reachSamples.get(key);
    if (!arr) { arr = []; reachSamples.set(key, arr); }
    arr.push({ t: now, r, y: p.y, lat: Math.abs(p.x - head.x), d3 });
    while (arr.length && now - arr[0].t > REACH_WINDOW_MS) arr.shift();
  });
}

// Mejor valor SOSTENIDO de un movimiento entre las manos de trabajo: { value, sample, side }.
function bestMeasure(type) {
  const key = MEASURE_KEY[type];
  let best = { value: 0, sample: null, side: '' };
  for (const [side, arr] of reachSamples) {
    const pk = sustainedPeak(arr, key, REACH_HOLD_MS);
    if (pk.sample && pk.value > best.value) best = { value: pk.value, sample: pk.sample, side };
  }
  return best;
}
function recentMaxReach() { return bestMeasure('frontal').value; }

let reachLineCache = ''; let reachLineAt = 0;
function reachLine() {
  const t = performance.now();
  if (reachLineCache && t - reachLineAt < 400) return reachLineCache; // evita redibujar el panel en cada cuadro
  reachLineAt = t;
  reachLineCache = reachLineRaw();
  return reachLineCache;
}
function reachLineRaw() {
  let last = null;
  for (const arr of reachSamples.values()) {
    const s = arr[arr.length - 1];
    if (s && (!last || s.t > last.t)) last = s;
  }
  if (!last) return 'No se detectan las manos del paciente.';
  const f = (v) => v.toFixed(2).replace('.', ',');
  const hold = (type) => f(bestMeasure(type).value);
  return 'Mano ahora: adelante ' + f(last.r) + ' m · altura ' + f(last.y) + ' m · lateral ' + f(last.lat) +
    ' m. Mantenido ½ s (últimos 4 s): adelante ' + hold('frontal') + ' · altura ' + hold('flexion') + ' · lateral ' + hold('abduccion') + ' m';
}

// Registra una medición de alcance: 'frontal' (elevación a 90°), 'flexion' (flexión máxima de hombro) o 'abduccion'.
// Se mide la mano de trabajo (con «Bilateral», la que más llegue), no la que pulsó el botón: así también funciona
// cuando el evaluador lo pulsa desde su pantalla. Solo la elevación frontal define el alcance cómodo que limita el juego.
function measureType(type, c) {
  if (!MEASURE_KEY[type]) return;
  const best = bestMeasure(type);
  let sample = best.sample;
  let side = best.side;
  if (!sample) { // aún no hay ½ s de datos: se usa la lectura más reciente
    let latest = null;
    for (const [k, arr] of reachSamples) {
      const s = arr[arr.length - 1];
      if (s && (!latest || s[MEASURE_KEY[type]] > latest.s[MEASURE_KEY[type]])) latest = { s, k };
    }
    if (latest) { sample = latest.s; side = latest.k; }
  }
  if (!sample) { // último recurso: la mano que pulsó el botón
    const ctrl = c && controllers.find((x) => x.obj === c);
    if (ctrl && ctrlActive(ctrl)) {
      const head = headLocal();
      const p = handLocal(ctrl);
      sample = { t: 0, r: horizontalDistance(p, head), y: p.y, lat: Math.abs(p.x - head.x), d3: distance(p, head) };
      side = ctrlSide(ctrl) || '';
    } else {
      S.calibHint = 'No se detecta la mano de trabajo. Acércala para que el visor la vea e inténtalo de nuevo.';
      broadcastState();
      return;
    }
  }
  const warn = validateMeasure(type, sample, S.eyeH);
  if (warn) {
    S.calibHint = warn;
    broadcastState();
    return;
  }
  if (!S.measures) S.measures = {};
  S.measures[type] = buildMeasure(type, sample, S.eyeH, side === 'left' || side === 'right' ? side : '');
  S.calibHint = '✔ ' + MEASURE_LABELS[type] + ' registrada.';
  if (type === 'frontal') {
    S.reach = Math.min(1.3, sample.r);
    if (critters) critters.refreshHeight(); // la mesita se acomoda al alcance recién medido
    if (isFair()) layoutFair();
  }
  broadcastState();
  broadcastMetrics();
}

/* ================= Lógica de Juego ================= */

// Respira 360: el guía habla en cada fase; la voz de cada respiración según lo elegido en la tablet
function makeLandscape() {
  return new LandscapeScene(THREE, anchor, {
    audioCtx: () => audioCtx,
    soundOn: () => !!(S.cfg && S.cfg.feedback !== 'visual'),
    onPhase: (name) => {
      if (!guide) return;
      const id = { llegada: 'p360_llegada', guiada: 'p360_guiada', vuelta: 'p360_vuelta', cierre: 'p360_cierre' }[name];
      if (id) { guide.clear(); guide.say(id); }
    },
    onCycle: (n) => { S.spawned = n; broadcastMetrics(); },
    onWord: (name, cycles) => {
      const v = (S.cfg && S.cfg.breathVoice) || 'inicio';
      if (!guide || v === 'off' || (v === 'inicio' && cycles >= 3)) return;
      const w = { inhale: 'resp_inhala', inhale2: 'resp_un_poco_mas', exhale: 'resp_exhala', hold: 'resp_sosten' }[name];
      if (w) guide.say(w, 'coach');
    },
  });
}

function startPlay() {
  S.dist = effectiveDistances(S.cfg, S.reach);
  if (isFair()) {
    // La feria necesita espacio para mostrador y bandeja dentro del alcance cómodo.
    if (!layoutFair()) { S.phase = 'ready'; return; }
    fairScene.start();
  }
  if (isPaisaje()) {
    if (!landscapeScene) landscapeScene = makeLandscape();
    landscapeScene.configure(S.cfg, S.eyeH);
    landscapeScene.start();
  } else if (isBreath() && breathScene) {
    breathScene.configure(S.cfg, S.eyeH);
    breathScene.start(performance.now());
  }
  S.phase = 'play';
  S.nextSpawnAt = performance.now() + 1000;
}

/* ================= Guía: qué dice en cada momento ================= */

function handKey() { return S.cfg && (S.cfg.side === 'left' || S.cfg.side === 'both') ? S.cfg.side : 'right'; }

function guideInstruction() {
  if (!guide || !S.cfg) return;
  if (isPaisaje()) { guide.say('inst_p360'); return; }
  if (isBreath()) { guide.say('inst_breath'); return; }
  guide.say('inst_' + (S.cfg.gameMode || 'apples') + '_' + handKey());
}

function guideOnPhase(prev, phase) {
  if (!guide) return;
  guide.clear(); // al cambiar de fase, lo que estaba diciendo o esperando ya no corresponde
  if (phase === 'settle' || phase === 'calib') {
    if (phase === 'calib') {
      // Saludo una vez por cada entrada a la realidad virtual
      if (!guide.welcomed) { guide.welcomed = true; guide.say('bienvenida'); }
      guide.say('calibra');
    }
  } else if (phase === 'painBefore') {
    // Con la tablet conectada el paciente espera con los animalitos; sin tablet, responde el dolor en el visor.
    guide.say(syncClient && syncClient.isConnected && syncClient.peerConnected ? 'espera_animales' : 'dolor_antes');
  } else if (phase === 'ready') {
    guideInstruction();
  } else if (phase === 'play') {
    if (prev === 'pause') guide.sayNow('seguimos');
    else if (!isBreath()) { guide.say('comenzar'); S.guideMid = false; S.guideLast = false; }
  } else if (phase === 'pause') {
    guide.sayNow('pausa');
  } else if (phase === 'satisfaction') {
    guide.clear();
    guide.say(isBreath() ? 'resp_fin' : S.endReason === 'reps' ? 'fin_meta' : S.endReason === 'time' ? 'fin_tiempo' : 'fin_otro');
    guide.say('encuesta');
  } else if (phase === 'rest') {
    guide.say('descanso');
  } else if (phase === 'bye') {
    guide.sayNow('adios');
  }
}

// Comentarios durante el juego (estilo coaching, elegido por el equipo).
function guideHit() {
  if (!guide || S.phase !== 'play') return;
  const reps = S.cfg.reps;
  if (!S.guideLast && reps >= 3 && S.hits === reps - 1) { S.guideLast = true; guide.say('falta_una', 'high'); return; }
  if (!S.guideMid && reps >= 6 && S.hits === Math.ceil(reps / 2)) { S.guideMid = true; guide.say('mitad', 'high'); return; }
  guide.praise();
}

function guideMiss() {
  if (!guide || S.phase !== 'play') return;
  guide.miss(isFair());
}

/* ================= Respira: mirada y atardecer ================= */

const _gq = { a: null, b: null, v: null };
// Hacia dónde mira la cabeza, en grados, respecto del frente del jardín (positivo = derecha)
function headGaze() {
  if (!camera || !anchor) return null;
  if (!_gq.a) { _gq.a = new THREE.Quaternion(); _gq.b = new THREE.Quaternion(); _gq.v = new THREE.Vector3(); }
  camera.updateMatrixWorld(true);
  camera.getWorldQuaternion(_gq.a);
  anchor.getWorldQuaternion(_gq.b).invert();
  const d = _gq.v.set(0, 0, -1).applyQuaternion(_gq.a).applyQuaternion(_gq.b);
  const out = { yawDeg: Math.atan2(d.x, -d.z) * 180 / Math.PI, pitchDeg: Math.asin(Math.max(-1, Math.min(1, d.y))) * 180 / Math.PI };
  // Posición de la cabeza en coordenadas del jardín (para medir hacia dónde está cada pajarito desde los ojos del paciente)
  if (!_gq.p) _gq.p = new THREE.Vector3();
  camera.getWorldPosition(_gq.p); anchor.worldToLocal(_gq.p);
  out.pos = { x: _gq.p.x, y: _gq.p.y, z: _gq.p.z };
  return out;
}

const DAY = { bg: 0xd2ebed, hemi: 1.15, sun: 0.95 };
const DUSK = { bg: 0xaab6d9, hemi: 0.72, sun: 0.4, sky: 0xc9cfe6 };
// Noche suave para la estrella: el jardín se oscurece (sin quedar negro) para que la estrella y su espiral destaquen
const NIGHT = { bg: 0x2b3352, hemi: 0.42, sun: 0.12, sky: 0x4a5584 };
let duskK = 0; // 0 = día, 1 = atardecer, 2 = noche
let _cs = null;
function duskTo(target, dt) {
  if (!scene) return;
  const before = duskK;
  duskK += (target - duskK) * Math.min(1, (dt || 0.016) * 0.45);
  if (Math.abs(duskK - before) < 1e-4 && [0, 1, 2].includes(duskK)) return;
  if (Math.abs(target - duskK) < 0.002) duskK = target;
  if (!_cs) _cs = { bg: [DAY.bg, DUSK.bg, NIGHT.bg].map((c) => new THREE.Color(c)), sky: [0xffffff, DUSK.sky, NIGHT.sky].map((c) => new THREE.Color(c)), tmp: new THREE.Color() };
  const i = duskK <= 1 ? 0 : 1; const k = duskK - i;
  const mix = (arr) => _cs.tmp.copy(arr[i]).lerp(arr[i + 1], k);
  const lerp = (a, b, c) => (i === 0 ? a + (b - a) * k : b + (c - b) * k);
  if (scene.background && scene.background.isColor) scene.background.copy(mix(_cs.bg));
  if (scene.fog) scene.fog.color.copy(mix(_cs.bg));
  if (skyMaterial) skyMaterial.color.copy(mix(_cs.sky));
  if (hemiLight) hemiLight.intensity = lerp(DAY.hemi, DUSK.hemi, NIGHT.hemi);
  if (sunLight) sunLight.intensity = lerp(DAY.sun, DUSK.sun, NIGHT.sun);
}

function pausePlay() {
  if (S.phase !== 'play') return;
  S.phase = 'pause';
  S.pauses++;
  if (orb) orb.visible = false;
  if (sparkPoints) sparkPoints.visible = false;
  S.target = null;
  S.popT = -1;
}

function resumePlay() {
  S.phase = 'play';
  S.nextSpawnAt = performance.now() + 800;
}

function endPlay(early, reason) {
  // Feria: se limpia la zona (pelotas del suelo, tarros de vuelta, bandejas llenas).
  if (fairScene) fairScene.clear();
  if (breathScene) breathScene.stop();
  if (landscapeScene) landscapeScene.stop();
  showFallShadow(false);
  showSideBranch(null);
  if (orb) orb.visible = false;
  if (sparkPoints) sparkPoints.visible = false;
  if (targetAppleGroup) targetAppleGroup.visible = false;
  S.target = null;
  S.popT = -1;
  S.heldApple = null;
  S.droppingApple = null;
  S.endedEarly = early;
  S.endReason = reason || (early ? 'user' : '');
  S.phase = 'satisfaction';
}

// "Finalizar": según la fase puede ser terminar el juego, saltar la encuesta o cerrar el resumen.
function finishRequested(isRemote) {
  const reason = isRemote ? 'evaluator' : 'user';
  if (['painAfter', 'satisfaction', 'adverse'].includes(S.phase)) {
    commitRecord();
    S.phase = 'results';
  } else if (S.phase === 'results') {
    commitRecord();
    S.phase = 'rest';
  } else if (['settle', 'calib', 'painBefore', 'ready', 'play', 'pause'].includes(S.phase)) {
    endPlay(true, reason);
  }
}

// Rama con hojas para las manzanas que caen hacia los lados (lejos de la copa del manzano)
let sideBranch = null;
function showSideBranch(p) {
  if (!p) { if (sideBranch) sideBranch.visible = false; return; }
  if (!sideBranch && anchor) {
    sideBranch = new THREE.Group();
    const leaf = new THREE.MeshLambertMaterial({ color: 0xffffff, map: leafTexture(THREE, 0x4f9456) });
    [[0, 0, 0, 0.2], [0.17, -0.03, 0.05, 0.14], [-0.15, 0.02, -0.04, 0.15], [0.03, 0.09, -0.12, 0.13]].forEach(([x, y, z, r], i) => {
      const m = organicSphere(THREE, r, leaf, { seed: 40 + i, bump: 0.14, w: 18, h: 14 });
      m.position.set(x, y, z); sideBranch.add(m);
    });
    const wood = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.028, 0.7, 8), new THREE.MeshLambertMaterial({ color: 0x6b4a2f }));
    wood.rotation.z = Math.PI / 2.4; wood.position.set(0.2, -0.05, 0); sideBranch.add(wood);
    anchor.add(sideBranch);
  }
  if (!sideBranch) return;
  sideBranch.visible = true;
  sideBranch.position.set(p.x, Math.max(p.y + 0.3, CANOPY_BOTTOM + 0.12), p.z);
  sideBranch.rotation.y = Math.atan2(p.x, -p.z);
}

// Sombra de la manzana en el pasto (nivel 3): ayuda a calcular la profundidad y cuánto falta para que llegue abajo
let fallShadow = null;
function showFallShadow(on) {
  if (on && !fallShadow && anchor) { fallShadow = softShadow(THREE, 0.09, 0.55); anchor.add(fallShadow); }
  if (fallShadow) { fallShadow.visible = !!on; if (on && S.target) updateFallShadow(S.target.pos); }
}
function updateFallShadow(p) {
  if (!fallShadow || !fallShadow.visible) return;
  const h = Math.max(0, p.y - 0.006);
  fallShadow.position.set(p.x, 0.008, p.z);
  const k = Math.max(0, Math.min(1, 1 - h / 2.2)); // más chica y más oscura cuanto más cerca del suelo
  fallShadow.scale.setScalar(1.6 - 0.7 * k);
  fallShadow.material.opacity = 0.25 + 0.45 * k;
}

// Datos de la calibración para ubicar objetivos por zona de flexión de hombro (largo del brazo ≈ alcance frontal)
function zoneContext() {
  const fx = S.measures && S.measures.flexion;
  const L = typeof S.reach === 'number' && S.reach > 0 ? S.reach : (S.dist && S.dist.maxD) || 0.6;
  return { eyeH: S.eyeH, armL: L, flexAng: fx && fx.ang ? fx.ang : 0 };
}

function spawnTarget() {
  S.cfg.zoneCtx = zoneContext();
  const t = pickTarget(S.cfg, S.dist, S.prevPos);
  S.target = t;
  S.prevPos = t.pos;
  S.spawned++;
  S.age = 0;
  S.popT = -1;
  if (popRing) popRing.visible = false;

  if (S.cfg.gameMode === 'apples') {
    orb.visible = false;
    targetAppleGroup.position.set(t.pos.x, t.pos.y, t.pos.z);
    targetAppleGroup.scale.setScalar(1);
    targetAppleGroup.visible = true;
    targetAppleGroup.userData.aura.material.opacity = 0.3;
    const lvl = S.cfg.appleLevel || 1;
    t.pos = { x: t.pos.x, y: t.pos.y, z: t.pos.z }; // copia propia: en los niveles 2 y 3 esta posición cambia
    t.start = { ...t.pos };
    t.goal = null;
    t.fall = lvl === 3 ? { state: 'hang', t: 0, vy: 0 } : null;
    if (lvl === 3) {
      // Cuelga más arriba, entre las hojas, y a otra profundidad cada vez (cerca, lejos, media): hay que calcular dónde y cuándo atraparla
      const fs = fallStart({ ...S.cfg, eyeH: S.eyeH }, S.dist, S.spawned - 1);
      t.pos = { x: fs.x, y: fs.y, z: fs.z };
      t.start = { ...t.pos };
      targetAppleGroup.position.set(t.pos.x, t.pos.y, t.pos.z);
      updateAppleTwig(t.pos.y);
      // Hacia los lados: más tiempo colgando para encontrarla, una rama con hojas que la sostiene y el guía avisa hacia dónde mirar
      const side = Math.abs(fs.azDeg);
      t.fall.hangSecs = 0.9 + 1.6 * Math.min(1, side / 85);
      showSideBranch(side > 28 ? t.pos : null);
      if (side > 28 && sfx) sfx.appleRustle(targetAppleGroup); // el sonido de las hojas sale desde donde está (audio 3D)
      if (side >= 45 && guide) guide.say(fs.azDeg > 0 ? 'mira_derecha' : 'mira_izquierda', 'coach');
    }
    showFallShadow(lvl === 3);
    if (lvl !== 3) showSideBranch(null);
    updateAppleTwig(t.pos.y);
    // nivel 2: sigue colgando de su ramita mientras se mueve (no flota)
    return;
  }

  if (targetAppleGroup) targetAppleGroup.visible = false;
  const radius = SIZES[S.cfg.size];
  orb.userData.radius = radius;
  const col = ORB_COLORS[(S.spawned - 1) % ORB_COLORS.length];
  orb.userData.body.material.color.setHex(col);
  orb.userData.halo.material.color.setHex(col);
  setOrbOpacity(0.95);
  orb.position.set(t.pos.x, t.pos.y, t.pos.z);
  orb.scale.setScalar(0.001);
  orb.visible = true;
  if (sfx) sfx.lightAppear(t.pos);
}

function chime() {
  if (!audioCtx || S.cfg.feedback === 'visual') return;
  const t = audioCtx.currentTime;
  const baseFreqs = [523.25, 587.33, 659.25, 783.99];
  const f1 = baseFreqs[Math.floor(Math.random() * baseFreqs.length)];
  const f2 = f1 * 1.5;

  [f1, f2].forEach((freq, idx) => {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;

    const vol = idx === 0 ? 0.05 : 0.025;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.75);

    osc.connect(g).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.8);
  });
}

// Ambiente sonoro del jardín: brisa suave y pajaritos lejanos (antes era un zumbido grave constante,
// que se sentía como un motor y ponía en alerta). En Respira se apaga y suena su propia música.
let nature = null;
function startAmbient() {
  if (!audioCtx || !S.cfg.ambient) return;
  if (!nature) nature = new NatureAmbience(() => audioCtx, spatial);
  nature.start();
}

function stopAmbient() {
  if (nature) nature.stop();
}

function update(dt, now) {
  try {
    if (S.phase === 'idle') return;

    checkAutoRecenter(now);

    // Detección y broadcast inmediato de cambios automáticos de fase
    if (lastBroadcastedPhase !== S.phase) {
      const prevPhase = lastBroadcastedPhase;
      lastBroadcastedPhase = S.phase;
      guideOnPhase(prevPhase, S.phase);
      broadcastState();
      broadcastMetrics();
    }

  if (S.phase === 'settle' && now >= S.settleUntil) {
    placeAnchor();
    // Respira no usa el alcance del brazo: pasa directo a "listo"
    S.phase = isBreath() ? 'ready' : 'calib';
    // Respira 360: se arma el paisaje mientras el paciente lee la instrucción (así no hay tirón al empezar)
    if (isPaisaje()) { try { if (!landscapeScene) landscapeScene = makeLandscape(); landscapeScene.configure(S.cfg, S.eyeH); } catch (e) { /* se arma al iniciar */ } }
  }
  if (S.phase === 'bye' && now >= S.byeAt && session) {
    const s = session;
    session = null;
    s.end();
  }

  // Luciérnagas flotantes
  if (fireflies) {
    const pos = fireflies.geometry.attributes.position.array;
    const { basePos, speeds } = fireflies.userData;
    const t = now * 0.001;
    for (let i = 0; i < basePos.length; i++) {
      const bp = basePos[i];
      const s = speeds[i];
      pos[i * 3] = bp.x + Math.sin(t * s + bp.phase) * 0.22;
      pos[i * 3 + 1] = bp.y + Math.cos(t * s * 0.8 + bp.phase) * 0.15;
      pos[i * 3 + 2] = bp.z + Math.sin(t * s * 0.6 + bp.phase) * 0.18;
    }
    fireflies.geometry.attributes.position.needsUpdate = true;
  }

  // Rotación suave de pétalos del orbe
  if (orb && orb.userData && orb.userData.petalGroup) {
    orb.userData.petalGroup.rotation.z += dt * 0.6;
    orb.userData.petalGroup.rotation.x = Math.sin(now * 0.002) * 0.25;
  }

  // Chispas de acierto
  if (sparkPoints && sparkPoints.visible) {
    S.sparkT = (S.sparkT || 0) + dt;
    const k = Math.min(1, S.sparkT / 0.65);
    const posArr = sparkPoints.geometry.attributes.position.array;
    for (let i = 0; i < SPARK_COUNT; i++) {
      const v = sparkVel[i];
      if (v) {
        posArr[i * 3] += v.vx * dt;
        posArr[i * 3 + 1] += v.vy * dt;
        posArr[i * 3 + 2] += v.vz * dt;
        v.vy -= 0.15 * dt;
      }
    }
    sparkPoints.geometry.attributes.position.needsUpdate = true;
    sparkPoints.material.opacity = 0.95 * (1 - k);
    if (k >= 1) sparkPoints.visible = false;
  }

  // Actualizar animación de huesos para manos articuladas
  for (const c of controllers) {
    if (c.hand && c.hand.visible) {
      setHandLook(c.hand, S.cfg && S.cfg.handLook);
      updateHandBones(c.hand, camera ? camera.getWorldPosition(_headPos) : null, isPaisaje() && S.phase === 'play');
    }
  }

  // Recolectar puntos de contacto para colisión intuitiva (puntas de dedos o punta del mando)
  const showHands = S.phase === 'calib' || S.phase === 'play' || S.phase === 'ready' || S.phase === 'pause';
  const touchPoints = showHands ? getActiveTouchPoints() : [];

  // Ocultar esferas de respaldo cuando los modelos 3D detallados están activos
  hands.forEach((h) => { h.visible = false; });

  if (S.phase === 'calib') {
    sampleReach(now);
    // El terapeuta ve el alcance en vivo: se reenvía la tarjeta unas 2 veces por segundo mientras se calibra.
    if (now - lastCalibBroadcast > 500) { lastCalibBroadcast = now; broadcastState(); }
  } else if (reachSamples.size) {
    reachSamples = new Map();
  }

  const pm = phaseModel();
  // Con el terapeuta conectado, las preguntas y menús (dolor, calibración, inicio, satisfacción, resumen) se ven y se
  // responden SOLO en su pantalla. Dentro del visor queda el jardín con animalitos. Sin terapeuta, el menú sale
  // en el visor como respaldo para que el paciente no quede bloqueado.
  // Excepción: PAUSA y DESCANSO siempre se ven en el visor, para que el paciente tenga su propia salida
  // ("Continuar", "Finalizar", "Salir de realidad virtual") aunque la tablet esté conectada.
  const patientPanel = ['pause', 'rest'].includes(S.phase);
  const therapistOnly = !!(syncClient && syncClient.isConnected && syncClient.peerConnected) && !patientPanel;
  menuPanel.mesh.visible = pm.panel === 'menu' && !therapistOnly;
  // Panel de juego: solo el botón de Pausa, sin progreso ni tiempo (eso se ve en la tablet del evaluador).
  hudPanel.mesh.visible = pm.panel === 'hud';
  if (pm.panel === 'menu' && !therapistOnly) menuPanel.set(pm.model);
  if (pm.panel === 'hud') hudPanel.set(pm.model);
  updatePointers();

  // Pantalla de espera: animalitos mientras el paciente espera y el terapeuta maneja los menús.
  if (critters) {
    critters.setVisible(therapistOnly && pm.panel === 'menu' && !['pause'].includes(S.phase));
    critters.update(dt);
  }

  // Guía: visible durante toda la sesión; se corre a la izquierda si hay un menú a la vista en el visor
  if (guide) {
    // En Respira 360 el guía no se ve mientras se respira (menos distractores); su voz sí acompaña
    guide.setVisible(guide.enabled() && !['idle', 'settle'].includes(S.phase) && !(isPaisaje() && ['play', 'pause'].includes(S.phase)));
    guide.setWide(menuPanel.mesh.visible);
    guide.setProgress(S.hits, S.cfg.reps, S.spawned, S.phase === 'play' || S.phase === 'pause');
    guide.update(dt);
  }

  const isApplesMode = !!(S.cfg && S.cfg.gameMode === 'apples');
  const isFairMode = isFair();
  const waitingScene = !!(critters && critters.group.visible);
  if (treeGroup) treeGroup.visible = isApplesMode && !waitingScene;
  if (basketGroup) basketGroup.visible = isApplesMode && !waitingScene;
  // La feria solo se ve mientras se juega (o en pausa). En escalas, resumen y descanso se oculta para que no se mezcle con los diálogos.
  if (fairScene) fairScene.setVisible(isFairMode && fairScene.ready() && ['play', 'pause'].includes(S.phase));
  // Respira: estrella y pajaritos solo mientras se juega; el jardín se atenúa a un atardecer suave y vuelve después.
  const breathOn = isBreath() && ['play', 'pause'].includes(S.phase);
  const paisOn = breathOn && isPaisaje();
  if (breathScene) breathScene.setVisible(breathOn && !paisOn);
  if (nature && S.cfg && S.cfg.ambient && session) {
    if (breathOn && nature.on) nature.stop();
    else if (!breathOn && !nature.on) nature.start();
  }
  // Viaje por el espacio durante la estrella: el jardín se desvanece de a poco y aparece el espacio (y al revés).
  const spaceTarget = breathOn && !paisOn && breathScene && breathScene.stage === 'star' ? 1 : 0;
  if (spaceTarget > 0 && !spaceScene) spaceScene = new SpaceScene(THREE, anchor);
  if (spaceScene) {
    const before = spaceK;
    spaceK += Math.sign(spaceTarget - spaceK) * Math.min(Math.abs(spaceTarget - spaceK), dt * 0.22); // ~4,5 s
    if (spaceK !== before || spaceK > 0) {
      spaceScene.setAmount(spaceK);
      spaceScene.step(dt, breathScene ? breathScene.breathSize || 0.5 : 0.5);
    }
  }
  // Respira 360: el jardín se desvanece y aparece el paisaje (~4 s); al terminar, vuelve el jardín
  const paisTarget = paisOn ? 1 : 0;
  if (landscapeScene) {
    paisK += Math.sign(paisTarget - paisK) * Math.min(Math.abs(paisTarget - paisK), dt * 0.5);
    landscapeScene.setVisible(paisK > 0);
    landscapeScene.setAmount(paisK);
  }
  setGardenFade(1 - Math.max(spaceK, paisK));
  // Con la estrella, noche suave (más inmersivo); con los pajaritos, atardecer; fuera de Respira, día.
  duskTo(breathOn && !paisOn ? (breathScene && breathScene.stage === 'star' ? 2 : 1) : 0, dt);

  if (S.phase !== 'play') return;

  // Telemetria en vivo a la tablet del evaluador
  if (now - lastMetricsBroadcast > 500) {
    lastMetricsBroadcast = now;
    broadcastMetrics();
  }

  // --- Juego activo ---
  S.activeMs += dt * 1000;
  if (!isPaisaje() && S.activeMs >= S.cfg.minutes * 60000 && !S.heldApple && !S.droppingApple && !(isFairMode && fairScene.holding())) {
    endPlay(false, 'time');
    return;
  }

  // ===================== MODO 4: RESPIRA (relajación) =====================
  // Termina solo por tiempo (no hay meta de repeticiones). Aciertos = pajaritos que llegaron; intentos = respiraciones.
  if (isBreath()) {
    if (orb) orb.visible = false;
    if (targetAppleGroup) targetAppleGroup.visible = false;
    if (isPaisaje()) {
      // Respira 360: termina sola al completar llegada, respiración guiada, vuelta a la calma y cierre
      if (landscapeScene) landscapeScene.step(dt);
      if (landscapeScene && landscapeScene.done) endPlay(false, 'time');
      return;
    }
    if (breathScene) breathScene.step(dt, headGaze());
    return;
  }

  // ===================== MODO 3: FERIA DE JUEGOS =====================
  if (isFairMode) {
    if (orb) orb.visible = false;
    if (targetAppleGroup) targetAppleGroup.visible = false;
    if (fairScene.ready()) fairScene.step(dt, now);
    // Meta por ACIERTOS (tarros derribados). Se espera un momento para que el último tarro termine de caer.
    if (S.hits >= S.cfg.reps) {
      if (!S.repsDoneAt) S.repsDoneAt = now + 1200;
      else if (now >= S.repsDoneAt && !fairScene.holding()) { S.repsDoneAt = 0; endPlay(false, 'reps'); }
    }
    return;
  }

  if (!S.target && S.popT < 0 && now >= S.nextSpawnAt && !S.droppingApple) {
    // La meta de repeticiones es por ACIERTOS (hits >= reps)
    if (S.hits >= S.cfg.reps) {
      endPlay(false, 'reps');
      return;
    }
    spawnTarget();
  }
  if (!S.target) return;

  S.age += dt;

  // ===================== MODO 1: COSECHA DEL MANZANO =====================
  if (isApplesMode) {
    if (orb) orb.visible = false;
    const activeCtrls = handCtrls();

    // 1. Manzana colgada esperando agarre
    if (!S.heldApple && !S.droppingApple && S.popT < 0) {
      // Niveles: 1 = fija | 2 = se mueve despacio (derecha, izquierda, adelante, atrás) | 3 = vibra (aviso) y luego cae despacio
      const lvl = S.cfg.appleLevel || 1;
      const spd = APPLE_SPEEDS[S.cfg.appleSpeed] || APPLE_SPEEDS.slow;
      const T = S.target;
      let canGrab = true;
      let grabR = 0.095;
      if (lvl === 2) {
        if (!T.goal) T.goal = moveWaypoint(S.cfg, S.dist, T.start);
        const st = stepApple(T.pos, T.goal, spd.move, dt, S.cfg, S.dist);
        T.pos.x = st.pos.x; T.pos.y = st.pos.y; T.pos.z = st.pos.z;
        if (st.arrived) T.goal = moveWaypoint(S.cfg, S.dist, T.start);
        targetAppleGroup.position.set(T.pos.x, T.pos.y + Math.sin(now * 0.003) * 0.005, T.pos.z);
        updateAppleTwig(T.pos.y); // la ramita se acorta o alarga: la manzana siempre cuelga del árbol
        grabR = 0.105;
      } else if (lvl === 3 && T.fall) {
        const F = T.fall;
        F.t += dt;
        if (F.state === 'hang') {
          canGrab = false;
          targetAppleGroup.position.set(T.start.x, T.start.y + Math.sin(now * 0.003) * 0.005, T.start.z);
          if (F.t >= (F.hangSecs || 0.9)) { F.state = 'warn'; F.t = 0; F.rustled = false; if (sfx) sfx.appleRustle(targetAppleGroup); }
        } else if (F.state === 'warn') { // la manzana vibra un poco: es la señal de que va a caer
          canGrab = false;
          const k = Math.min(1, F.t / spd.warn);
          const sh = warnShake(F.t, k);
          targetAppleGroup.position.set(T.start.x + sh.x, T.start.y + sh.y, T.start.z + sh.z);
          targetAppleGroup.userData.aura.material.opacity = 0.35 + 0.25 * k;
          if (!F.rustled && k > 0.55) { F.rustled = true; if (sfx) sfx.appleRustle(targetAppleGroup); triggerHaptic(15, 0.15); }
          if (F.t >= spd.warn) {
            F.state = 'fall'; F.t = 0; F.vy = 0; F.startMs = now;
            targetAppleGroup.userData.twig.visible = false; // se soltó de la rama
          }
        } else { // cae despacio
          grabR = 0.115;
          F.vy = fallStep(F.vy, dt, spd);
          T.pos.x = T.start.x; T.pos.z = T.start.z; T.pos.y += F.vy * dt;
          targetAppleGroup.position.set(T.pos.x, T.pos.y, T.pos.z);
          updateFallShadow(T.pos);
          if (T.pos.y <= APPLE_GROUND_Y) { // llegó al suelo sin que la alcanzaran: se cuenta como no lograda, sin castigo
            T.hit = false;
            S.targetPoints.push({ x: T.start.x, y: T.start.y, z: T.start.z, hit: false });
            S.popT = 0;
            S.popDur = 0.4;
            if (sfx) sfx.ballBounce(targetAppleGroup, 0.4);
            guideMiss();
          }
        }
      } else {
        targetAppleGroup.position.y = S.target.pos.y + Math.sin(now * 0.003) * 0.005;
      }

      let nearAnyHand = false;
      for (const ctrl of activeCtrls) {
        const handP = handLocal(ctrl);
        const d = distance(handP, targetAppleGroup.position);

        if (d < 0.15 && canGrab) {
          nearAnyHand = true;
          targetAppleGroup.userData.aura.material.opacity = 0.55;
        }

        // Condición de Agarre (Reach + Grasp)
        if (canGrab && d < grabR && isControllerGrasping(ctrl)) {
          if (lvl === 3 && T.fall) S.reactTimes.push(Math.max(0, now - T.fall.startMs)); // tiempo de reacción desde que empezó a caer
          showFallShadow(false);
          S.heldApple = {
            mesh: targetAppleGroup,
            ctrl: ctrl,
            originalPos: { ...(lvl === 3 ? T.start : S.target.pos) },
            grabT: now
          };
          snapStem();
          if (sfx) sfx.appleSnap(targetAppleGroup);
          targetAppleGroup.userData.twig.visible = false;
          triggerHaptic(35, 0.35);
          triggerSparks(targetAppleGroup.position);
          break;
        }
      }
      if (!nearAnyHand && !(lvl === 3 && T.fall && T.fall.state === 'warn')) {
        targetAppleGroup.userData.aura.material.opacity = 0.25;
      }

      // Tiempo límite de permanencia suave
      if (lvl !== 3 && S.age >= S.cfg.dwell) {
        S.target.hit = false;
        S.targetPoints.push({ x: S.target.pos.x, y: S.target.pos.y, z: S.target.pos.z, hit: false });
        S.popT = 0;
        S.popDur = 0.4;
        guideMiss();
      }
    }

    // 2. Transporte y Suelta en el canasto
    else if (S.heldApple && !S.droppingApple) {
      const handP = handLocal(S.heldApple.ctrl);
      targetAppleGroup.position.copy(handP);

      let overBasket = null;
      for (const b of baskets) {
        const over = horizontalDistance(targetAppleGroup.position, b.pos) < 0.24 && targetAppleGroup.position.y >= b.pos.y - 0.12;
        b.glow.material.opacity = over ? 0.75 + Math.sin(now * 0.008) * 0.2 : 0.2;
        if (over) overBasket = b;
      }
      const isOverBasket = !!overBasket;

      // Suelta de la manzana
      const stillGrasping = isControllerGrasping(S.heldApple.ctrl);
      if (!stillGrasping) {
        if (isOverBasket) {
          // ¡Cosecha completada con éxito dentro del canasto!
          S.droppingApple = {
            mesh: targetAppleGroup,
            basket: overBasket,
            vy: -0.6,
            targetY: 0.68 + Math.min(0.1, overBasket.count * 0.01)
          };
          baskets.forEach((b) => { b.glow.material.opacity = 0.2; });
          S.heldApple = null;
        } else {
          // Soltó fuera del canasto -> Regresa suavemente a la rama
          targetAppleGroup.position.set(S.heldApple.originalPos.x, S.heldApple.originalPos.y, S.heldApple.originalPos.z);
          const lv = S.cfg.appleLevel || 1;
          targetAppleGroup.userData.twig.visible = lv !== 2;
          if (lv === 3 && S.target.fall) { // vuelve a la rama y vuelve a vibrar antes de caer
            S.target.pos = { ...S.target.start };
            S.target.fall = { state: 'hang', t: 0, vy: 0 };
            updateAppleTwig(S.target.start.y);
          }
          S.heldApple = null;
        }
      }
    }

    // 3. Caída física al interior del canasto
    if (S.droppingApple) {
      const da = S.droppingApple;
      da.mesh.position.y += da.vy * dt;
      if (da.basket) {
        da.mesh.position.x += (da.basket.pos.x - da.mesh.position.x) * Math.min(1, dt * 8);
        da.mesh.position.z += (da.basket.pos.z - da.mesh.position.z) * Math.min(1, dt * 8);
      }
      da.vy -= 4.2 * dt;

      if (da.mesh.position.y <= da.targetY) {
        da.mesh.position.y = da.targetY;
        if (sfx) sfx.appleBasket(da.mesh, (da.basket || baskets[0]).count); else thudBasket();
        chime();
        triggerHaptic(50, 0.45);
        triggerSparks(da.mesh.position);

        // Guardar manzana dentro del canasto elegido
        const bk = da.basket || baskets[0];
        const stored = makeAppleMesh(0.85);
        const ang = bk.count * 2.39996;
        const rr = Math.min(0.08, Math.sqrt(bk.count) * 0.035);
        stored.position.set(bk.pos.x + Math.cos(ang) * rr, da.targetY, bk.pos.z + Math.sin(ang) * rr);
        harvestedApplesGroup.add(stored);
        bk.count++;
        S.harvestedCount++;
        S.droppingApple = null;
        da.mesh.visible = false;

        // Registro clínico del acierto
        const reach = horizontalDistance(S.target.pos, { x: 0, z: 0 });
        S.hits++;
        S.reachSum += reach;
        S.maxReach = Math.max(S.maxReach, reach);
        S.msgIdx = 1 + (S.hits % (MESSAGES.length - 1));
        S.target.hit = true;
        S.targetPoints.push({ x: S.target.pos.x, y: S.target.pos.y, z: S.target.pos.z, hit: true });
        S.popT = -1;
        S.resolved++;
        S.target = null;
        S.nextSpawnAt = now + 900;
        broadcastMetrics();
        guideHit();
      }
    }

    if (S.popT >= 0) {
      S.popT += dt;
      if (S.popT >= S.popDur) {
        targetAppleGroup.visible = false;
        S.target = null;
        S.popT = -1;
        S.resolved++;
        S.nextSpawnAt = now + 900;
      }
    }
    return;
  }

  // ===================== MODO 2: JARDÍN DE LUCES =====================
  const radius = orb.userData.radius;

  if (S.popT < 0) {
    const s = Math.min(1, S.age / 0.8);
    const breath = 1.0 + Math.sin(now * 0.0035) * 0.06;
    orb.scale.setScalar(Math.max(0.001, radius * s * s * (3 - 2 * s) * breath));
    orb.position.y = S.target.pos.y + Math.sin(S.age * 1.2) * 0.008;

    const haloPulse = 1.6 * (1.0 + Math.sin(now * 0.0035 + 0.4) * 0.09);
    orb.userData.halo.scale.setScalar(haloPulse);

    const hitRadius = radius + 0.075;
    for (const p of touchPoints) {
      if (distance(p, S.target.pos) < hitRadius) { harvest(); return; }
    }
    if (S.age >= S.cfg.dwell) {
      S.target.hit = false;
      S.targetPoints.push({ x: S.target.pos.x, y: S.target.pos.y, z: S.target.pos.z, hit: false });
      S.popT = 0;
      S.popDur = 0.4;
      if (sfx) sfx.lightFade(S.target.pos);
      guideMiss();
    }
  } else {
    S.popT += dt;
    const k = Math.min(1, S.popT / S.popDur);
    if (S.target.hit && S.cfg.feedback !== 'sound') {
      orb.scale.setScalar(radius * (1 + 1.5 * k));
      setOrbOpacity(0.95 * (1 - k * k));
      if (popRing) {
        popRing.visible = true;
        popRing.scale.setScalar(radius * (1 + 3.2 * k));
        popRing.material.opacity = 0.6 * (1 - k);
        popRing.lookAt(camera.position);
      }
    } else {
      setOrbOpacity(0.95 * (1 - k));
      if (popRing) popRing.visible = false;
    }
    if (k >= 1) {
      orb.visible = false;
      if (popRing) popRing.visible = false;
      S.target = null;
      S.popT = -1;
      S.resolved++;
      S.nextSpawnAt = now + 900;
    }
  }
  } catch (err) {
    console.error('[update Error]', err);
  }
}

function harvest() {
  const reach = horizontalDistance(S.target.pos, { x: 0, z: 0 });
  S.hits++;
  S.reachSum += reach;
  S.maxReach = Math.max(S.maxReach, reach);
  S.msgIdx = 1 + (S.hits % (MESSAGES.length - 1));
  S.target.hit = true;
  S.targetPoints.push({ x: S.target.pos.x, y: S.target.pos.y, z: S.target.pos.z, hit: true });
  S.popT = 0;
  S.popDur = S.cfg.feedback === 'sound' ? 0.05 : 0.7;
  if (S.cfg.feedback !== 'sound') {
    orb.userData.body.material.color.setHex(0xffffff);
    orb.userData.halo.material.color.setHex(0xffffff);
    if (popRing) {
      popRing.visible = true;
      popRing.scale.setScalar(orb.userData.radius);
      popRing.material.opacity = 0.7;
    }
  }
  triggerSparks(orb.position);
  triggerHaptic(50, 0.45);
  if (sfx && S.cfg.feedback !== 'visual') sfx.sparkle(orb); else chime();
  guideHit();
}

function loop() {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (renderer.xr.isPresenting) update(dt, now);
  if (spatial) {
    spatial.enabled = !S.cfg || S.cfg.audio3d !== 'off';
    if (renderer.xr.isPresenting) spatial.update(renderer.xr.getCamera());
  }
  renderer.render(scene, camera);
}

initForm();

export const APP_VERSION = '0.12.12';
export const __test = { S, update, onButton, phaseModel, enterVR, initThree, get camera() { return camera; }, get renderer() { return renderer; }, get scene() { return scene; }, DEFAULTS, baskets, controllers, get apple() { return targetAppleGroup; }, get fair() { return fairScene; }, get critters() { return critters; }, get guide() { return guide; }, get anchor() { return anchor; }, get breathScene() { return breathScene; }, get spaceScene() { return spaceScene; }, get gardenEnv() { return gardenEnv; }, get spaceK() { return spaceK; }, get landscapeScene() { return landscapeScene; }, get paisK() { return paisK; }, startPlay,
  // Vista previa del viaje por el espacio (k: 0..1) y del atardecer/noche (d: 0..2)
  previewSpace(k, d = 2, secs = 2) { if (!spaceScene) spaceScene = new SpaceScene(THREE, anchor); spaceK = k; spaceScene.setAmount(k); setGardenFade(1 - k); for (let i = 0; i < 60; i++) { duskTo(d, 0.2); spaceScene.step(secs / 60, 0.5); } } };
