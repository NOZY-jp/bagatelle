import { linePath, spiralPath, type StripSample } from './bendwood';
import type { PinSpec } from './pins';

/**
 * One corinth board, measured once and shared by the renderer and the physics,
 * so the wood you see and the colliders the marble rolls on cannot drift apart.
 *
 * Coordinates are *board space*: x across, z toward the front (down the slope),
 * y up from the bottom board's underside. The assembly is tipped by `slope`
 * about x for the camera, and the physics world keeps the board flat and tips
 * gravity instead, which keeps every number in this file readable.
 *
 * The cabinet is *portrait*, the way a real craft corinth game stands: a tall
 * narrow case (3.4 wide × 5.6 long here, about 1:1.65) with a long launch lane
 * running the whole right side, the bent strip carrying the shot across the
 * top, and the pin field and pocket row filling everything below.
 */

export const DEG = Math.PI / 180;

export const BOARD = {
	innerHalfX: 1.7,
	backZ: -3.25,
	frontZ: 2.35,
	boardT: 0.16,
	wallT: 0.16,
	wallH: 0.34,
	slope: 11 * DEG,
	chamfer: 0.012
} as const;

export const MARBLE_RADIUS = 0.08;

/**
 * The bent strip.
 *
 * One circular bend spanning the top of the board. Its start sits exactly on
 * the right rail's inner face and its tangent there runs straight up the board,
 * so the strip's cut end is hidden inside the rail: there is no end face for a
 * marble to hit. From there it rises over the back, turns the top corner and
 * comes back down the left, ending free in the field.
 *
 * The circle's centre is inside the pin field, so the face the marble meets is
 * *concave* — a guide, not an obstacle. A shot sent up the right lane meets it
 * where the face is only slightly oblique, is deflected left, and is then
 * carried all the way round: up the right, across the back, down the left, and
 * off the free end into the pins. That ride is the whole board.
 *
 * `radius` is tied to the rail: the strip's start is at `cx + radius`, which
 * must be the right rail's inner face, so `cx = innerHalfX - radius`. The top
 * of the arc (`cz - radius`) is set one marble's worth below the back rail.
 */
export const ARCH = {
	cx: BOARD.innerHalfX - 1.92,
	cz: BOARD.backZ + 0.4 + 1.92,
	radius: 1.92,
	/**
	 * How much the guide's radius tightens per radian of sweep. This is the
	 * single number that decides whether a shot rides the arch or ricochets off
	 * it: with 0 (a true circle) the wall curves away from the ball's straight
	 * path immediately after the tangent point and the ball leaves; at ~0.1 the
	 * wall keeps overtaking the ball by a hair all the way round.
	 */
	tighten: 0.05,
	a0: 0,
	a1: 132 * DEG,
	height: 0.3,
	thickness: 0.055,
	/** 240 columns: the fold between neighbouring chords is under half a degree. */
	segments: 240
} as const;

export function archPoint(angle: number): { x: number; z: number } {
	return { x: ARCH.cx + Math.cos(angle) * ARCH.radius, z: ARCH.cz - Math.sin(angle) * ARCH.radius };
}

export const ARCH_START = archPoint(ARCH.a0);
export const ARCH_END = archPoint(ARCH.a1);

export function stripPath(): StripSample[] {
	return spiralPath(
		ARCH.cx,
		ARCH.cz,
		ARCH.radius,
		ARCH.tighten,
		ARCH.a0,
		ARCH.a1,
		ARCH.segments
	);
}

/**
 * The launch lane's partition board: a straight offcut screwed down between the
 * lane and the pin field. It is a divider, not a wall the shot rides — the
 * marble travels against the *right rail*, which is what continues into the
 * arch (see LANE_X below).
 *
 * It runs the length of the cabinet and stops just short of the arch, so the
 * lane is open at the top and the shot leaves over its end.
 */
export const LANE_WALL = {
	/** Guide (left) face, which the marbles rest against. */
	x: 1.26,
	thickness: 0.09,
	height: 0.3,
	z0: BOARD.frontZ - 0.02,
	z1: ARCH.cz + 0.12
} as const;

