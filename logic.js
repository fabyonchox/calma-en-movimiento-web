// Lógica pura de "Calma en Movimiento" (sin Three.js ni WebXR). Se prueba con node: ver test.mjs
// Sigue el GDD MVP 1.0 y las guías de Fase 2 a 5 del proyecto.

export const ZONES = ['Hombro', 'Codo', 'Mano', 'Tronco', 'Cuello'];

// Radio de cada tamaño (m). La guía usa diámetros de 0,10 / 0,15 / 0,20 m.
export const SIZES = { small: 0.05, medium: 0.075, large: 0.10 };

// Valores iniciales "seguros" de la Fase 4. La permanencia (10 s) y el rango lateral (0,5 m)
// son valores medios/de la guía; el equipo debe confirmarlos.
export const DEFAULTS = {
  gameMode: 'apples', // apples | lights | fair | breath (Respira)
  code: '',
  zone: 'Hombro',
  side: 'right', // right | left | both
  position: 'sitting', // sitting | standing
  minH: 0.8,
  maxH: 1.4,
  minD: 0.4,
  maxD: 0.9,
  lateral: 0.5,
  reps: 10,
  minutes: 3,
  size: 'medium',
  dwell: 10,
  feedback: 'both', // visual | sound | both
  ambient: true,
  audio3d: 'on', // sonido espacial 3D (el sonido sale desde donde ocurre): 'on' | 'off'
  limitReach: true,
  appleLevel: 1, // Cosecha del Manzano: 1 manzana fija | 2 manzana que se mueve | 3 manzana que vibra y cae (lento)
  appleSpeed: 'slow', // velocidad de los niveles 2 y 3: 'slow' | 'medium'
  reachZone: 'mixto', // zona de trabajo (Manzano niveles 1-2 y Jardín de Luces): 'mixto' | 'bajo' | 'noventa' | 'sobre'
  reachMax: 'off', // trabajar en el límite del rango medido (flexión máxima): 'on' | 'off'
  appleArc: 'amplio', // nivel 3: hasta dónde a los lados aparecen las manzanas: 'frente' (35°) | 'amplio' (60°) | 'completo' (85°)
  handLook: 'skin2', // aspecto de las manos en el visor: 'skin1' clara | 'skin2' media | 'skin3' oscura | 'glow' luminosa
  guide: 'on', // guía (luz con carita): 'on' | 'off'
  guideProgress: 'off', // ventanita '3 de 10' junto al guía en el visor: 'on' | 'off'
  fairLevel: 1, // Feria: 1 tarros fijos | 2 el puesto cambia de lugar (centro, derecha, izquierda) | 3 además cambia la cantidad de tarros
  fairDist: 'mid', // Feria: distancia de los tarros: 'near' (92 % del alcance) | 'mid' (100 %) | 'far' (115 %)
  // Respira (opciones de diseño; el equipo define cuáles usar): ver respira_logica.js
  breathPattern: '4-6',
  neckRange: 'suave',
  breathContent: 'ambos', // ambos | estrella | pajaros | paisaje (Respira 360)
  // Respira 360 (ver documento "Protocolo Respira 360")
  breathLandscape: 'amanecer', // amanecer | nubes | atardecer | noche | playa | cascada | pradera | bosque
  breathGuidedMin: 5, // minutos de respiración guiada: 3 | 5 | 8 | 10
  breathSettleSecs: 30, // duración de la llegada en segundos (20, 30 o 60; valor técnico, a confirmar por el equipo)
  breathSettle: 'on', // llegada y vuelta a la calma (1 min cada una): 'on' | 'off'
  breathCount: 'off', // cuenta de segundos visible: 'on' | 'off'
  breathVisual: 'barra', // guía visual de Respira 360: 'barra' | 'flor' | 'luz'
  breathVoice: 'inicio', // voz del guía: 'inicio' (primeras respiraciones) | 'todas' | 'off'
};

// Mensajes neutros (Fase 5). Sin lenguaje competitivo ni punitivo.
export const MESSAGES = [
  'Toca las luces que aparezcan frente a ti.',
  'Buen trabajo.',
  'Sigamos explorando.',
  'Cada movimiento cuenta.',
  'Vamos a tu ritmo.',
];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : d);

