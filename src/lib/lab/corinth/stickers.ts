import * as THREE from 'three';

/**
 * The round paper stickers a craft corinth board gets scored with: a coloured
 * circle with a number written on it in marker, stuck to the board by hand.
 *
 * Drawn as a 2D canvas rather than as text geometry because the whole charm is
 * that it is *paper*: a slightly off-round circle, a printed edge that is not
 * perfectly concentric, and a marker number that leans. Stickers are the one
 * place on this board where the reference photos are bright and flat, so they
 * carry the "made at a kitchen table" reading.
 */
export function makeStickerTexture(label: number, color: string, size = 256): THREE.CanvasTexture {
	const canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not create sticker texture');
	ctx.clearRect(0, 0, size, size);

	const c = size * 0.5;
	const r = size * 0.455;

	// A hand-cut circle is never round: two overlapping ellipses, both slightly
	// rotated, give the edge the wobble of scissors rather than a die cut.
	ctx.save();
	ctx.translate(c, c);
	ctx.rotate(-0.04);
	ctx.fillStyle = color;
	ctx.beginPath();
	ctx.ellipse(0, 0, r, r * 0.992, 0, 0, Math.PI * 2);
	ctx.fill();
	ctx.restore();

	// Paper body: a lighter rim and a faint fibre mottle over the ink so the
	// sticker does not look like a printed vector circle.
	ctx.save();
	ctx.translate(c, c);
	ctx.globalAlpha = 0.16;
	ctx.strokeStyle = '#ffffff';
	ctx.lineWidth = size * 0.022;
	ctx.beginPath();
	ctx.ellipse(-size * 0.004, -size * 0.004, r * 0.985, r * 0.978, 0, 0, Math.PI * 2);
	ctx.stroke();
	ctx.restore();

	ctx.save();
	ctx.globalCompositeOperation = 'source-atop';
	ctx.globalAlpha = 0.07;
	for (let i = 0; i < 240; i++) {
		const x = Math.random() * size;
		const y = Math.random() * size;
		ctx.fillStyle = Math.random() > 0.5 ? '#ffffff' : '#000000';
		ctx.fillRect(x, y, 2, 2);
	}
	ctx.restore();

	// The number: dark, slightly transparent marker, a couple of degrees off.
	ctx.save();
	ctx.translate(c, c + size * 0.012);
	ctx.rotate(-0.03 + (label % 3) * 0.012);
	ctx.fillStyle = 'rgba(30, 24, 18, 0.82)';
	ctx.font = `600 ${Math.round(size * 0.52)}px 'Hiragino Kaku Gothic ProN', 'Yu Gothic', system-ui, sans-serif`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(String(label), 0, size * 0.01);
	ctx.restore();

	// Soft shade at the sticker's edge: the paper sits a fraction off the wood.
	ctx.save();
	ctx.globalCompositeOperation = 'destination-out';
	const g = ctx.createRadialGradient(c, c, r * 0.97, c, c, r);
	g.addColorStop(0, 'rgba(0,0,0,0)');
	g.addColorStop(1, 'rgba(0,0,0,0.35)');
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, size, size);
	ctx.restore();

	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.anisotropy = 8;
	return texture;
}
