// La mano virtual se oculta si queda muy cerca de los lentes y vuelve al alejarla: node pruebas/test_manos_cerca.mjs
import assert from 'node:assert/strict';
import * as THREE from '../libs/three.module.min.js';
import { buildHandVisuals, updateHandBones, JOINT_NAMES, HAND_HIDE_NEAR, HAND_SHOW_FAR } from '../manos.js';

const hd = new THREE.Group(); hd.visible = true;
buildHandVisuals(hd);
const head = new THREE.Vector3(0, 1.5, 0);
// mano plana a cierta distancia (m) delante de la cabeza
function place(dist) {
  JOINT_NAMES.forEach((n, i) => {
    const g = hd.joints[n]; g.visible = true;
    g.position.set((i % 5) * 0.012 - 0.03, 1.5, -dist - Math.floor(i / 5) * 0.012);
    g.updateMatrix(); g.matrixWorld.copy(g.matrix);
  });
}
const meshesVisible = () => JOINT_NAMES.every((n) => hd.joints[n].children.every((m) => m.visible));
const meshesHidden = () => JOINT_NAMES.every((n) => hd.joints[n].children.every((m) => !m.visible));

place(0.5); updateHandBones(hd, head);
assert.ok(meshesVisible() && hd.userData.palm.visible, 'mano lejos: se ve');
place(0.10); updateHandBones(hd, head);
assert.ok(meshesHidden() && !hd.userData.palm.visible && hd.userData.bones.every((b) => !b.mesh.visible), 'mano pegada a los lentes: se oculta');
place(0.23); updateHandBones(hd, head); // entre 0,20 y 0,27: sigue oculta (sin parpadeo)
assert.ok(meshesHidden(), 'zona intermedia: sigue oculta');
place(0.35); updateHandBones(hd, head);
assert.ok(meshesVisible() && hd.userData.palm.visible, 'al alejarla vuelve a verse');
place(0.23); updateHandBones(hd, head); // viniendo de lejos, a 0,23 se mantiene visible
assert.ok(meshesVisible(), 'zona intermedia viniendo de lejos: sigue visible');
// sin posición de la cabeza (compatibilidad): no oculta nada
place(0.05); updateHandBones(hd, null);
assert.ok(meshesVisible(), 'sin cabeza conocida: comportamiento anterior');
assert.ok(HAND_HIDE_NEAR < HAND_SHOW_FAR);
// Respira 360 (forceHide): la mano no se dibuja aunque esté lejos; al soltar la orden, vuelve
place(0.5); updateHandBones(hd, head, true);
assert.ok(meshesHidden() && !hd.userData.palm.visible, 'Respira 360: manos ocultas');
updateHandBones(hd, head, false);
assert.ok(meshesVisible() && hd.userData.palm.visible, 'al pausar vuelven a verse');
console.log('OK: la mano se oculta cerca de los lentes');
