# bagatelle — 技術ドキュメント

スマホを発射台にし、スクリーン上でビー玉が物理演算で転がるゲームの設計資料。

スマホで玉を発射し、スクリーン上の盤面で転がします。
Cloudflare Workers と Durable Objects の2 Worker 構成で、投球、補充、いいね！を SSE で配信します。
再送に必要な通信状態を期限付きで保存します。

ゲームのコアルール（穴埋め、いいね！、手持ち、終了条件）は [game-rules.md](docs/game-rules.md) を正本とする。盤面・発射・実装計画は [game-design.md](docs/game-design.md)。この文書の「初期版」は、その設計に入る前の実装状態を指す。

## 読む順

| ファイル | 内容 |
| --- | --- |
| [game-rules.md](docs/game-rules.md) | 協力型コリントゲームのルール、全埋めといいね！、手持ち、終了条件、調整するパラメータ |
| [game-design.md](docs/game-design.md) | 遊びの背景、盤面、発射、複数人、実装計画、pre-mortem |
| [architecture.md](docs/architecture.md) | スマホ・サーバー・スクリーンの役割、物理と描画、実装の構成 |
| [realtime.md](docs/realtime.md) | 発射APIとSSE、画面での生成確認、切断・再送時の扱い、配信の実測 |
| [data.md](docs/data.md) | 匿名の端末識別と、初期版で保存するデータの範囲 |
| [infra.md](docs/infra.md) | 2 Worker の起動、環境分離、秘密、配備、切戻し、公開検証 |

## 技術スタック

| 層 | 採用する方式 |
| --- | --- |
| アプリ | SvelteKit 3 |
| 配備ランタイム | Cloudflare workerd、SQLite Durable Objects |
| 開発と依存管理 | Bun 1.4.5。Wrangler CLI は Node >=22.12（CI は24）。依存は `bun.lock` で固定 |
| スクリーンの描画 | Three.js |
| スクリーンの物理 | Rapier（`@dimforge/rapier3d-compat`） |
| スマホの発射台 | Three.js の3D発射台（チュート＋スプリング＋プランジャー） |
| リアルタイム | remote command / HTTP POST と3系統の SSE。DO が受付、生成 ACK、再送を管理 |
| 参加 | QR から匿名参加。運営スクリーンは別途認証 |

## 設計方針

以下は初期版の構成。ゲームのルールと盤面は [game-rules.md](docs/game-rules.md) と [game-design.md](docs/game-design.md) を優先する。

1. 盤面の物理演算は運営スクリーン1台で行う。サーバーは参加と画面の権限、投球の受付・中継、端末と玉の対応の記録を担当する。
2. スマホはパワーだけを送る。発射台は Three.js の3Dシーンで、引く操作とスプリングの演出を担う。盤面の物理はスクリーンが決める。
3. 投球の受付と画面上の玉の生成を区別する。同じ投球の再送は同じ玉として扱い、画面の切断などで続行できない投球は失効を表示する。
4. 来場者は QR から HTTPS で参加する。物理の進行に端末間の時刻同期は使わない。

## 配備

`bagatelle-web` が SvelteKit と Static Assets を配信し、外部 namespace binding で `bagatelle-realtime` の `GameRoom` に接続します。
staging と production の DO は分離します。
production の公開 URL は `https://bagatelle.nozyjp.com` です。
実デプロイと公開後の60分試験は未実施です。
[起動、秘密の設定、配備と切戻し](docs/infra.md)を参照します。

```bash
bun install --frozen-lockfile
bun run --bun check
bun run workers:check
bun test
bun run --bun build
bun run workers:dry-run
node node_modules/playwright/cli.js install chromium
bun run test:workers
# 手動で2 Worker を操作する
bun run workers:dev
```

localhost の `/screen`、`/phone`、`/likes` で確認できます。
`test:workers` は2 Worker を一時 storage で起動し、再送と再起動の検査、Chromium での remote command と物理生成の検査を行います。
開発時の HMR と公開 HTTPS の手順は [infra.md](docs/infra.md) にあります。

## 盤面の検証

盤面は `src/lib/board/data.ts` の `LAYOUT` → `BOARD` が唯一の定義です。物理（`src/lib/screen/physics/headless.ts`）も描画モデル（`src/lib/board/renderModel.ts`）も同じ `BOARD` を読みます。

| 確認 | コマンド | 内容 |
| --- | --- | --- |
| 静的検証と到達性 | `bun test` | 盤内・釘の間隔・穴の入口・可動域・重なり・盤外・到達性を、壊した 6 種のフィクスチャ込みで確認 |
| ヘッドレス物理の短い確認 | `bun test` | 24 投で異常なし、パワーと進入 x の単調性を確認 |
| フル掃引（500 投） | `bun run test:sweep` | 全穴への到達、ロスト・詰まり・盤外・壁抜け・レーン戻り 0 件、パワーと進入 x の順位相関を確認 |

- フル掃引は遅いので CI の必須チェックには入れていません。夜間や盤面を変えたときに手で回します。
- 引数を渡すと投球数とシードを変えられます（例: `bun run test:sweep 1000 7`）。
- 掃引はシードを固定すれば同じ結果になります。乱数は発射のばらつき（速度 ±0.2%・放出位置 ±0.5px）にだけ使い、穴の判定には使いません。
- 静止の判定に救済（自動ナッジ）は入れていません。玉が止まったままなら、それは盤面か物理の欠陥として数えます。
- 進入 x は、最初の釘の列に触れ得る高さより 10px 上を横切る位置（全投で測定、補間値）です。ここは必ず自由飛行なので、パワーと進入位置の対応をそのまま測れます。釘に最初に触れた x は診断値として別に記録します。
- 可動域（風車の掃過円・閉じたチューリップ）は静的検証の障害物として扱い、閉じたチューリップだけを意図したバリアとして許可します。受け皿の底穴は「意図した隣接」として穴同士の間隔検査から外します。

## 開発フロー

1. 作業ブランチを作り、変更を加える。
2. `main` 向けに PR を作り、CI（`ci`）の結果を確認する。
3. PR をマージすると、リポジトリ設定で作業ブランチは自動削除される。
4. Issue は、作業が終わったと判断したエージェントが PR 本文のクロージングキーワード（`Closes #12` など）で閉じる。