export function laneWallPath(): StripSample[] {
	return linePath(LANE_WALL.x, LANE_WALL.z0, LANE_WALL.x, LANE_WALL.z1, 6);
}

/**
 * Marble centre line up the lane, and the single number that makes the shot
 * ride the arch instead of hitting it.
 *
 * The lane's guide surface is the right rail's inner face, and the arch's inner
 * face starts on that same face at `a = 0` with the same tangent (straight up
 * the board). A marble running against the rail therefore transitions into the
 * bend with **zero angle and zero step**. For that to be true its *centre* must
 * sit on the circle of radius `ARCH.radius - MARBLE_RADIUS` about the arch's
 * centre, tangent to that face:
 *
 *   LANE_X = ARCH.cx + ARCH.radius - MARBLE_RADIUS
 *
 * Any smaller (an earlier pass used 1.735) puts the lane line *inside* that
 * circle, so the marble meets the arch at ~70° and bounces off it.
 */
export const LANE_X = ARCH.cx + ARCH.radius - MARBLE_RADIUS;

/**
 * The plunger at the foot of the lane.
 *
 * Its face rests at `zRest`; pulling the shot back draws it toward the front
 * rail by up to `pull`, and the marble waiting in the lane follows the face
 * down the slope (gravity does that on a real board, and here the marble is
 * repositioned on the face while it is queued). The rod runs out through a
 * slot in the front rail, so a long pull shows the handle sticking out of the
 * case — the unambiguous read of "the shot is charged".
 */
export const PLUNGER = {
	zRest: BOARD.frontZ - 0.42,
	// Kept shallow: the waiting marble follows the face down the slope, and a
	// 0.26 pull put it half under the front rail, where it read as missing
	// rather than as drawn back.
	pull: 0.2,
	radius: 0.062,
	rodRadius: 0.028
} as const;

/** Where the marble sits, and is fired from, with the plunger at rest. */
export const LAUNCH_Z = PLUNGER.zRest - MARBLE_RADIUS;
/** Spacing of the marbles waiting in the lane. */
export const QUEUE_GAP = 0.17;

/** Pockets along the front rail, between the left rail and the lane partition. */
export const POCKET_DEPTH = 0.5;
export const POCKET_FRONT = BOARD.frontZ - POCKET_DEPTH;
export const POCKET_DIVIDER = 0.075;
export const POCKET_HEIGHT = 0.24;

/** Five pockets between the left rail and the lane partition, ruled by four dividers. */
export const POCKETS: Array<{ x: number; width: number; label: number; color: string }> = [
	{ x: -1.404, width: 0.592, label: 5, color: '#7b5bb0' },
	{ x: -0.812, width: 0.592, label: 2, color: '#e0c53c' },
	{ x: -0.22, width: 0.592, label: 9, color: '#4db6a4' },
	{ x: 0.372, width: 0.592, label: 1, color: '#e07ea6' },
	{ x: 0.964, width: 0.592, label: 3, color: '#4f8fd0' }
];

export function pocketDividers(): number[] {
	const xs = POCKETS.map((p) => p.x + p.width * 0.5).slice(0, -1);
	xs.sort((a, b) => a - b);
	return xs;
}

/** Shortest distance from a board point to the guide's centreline. */
export function distanceToGuide(x: number, z: number, path = stripPath()): number {
	let best = Infinity;
	for (let i = 0; i + 1 < path.length; i++) {
		const a = path[i];
		const b = path[i + 1];
		const ex = b.x - a.x;
		const ez = b.z - a.z;
		const lengthSq = ex * ex + ez * ez || 1e-9;
		let t = ((x - a.x) * ex + (z - a.z) * ez) / lengthSq;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		const d = Math.hypot(x - (a.x + ex * t), z - (a.z + ez * t));
		if (d < best) best = d;
	}
	return best;
}

/**
 * The marble rides the guide with its centre `MARBLE_RADIUS` off the wall, so
 * anything standing within about two marble radii of the wall is in the way —
 * a pin there does not merely deflect the shot, it ends the ride. The field is
 * trimmed against the *real* path (not a circle) so retuning the spiral cannot
 * quietly leave a pin in the ride.
 */
