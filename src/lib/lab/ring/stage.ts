import { archClearance, archLayout, archOuterEdge, laneCoverEdge } from '../../screen/stage/arch';
import {
	DEFAULT_RING_DAMPING,
	DEFAULT_RING_STRING_LENGTH,
	DEFAULT_RING_THICKNESS,
	hangingRingLayout
} from '../../screen/stage/hanging-ring';
import { FIRST_BOARD } from '../../screen/stages/first-board';
import {
	BALL_DIAMETER,
	circleZone,
	defineStage,
	hangingRing,
	hangingRingZone,
	keepClear,
	lanePockets,
	pocketRow,
	staggerGrid
} from '../../screen/stages/parts';
import {
	BALL_RADIUS,
	DEFAULT_SLOPE_DEG,
	NAIL_RADIUS,
	type HangingRingMaterial,
	type HangingRingSpec,
	type StageDefinition
} from '../../screen/stages/types';

export type RingLabPreset = 'single' | 'trio' | 'cascade';

export type RingLabConfig = {
	preset: RingLabPreset;
	/** 主リングの外半径（外径 2r > 玉径 0.16）。 */
	radius: number;
	/** 釘からリング外縁の結び目までの糸の長さ。 */
	stringLength: number;
	/** 振り子の減衰係数（1/s）。 */
	damping: number;
	/** 主リングの素材感。 */
	material: HangingRingMaterial;
	/** 盤の傾き（度）。 */
	slopeDeg: number;
};

export const DEFAULT_RING_LAB_CONFIG: RingLabConfig = {
	preset: 'single',
	radius: 0.23,
	stringLength: DEFAULT_RING_STRING_LENGTH,
	damping: DEFAULT_RING_DAMPING,
	material: 'wood',
	slopeDeg: DEFAULT_SLOPE_DEG
};

const MATERIAL_TINTS: Record<HangingRingMaterial, string> = {
	wood: '#b96d3b',
	brass: '#cfa855',
	resin: '#408787'
};

export type DropOffset = 'left' | 'center' | 'right';

export type DropShot = {
	x: number;
	z: number;
	vx: number;
	vz: number;
};

