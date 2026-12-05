# ステージの増やし方

遊びの仕様は [game-rules.md](game-rules.md)（コアルール）、盤面の寸法・物理の
考え方は [game-design.md](game-design.md) を参照する。

`/screen` の盤面は「部品を組み合わせたステージ定義」でできている。
新しいステージはファイル 1 つと登録 1 行で増える。

## 置き場所

```text
src/lib/screen/
├── carousel.ts           筐体の循環配置、横スライド、共有レンダラー
├── rules.ts              ラウンドのルール（穴埋め・全埋め・ポケット・手持ち）
├── marble-variants.ts    ビー玉 36 種類（地の色 × 中模様）の定義
├── stages/
│   ├── types.ts          ステージ定義の型（座標・玉・釘・穴・ポケット）
│   ├── parts.ts          部品ビルダーと共通の盤面テンプレート（`SCREEN_BOARD`）
│   ├── funnel-nails.ts       ステージ 1「じょうごの釘盤」（既定）
│   ├── diamond-forest.ts     ステージ 2「千本釘のダイヤ盤」
│   ├── wave-pins.ts          ステージ 3「波打ち釘のパチンコ盤」
│   ├── double-funnel-star.ts ステージ 4「二段じょうごの星盤」
│   ├── cascade-forest.ts     ステージ 5「大瀑布の乱釘盤」
│   ├── staggered-holes.ts   ステージ 6「千鳥十穴の釘盤」
│   └── index.ts          登録リスト `STAGES` と `DEFAULT_STAGE_ID`
└── stage/
    ├── arch.ts           右の発射レーンと曲げ木アーチの寸法・軌道
    ├── layout.ts         穴の受け皿・下部ポケットの寸法（物理と描画で共有）
    ├── physics.ts        Rapier の盤（穴の捕捉・ポケット・音の接触）
    ├── scene.ts          工作素材での描画（木・釘・輪ゴム・ビー玉）
    └── runtime.ts        物理・ルール・描画・音をつなぐ 1 ステージぶんの実行
```

## 収録ステージ

`STAGES` の 6 面。すべて `bumpers: []` / `guides: []`（輪ゴム・ガイド木片
なし）。既定は `funnel-nails`（`DEFAULT_STAGE_ID`）。
`/screen` は `←` / `→` キーで前後の筐体へ0.65秒かけて横スライドし、先頭と末尾も循環する。
`S` は次への移動として残し、`?stage=<id>` で開始位置を指定できる。

| ID | 名前 | ピン | 穴 | 手持ち | ポケット |
| --- | --- | --- | --- | --- | --- |
| `funnel-nails` | じょうごの釘盤 | 43 | 4 | 7 | 0,1,0,2,0,1,0 |
| `diamond-forest` | 千本釘のダイヤ盤 | 50 | 5 | 8 | 0,1,0,2,0,1,0 |
| `wave-pins` | 波打ち釘のパチンコ盤 | 54 | 5 | 8 | 0,2,0,1,0,2,0 |
| `double-funnel-star` | 二段じょうごの星盤 | 50 | 5 | 8 | 0,1,0,2,0,1,0 |
| `cascade-forest` | 大瀑布の乱釘盤 | 51 | 6 | 9 | 1,0,2,0,2,0,1 |
| `staggered-holes` | 千鳥十穴の釘盤 | 71 | 10 | 8 | 1,2,0,2,0,2,1 |

ピンの本数は `defineStage` がレーン・アーチ上の釘を落としたあとの実測値。

## 筐体の表示と切り替え

![中央の筐体と左右端に見える隣の筐体](images/screen-carousel.png)

カメラは `/phone` と同じ正射影で、板に対して正面から少し奥へ傾けて見る。
中央の筐体を縦横の制約内で大きく収め、左右端に隣台が見える間隔で配置する。
描画は全筐体で1つの WebGL レンダラーを共有し、物理と音は選択中の1台だけ実行する。
各筐体とビー玉の材質は初回に準備し、切り替え中のシェーダーコンパイルを避ける。

移動先の盤面、穴、物理、画面単体操作の手持ちは毎回初期化し、いいね！総数を持ち越す。
接続中の参加者は `/phone` の手持ちを引き続き使い、切り替え中に届いた投球は移動先の準備後に渡す。
全穴クリアでは玉が裏へ抜けきるまで待ち、`releaseCleared` の加算と `/likes` への通知を済ませて次の筐体へ移る。
クリア中に矢印を押した場合も、この処理が終わってから移動する。

`scripts/verify-screen-carousel.mjs` は本番ビルドを実ブラウザで開き、全筐体へのスマホ投球、両端の循環、再訪時の初期化、物理による全穴クリア後の自動移行、画角、フレーム間隔を検証する。
環境変数は `scripts/verify-phone.mjs` と共通で、スクリーンショットと計測結果を `PHONE_SHOTS`（既定 `/tmp/bagatelle-screen-carousel`）へ保存する。
本番ビルドは実際に開くURLを `ORIGIN` に指定して起動する（ローカルなら `ORIGIN=http://127.0.0.1:5193 PORT=5193 bun ./build`）。
`ORIGIN` が異なるとスマホの remote function が403になり、投球を送れない。

