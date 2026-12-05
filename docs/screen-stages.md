# ステージの増やし方

遊びの仕様は PR #36（`docs/game-rules` ブランチの `docs/game-rules.md`）のコアルールに従う。
本 PR はその仕様を `/screen` に実装したもので、盤面の寸法・物理の考え方は [game-design.md](game-design.md) を参照する。
#36 がマージされたら、この文書のリンクを `game-rules.md` に差し替える。

`/screen` の盤面は「部品を組み合わせたステージ定義」でできている。
新しいステージはファイル 1 つと登録 1 行で増える。

## 置き場所

```text
src/lib/screen/
├── rules.ts              ラウンドのルール（穴埋め・全埋め・ポケット・手持ち）
├── stages/
│   ├── types.ts          ステージ定義の型（座標・玉・釘・穴・ポケット）
│   ├── parts.ts          部品ビルダー（格子・列・ゲート・輪ゴム・ポケット列）
│   ├── first-board.ts    ステージ 1「はじめての工作盤」
│   ├── rubber-board.ts   ステージ 2「輪ゴムバウンド盤」
│   └── index.ts          登録リスト `STAGES`
└── stage/
    ├── physics.ts        Rapier の盤（穴の捕捉・ポケット・音の接触）
    ├── scene.ts          工作素材での描画（木・釘・輪ゴム・ビー玉）
    └── runtime.ts        物理・ルール・描画・音をつなぐ 1 ステージぶんの実行
```

## 追加の手順

1. `src/lib/screen/stages/<id>.ts` を書き、`defineStage({...})` を 1 つ返す。
2. そのファイルのステージを `stages/index.ts` の `STAGES` に並べる。
3. `bun test` が定義の整合（穴の重なり、釘の余白、ポケット幅の合計、輪ゴムの掛かり）を検査する。

最小の雛形は次。坐标は板面座標で、x は幅（左が負）、z は板を下る向き、
1 単位 = 100 mm、玉の半径は 0.08。

```ts
import type { StageDefinition } from './types';
import { defineStage, holeZone, keepClear, pocketRow, staggerGrid } from './parts';

const HOLES = [
	{ id: 'hole-left', x: -0.82, z: 0.28, radius: 0.13 },
	{ id: 'hole-centre', x: 0, z: 0.28, radius: 0.13 }
];

export const MY_BOARD: StageDefinition = defineStage({
	id: 'my-board',
	name: '新しい盤',
	tagline: '一言の説明',
	rules: { initialBalls: 6, likesPerHole: 1 },
	board: {
		innerHalfX: 1.6,
		backZ: -2.5,
		frontZ: 2.0,
		wallThickness: 0.16,
		wallHeight: 0.34,
		slopeDeg: 16,
		launch: { x: 0.9, z: -2.28 },
		launchSpeed: { min: 2.4, max: 5.0 }
	},
	holes: HOLES,
	pockets: pocketRow(1.6, [0, 2, 0, 1, 0, 0]),
	nails: staggerGrid({
		spacingX: 0.38,
		spacingZ: 0.34,
		columns: 5,
		rows: 12,
		z0: -2.1,
		keep: (x, z) => Math.abs(x) < 1.4 && z < 1.05 && keepClear(x, z, HOLES.map(holeZone))
	}),
	bumpers: [],
	guides: []
});
```

## 使える部品（`parts.ts`）

| 部品 | ビルダー | 使いどころ |
| --- | --- | --- |
| 釘の格子（千鳥） | `staggerGrid` | 盤面の基本。`keep` で障害物のまわりを空ける |
| 釘の列 | `nailRow` | 一直線の障壁 |
| 穴を挟む 2 本 | `gatePair` | 穴の口に的を作る |
| 輪ゴム 2 ピン | `bumper2` | 平たいバー。玉を弾き返す |
| 輪ゴム 3 ピン | `bumper3` | 三角のバンパー |
| 吊りリング | `hangingRing` | 釘から糸で吊るし、玉が当たると振り子のように揺れる |
| 穴 | `holes` に直接 | 盤面途中の目標。玉が上半分を出してハマる |
| ガイド木片 | `guides` に直接 | 板に立てた帯で玉を導く |
| 下部ポケット | `pocketRow` | 数字が当たり、なしはハズレ |

余白のための `Zone`（`holeZone` / `guideZone` / `bumperZone` / `hangingRingZone` / `circleZone`）を
`keepClear` に渡すと、釘が穴・ガイド・輪ゴム・吊りリングの可動域を貫かない。