export function normalizeConfig(raw = {}) {
  const c = { ...DEFAULTS, ...raw };
  c.gameMode = ['apples', 'lights', 'fair', 'breath'].includes(c.gameMode) ? c.gameMode : 'apples';
  c.code = String(c.code || '').replace(/[^\w\- ]/g, '').trim().slice(0, 20);
  if (!ZONES.includes(c.zone)) c.zone = DEFAULTS.zone;
  if (!['right', 'left', 'both'].includes(c.side)) c.side = DEFAULTS.side;
  if (!['sitting', 'standing'].includes(c.position)) c.position = DEFAULTS.position;
  c.reps = Math.round(clamp(num(c.reps, DEFAULTS.reps), 3, 50));
  c.minutes = Math.max(1, Math.min(30, num(c.minutes, DEFAULTS.minutes)));
  c.dwell = Math.round(clamp(num(c.dwell, DEFAULTS.dwell), 5, 60));
  if (!(c.size in SIZES)) c.size = DEFAULTS.size;
  if (!['visual', 'sound', 'both'].includes(c.feedback)) c.feedback = DEFAULTS.feedback;
  c.ambient = !!c.ambient;
  c.appleLevel = [1, 2, 3].includes(Number(c.appleLevel)) ? Number(c.appleLevel) : DEFAULTS.appleLevel;
  c.appleSpeed = ['slow', 'medium'].includes(c.appleSpeed) ? c.appleSpeed : DEFAULTS.appleSpeed;
  c.appleArc = ['frente', 'amplio', 'completo'].includes(c.appleArc) ? c.appleArc : DEFAULTS.appleArc;
  c.reachZone = ['mixto', 'bajo', 'noventa', 'sobre'].includes(c.reachZone) ? c.reachZone : DEFAULTS.reachZone;
  c.reachMax = c.reachMax === 'on' || c.reachMax === true ? 'on' : 'off';
  c.handLook = ['skin1', 'skin2', 'skin3', 'glow'].includes(c.handLook) ? c.handLook : DEFAULTS.handLook;
  c.audio3d = c.audio3d === 'off' || c.audio3d === false ? 'off' : 'on';
  c.limitReach = !!c.limitReach;
  c.guide = c.guide === 'off' || c.guide === false ? 'off' : 'on';
  c.guideProgress = c.guideProgress === 'on' || c.guideProgress === true ? 'on' : 'off';
  c.fairLevel = [1, 2, 3].includes(Number(c.fairLevel)) ? Number(c.fairLevel) : DEFAULTS.fairLevel;
  c.fairDist = ['near', 'mid', 'far'].includes(c.fairDist) ? c.fairDist : DEFAULTS.fairDist;
  c.breathPattern = ['4-6', '5-5', 'inicial', 'suspiro', '4-2-6', 'caja'].includes(c.breathPattern) ? c.breathPattern : DEFAULTS.breathPattern;
  c.neckRange = ['suave', 'medio', 'amplio'].includes(c.neckRange) ? c.neckRange : DEFAULTS.neckRange;
  c.breathContent = ['ambos', 'estrella', 'pajaros', 'paisaje'].includes(c.breathContent) ? c.breathContent : DEFAULTS.breathContent;
  c.breathLandscape = ['amanecer', 'nubes', 'atardecer', 'noche', 'playa', 'cascada', 'pradera', 'bosque'].includes(c.breathLandscape) ? c.breathLandscape : DEFAULTS.breathLandscape;
  c.breathGuidedMin = [3, 5, 8, 10].includes(Number(c.breathGuidedMin)) ? Number(c.breathGuidedMin) : DEFAULTS.breathGuidedMin;
  c.breathSettleSecs = [20, 30, 60].includes(Number(c.breathSettleSecs)) ? Number(c.breathSettleSecs) : DEFAULTS.breathSettleSecs;
  c.breathSettle = c.breathSettle === 'off' || c.breathSettle === false ? 'off' : 'on';
  c.breathCount = c.breathCount === 'on' || c.breathCount === true ? 'on' : 'off';
  c.breathVoice = ['inicio', 'todas', 'off'].includes(c.breathVoice) ? c.breathVoice : DEFAULTS.breathVoice;
  c.breathVisual = ['barra', 'flor', 'luz'].includes(c.breathVisual) ? c.breathVisual : DEFAULTS.breathVisual;

  c.minH = clamp(num(c.minH, DEFAULTS.minH), 0.3, 2.0);
  c.maxH = clamp(num(c.maxH, DEFAULTS.maxH), 0.4, 2.2);
  if (c.maxH < c.minH + 0.1) c.maxH = Math.min(2.2, c.minH + 0.1);
  if (c.maxH < c.minH + 0.1) c.minH = c.maxH - 0.1;

  c.minD = clamp(num(c.minD, DEFAULTS.minD), 0.2, 1.2);
  c.maxD = clamp(num(c.maxD, DEFAULTS.maxD), 0.25, 1.3);
  if (c.maxD < c.minD + 0.05) c.maxD = Math.min(1.3, c.minD + 0.05);
  if (c.maxD < c.minD + 0.05) c.minD = c.maxD - 0.05;

  c.lateral = clamp(num(c.lateral, DEFAULTS.lateral), 0.1, 0.8);
  return c;
}

// Campos que la tablet del evaluador puede cambiar en el visor. Cualquier otro campo se ignora.
export const REMOTE_KEYS = ['gameMode', 'zone', 'side', 'position', 'minutes', 'reps', 'dwell', 'size', 'feedback', 'limitReach', 'ambient', 'audio3d', 'handLook', 'appleLevel', 'appleSpeed', 'appleArc', 'reachZone', 'reachMax', 'fairLevel', 'guide', 'guideProgress', 'fairDist', 'breathPattern', 'neckRange', 'breathContent', 'breathLandscape', 'breathGuidedMin', 'breathSettle', 'breathSettleSecs', 'breathCount', 'breathVoice', 'breathVisual'];