## 共通の盤面テンプレート

盤の寸法は `parts.ts` の `SCREEN_BOARD` 1 か所に置く。ステージは
`screenBoard()` で受け取る。ステージごとに寸法を写すと、発射位置・レーン・
アーチの計算が少しずつずれて「アーチの外に釘」「レーンに穴」が生まれる。

| 値 | 内容 |
| --- | --- |
| `innerHalfX: 1.6` / `backZ: -2.5` / `frontZ: 2.0` | 盤の内法と奥行き |
| `wallThickness: 0.16` / `wallHeight: 0.34` | 枠板 |
| `slopeDeg: 16` | 台の傾き（物理では重力の向き） |
| `launch: { x: 1.52, z: -2.28 }` | 発射位置（レーンの中） |
| `launchSpeed: { min: 4.3, max: 6.6 }` | スマホの最弱打でもレーンを抜け、最強打でもアーチに押し付き続けない共通速度範囲。power は速度の二乗へ補間する |

`screenBoard()` は `lanePockets()` で `pocketSpan` も決める。右のレーンと
下部ポケットの取り合い（レーンの仕切りより左でポケットを終わらせる）は
ここだけで計算し、ステージ側は `pocketSpan` を書かない。

```ts
const BOARD = screenBoard();
// ...
board: BOARD,
pockets: pocketRow(1.6, [0, 2, 0, 1, 0, 0]),
```

## 追加の手順

1. `src/lib/screen/stages/<id>.ts` を書き、`defineStage({...})` を 1 つ返す。
   盤は `screenBoard()`、ポケットは `pocketRow()`（`pocketSpan` は `defineStage`
   が `lanePockets` の範囲へ合わせる）。
2. そのファイルのステージを `stages/index.ts` の `STAGES` に並べる。
3. `bun test` が定義の整合を検査する（下表）。

| 検査 | 内容 |
| --- | --- |
| ピン本数・ゴム | 新 4 面はピン 50 本以上・ゴム 0 本 |
| 穴 | 口が重ならず、玉 1 個ぶん以上離れている |
| 釘の間隔 | 全ペアの中心距離 `>= 2 × (0.08 + 0.0165) = 0.193`、重複 0 |
| 余白 | 釘が穴の口・輪ゴムの真下・板の外に出ていない |
| レーン・アーチ | 釘と穴が発射位置・レーン内・アーチの通過域・アーチ外側に無い |
| ポケット | 幅の合計が `pocketSpan` と一致する |
| 輪ゴム | 掛かりが実在する釘の上にある |

最小の雛形は次。座標は板面座標で、x は幅（左が負）、z は板を下る向き、
1 単位 = 100 mm、玉の半径は 0.08。

```ts
import type { StageDefinition } from './types';
import { defineStage, holeZone, keepClear, pocketRow, screenBoard, staggerGrid } from './parts';

const HOLES = [
	{ id: 'hole-left', x: -0.82, z: 0.28, radius: 0.13 },
	{ id: 'hole-centre', x: 0, z: 0.28, radius: 0.13 }
];

const ZONES = HOLES.map(holeZone);

/** 盤の寸法。釘の余白計算に先に要る。 */
const BOARD = screenBoard();

export const MY_BOARD: StageDefinition = defineStage({
	id: 'my-board',
	name: '新しい盤',
	tagline: '一言の説明',
	rules: { initialBalls: 6, likesPerHole: 1 },
	board: BOARD,
	holes: HOLES,
	pockets: pocketRow(1.6, [0, 2, 0, 1, 0, 0]),
	nails: staggerGrid({
		spacingX: 0.38,
		spacingZ: 0.34,
		columns: 5,
		rows: 12,
		z0: -2.1,
		keep: (x, z) => Math.abs(x) < 1.4 && z < 1.05 && keepClear(x, z, ZONES)
	}),
	bumpers: [],
	guides: []
});
```

`defineStage` は仕上げに `archKeep()` を全釘へ掛ける。右のレーンの中・
曲げ木アーチの通過域・アーチの外側（奥の枠板とのデッドスペース）・レーン
壁ぎわの釘は、ステージ側で `keep` を書き忘れてもここで落ちる。落とした
ぶんピンが減るので、本数はステージ側で足しておく。

### 千鳥十穴の釘盤

`/screen?stage=staggered-holes` で開く。穴は 2・3・2・3 の千鳥配置で、
釘は滑らかにうねる流れを作る。各穴の上を同じ釘で囲まず、玉が横に散って
穴の間を回り込めるようにした。下部は左から `1・2・空・2・空・2・1`。

釘の余白は穴の口だけでなく、埋まったビー玉と次のビー玉が通る幅を基準にする。
釘どうしも、波状にずらした後の距離で玉 1 個ぶんと余裕を確保する。