export const RIDE_CLEARANCE = MARBLE_RADIUS * 2 + 0.09;

/** The pins that fence each pocket's mouth into a narrow gate. */
export const POCKET_GATE = {
	halfGap: 0.17,
	z: POCKET_FRONT - 0.15,
	radius: 0.0152,
	stand: 0.19
} as const;

/**
 * The pin field: a staggered grid filling the open part of the board below the
 * arch, trimmed so every pin stays a marble's width clear of the strip, the
 * lane partition and the pocket row.
 *
 * Everything on the playing field is laid out about one axis, `FIELDS_AXIS`:
 * the arch's circle is centred on it, the five pockets are centred on it, the
 * pin rows are mirrored about it, and the bumpers are hung symmetrically about
 * it. A craft corinth board is drawn out with a pair of dividers, and the board
 * looks wrong the moment that axis drifts.
 */
export const FIELDS_AXIS = ARCH.cx;

/**
 * Half-width of the pin field about the axis. The left reach is set by the left
 * rail; the right by the lane partition, so the field is a rectangle about
 * `FIELDS_AXIS` rather than about the cabinet's centre.
 */
const FIELD_REACH = { left: 1.36, right: 1.36 };

/**
 * The central chute.
 *
 * A corinth board's pleasure is watching a shot fall *through* the field, so
 * the middle of this one is deliberately left open: no field pin stands within
 * `halfWidth` of the axis, and no rubber band crosses it. The result is a clean
 * straight run from the top of the board to the centre pocket, with the pin
 * field and the bumpers working on either side of it.
 *
 * The width is set by the lattice: with `spacingX` 0.302 and the staggered
 * rows, clearing ±0.20 removes the on-axis column and the half-pitch column,
 * leaving the lane bounded by pins at ±0.302 — a 0.60 opening, three and a
 * half marble diameters, so a shot never wedges at the mouth.
 */
export const CENTRAL_LANE = { halfWidth: 0.2 } as const;

/**
 * Rubber bands, as a plan rather than as geometry.
 *
 * Each band is a small triangle of three pins — six of them, in three mirrored
 * tiers. Nothing is strung *across* the board: the centre is left to the lane,
 * and a band only ever sits on a flank, where its job is to catch a shot that
 * has drifted wide and throw it back toward the middle.
 *
 * Why triangles and not the old two-pin bars: on this lattice *every* legal
 * two-pin span of a useful length has another pin standing on its midpoint, so
 * a two-pin bar either cuts through a pin or has to be a stub. An empty
 * triangle is the smallest shape that is genuinely clear of the rest of the
 * field, and it saves the band from the straight-line look that read as a
 * barrier.
 *
 * Offsets are given from `FIELDS_AXIS` so every band has an exact mirror: the
 * left tier and the right tier are the same three numbers with the sign
 * flipped, and nothing can drift when one side is retuned.
 */
export interface BumperPlan {
	id: string;
	label: string;
	tint: string;
	/** Triples of board-space offsets from the axis, at an explicit `z`. */
	offsets: Array<{ dx: number; z: number }>;
}

/**
 * The three tiers, generated from one table so the mirror cannot drift.
 *
 * Each entry is the *left* band; the right band is its mirror through the axis.
 * The anchors are exact points of the lattice produced by `pinLayout`, which is
 * what lets `resolveBumpers` snap to them without searching.
 */
const UPPER_LEFT = [
	{ dx: -1.057, z: -1.954 },
	{ dx: -1.208, z: -1.708 },
	{ dx: -0.906, z: -1.708 }
];
const MID_LEFT = [
	{ dx: -0.755, z: -0.97 },
	{ dx: -0.906, z: -0.724 },
	{ dx: -0.604, z: -0.724 }
];
const LOWER_LEFT = [
	{ dx: -0.604, z: 0.26 },
	{ dx: -0.302, z: 0.26 },
	{ dx: -0.453, z: 0.506 }
];

