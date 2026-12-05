/**
 * 画面の HUD の読みやすさ（#18）。設計書 §7.2・§7.3。
 *
 * 文字の大きさ・余白・色をここに集め、`/screen` の CSS 変数へ渡す。
 * テストはこの値で「1920×1080 で 実況 30px 以上・ルール 28px 以上・玉数 36px 以上」と
 * 「コントラスト比 4.5:1 以上」を確かめる。実測値は PR に記録する。
 */
export const HUD = {
	/** 実寸（設計座標 1920×1080 の px）。CSS では `--s`（ステージの倍率）を掛ける。 */
	titlePx: 54,
	rulePx: 30,
	commentaryPx: 30,
	participantsPx: 30,
	ballCountPx: 52,
	ballCountUnitPx: 26,
	connectionPx: 20,

	/** 受け入れ条件（これ以上）。 */
	minRulePx: 28,
	minCommentaryPx: 30,
	minBallCountPx: 36,

	/** コントラスト比の下限（WCAG AA の本文）。 */
	minContrast: 4.5,

	/** 文字色。 */
	text: '#f7f1e6',
	/** 実況の帯（rgba）。後ろは盤面のクリーム #f7f1e6 と外側の焦茶 #241a12。 */
	panel: 'rgba(20, 14, 10, 0.82)',
	/** ヘッダーの帯の後ろ（盤面の上に直接置くので、最も明るい背景で見る）。 */
	headerBackdrop: '#8b5a2b',

	/** 玉数は 3 桁まで。桁が増えてもヘッダーが揺れないように、数字の幅を固定する。 */
	ballDigits: 3,
	/** 実況の行数。 */
	commentaryLines: 3,
	/** 実況の帯の高さ（設計座標。§4.1 の 988..1080）。 */
	commentaryBandPx: 92
} as const;

type Rgb = { r: number; g: number; b: number };

function parseHex(hex: string): Rgb {
	const value = hex.replace('#', '');
	const full =
		value.length === 3
			? value
					.split('')
					.map((char) => char + char)
					.join('')
			: value;
	return {
		r: Number.parseInt(full.slice(0, 2), 16),
		g: Number.parseInt(full.slice(2, 4), 16),
		b: Number.parseInt(full.slice(4, 6), 16)
	};
}

function parseRgba(color: string): { rgb: Rgb; alpha: number } {
	const rgba = color.match(/rgba?\(([^)]+)\)/i);
	if (!rgba) return { rgb: parseHex(color), alpha: 1 };
	const parts = rgba[1].split(',').map((part) => Number.parseFloat(part.trim()));
	return {
		rgb: { r: parts[0] ?? 0, g: parts[1] ?? 0, b: parts[2] ?? 0 },
		alpha: Number.isFinite(parts[3]) ? (parts[3] as number) : 1
	};
}

/** 透明度のある色を背景に重ねた実色。 */
export function composite(color: string, backdrop: string): string {
	const front = parseRgba(color);
	const back = parseHex(backdrop);
	const mix = (a: number, b: number) => Math.round(a * front.alpha + b * (1 - front.alpha));
	return `#${[mix(front.rgb.r, back.r), mix(front.rgb.g, back.g), mix(front.rgb.b, back.b)]
		.map((value) => value.toString(16).padStart(2, '0'))
		.join('')}`;
}

/** WCAG の相対輝度。 */
export function relativeLuminance(color: string): number {
	const { r, g, b } = parseHex(color);
	const channel = (value: number) => {
		const c = value / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** 2 色のコントラスト比（1..21）。 */
export function contrastRatio(a: string, b: string): number {
	const la = relativeLuminance(a);
	const lb = relativeLuminance(b);
	const lighter = Math.max(la, lb);
	const darker = Math.min(la, lb);
	return (lighter + 0.05) / (darker + 0.05);
}

/** 実況の文字と帯のコントラスト比（帯は半透明なので背景に重ねて測る）。 */
export function commentaryContrast(backdrop = '#241a12'): number {
	return contrastRatio(HUD.text, composite(HUD.panel, backdrop));
}

/** ヘッダーの文字と、その後ろ（盤面の木枠）のコントラスト比。 */
export function headerContrast(backdrop = HUD.headerBackdrop): number {
	return contrastRatio(HUD.text, backdrop);
}

/** 玉数の表示に確保する幅（ch 単位）。3 桁 + 余白。 */
export function ballCountCh(): string {
	return `${HUD.ballDigits}ch`;
}