ブラウザなしの測定は、実画面と同じ `StagePhysics` を使う。

```sh
bun run scripts/sweep-stage.ts staggered-holes 500
bun run scripts/sweep-stage.ts staggered-holes 200 --filled
```

各投をリセットし、照準は正面、強さは 0〜1 を等間隔にサンプリングする。
`--filled` はあらかじめ全穴を埋め、後続の玉が引っかからないか調べる。
30 秒で決着しない玉は座標とともに出力し、終了コードを 1 にする。

空の盤の 500 投では各穴の入球率は約 0.8〜8.0%（合計 28.0%）。
空の盤の 500 投・全穴を埋めた 200 投ともに停滞 0 件。
確率の厳密な一致より、配置と遊びの流れを優先した。
穴が埋まった状態や同時投球では軌道が変わるため、入球率の保証値ではない。

## 使える部品（`parts.ts`）

| 部品 | ビルダー | 使いどころ |
| --- | --- | --- |
| 盤の寸法 | `SCREEN_BOARD` / `screenBoard()` | 全ステージ共通。`pocketSpan` も込み |
| ポケットの範囲 | `lanePockets` | レーンとポケットの取り合い（`screenBoard` が使う） |
| アーチの余白 | `archKeep` | レーン・アーチ・アーチ外側の釘を落とす（`defineStage` が使う） |
| 釘の格子（千鳥） | `staggerGrid` | 盤面の基本。`keep` で障害物のまわりを空ける |
| 釘の列 | `nailRow` | 一直線の障壁 |
| 斜めの釘の列 | `diagonalRow` | じょうごの壁・山形・V 字の受け |
| 近すぎる釘を落とす | `dedupeNails` | 複数のビルダーを重ねたときの仕上げ |
| 穴を挟む 2 本 | `gatePair` | 穴の口に的を作る |
| 輪ゴム 2 ピン | `bumper2` | 平たいバー。玉を弾き返す |
| 輪ゴム 3 ピン | `bumper3` | 三角のバンパー |
| 吊りリング | `hangingRing` | 釘から糸で吊るし、玉が当たると振り子のように揺れる |
| 穴 | `holes` に直接 | 盤面途中の目標。玉が上半分を出してハマる |
| ガイド木片 | `guides` に直接 | 板に立てた帯で玉を導く |
| 下部ポケット | `pocketRow` | 数字が当たり、なしはハズレ |

余白のための `Zone`（`holeZone` / `guideZone` / `bumperZone` / `hangingRingZone` /
`circleZone` / `segmentZone`）を `keepClear` に渡すと、釘が穴・ガイド・輪ゴム・
吊りリングの可動域を貫かない。釘と穴のあいだは、玉が通れる幅（中心距離 0.193 以上）を空ける。

吊りリングは `hangingRings: [hangingRing({ id: 'ring', x: 0, z: -0.6, radius: 0.22 })]`
のように置く。`x` / `z` は支点となる真鍮釘の位置で、リングは傾斜重力で下流（`+z`）へ垂れ下がる。
`radius`（外半径、既定 `0.21`・外径 `0.42` > 玉径 `0.16`）、`thickness`（厚み、既定 `0.16`）、
`stringLength`（糸の長さ、既定 `0.28`）、`material`（`'wood' | 'brass' | 'resin'`）、
`damping`、`mass` などを調整でき、`/lab/ring` でサイズ・素材・糸長を変えながら挙動を確認できる。

## レーンとアーチの余白（`stage/arch.ts`）

- `archLayout(board)` が右レーンと曲げ木アーチの寸法を盤の寸法から決める。
- `archPath` / `laneWallX` / `laneCoverEdge` は物理（`trimesh`）と描画で
  同じ点列・面を共有するためのもの。
- `archClearance(layout, x, z)` はアーチの中心線までの距離、
  `archOuterEdge(layout, x)` はアーチの外側（奥）の縁。`archKeep()` と
  `rules.test.ts` はこの 2 つで「盤の右上に釘と穴を置かない」を判定する。

## 物理の考え方（`stage/physics.ts`）

- **穴は板を本当にくり抜く**。見た目の `ExtrudeGeometry` と同じ多角形を
  `THREE.ShapeUtils.triangulateShape` で三角分割し、`trimesh` の床にする。
  穴の下には平たい受け皿（すり鉢）があり、玉は縁から落ちて底へ転がり、
  上半分を板の上に出して止まる。落ちて静止したのを見てから「ハマった」
  にするので、**瞬間移動はない**。埋まった穴は透明な蓋で塞がり、次の玉は
  落ちずに減速もしない。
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
  ポケットだけに焼き付ける。仕切りは床から浮かせ（下端 0.20）、桶の床と
  板の縁のあいだの棚は埋めてある。どちらも玉が挟まって止まる実測例への
  対処で、床を転がる玉は仕切りの下をそのまま回収線まで通る。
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
