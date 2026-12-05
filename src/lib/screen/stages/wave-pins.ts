/**
 * 「波打ち釘のパチンコ盤」。
 *
 * サイン波状にうねる釘列を 7 段重ね、波の谷の直下に 5 つの穴を置く。
 * 玉は波の斜面で左右に振られながら下り、谷に落ちたところを穴が受ける。
 */
import {
	circleZone,
	defineStage,
	gatePair,
	holeZone,
	keepClear,
	pocketRow,
	staggerGrid,
	type Zone
} from './parts';
import type { NailSpec } from './types';

const HOLES = [
	{ id: 'upper-left', x: -0.56, z: 0.12, radius: 0.125 },
	{ id: 'upper-right', x: 0.56, z: 0.12, radius: 0.125 },
	{ id: 'lower-left', x: -0.58, z: 1.16, radius: 0.12 },
	{ id: 'lower-centre', x: 0, z: 1.16, radius: 0.12 },
	{ id: 'lower-right', x: 0.86, z: 1.16, radius: 0.12 }
];

const ZONES: Zone[] = [
	...HOLES.map(holeZone),
	...HOLES.map((hole) => circleZone(hole.x, hole.z - 0.32, 0.34))
];

/** 1 段ぶんのうねる釘列。谷の位置が段ごとにずれる。 */
function waveRow(index: number): NailSpec[] {
	const nails: NailSpec[] = [];
	const count = 9;
	for (let i = 0; i < count; i++) {
		const x = -1.36 + i * 0.34;
		const phase = i * 0.8 + index * 0.9;
		nails.push({ x, z: -1.98 + index * 0.38 + Math.sin(phase) * 0.14, id: `wave-${index}-${i}` });
	}
	return nails;
}

export const WAVE_PINS = defineStage({
	id: 'wave-pins',
	name: '波打ち釘のパチンコ盤',
	tagline: 'うねる釘の波を下り、谷の下の穴を狙う。',
	rules: { initialBalls: 8, likesPerHole: 1 },
	board: {
		innerHalfX: 1.6,
		backZ: -2.5,
		frontZ: 2.1,
		wallThickness: 0.16,
		wallHeight: 0.34,
		launch: { x: 0.57, z: -2.28 },
		launchSpeed: { min: 2.6, max: 6.6 },
		slopeDeg: 16
	},
	holes: HOLES,
	nails: [
		...[0, 1, 2, 3, 4, 5, 6, 7].flatMap(waveRow),
		// 谷の直下に穴を受ける釘。
		...HOLES.flatMap((hole) => gatePair({
			idPrefix: `${hole.id}-mouth`,
			x: hole.x,
			z: hole.z - 0.28,
			halfGap: 0.22
		})),
		// 下段の谷と穴のあいだを埋める千鳥。玉が最後まで跳ねる。
		// 穴の下からポケットの手前まで。最後のひと跳ねを作る。
		...staggerGrid({
			columns: 4,
			rows: 2,
			spacingX: 0.34,
			spacingZ: 0.26,
			z0: 1.62,
			keep: (x, z) => keepClear(x, z, ZONES)
		})
	].filter((nail) => Math.abs(nail.x) < 1.48 && keepClear(nail.x, nail.z, ZONES)),
	pockets: pocketRow(1.6, [0, 2, 0, 1, 0, 2, 0]),
	bumpers: [],
	guides: []
});