// Mezcla la configuración actual del visor con la que manda la tablet y la normaliza.
export function mergeConfig(current, incoming) {
  const patch = {};
  if (incoming && typeof incoming === 'object') {
    for (const k of REMOTE_KEYS) {
      if (Object.prototype.hasOwnProperty.call(incoming, k)) patch[k] = incoming[k];
    }
  }
  return normalizeConfig({ ...(current || {}), ...patch });
}

// Porcentaje de avance (0 a 100) por aciertos respecto de la meta de repeticiones.
export function progressPercent(hits, reps) {
  const h = Number(hits);
  const r = Number(reps);
  if (!Number.isFinite(h) || !Number.isFinite(r) || r <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((h / r) * 100)));
}

// Por qué terminó la parte de juego (se guarda en el registro para no tener que adivinar).
export const END_REASONS = {
  reps: 'Meta de repeticiones alcanzada',
  time: 'Se cumplió el tiempo programado',
  user: 'El usuario salió desde el visor',
  evaluator: 'Finalizada por el evaluador',
  removed: 'Visor retirado o sesión interrumpida',
};

export function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function horizontalDistance(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

// Si el kinesiólogo activó "limitar al alcance cómodo", ningún objetivo queda más lejos
// de lo que el usuario marcó como cómodo al calibrar.
// Alcance SOSTENIDO: el mayor valor que la mano mantuvo al menos `holdMs` seguidos (mínimo de cada tramo).
// Así un salto momentáneo del seguimiento de manos, o un estirón de un instante, no queda como "alcance cómodo".
// samples: [{t (ms), r (m)}] en orden de tiempo. Devuelve 0 si ningún tramo dura lo suficiente.
export function sustainedReach(samples, holdMs = 500, toleranceMs = 60) {
  let best = 0;
  let j = 0;
  for (let i = 0; i < samples.length; i++) {
    const tEnd = samples[i].t;
    while (j < i && samples[j].t < tEnd - holdMs) j++;
    // El tramo debe cubrir de verdad `holdMs` (hay una muestra justo antes de su inicio o en él)
    const startIdx = j > 0 ? j - 1 : j;
    if (tEnd - samples[startIdx].t < holdMs - toleranceMs) continue;
    let m = Infinity;
    for (let k = startIdx; k <= i; k++) m = Math.min(m, samples[k].r);
    if (m > best) best = m;
  }
  return best;
}

/* ---------- Alcance por tipo de movimiento ---------- */

export const MEASURE_LABELS = {
  frontal: 'Elevación frontal 90°',
  flexion: 'Flexión máxima de hombro',
  abduccion: 'Abducción',
};
// Cada movimiento se mide con una magnitud distinta de la muestra: adelante (r), altura de la mano (y) o lateral (lat).
export const MEASURE_KEY = { frontal: 'r', flexion: 'y', abduccion: 'lat' };
export const MIN_FRONTAL = 0.35; // m: por debajo la mano está en reposo
export const MIN_ABOVE_SHOULDER = 0.1; // m: en flexión máxima la mano debe estar al menos así sobre el hombro
export const MIN_LATERAL = 0.3; // m
const SHOULDER_BELOW_EYES = 0.25; // el hombro se estima 25 cm bajo los ojos

// Pico SOSTENIDO de una magnitud (key): el mayor valor que se mantuvo al menos holdMs seguidos.
// Igual que sustainedReach pero devuelve también la muestra que lo produjo, para registrar altura, lateral y distancia 3D
// de ese mismo instante. samples: [{t (ms), r, y, lat, ...}] en orden de tiempo.
export function sustainedPeak(samples, key = 'r', holdMs = 500, toleranceMs = 60) {
  let best = { value: 0, sample: null };
  let j = 0;
  for (let i = 0; i < samples.length; i++) {
    const tEnd = samples[i].t;
    while (j < i && samples[j].t < tEnd - holdMs) j++;
    const startIdx = j > 0 ? j - 1 : j;
    if (tEnd - samples[startIdx].t < holdMs - toleranceMs) continue;
    let m = Infinity;
    let at = samples[i];
    for (let k = startIdx; k <= i; k++) { if (samples[k][key] < m) { m = samples[k][key]; at = samples[k]; } }
    if (m > best.value) best = { value: m, sample: at };
  }
  return best;
}

// ¿La medición es válida para ese movimiento? Devuelve un aviso (texto) o '' si está bien.
export function validateMeasure(type, s, eyeH) {
  const f = (v) => v.toFixed(2).replace('.', ',') + ' m';
  if (type === 'frontal' && s.r < MIN_FRONTAL) {
    return 'Alcance muy corto (' + f(s.r) + '): pide que extienda el brazo hacia adelante un poco más, solo si es cómodo.';
  }
  if (type === 'flexion' && s.y < eyeH - SHOULDER_BELOW_EYES + MIN_ABOVE_SHOULDER) {
    return 'La mano no está sobre el hombro (altura ' + f(s.y) + '): pide que suba el brazo hacia arriba, solo si es cómodo.';
  }
  if (type === 'abduccion' && s.lat < MIN_LATERAL) {
    return 'Apertura lateral muy corta (' + f(s.lat) + '): pide que abra el brazo hacia el costado un poco más, solo si es cómodo.';
  }
  return '';
}

// Ángulo ESTIMADO del brazo (0° = colgando, 90° = horizontal, 180° = vertical sobre la cabeza). Se calcula con la
// posición de la mano y un hombro estimado a partir de la altura de ojos: es una aproximación, no reemplaza la goniometría.
export function estimateArmAngle(type, s, eyeH) {
  const shoulderY = eyeH - SHOULDER_BELOW_EYES;
  const out = type === 'abduccion' ? s.lat : s.r;
  const deg = 90 + (Math.atan2(s.y - shoulderY, Math.max(out, 0.001)) * 180) / Math.PI;
  return Math.round(Math.max(0, Math.min(180, deg)));
}

const r3 = (v) => Math.round(v * 1000) / 1000;
// Registro de una medición (metros con 3 decimales).
export function buildMeasure(type, s, eyeH, side = '') {
  return {
    side: side || '',
    horiz: r3(s.r), lat: r3(s.lat), alt: r3(s.y), d3: r3(s.d3),
    ang: estimateArmAngle(type, s, eyeH),
    eyeH: r3(eyeH),
  };
}

// Texto corto de una medición para resúmenes y listas.
export function describeMeasure(type, m) {
  if (!m) return '';
  const f = (v) => (typeof v === 'number' ? v.toFixed(2).replace('.', ',') : '–');
  const base = type === 'flexion' ? 'altura ' + f(m.alt) + ' m' : type === 'abduccion' ? f(m.lat) + ' m lateral' : f(m.horiz) + ' m adelante';
  return base + ' · ≈' + m.ang + '° (estimado)' + (m.side ? ' · mano ' + (m.side === 'left' ? 'izquierda' : m.side === 'right' ? 'derecha' : m.side) : '');
}

export function effectiveDistances(cfg, reach) {
  let maxD = cfg.maxD;
  let minD = cfg.minD;
  if (cfg.limitReach && reach) {
    // Regla de seguridad: ningún objetivo queda más lejos del alcance cómodo que marcó el usuario.
    maxD = Math.min(cfg.maxD, Math.max(0.25, reach));
    minD = Math.min(minD, maxD * 0.7);
  } else {
    // Sin límite por alcance, minD frontal no debe ser inferior a 0.40 m para evitar objetivos sobre el pecho
    minD = Math.max(0.40, minD);
    maxD = Math.max(minD + 0.10, maxD);
  }
  return { minD, maxD };
}

/* ---------- Zonas de trabajo por ángulo de flexión de hombro ---------- */
// El terapeuta elige dónde aparecen los objetivos según el ángulo ESTIMADO de flexión de hombro (0° = brazo colgando,
// 90° = brazo horizontal al frente, 180° = brazo vertical). Modelo simple: hombro 25 cm bajo los ojos y largo del brazo
// ≈ alcance frontal calibrado. Es una aproximación para ubicar objetivos, no una medición goniométrica.
// Rangos en grados (técnicos, a confirmar por el equipo):
export const REACH_ZONES = {
  bajo: { label: 'Bajo 90° (alcances bajos)', deg: [55, 78] },
  noventa: { label: 'A 90° (altura del hombro)', deg: [82, 98] },
  sobre: { label: 'Sobre 90° (alcances altos)', deg: [105, 140] },
};
export const MAX_RANGE_BAND = 12; // con «rango máximo»: los últimos 12° del máximo medido (nunca más allá)

// Banda de ángulos que se usará, según la zona y, si corresponde, el máximo de flexión medido en la calibración.
// ctx: { eyeH, armL, flexAng } (flexAng = ángulo estimado de la flexión máxima medida; puede faltar)
export function zoneBand(cfg, ctx = {}) {
  const z = REACH_ZONES[cfg.reachZone];
  if (!z) return null;
  let [lo, hi] = z.deg;
  if (ctx.flexAng > 0) {
    const top = Math.min(170, ctx.flexAng);
    // «Rango máximo» (zona sobre 90°): los últimos grados de lo que la persona logró en la calibración
    if (cfg.reachMax === 'on' && cfg.reachZone === 'sobre') { hi = top; lo = Math.max(90, top - MAX_RANGE_BAND); }
    // Nunca más arriba del máximo medido
    hi = Math.min(hi, top); lo = Math.min(lo, hi);
  }
  return [lo, hi];
}

// Punto (adelante, altura) para un ángulo de flexión dado
export function armPoint(deg, ctx) {
  const eyeH = ctx.eyeH > 0.5 ? ctx.eyeH : 1.15;
  const L = Math.max(0.3, Math.min(0.85, ctx.armL || 0.6));
  const a = (deg * Math.PI) / 180;
  return { fwd: L * Math.sin(a), y: eyeH - SHOULDER_BELOW_EYES - L * Math.cos(a) };
}

// Coordenadas locales: x lateral (+ derecha), y altura sobre el suelo, z hacia delante (negativa).
// El origen horizontal es la cabeza del usuario al calibrar.
// r = distancia horizontal cabeza-objetivo (el "alcance" de la guía).
export function pickTarget(cfg, dist, prev = null, rng = Math.random) {
  const band = zoneBand(cfg, cfg.zoneCtx || { eyeH: cfg.eyeH });
  if (band) return pickZoneTarget(cfg, dist, band, prev, rng);
  return pickTargetMixed(cfg, dist, prev, rng);
}

// Objetivo dentro de una zona de trabajo: se elige un ángulo de la banda, se calcula altura y distancia,
// y se respeta el tope de alcance cómodo (nunca más lejos que dist.maxD) y el lado elegido.
function pickZoneTarget(cfg, dist, band, prev, rng) {
  const ctx = { eyeH: cfg.eyeH, ...(cfg.zoneCtx || {}) };
  const cap = Math.max(0.25, (dist && dist.maxD) || 0.75);
  let best = null;
  for (let i = 0; i < 16; i++) {
    const deg = band[0] + rng() * (band[1] - band[0]);
    const pt = armPoint(deg, ctx);
    const r = Math.min(cap, Math.max(0.22, pt.fwd));
    const maxLat = Math.min(0.35, r * 0.55);
    let lo = -maxLat; let hi = maxLat;
    if (cfg.side === 'right') lo = -0.10 * maxLat; else if (cfg.side === 'left') hi = 0.10 * maxLat;
    const l = lo + rng() * (hi - lo);
    const f = Math.sqrt(Math.max(0, r * r - l * l));
    const y = Math.max(0.45, Math.min(2.15, pt.y));
    const pos = { x: l, y, z: -Math.max(0.05, f) };
    best = { pos, reach: Math.hypot(l, f), deg };
    if (!prev || distance(pos, prev) >= 0.12) break;
  }
  return best;
}

function pickTargetMixed(cfg, dist, prev = null, rng = Math.random) {
  const eyeH = typeof cfg.eyeH === 'number' && cfg.eyeH > 0.5 ? cfg.eyeH : 1.15;
  // Altura clínica ergonómica frontal: entre mitad del pecho (eyeH - 0.22) y vista (eyeH + 0.10)
  const targetMinH = Math.max(0.75, eyeH - 0.22);
  const targetMaxH = Math.min(1.70, eyeH + 0.10);

  // Tope duro: la distancia horizontal nunca supera dist.maxD (alcance cómodo si está activado el límite).
  const cap = Math.max(0.25, dist.maxD || 0.75);
  const floor = cap < 0.42 ? cap * 0.8 : 0.42;
  const minD = Math.min(Math.max(floor, dist.minD || floor), cap);
  const maxD = cap;

  let best = null;
  for (let i = 0; i < 16; i++) {
    const r = minD + rng() * (maxD - minD);

    // Amplitud lateral controlada (cono frontal funcional antero-lateral de ~35° a cada lado)
    const maxLat = Math.min(0.35, r * 0.55);
    let lo = -maxLat;
    let hi = maxLat;
    if (cfg.side === 'right') {
      lo = -0.10 * maxLat; // mayoritariamente cuadrante antero-derecho
      hi = maxLat;
    } else if (cfg.side === 'left') {
      lo = -maxLat;
      hi = 0.10 * maxLat; // cuadrante antero-izquierdo
    }

    const l = lo + rng() * (hi - lo);
    const f = Math.sqrt(Math.max(0, r * r - l * l)); // así la distancia horizontal es exactamente r
    const y = targetMinH + rng() * (targetMaxH - targetMinH);

    const pos = { x: l, y, z: -f };
    best = { pos, reach: Math.hypot(l, f) };
    if (!prev || distance(pos, prev) >= 0.12) break;
  }
  return best;
}

/* ---------- Cosecha del Manzano: niveles 2 y 3 ---------- */

export const FAIR_LEVEL_ES = { 1: 'Nivel 1: tarros fijos', 2: 'Nivel 2: el puesto cambia de lugar', 3: 'Nivel 3: cambia de lugar y de cantidad de tarros' };
export const APPLE_LEVEL_ES = { 1: 'Nivel 1: manzana fija', 2: 'Nivel 2: manzana que se mueve', 3: 'Nivel 3: manzana que cae' };

// Velocidades pensadas para rehabilitación (nunca rápidas):
//   move = metros por segundo al moverse (nivel 2) ; fall = velocidad máxima de caída (nivel 3) ;
//   accel = qué tan suave empieza a caer ; warn = segundos que la manzana vibra antes de caer (la señal de aviso)
export const APPLE_SPEEDS = {
  slow: { move: 0.06, fall: 0.45, accel: 1.1, warn: 2.2 },
  medium: { move: 0.11, fall: 0.7, accel: 1.6, warn: 1.6 },
};
export const APPLE_GROUND_Y = 0.06; // altura a la que llega una manzana que no se alcanzó
export const APPLE_MOVE_AMP = { x: 0.16, y: 0.09, z: 0.14 }; // cuánto se aleja (m) de su punto de partida: lados, alto, adelante/atrás

// Mismos límites que usa pickTarget (alcance cómodo y alturas ergonómicas)
export function targetBounds(cfg, dist) {
  const eyeH = typeof cfg.eyeH === 'number' && cfg.eyeH > 0.5 ? cfg.eyeH : 1.15;
  const cap = Math.max(0.25, (dist && dist.maxD) || 0.75);
  const floor = cap < 0.42 ? cap * 0.8 : 0.42;
  const minD = Math.min(Math.max(floor, (dist && dist.minD) || floor), cap);
  const band = zoneBand(cfg, cfg.zoneCtx || { eyeH });
  if (band) { // con zona de trabajo, la manzana que se mueve (nivel 2) se queda dentro de esas alturas
    const ctx = { eyeH, ...(cfg.zoneCtx || {}) };
    const a = armPoint(band[0], ctx).y; const c = armPoint(band[1], ctx).y;
    return { minD: Math.min(minD, cap * 0.6), maxD: cap, minH: Math.max(0.45, Math.min(a, c)), maxH: Math.min(2.15, Math.max(a, c)) };
  }
  return { minD, maxD: cap, minH: Math.max(0.75, eyeH - 0.22), maxH: Math.min(1.70, eyeH + 0.10) };
}

// Nivel 2: siguiente punto hacia donde se mueve la manzana. Siempre cerca de donde partió (base), dentro del alcance cómodo,
// y en el lado elegido por el terapeuta. Se mueve en cualquier dirección: derecha, izquierda, adelante y atrás (y un poco arriba y abajo).
export function moveWaypoint(cfg, dist, base, rng = Math.random) {
  const b = targetBounds(cfg, dist);
  const x = base.x + (rng() * 2 - 1) * APPLE_MOVE_AMP.x;
  const y = base.y + (rng() * 2 - 1) * APPLE_MOVE_AMP.y;
  const z = base.z + (rng() * 2 - 1) * APPLE_MOVE_AMP.z;
  return clampToReach({ x, y, z }, cfg, b);
}

// Deja un punto dentro del alcance cómodo, del cono frontal y de las alturas permitidas
export function clampToReach(p, cfg, b) {
  let { x, y, z } = p;
  y = Math.min(b.maxH, Math.max(b.minH, y));
  let r = Math.hypot(x, z) || 0.0001;
  const rr = Math.min(b.maxD, Math.max(b.minD, r));
  if (rr !== r) { x *= rr / r; z *= rr / r; r = rr; }
  const maxLat = Math.min(0.35, r * 0.55);
  let lo = -maxLat; let hi = maxLat;
  if (cfg.side === 'right') lo = -0.10 * maxLat;
  else if (cfg.side === 'left') hi = 0.10 * maxLat;
  x = Math.min(hi, Math.max(lo, x));
  const zz = Math.sqrt(Math.max(0, r * r - x * x));
  z = -Math.max(zz, 0.05); // siempre al frente
  return { x, y, z };
}

// Avanza un punto hacia una meta a velocidad fija (m/s). Devuelve el punto nuevo y si ya llegó.
// Un paso de la manzana que se mueve (nivel 2): va hacia su meta en línea recta, pero se mantiene dentro del
// alcance cómodo (en alcances cortos, la línea recta entre dos puntos podía pasar más cerca del cuerpo que el mínimo).
export function stepApple(pos, goal, speed, dt, cfg, dist) {
  const st = stepToward(pos, goal, speed, dt);
  return { pos: clampToReach(st.pos, cfg, targetBounds(cfg, dist)), arrived: st.arrived };
}
export function stepToward(pos, goal, speed, dt) {
  const dx = goal.x - pos.x; const dy = goal.y - pos.y; const dz = goal.z - pos.z;
  const d = Math.hypot(dx, dy, dz);
  const s = speed * dt;
  if (d <= s || d < 1e-6) return { pos: { x: goal.x, y: goal.y, z: goal.z }, arrived: true };
  return { pos: { x: pos.x + dx / d * s, y: pos.y + dy / d * s, z: pos.z + dz / d * s }, arrived: false };
}

// Nivel 3: de dónde cae la manzana. Cuelga MÁS ARRIBA, entre las hojas (no se toma ahí: solo se mira caer), y a
// distinta PROFUNDIDAD cada vez (cerca, media, lejos; siempre dentro del alcance cómodo), para que el paciente calcule
// la distancia y el momento de atraparla mientras baja por la zona de alcance. Valores técnicos, a confirmar en el Quest.
export const FALL_DEPTHS = [0.12, 1.0, 0.58]; // fracción del rango de alcance: cerca → lejos → media (se repite)
// Altura de partida sobre los ojos: más alta cuanto más lejos, así se mira hacia arriba con un ángulo parecido (~35°)
export const FALL_START_ABOVE = { min: 0.28, max: 0.58 };
// Arco a los lados (grados desde el frente) para el nivel 3: obliga a girar cabeza y tronco (plano transversal),
// además de la profundidad (sagital) y la altura de la caída (frontal/vertical). Valores técnicos, a confirmar.
export const APPLE_ARCS = { frente: 35, amplio: 60, completo: 85 };
// Recorrido del ángulo: va alternando lados y abriéndose y cerrándose (fracción del arco; + = derecha)
const ARC_SEQ_BOTH = [0.15, -0.55, 0.9, -0.25, 0.6, -1.0, 0.35, -0.8, 1.0];
const ARC_SEQ_ONE = [0.1, 0.55, 1.0, 0.3, 0.8, -0.1, 0.65, 0.2, 0.95]; // un solo lado (el elegido); casi nada al otro lado

export function fallStart(cfg, dist, n = 0, rng = Math.random) {
  const b = targetBounds(cfg, dist);
  const eyeH = typeof cfg.eyeH === 'number' && cfg.eyeH > 0.5 ? cfg.eyeH : 1.15;
  const f = FALL_DEPTHS[((n % FALL_DEPTHS.length) + FALL_DEPTHS.length) % FALL_DEPTHS.length];
  const r = b.minD + (b.maxD - b.minD) * Math.min(1, Math.max(0, f + (rng() - 0.5) * 0.12));
  const arc = APPLE_ARCS[cfg.appleArc] || APPLE_ARCS.amplio;
  const seq = cfg.side === 'right' || cfg.side === 'left' ? ARC_SEQ_ONE : ARC_SEQ_BOTH;
  let frac = seq[((n % seq.length) + seq.length) % seq.length] + (rng() - 0.5) * 0.1;
  frac = Math.max(-1, Math.min(1, frac));
  if (cfg.side === 'left') frac = -frac; // lado izquierdo: el mismo recorrido, en espejo
  const az = (frac * arc * Math.PI) / 180;
  const x = Math.sin(az) * r;
  const z = -Math.cos(az) * r;
  const fr = (r - b.minD) / Math.max(0.01, b.maxD - b.minD);
  const y = Math.min(2.05, eyeH + FALL_START_ABOVE.min + (FALL_START_ABOVE.max - FALL_START_ABOVE.min) * fr + (rng() - 0.5) * 0.04);
  return { x, y, z, r, band: f, azDeg: (az * 180) / Math.PI };
}

// Nivel 3: caída suave. Acelera poco a poco hasta una velocidad máxima baja.
export function fallStep(vy, dt, speeds) {
  return Math.max(-speeds.fall, vy - speeds.accel * dt);
}

// Nivel 3: pequeño temblor de aviso antes de caer (crece suavemente durante el aviso). k = progreso 0..1
export function warnShake(t, k) {
  const amp = 0.003 + 0.006 * k;
  return { x: Math.sin(t * 58) * amp, z: Math.cos(t * 47) * amp * 0.7, y: Math.sin(t * 31) * amp * 0.3 };
}

export function formatTime(sec) {
  const s = Math.max(0, Math.round(sec));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

/* ---------- Botones de los paneles en VR ---------- */

// Reparte botones en una cuadrícula dentro de area {x,y,w,h}. Devuelve [{id,label,x,y,w,h,...}].
export function layoutButtons(buttons, area, cols, gap = 14) {
  const n = buttons.length;
  if (!n) return [];
  const c = Math.min(cols || n, n);
  const rows = Math.ceil(n / c);
  const safeAreaW = Math.max(100, area.w || 100);
  const safeAreaH = Math.max(60, area.h || 60);
  const bw = Math.max(60, (safeAreaW - gap * (c - 1)) / c);
  const bh = Math.max(40, Math.min(110, (safeAreaH - gap * (rows - 1)) / rows));
  return buttons.map((b, i) => {
    const row = Math.floor(i / c);
    const inRow = row === rows - 1 ? n - row * c : c; // centra la última fila
    const col = i - row * c;
    const rowW = inRow * bw + (inRow - 1) * gap;
    const x0 = area.x + (safeAreaW - rowW) / 2;
    return { ...b, x: x0 + col * (bw + gap), y: area.y + row * (bh + gap), w: bw, h: bh };
  });
}

export function hitTestButtons(rects, x, y, pad = 12) {
  for (const r of rects) {
    if (x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad) return r.id;
  }
  return null;
}

/* ---------- Registro de sesión, CSV y resumen ---------- */

export function newRecord(cfg, now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return {
    uid: now.getTime() + '-' + Math.floor(Math.random() * 1e6),
    date: now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()),
    time: pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds()),
    code: cfg.code,
    zone: cfg.zone,
    side: cfg.side,
    position: cfg.position,
    gameMode: cfg.gameMode || 'apples',
    minutes: cfg.minutes,
    reps: cfg.reps,
    spawned: 0,
    hits: 0,
    activeSec: 0,
    avgReach: 0,
    maxReach: 0,
    comfortReach: null,
    pauses: 0,
    painBefore: null,
    painAfter: null,
    satisfaction: null,
    adverse: null,
    adverseDesc: '',
    endedEarly: false,
    endReason: '',
  };
}

