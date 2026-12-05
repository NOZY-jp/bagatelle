# Workers の実行と配備

## 2 Worker の構成

公開入口は SvelteKit と Static Assets を実行する `bagatelle-web` です。
`bagatelle-realtime` は SQLite backend の Durable Object `GameRoom` を所有し、投球、参加者、補充、いいね！の通信状態を扱います。
web の外部 namespace binding `GAME_ROOM` から、サーバー設定 `ROOM_ID=main` の object へ `stub.fetch()` で中継します。
DO Worker は `workers_dev: false` と `preview_urls: false` を指定し、公開 route を持ちません。
default fetch は404を返します。

```text
phone / screen / likes
        │ 同一 HTTPS origin
        ▼
bagatelle-web（Kit Worker + Static Assets）
        │ GAME_ROOM（外部 DO namespace）
        ▼
bagatelle-realtime / GameRoom（main）
```

staging と production は両 Worker の名前と DO namespace を分離します。
PR の CI はローカル workerd と dry-run を使い、Cloudflare の配備権限を持ちません。
プレビューを公開する場合も staging 用に build し、production binding を使いません。

## 固定した実行環境

2026-12-05 に Bun 1.4.5、Kit 3.5.0、Svelte 5.60.2、Vite 8.4.1、adapter-cloudflare 9.0.1、Cloudflare Vite plugin 1.72.1、Wrangler 4.171.0 を解決しました。
正確な推移依存は `bun.lock` に固定します。
Wrangler CLI は Node >=22.12.0 で実行し、CI と mise は Node 24 を使います。
Bun は依存管理、Vite、型検査、単体試験に残します。
配備ランタイムは workerd です。

Kit 3 の設定は `vite.config.ts` の `sveltekit({ adapter: adapter() })` に置きます。
adapter が Cloudflare Vite plugin と Worker entry、assets 設定を生成するので、追加の `cloudflare()` や旧 `_worker.js` パスを設定しません。
`nodejs_compat` は追加していません。
Rapier と Three.js はブラウザで動的に初期化し、SSR の Worker 起動時に物理を開始しません。

## ローカル開発と検証

```bash
bun install --frozen-lockfile
bun run workers:types
bun run --bun check
bun run workers:check
bun test
bun run --bun build
bun run workers:dry-run
node node_modules/playwright/cli.js install chromium
bun run test:workers
```

`test:workers` は生成された web config と DO config を複数 `--config` で Wrangler に渡します。
一時ディレクトリの SQLite storage を使って起動し、HTTP と3本の SSE、36種の割当、50投の順序、再送、ACK、世代変更、期限切れ、プロセス再起動を確認します。
続いて Chromium で remote `fire`、物理生成、生成 ACK、全埋めから `/likes` への通知を確認します。
ローカルの既存 DO storage や公開 namespace は参照しません。

本番成果物を手で操作する場合は、build 後に次を実行します。

```bash
bun run workers:dev
```

この script は `.wrangler/deploy/config.json` の参照先を解決し、web と DO を同じ Wrangler で起動します。
`/screen`、`/phone`、`/likes` を別タブで開きます。
localhost では秘密の未設定を開発用 credential で補います。
公開ホストで秘密が未設定の場合は受付を閉じます。

Vite の HMR を使う場合は、別端末で DO を起動してから Vite を起動します。
両方ともローカル接続を使います。

```bash
node node_modules/wrangler/bin/wrangler.js dev --config workers/realtime/wrangler.jsonc --port 8788
# 別端末
bun run --bun dev
```

## 秘密と公開 URL

web の `AUTH_SECRET` は Cookie 署名鍵、`SCREEN_TOKEN` は運営画面の登録権限です。
staging と production では異なる値を `wrangler secret put` で設定します。
ローカルで秘密を試す場合は、Git 管理外の `.dev.vars` に置きます。
運営画面は `/screen?token=<SCREEN_TOKEN>` で最初に開き、Cookie への交換後に script が token を URL から除きます。
参加者用 QR は `/phone`、いいね！表示は `/likes` を使います。
production の公開 URL は `https://bagatelle.crcr.works` です。
web の production 設定だけに custom domain を登録し、staging とローカルの設定には付けません。
DNS への適用は production の配備時に行い、この作業では実デプロイしていません。
Cloudflare アカウントは配備用 Secrets で指定します。
運営 URL は共有端末の履歴やアクセスログにも残り得るので、運営端末だけで開きます。

