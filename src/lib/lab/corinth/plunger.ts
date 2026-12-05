import * as THREE from 'three';
import { BOARD, PLUNGER } from './layout';

/**
 * The plunger at the foot of the launch lane.
 *
 * A turned brass-knobbed push rod through a slot in the front rail: the head
 * sits in the lane where the marble rests against it, the rod runs out through
 * the rail, and the knob is what you see move when the shot charges. Built
 * along -z so `position.z` alone animates the pull.
 */
export interface PlungerRig {
	group: THREE.Group;
	/** Move the rig to the drawn-back distance (0 = at rest). */
	setPull: (pull: number) => void;
	dispose: () => void;
}

export function createPlunger(): PlungerRig {
	const group = new THREE.Group();
	group.name = 'corinth-plunger';

	const geo: THREE.BufferGeometry[] = [];
	const mat: THREE.Material[] = [];

	const headMat = new THREE.MeshStandardMaterial({
		color: '#b9905a',
		metalness: 0.72,
		roughness: 0.38
	});
	const rodMat = new THREE.MeshStandardMaterial({
		color: '#c6a678',
		metalness: 0.66,
		roughness: 0.42
	});
	mat.push(headMat, rodMat);

	// The face the marble rests against: a shallow cylinder across the lane.
	// Its front (toward the marble, i.e. -z) is at PLUNGER.zRest - radius.
	const headGeo = new THREE.CylinderGeometry(PLUNGER.radius, PLUNGER.radius, 0.085, 26);
	headGeo.rotateZ(Math.PI / 2);
	geo.push(headGeo);
	const head = new THREE.Mesh(headGeo, headMat);
	head.position.set(0, 0, PLUNGER.zRest);
	head.castShadow = true;
	head.receiveShadow = true;
	group.add(head);

	// A collar behind the head, so the part reads as turned brass.
	const collarGeo = new THREE.CylinderGeometry(PLUNGER.radius * 0.62, PLUNGER.radius * 0.72, 0.06, 22);
	collarGeo.rotateZ(Math.PI / 2);
	geo.push(collarGeo);
	const collar = new THREE.Mesh(collarGeo, headMat);
	collar.position.set(0, 0, PLUNGER.zRest + 0.07);
	collar.castShadow = true;
	group.add(collar);

	// The rod: runs from behind the collar out through the front rail.
	const rodLen = BOARD.frontZ + BOARD.wallT - PLUNGER.zRest + 0.22;
	const rodGeo = new THREE.CylinderGeometry(PLUNGER.rodRadius, PLUNGER.rodRadius, rodLen, 18);
	rodGeo.rotateX(Math.PI / 2);
	geo.push(rodGeo);
	const rod = new THREE.Mesh(rodGeo, rodMat);
	rod.position.set(0, 0, PLUNGER.zRest + rodLen * 0.5);
	rod.castShadow = true;
	group.add(rod);

	// The knob: outside the case, and the thing that visibly travels.
	const knobGeo = new THREE.SphereGeometry(PLUNGER.radius * 0.92, 24, 18);
	geo.push(knobGeo);
	const knob = new THREE.Mesh(knobGeo, headMat);
	knob.scale.set(1, 1, 0.72);
	knob.position.set(0, 0, BOARD.frontZ + BOARD.wallT + 0.16);
	knob.castShadow = true;
	knob.receiveShadow = true;
	group.add(knob);

	const restZ = 0;
	return {
		group,
		setPull: (pull: number) => {
			// The whole rig slides back toward the front rail (positive z).
			group.position.z = restZ + PLUNGER.pull * Math.max(0, Math.min(1, pull));
		},
		dispose: () => {
			for (const g of geo) g.dispose();
			for (const m of mat) m.dispose();
		}
	};
}