const SIDE_ES = { right: 'Derecho', left: 'Izquierdo', both: 'Bilateral' };
const POS_ES = { sitting: 'Sentado', standing: 'De pie' };

export const CSV_COLUMNS = [
  'Fecha', 'Hora', 'Codigo', 'Zona', 'Lado', 'Posicion', 'ObjetivosGenerados', 'Aciertos', 'Duracion',
  'TiempoActivo', 'AlcancePromedio', 'AlcanceMaximo', 'AlcanceComodo', 'Pausas', 'DolorPre', 'DolorPost',
  'Satisfaccion', 'EfectoAdverso', 'DescripcionEfecto', 'FinalizadaAntes', 'MotivoFin',
];

function cell(v, decimals) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'Si' : 'No';
  if (typeof v === 'number') return decimals !== undefined ? v.toFixed(decimals).replace('.', ',') : String(v);
  return String(v).replace(/[;\r\n]+/g, ' ');
}

export function recordToRow(r) {
  return [
    cell(r.date), cell(r.time), cell(r.code), cell(r.zone), cell(SIDE_ES[r.side] || r.side), cell(POS_ES[r.position] || r.position),
    cell(r.spawned), cell(r.hits), cell(r.minutes * 60, 1), cell(r.activeSec, 1),
    r.hits > 0 && r.gameMode !== 'breath' ? cell(r.avgReach, 2) : '', r.hits > 0 && r.gameMode !== 'breath' ? cell(r.maxReach, 2) : '', // sin aciertos (o en Respira) no hay alcance: vacío, no 0
    r.comfortReach === null ? '' : cell(r.comfortReach, 2), cell(r.pauses), cell(r.painBefore), cell(r.painAfter),
    cell(r.satisfaction), r.adverse === null ? '' : cell(!!r.adverse), cell(r.adverseDesc), cell(!!r.endedEarly),
    cell(END_REASONS[r.endReason] || ''),
  ];
}

