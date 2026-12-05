import { BALL_RADIUS, BOARD_THICKNESS, type SpinnerSpec } from '../stages/types';

export const SPINNER_Y = BOARD_THICKNESS + BALL_RADIUS;
export const SPINNER_HUB_BOTTOM = -0.03;
export const SPINNER_HUB_TOP = 0.043;
export const SPINNER_AXLE_STAND = BALL_RADIUS + SPINNER_HUB_TOP + 0.004;

// 先端を丸めた羽根の輪郭。
const ROUNDED_BLADE_CURVES = [
	[[0.13, -0.09], [0.137, -0.14], [0.19, -0.17], [0.255, -0.171]],
	[[0.255, -0.171], [0.44, -0.174], [0.699, -0.139], [0.828, -0.075]],
	[[0.828, -0.075], [0.899, -0.04], [0.952, -0.017], [0.958, 0.025]],
	[[0.958, 0.025], [0.964, 0.065], [0.924, 0.096], [0.856, 0.105]],
	[[0.856, 0.105], [0.687, 0.133], [0.427, 0.165], [0.24, 0.132]],
	[[0.24, 0.132], [0.142, 0.114], [0.117, 0.005], [0.13, -0.09]]
] as const;

const ROUNDED_BLADE_OUTLINE = ROUNDED_BLADE_CURVES.flatMap(([start, first, second, end]) =>
	Array.from({ length: 8 }, (_, index) => {
		const t = index / 8;
		const s = 1 - t;
		const weights = [s ** 3, 3 * s * s * t, 3 * s * t * t, t ** 3];
		const [x, z] = [0, 1].map((axis) =>
			[start, first, second, end].reduce((sum, point, i) => sum + point[axis] * weights[i], 0)
		);
		return { x, z };
	})
);

/** 釘の位置を原点に、深さの違う二本の弧から三日月を作る。 */
function crescentOutline(radius: number, flip: number) {
	const segments = 14;
	const sections = Array.from({ length: segments + 1 }, (_, index) => {
		const angle = Math.PI * (index / segments - 0.5);
		const bow = Math.cos(angle);
		const z = 0.86 * radius * Math.sin(angle);
		return {
			outer: { x: flip * radius * (0.34 - 0.66 * bow), z },
			inner: { x: flip * radius * (0.37 - 0.22 * bow), z }
		};
	});
	const outline = [
		...sections.map(({ outer }) => outer),
		...sections.map(({ inner }) => inner).reverse()
	];
	// 内側のくぼみを残すため、弧と弧の間を凸の短い区画に分ける。
	const collisionOutlines = sections.slice(1).map(({ outer, inner }, index) => {
		const previous = sections[index];
		return [previous.outer, outer, inner, previous.inner];
	});
	return { outline, collisionOutlines };
}

/** 同じ曲線と面取り寸法から、見た目と当たり判定を作る。 */
export function spinnerLayout({ radius, shape, bladeCount = 4, mirrored }: SpinnerSpec) {
	const flip = mirrored ? -1 : 1;
	const dimensions = {
		bladeThickness: Math.min(0.042, radius * 0.16),
		bladeBevel: Math.min(0.009, radius * 0.027)
	};
	if (shape === 'crescent') {
		const { outline, collisionOutlines } = crescentOutline(radius, flip);
		return { ...dimensions, outline, collisionOutlines, bladeAngles: [0], hubRadius: radius * 0.12 };
	}
	const widthScale = bladeCount === 6 ? 0.82 : 1;
	const outline = ROUNDED_BLADE_OUTLINE.map(({ x, z }) => ({ x: flip * x * radius, z: z * radius * widthScale }));
	return {
		...dimensions,
		outline,
		collisionOutlines: [outline],
		bladeAngles: Array.from({ length: bladeCount }, (_, index) => index * 2 * Math.PI / bladeCount),
		hubRadius: radius * 0.255
	};
}