吊りリングは `hangingRings: [hangingRing({ id: 'ring', x: 0, z: -0.6, radius: 0.22 })]`
のように置く。`x` / `z` は支点となる真鍮釘の位置で、リングは傾斜重力で下流（`+z`）へ垂れ下がる。
`radius`（外半径、既定 `0.21`・外径 `0.42` > 玉径 `0.16`）、`thickness`（厚み、既定 `0.16`）、
`stringLength`（糸の長さ、既定 `0.28`）、`material`（`'wood' | 'brass' | 'resin'`）、
`damping`、`mass` などを調整でき、`/lab/ring` でサイズ・素材・糸長を変えながら挙動を確認できる。

## 物理の考え方（`stage/physics.ts`）

- **穴は板を本当にくり抜く**。見た目の `ExtrudeGeometry` と同じ多角形を
  `THREE.ShapeUtils.triangulateShape` で三角分割し、`trimesh` の床にする。
  穴の下には平たい受け皿（すり鉢）があり、玉は縁から落ちて底へ転がり、
  上半分を板の上に出して止まる。落ちて静止したのを見てから「ハマった」
  にするので、**瞬間移動はない**。
- **全埋めは受け皿を抜くだけ**。玉は本物の重力で穴の下へ落ち、板の裏へ
  抜けて盤の下で消える。ワープも整列もない。**いいね！枠は `/screen` に
  無い**（別ページ `/likes`）。抜けた数だけをサーバー経由で知らせ、
  `/likes` がその数だけ玉を上から落として、本物の床と四方の壁のあいだに
  溜める（`src/lib/likes`）。
- **右のレーンと曲げ木アーチ**。`/lab/corinth` の曲げ木を盤の寸法に引き直し、
  アーチは半径を `半幅 + tighten × π / 2` にして両端を左右の内壁にピッタリ
  着ける。玉の中心線はアーチの円に接する位置（`cx + r - BALL_RADIUS`）。
  アーチは 240 分割の `trimesh`（箱を並べると継ぎ目で玉が弾かれる）。
- **右のレーンは上から板で蓋をして隠す**（ユーザー指定の完成形）。玉は板の
  下（レーンの下端）から弾き上げられ、蓋の下を上がって、蓋の切れ目
  （アーチの入口）から盤面へ飛び出す。**プランジャーは無い**——参加者は
  各自のスマホで弾くので、押し棒は要らない。溜めは蓋の板が明るくなる
  ことで示す（玉は蓋の下で見えない）。
- **レーンの中の玉は他の玉と当たらない**。Rapier の `CollisionGroups` で、
  蓋の下にいるあいだの玉は「盤面のものには当たるが、玉同士では当たらない」
  グループ（`BALL_GROUP_LANE`）にし、アーチの入口を越えた瞬間に通常の
  グループ（`BALL_GROUP_BOARD`）へ戻す。同時に弾いても、先の人の玉に
  はじかれて弱くならない。弱すぎてレーンの底へ落ちてきた玉は、蓋の下で
  静かに回収する（見えないので、消えるところは画面に出ない）。
- **操作は長押し**。盤のどこを押しても、押している長さが発射の強さになり、
  離すと右のレーンから弾かれる（Space 長押しも同じ）。**盤をクリックして
  玉を落とす操作は無い**。`/phone` からの SSE も同じ経路（右レーン）。
- **ポケットは屋根付き**。桶に入った玉は木の屋根の下へ転がり込んでから
  回収されるので、玉がプツッと消えるところが見えない。数字は当たりの
  ポケットだけに焼き付ける。
- 玉は `setCanSleep(false)`。眠ると皿の途中で固まる。
- **trimesh には `FIX_INTERNAL_EDGES_TWO_SIDED` を付ける**。付けないと、
  平らな床の三角形の継ぎ目で玉が跳ね上げられる（実測: 面と水平に
  6.4 m/s で滑っていた玉が、継ぎ目を越えた瞬間に鉛直 2.7 m/s で跳んだ）。
- **輪ゴムの帯は玉の中心の高さに張る**。板のすぐ上に寝かせると、玉が帯の
  上に乗って弾かれずに伝って滑る。

## ルール

ルールは `rules.ts` の純関数で、物理と描画を知らない。

- `captureBall` — 穴に玉がハマる（まだいいね！は増えない）
- `releaseCleared` — 裏板が抜けて玉が盤の下へ抜けたら 1 穴 1 いいね！を加算
- `pocketIndexOf` / `pocketPayout` — 下部ポケットの当たり判定
- `spendBall` / `grantBalls` — 手持ちの増減（実際の残数はサーバーが持つ）