// Separador ";" y decimales con coma (Excel en español). BOM para que se vean las tildes.
export function buildCSV(records) {
  const lines = [CSV_COLUMNS.join(';')].concat(records.map((r) => recordToRow(r).join(';')));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export function buildSummary(r) {
  const m = (v) => (v ? v.toFixed(2).replace('.', ',') + ' m' : '—');
  return [
    'Sesión Calma en Movimiento (prototipo web)',
    'Fecha: ' + r.date + ' ' + r.time + (r.code ? '   Código: ' + r.code : ''),
    'Zona: ' + r.zone + '   Lado: ' + (SIDE_ES[r.side] || r.side) + '   Posición: ' + (POS_ES[r.position] || r.position),
    'Duración programada: ' + r.minutes + ' min   Tiempo activo: ' + formatTime(r.activeSec),
    'Objetivos: ' + r.hits + ' alcanzados de ' + r.spawned + ' generados (programados ' + r.reps + ')',
    'Alcance cómodo medido: ' + m(r.comfortReach) + '   Alcance promedio: ' + m(r.avgReach) + '   Alcance máximo: ' + m(r.maxReach),
    'Pausas: ' + r.pauses,
    'Dolor (EVN 0-10) antes: ' + (r.painBefore === null ? 'no registrado' : r.painBefore) + '   después: ' + (r.painAfter === null ? 'no registrado' : r.painAfter),
    'Satisfacción (1-5): ' + (r.satisfaction === null ? 'no registrada' : r.satisfaction),
    'Malestar o efecto adverso: ' + (r.adverse === null ? 'no registrado' : r.adverse ? 'Sí. ' + (r.adverseDesc || '(sin descripción)') : 'No'),
    'Término: ' + (r.endedEarly ? 'finalizada antes del tiempo u objetivos programados' : 'completada') + (END_REASONS[r.endReason] ? ' (' + END_REASONS[r.endReason] + ')' : ''),
    '',
    'Completar en la ficha: tolerancia, observaciones funcionales y conducta posterior.',
  ].join('\n');
}
