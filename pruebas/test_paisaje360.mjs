// Respira 360: node pruebas/test_paisaje360.mjs
import assert from 'node:assert/strict';
import * as THREE from '../libs/three.module.min.js';
import { landscapePlan, landscapePhaseAt, breathAt, cycleSecs, patternHolds, BREATH_PATTERNS } from '../respira_logica.js';
import { normalizeConfig, DEFAULTS } from '../logic.js';
import { LandscapeScene } from '../paisaje360.js';

// 1) Reparto de la sesión: ciclos completos, llegada y vuelta de 1 min, cierre 20 s
{
  const p = landscapePlan(5, true, '4-6');
  assert.deepEqual([p.settle, p.guided, p.back, p.close, p.total, p.cycles], [60, 300, 60, 20, 440, 30]);
  const q = landscapePlan(5, false, 'suspiro');
  assert.equal(q.settle + q.back, 0);
  assert.equal(q.guided % cycleSecs('suspiro'), 0, 'nunca corta una respiración a la mitad');
  assert.equal(landscapePhaseAt(30, p).name, 'llegada');
  assert.equal(landscapePhaseAt(61, p).name, 'guiada');
  assert.equal(landscapePhaseAt(361, p).name, 'vuelta');
  assert.equal(landscapePhaseAt(421, p).name, 'cierre');
  assert.equal(landscapePhaseAt(441, p).name, 'fin');
}
// 2) Suspiro cíclico: dos inhalaciones (la segunda llena el resto) y exhalación larga
{
  const a = breathAt(1.9, 'suspiro'); const b = breathAt(2.9, 'suspiro'); const c = breathAt(8.9, 'suspiro');
  assert.equal(a.name, 'inhale'); assert.equal(b.name, 'inhale2'); assert.equal(c.name, 'exhale');
  assert.ok(a.size < 0.81 && b.size > a.size && b.size <= 1 && c.size < 0.05);
}
// 3) Patrones con retención de aire marcados como avanzados; los nuevos no retienen
assert.equal(patternHolds('caja'), true); assert.equal(patternHolds('4-2-6'), true);
['4-6', '5-5', 'inicial', 'suspiro'].forEach((k) => { assert.equal(patternHolds(k), false); assert.ok(BREATH_PATTERNS[k].steps.every((s) => !s.name.startsWith('hold'))); });
// 4) Configuración: valores válidos pasan, inválidos vuelven al defecto
{
  const c = normalizeConfig({ gameMode: 'breath', breathContent: 'paisaje', breathLandscape: 'bosque', breathGuidedMin: '8', breathPattern: 'suspiro' });
  assert.deepEqual([c.breathContent, c.breathLandscape, c.breathGuidedMin, c.breathPattern], ['paisaje', 'bosque', 8, 'suspiro']);
  const d = normalizeConfig({ breathLandscape: 'luna', breathGuidedMin: 7, breathVoice: 'x', breathCount: 'x' });
  assert.deepEqual([d.breathLandscape, d.breathGuidedMin, d.breathVoice, d.breathCount], [DEFAULTS.breathLandscape, 5, 'inicio', 'off']);
}
// 5) Escena: recorre las fases, cuenta respiraciones y termina sola; la luz guía solo en la fase guiada
{
  const phases = []; const words = []; let cyc = 0;
  const sc = new LandscapeScene(THREE, new THREE.Group(), { audioCtx: () => null, soundOn: () => false, onPhase: (n) => phases.push(n), onCycle: (n) => { cyc = n; }, onWord: (w) => words.push(w) });
  sc.configure({ breathLandscape: 'playa', breathGuidedMin: 3, breathSettle: 'on', breathPattern: '4-6', breathCount: 'on' }, 1.15);
  sc.start();
  let glowInSettle = 0; let glowInGuided = 0; let maxLanterns = 0;
  for (let i = 0; i < 72 * 400 && !sc.done; i++) {
    sc.step(1 / 72);
    if (sc.phase === 'llegada') glowInSettle = Math.max(glowInSettle, sc.barFrameMat.opacity);
    if (sc.phase === 'guiada' && sc.elapsed > 70) { glowInGuided = Math.max(glowInGuided, sc.barFrameMat.opacity); maxLanterns = Math.max(maxLanterns, sc.lanterns.length); }
  }
  assert.deepEqual(phases, ['llegada', 'guiada', 'vuelta', 'cierre', 'fin']);
  assert.ok(sc.done && Math.abs(sc.elapsed - sc.totalSecs()) < 0.1, 'termina sola al tiempo total');
  assert.equal(cyc, 18, '3 min a 6 resp/min = 18 respiraciones');
  assert.ok(glowInSettle > 0 && glowInSettle < glowInGuided, 'en la llegada la guía se ve más tenue que al respirar');
  assert.ok(glowInGuided > 0.3, 'guía visible al respirar');
  assert.ok(sc.bar.visible && !sc.flower.visible, 'por defecto, la barra');
  assert.equal(words.slice(0, 2).join(), 'inhale,exhale');
  assert.ok(maxLanterns >= 8 && maxLanterns <= 14, 'un farolillo por respiración, con tope: ' + maxLanterns);
  // la barra sube al inhalar
  const sc2 = new LandscapeScene(THREE, new THREE.Group(), {}); sc2.configure({ breathSettle: 'off', breathGuidedMin: 3, breathPattern: '4-6', breathVisual: 'flor' }, 1.15); sc2.start();
  assert.ok(sc2.flower.visible && !sc2.bar.visible, 'opción flor');
}
// Duración de la llegada elegible (20, 30 o 60 s); un valor raro vuelve al por defecto
{
  assert.equal(landscapePlan(5, true, '4-6', 30).settle, 30);
  assert.equal(landscapePlan(5, true, '4-6', 30).total, 30 + 300 + 60 + 20);
  assert.equal(landscapePlan(5, false, '4-6', 30).settle, 0, 'sin llegada, no hay espera');
  assert.equal(DEFAULTS.breathSettleSecs, 30);
  assert.equal(normalizeConfig({ breathSettleSecs: '20' }).breathSettleSecs, 20);
  assert.equal(normalizeConfig({ breathSettleSecs: 5 }).breathSettleSecs, 30, 'valor no permitido: vuelve a 30');
  assert.equal(normalizeConfig({ breathSettleSecs: 'x' }).breathSettleSecs, 30);
  const sc3 = new LandscapeScene(THREE, new THREE.Group(), {}); sc3.configure({ breathLandscape: 'playa', breathSettle: 'on', breathSettleSecs: 20, breathGuidedMin: 3, breathPattern: '4-6' }, 1.15);
  assert.equal(sc3.plan.settle, 20, 'la escena usa la llegada elegida');
}
console.log('OK: Respira 360');