/** 検証用 `/lab/ring` のステージ定義を現在のパラメータから組み立てる。 */
export function buildRingLabStage(config: RingLabConfig = DEFAULT_RING_LAB_CONFIG): StageDefinition {
	const arch = archLayout(FIRST_BOARD.board);
	const pocketSpan = lanePockets(FIRST_BOARD.board, arch);
	const centre = (pocketSpan.from + pocketSpan.to) / 2;
	const board = {
		...FIRST_BOARD.board,
		slopeDeg: config.slopeDeg,
		pocketSpan,
		launchSpeed: { min: 4.0, max: 5.95 }
	};
	const pockets = pocketRow(board.innerHalfX, [0, 1, 0, 2, 0, 1, 0], pocketSpan);
	const baseTint = MATERIAL_TINTS[config.material];

	let rings: HangingRingSpec[];
	let nails: StageDefinition['nails'] = [];

	if (config.preset === 'trio') {
		const smallRadius = Math.max(0.13, Math.min(0.16, config.radius - 0.07));
		const midRadius = config.radius;
		const largeRadius = Math.min(0.31, Math.max(0.26, config.radius + 0.06));
		rings = [
			hangingRing({
				id: 'ring-small',
				x: centre - 0.92,
				z: -0.65,
				radius: smallRadius,
				thickness: DEFAULT_RING_THICKNESS,
				stringLength: Math.max(0.14, config.stringLength * 0.78),
				damping: config.damping,
				material: 'resin',
				tint: '#408787'
			}),
			hangingRing({
				id: 'ring-medium',
				x: centre,
				z: -0.82,
				radius: midRadius,
				thickness: DEFAULT_RING_THICKNESS,
				stringLength: config.stringLength,
				damping: config.damping,
				material: config.material,
				tint: baseTint
			}),
			hangingRing({
				id: 'ring-large',
				x: centre + 0.92,
				z: -0.65,
				radius: largeRadius,
				thickness: DEFAULT_RING_THICKNESS,
				stringLength: Math.min(0.48, config.stringLength * 1.15),
				damping: config.damping,
				material: 'brass',
				tint: '#cfa855'
			})
		];
	} else if (config.preset === 'cascade') {
		rings = [
			hangingRing({
				id: 'ring-top',
				x: centre,
				z: -1.18,
				radius: config.radius,
				thickness: DEFAULT_RING_THICKNESS,
				stringLength: config.stringLength,
				damping: config.damping,
				material: config.material,
				tint: baseTint
			}),
			hangingRing({
				id: 'ring-lower-left',
				x: centre - 0.68,
				z: 0.18,
				radius: Math.max(0.15, config.radius * 0.86),
				thickness: DEFAULT_RING_THICKNESS,
				stringLength: Math.max(0.16, config.stringLength * 0.88),
				damping: config.damping,
				material: 'resin',
				tint: '#57836e'
			}),
			hangingRing({
				id: 'ring-lower-right',
				x: centre + 0.68,
				z: 0.18,
				radius: Math.max(0.15, config.radius * 0.86),
				thickness: DEFAULT_RING_THICKNESS,
				stringLength: Math.max(0.16, config.stringLength * 0.88),
				damping: config.damping,
				material: 'brass',
				tint: '#cfa855'
			})
		];

		const draftStage = defineStage({
			id: 'lab-ring-cascade-draft',
			name: '',
			tagline: '',
			rules: { initialBalls: 99, likesPerHole: 1 },
			board,
			holes: [],
			pockets,
			nails: [],
			bumpers: [],
			hangingRings: rings,
			guides: []
		});
		// 各リングへのドロップ投入点（左・中央・右）周辺にも千鳥釘を置かない。
		const dropZones = rings.flatMap((_, idx) =>
			(['left', 'center', 'right'] as const).map((offset) => {
				const shot = ringDropShot(draftStage, offset, idx);
				return circleZone(shot.x, shot.z, BALL_RADIUS + NAIL_RADIUS + 0.04);
			})
		);
		const clearance = [
			...rings.flatMap((ring) => hangingRingZone(ring, Math.PI * 0.44)),
			...dropZones
		];
		const margin = BALL_DIAMETER + NAIL_RADIUS;
		nails = staggerGrid({
			idPrefix: 'cascade',
			spacingX: 0.36,
			spacingZ: 0.32,
			columns: 5,
			rows: 10,
			x0: centre,
			z0: -1.85
		}).filter(
			({ x, z }) =>
				x > -board.innerHalfX + margin + 0.04 &&
				x < laneCoverEdge(arch) - margin - 0.04 &&
				z < 1.48 &&
				z > (archOuterEdge(arch, x) ?? Infinity) &&
				archClearance(arch, x, z) > margin + 0.04 &&
				keepClear(x, z, clearance)
		);
	} else {
		// 単体モード: 振り子の動きと糸・結び目・影をじっくり観察できる見通しのよい盤面。
		rings = [
			hangingRing({
				id: 'ring-hero',
				x: centre,
				z: -0.78,
				radius: config.radius,
				thickness: DEFAULT_RING_THICKNESS,
				stringLength: config.stringLength,
				damping: config.damping,
				material: config.material,
				tint: baseTint
			})
		];
		nails = [
			{ id: 'frame-left', x: centre - 1.08, z: -1.12 },
			{ id: 'frame-right', x: centre + 1.08, z: -1.12 }
		];
	}

	return defineStage({
		id: `lab-ring-${config.preset}`,
		name: '吊りリング検証盤',
		tagline: '釘から糸で吊るされたリングの振り子挙動を確かめるラボ盤面。',
		rules: { initialBalls: 99, likesPerHole: 1 },
		board,
		holes: [],
		pockets,
		nails,
		bumpers: [],
		hangingRings: rings,
		guides: []
	});
}

/** 指定リングの左右肩または中央へ狙い撃つドロップ位置・初速を返す。 */
export function ringDropShot(
	stage: StageDefinition,
	offset: DropOffset,
	ringIndex = 0
): DropShot {
	const rings = stage.hangingRings ?? [];
	const target = rings[ringIndex] ?? rings[0];
	if (!target) {
		return { x: 0, z: -1.2, vx: 0, vz: 1.5 };
	}
	const layout = hangingRingLayout(target);
	const minNailClear = BALL_RADIUS + NAIL_RADIUS + 0.025;
	const shoulderDx = Math.min(
		layout.outerRadius * 0.92,
		Math.max(layout.outerRadius * 0.72, minNailClear)
	);
	const startZ = Math.max(stage.board.backZ + 0.35, target.z - 0.42);

	if (offset === 'left') {
		return { x: target.x - shoulderDx, z: startZ, vx: 0.08, vz: 1.65 };
	}
	if (offset === 'right') {
		return { x: target.x + shoulderDx, z: startZ, vx: -0.08, vz: 1.65 };
	}
	// 中央ドロップ: 糸の長さに余裕があれば釘の下からリング天頂へ、短ければ釘の脇から中央寄りへ。
	if (layout.stringLength >= BALL_DIAMETER + 0.08) {
		return {
			x: target.x + 0.02,
			z: target.z + NAIL_RADIUS + BALL_RADIUS + 0.025,
			vx: 0,
			vz: 1.75
		};
	}
	return { x: target.x + minNailClear * 0.55, z: startZ, vx: -0.05, vz: 1.7 };
}