## 配備の順序

この PR では実デプロイしません。
公開検証時は `wrangler login` と `wrangler whoami` で対象アカウントを確認し、秘密を設定してから staging に配備します。

```bash
node node_modules/wrangler/bin/wrangler.js secret put AUTH_SECRET --env staging
node node_modules/wrangler/bin/wrangler.js secret put SCREEN_TOKEN --env staging
CLOUDFLARE_ENV=staging bun run --bun build
bun run workers:dry-run
bun run deploy:staging
```

配備 script は生成 web の環境名を検査し、DO Worker、web Worker の順に実行します。
production も秘密、build、dry-run、配備を同じ順に行い、環境名を `production` に置き換えます。
build 後に環境だけを切り替えて deploy することはできません。
公開 HTTPS で `/phone`、`/screen`、`/likes`、`/lab`、初回の JS と WASM、音素材、client navigation を確認します。
2 Worker の `wrangler tail --env staging` を見ながら、秘密や Cookie を記録せず受付失敗と再送を確認します。

## GitHub Actions の自動配備

`.github/workflows/deploy.yml` は `main` への push と `main` を選んだ `workflow_dispatch` で実行します。
GitHub の repository Secrets に `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を設定します。
どちらかが未設定なら notice を出して配備 job をスキップし、PR の CI には影響しません。
API token は対象アカウントの Worker と DO を配備できる権限に限定します。
アプリの `AUTH_SECRET` と `SCREEN_TOKEN` は初回配備前に production Worker の secrets として別途設定します。

配備 job は Node 24 と Bun 1.4.5 を使い、check、DO 型検査、単体試験、production build、dry-run の成功後に DO、web の順に配備します。
production の GitHub Environment と concurrency group で同時配備を防ぎ、進行中の配備を中断しません。
DO の配備に失敗すると web の配備は行いません。
PR イベントではこのワークフローを起動せず、`ci` には Cloudflare の Secrets を渡しません。
この実装作業からワークフローを手動実行して本番へ配備することはしていません。

## 切替と切戻し

旧 Bun サーバーと DO を同時に振り分けると受付台帳が二つになります。
切替時は運営スクリーンを閉じて受付を止め、公開経路を新 Worker へ切り替えてスクリーンを新世代で登録します。

失敗時は受付を止め、DO namespace を削除せず、同じ保存形式を読める直前の web と DO の Worker version に戻します。
Worker の rollback は storage を巻き戻しません。
今回の storage schema は `meta`、`person:*`、`throw:*`、`likes:*` の KV レコードで、SQL テーブルは追加しません。
旧 Bun 版へ戻す場合は DO の保留を引き継げないため、旧世代を終了し、参加 Cookie を取り直して再参加します。

## 公開環境で残る検証

staging HTTPS の10台の電話、screen 1台、likes 1台で、無操作を含む60分試験を行います。
iOS と Android、Wi-Fi と携帯回線の切替、再配備時の復帰、遅い受信者による queue 上限、storage 障害での受付停止を確認します。
操作から物理生成までの中央値、p95、欠落、期限切れ、再送数を測り、初期目標 p95 300ms と比較します。
ローカル HTTP の応答時間を会場での遅延として扱いません。

SSE を開く間は DO の duration が課金対象です。
128 MB の object 1個を24時間動かすと約11,059 GB-s/日、8時間なら約3,686 GB-s となります。
Free の duration 枠13,000 GB-s/日だけでプランを決めず、[公式料金](https://developers.cloudflare.com/durable-objects/platform/pricing/)と dashboard の request、duration、storage、Worker 使用量を公開試験時に照合します。
Free / Paid の選択と実測値はその検証記録に追記します。
Hibernation WebSocket の切替条件は [realtime.md](realtime.md) を参照します。