const mirrorOffsets = (offsets: Array<{ dx: number; z: number }>) =>
	offsets.map((o) => ({ dx: -o.dx, z: o.z }));

export const BUMPER_PLANS: BumperPlan[] = [
	{ id: 'tri-upper-left', label: '3本掛け・上段左', tint: '#b8802f', offsets: UPPER_LEFT },
	{ id: 'tri-upper-right', label: '3本掛け・上段右', tint: '#b8802f', offsets: mirrorOffsets(UPPER_LEFT) },
	{ id: 'tri-mid-left', label: '3本掛け・中段左', tint: '#bb8332', offsets: MID_LEFT },
	{ id: 'tri-mid-right', label: '3本掛け・中段右', tint: '#bb8332', offsets: mirrorOffsets(MID_LEFT) },
	{ id: 'tri-lower-left', label: '3本掛け・下段左', tint: '#b27a2b', offsets: LOWER_LEFT },
	{ id: 'tri-lower-right', label: '3本掛け・下段右', tint: '#b27a2b', offsets: mirrorOffsets(LOWER_LEFT) }
];

/** A band's anchors in board space. */
export function bumperPolygon(plan: BumperPlan): Array<{ x: number; z: number }> {
	return plan.offsets.map((o) => ({ x: FIELDS_AXIS + o.dx, z: o.z }));
}

/**
 * Clear space a band needs around it.
 *
 * Two marble radii plus a margin: the test is not "did the band cut a pin" but
 * "could a marble pass between this pin and the band", because a pin that only
 * grazes the rubber still traps a marble in the gap and stalls the board.
 */
export const BUMPER_CLEARANCE = MARBLE_RADIUS * 2 + 0.03;

/** Shortest distance from a point to a band polygon; 0 when inside it. */
export function distanceToBumper(x: number, z: number): number {
	let best = Infinity;
	for (const plan of BUMPER_PLANS) {
		const poly = bumperPolygon(plan);
		let inside = false;
		for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
			const a = poly[i];
			const b = poly[j];
			if (a.z > z !== b.z > z) {
				const cross = ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x;
				if (x < cross) inside = !inside;
			}
		}
		if (inside) return 0;
		for (let i = 0; i < poly.length; i++) {
			const a = poly[i];
			const b = poly[(i + 1) % poly.length];
			const ex = b.x - a.x;
			const ez = b.z - a.z;
			const lengthSq = ex * ex + ez * ez || 1e-9;
			let t = ((x - a.x) * ex + (z - a.z) * ez) / lengthSq;
			t = t < 0 ? 0 : t > 1 ? 1 : t;
			const d = Math.hypot(x - (a.x + ex * t), z - (a.z + ez * t));
			if (d < best) best = d;
		}
	}
	return best;
}

/** True when `x,z` is one of the band anchors (so the band may hang on it). */
function isBumperAnchor(x: number, z: number): boolean {
	for (const plan of BUMPER_PLANS) {
		for (const o of plan.offsets) {
			if (Math.abs(x - (FIELDS_AXIS + o.dx)) < 1e-6 && Math.abs(z - o.z) < 1e-6) return true;
		}
	}
	return false;
}

export function pinLayout(): PinSpec[] {
	const guide = stripPath();
	const pins: PinSpec[] = [];
	/** Pitch of the staggered grid. ~1.6 marble diameters, like a real board. */
	const spacingX = 0.302;
	const spacingZ = 0.246;
	const rows = 20;

	let seed = 424242;
	const rand = () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
		return ((seed >>> 8) & 0xffffff) / 0x1000000;
	};

	const make = (x: number, z: number): PinSpec => ({
		x,
		z,
		// A corinth pin is a long thin wire with a small pressed head: the head
		// is only ~1.5× the shank, and the pin stands about 1.25 marble
		// diameters proud. The marble is struck by the *wire*, which is why the
		// collider is the whole standing shank.
		radius: 0.0165 + rand() * 0.0012,
		stand: 0.2 + (rand() - 0.5) * 0.016,
		lean: 0.012 + rand() * 0.026,
		leanDir: rand() * Math.PI * 2,
		spin: rand() * Math.PI * 2,
		tone: rand()
	});

	const keep = (x: number, z: number): boolean => {
		// Clear of the rails, the lane corridor and the pocket row.
		if (x < FIELDS_AXIS - FIELD_REACH.left || x > FIELDS_AXIS + FIELD_REACH.right) return false;
		// The central chute stays empty: a shot has to be able to fall straight
		// down the middle of the board without being fended off by a pin.
		if (Math.abs(x - FIELDS_AXIS) < CENTRAL_LANE.halfWidth) return false;
		// No pin may stand in a bumper's rubber or in the slot a marble needs to
		// pass it. The anchors themselves are exempt — the band hangs on them.
		// This is the guarantee, not a check on it: retuning the lattice cannot
		// quietly push a pin through a band, because the field simply will not
		// place one there.
		if (!isBumperAnchor(x, z) && distanceToBumper(x, z) < BUMPER_CLEARANCE) return false;
		// A pin this close to a rail leaves a gap narrower than a marble, and a
		// marble that reaches it is *wedged*: measured on this board, a shot coming
		// off the arch jammed between the left rail and the first column of pins
		// and sat there. Every wall keeps a gap a marble rolls through.
		const WEDGE = MARBLE_RADIUS * 2 + 0.09;
		if (x < -BOARD.innerHalfX + WEDGE || x > LANE_WALL.x - WEDGE) return false;
		if (z > POCKET_FRONT - 0.28) return false;
		if (z < BOARD.backZ + 0.42) return false;
		// Keep the ride clear: nothing may stand inside the band the marble
		// sweeps along the guide.
		if (distanceToGuide(x, z, guide) < RIDE_CLEARANCE) return false;
		return true;
	};

	for (let r = 0; r < rows; r++) {
		const z = -2.2 + r * spacingZ;
		const shift = r % 2 === 0 ? 0 : spacingX * 0.5;
		const columns = 11;
		for (let c = 0; c < columns; c++) {
			const offset = (c - (columns - 1) * 0.5) * spacingX + shift;
			if (offset < 0) continue;
			const x = FIELDS_AXIS + offset;
			// Mirror through the axis: the field is exactly left-right symmetric,
			// so a shot that enters from the right is treated like one from the
			// left and no side is secretly easier.
			if (keep(x, z)) pins.push(make(x, z));
			if (offset > 1e-6) {
				const mirror = FIELDS_AXIS - offset;
				if (keep(mirror, z)) pins.push(make(mirror, z));
			}
		}
	}

	// Pocket gates: a pair of pins fencing each mouth, so a marble has to be
	// pointed at a pocket rather than merely arriving at the front row. Two
	// extra pins behind each gate narrow the throat into a chute.
	const GATE_WEDGE = MARBLE_RADIUS * 2 + 0.07;
	for (const pocket of POCKETS) {
		for (const side of [-1, 1]) {
			const x = pocket.x + side * POCKET_GATE.halfGap;
			// Where the gate would stand in the wall's own wedge zone the rail
			// (or the lane partition) is already the fence, so leave it out.
			if (x < -BOARD.innerHalfX + GATE_WEDGE || x > LANE_WALL.x - GATE_WEDGE) continue;
			pins.push({
				x,
				z: POCKET_GATE.z,
				radius: POCKET_GATE.radius,
				stand: POCKET_GATE.stand,
				lean: 0.006,
				leanDir: 0,
				spin: rand() * Math.PI * 2,
				tone: rand()
			});
		}
	}

	return pins;
}

/**
 * What the marble actually strikes: the head. A capsule of the head radius
 * standing over the wood catches the ball at head height, which is where the
 * visible pin is widest; the thin wire below it is not worth colliding with.
 */
export const PIN_COLLIDER = {
	/** A whisker fatter than the visible wire: CCD still needs a target. */
	radius: 0.0165,
	/** Centre of the capsule's line segment, measured from the board's top. */
	centre: 0.101,
	halfHeight: 0.087
} as const;

export const STRIP_COLLIDER_HEIGHT = ARCH.height;
