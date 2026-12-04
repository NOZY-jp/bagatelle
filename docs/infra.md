# 実行環境

## 1. 前提

開発・ビルド・サーバー実行と依存管理には Bun 1.4 系を使う。来場者は QR コードから HTTPS で参加画面を開く。スマホから HTTP POST で発射を受け取る。常駐 Bun 構成は SSE でスクリーンに伝え、Vercel 構成では短い HTTP リクエストでの取得を先に検証する。初期版で保存するのは端末識別 ID と玉 ID の対応だけ。保存先・方式は [データ](data.md) の検討に合わせる。

配備先と公開 URL は未決定。以下は構成案と設定例で、サーバー・DNS・証明書への適用前に、使う公開経路と会場回線で検証する。

## 2. 公開経路の要件

| 要件 | 理由 |
| --- | --- |
| 固定のホスト名と HTTPS | QR の貼り替えを避け、来場者の端末で証明書を登録せず使う。Wake Lock などの secure context が必要な機能にも対応する |
| 同一オリジンの画面・HTTP API | 参加画面の URL から発射 API に到達でき、認証の境界も揃えられる。Bun 常駐構成では SSE も同じオリジンで配信する |
| 常駐 Bun 構成では SSE を逐次転送 | プロキシのバッファリングやキャッシュで発射通知がまとめて届くと、操作感が悪くなる |
| メモリ上の購読者を使う構成では Bun 1 プロセスを常駐 | 発射を受ける処理とスクリーンへの配信を、同じ購読者一覧に結び付ける |
| 採用した保存方式に合う保存領域 | ローカルファイル方式を選んだ場合は、プロセス・コンテナ・リリースを再作成しても読める領域を割り当てる |

## 3. 構成 A　自宅サーバーの Bun 1 プロセス（第一候補）

```text
スマホ ─────┐
            ├→ 公開 HTTPS → Cloudflare Tunnel → nginx（必要なら）→ Bun（adapter-bun）
スクリーン ─┘                                                        └→ 採用した保存先
```

- 既存の VM・Cloudflare Tunnel・nginx を再利用できる場合、画面配信、発射 API、SSE を Bun 1 プロセスにまとめる。`cloudflared` と Bun サーバーが同居し、追加のプロキシ機能が要らなければ、Tunnel からループバックの Bun サーバーに直接転送できる。
- 公開の入口は固定ホスト名を持つ名前付き Tunnel とする。`cloudflared` は外向きに接続するので、自宅ルーターへの公開ポート追加は不要。稼働ホストで TCP または UDP の 7844 番が通ることを確認する。Quick Tunnel は SSE 非対応。 [Tunnel のセットアップ](https://developers.cloudflare.com/tunnel/get-started/)・[接続要件](https://developers.cloudflare.com/tunnel/configuration/)・[Quick Tunnel の制限](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
- Bun サーバーは専用の非特権ユーザーで動かし、同居プロキシからのみ受ける場合はループバックにバインドする。コンテナを分ける場合は内部ネットワークで接続し、Bun サーバーのポートを外部に公開しない。来場者向け経路では QR から参加できるようにし、運営用の画面登録はアプリの権限で制御する。
- 用意する監視は、公開 HTTPS からの準備状態、スクリーンの接続状態、発射の受付・通知・失敗数、プロセスの再起動。Tunnel の接続表示だけではアプリの起動や SSE の到達を確認できない。来場者の集まる Wi-Fi では IP が共有されるため、発射の制限は端末と盤面全体の単位で設ける。
- SSE はスクリーンの 1 本で、スマホは HTTP API から自分の投の状態を確認する。想定する同時参加台数で CPU・メモリ・接続数と発射の遅延を測る。自宅回線の上り、停電・再起動時の復帰、既存サービスへの影響も確認する。自宅回線の安定性が足りない場合は、同じ Bun 常駐構成を国内 VPS へ移す案を比較する。

## 4. 構成 B　Vercel

Vercel を選ぶ場合は `@sveltejs/adapter-vercel` を使い、SvelteKit は画面と短い HTTP API を担当する。`vite.config.ts` のアダプター設定は `adapter({ runtime: 'bun1.4.x' })`、`vercel.json` の `bunVersion` は `"1.4.x"` とし、ビルドコマンドは `bun run --bun build` を使う。Functions の Bun ランタイムはベータのため、プレビュー配備で `process.versions.bun` を確認し、発射・生成確認・状態照会を検証する。スクリーンへの通知方法は下表の構成に変える。 [adapter-vercel](https://svelte.dev/docs/kit/adapter-vercel#deployment-configuration)・[Vercel Functions の Bun ランタイム](https://vercel.com/docs/functions/runtimes/bun)

| 現在の前提 | Vercel Functions で必要な変更 |
| --- | --- |
| 同じメモリ上の購読者を参照する | API が別インスタンスに分かれても照合できるよう、外部の共有ストアに有効期限付きの投球状態を置く |
| SSE を開いたままイベントを配る | SSE・WebSocket ともに Function の実行時間に上限がある。まずスクリーンだけが短い HTTP で新着を定期取得する構成を試す |
| ローカルファイルに保存する場合がある | 書き込み可能な `/tmp` は一時領域。ローカルファイル案を採る場合とは別に外部の保存先が必要 |

Vercel の Tokyo リージョン `hnd1` と、同地域で利用できる共有ストアの組み合わせが候補。スクリーンは現在の世代と受付順を使って有効期限内の新着を取得し、玉を生成してから確認を返す。例えばプレイ中に 200 ms 間隔なら 1 台で約 18,000 リクエスト／時となるため、待ち時間と利用枠の両方を会場で確認する。スマホは自分の投の状態だけを必要な間に照会する。受付順・生成確認・再送識別子などは照合に必要な間だけ共有し、長期保存の対象は端末識別 ID と玉 ID の対応だけとする。 [Vercel リージョン](https://vercel.com/docs/regions)

短い HTTP での取得が会場の遅延目標を満たさない場合は、Supabase Realtime Broadcast などをスクリーンへの通知に使う案を比較する。通知先は認証済みスクリーンだけに制限し、通知が途切れた後も有効期限内の投球を ID で照合できるようにする。 [Supabase リージョン](https://supabase.com/docs/guides/platform/regions)・[Broadcast](https://supabase.com/docs/guides/realtime/broadcast)

Bun ランタイムでも Functions の実行時間に上限がある。採用するプランの上限と、プレビュー配備での接続継続時間を確認する。長時間の接続は、待機中に CPU を消費しなくても稼働インスタンスのメモリ時間と利用枠に影響する。採用時は Hobby の利用条件、外部サービスの停止条件・接続枠、再接続後の挙動も確認する。 [Functions の制限](https://vercel.com/docs/functions/limitations)・[ファイルシステム](https://vercel.com/docs/functions/runtimes)・[WebSocket](https://vercel.com/kb/guide/do-vercel-serverless-functions-support-websocket-connections)・[Hobby](https://vercel.com/docs/plans/hobby)

## 5. 構成 C　会場 PC と予備経路

会場 PC でも構成 A と同じ Bun 構成を使い、会場 PC の OS・CPU に合う本番依存を用意する。名前付き Tunnel で公開する場合は、スマホ・スクリーン・`cloudflared` がインターネットに到達できることが前提。会場 PC を通る経路が自宅サーバーより速いかは実測で判断する。スクリーンとサーバーを同居させる場合は、電源・画面消灯・スリープを事前に確認する。

当日用に会場 PC にビルドと起動手順を置き、自宅回線が止まった際はスタッフが予備経路に切り替え、運営スクリーンを再登録して発射受付を再開できるようにする。自宅と会場の Bun プロセスはメモリ上の購読者を別々に持つため、両方への同時振り分けは避ける。会場のインターネットも使えない場合は、スタッフ端末からのローカルデモに切り替える。来場者スマホでの参加も維持する場合は、会場用 AP・ローカル DNS・事前発行した公開信頼 TLS 証明書を組み合わせ、端末を手動設定せずに予備 QR から接続できることを確認する。 [DNS-01](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge)

## 6. Bun 常駐構成の設定例

### ビルドと起動

`bun add -d @sveltejs/adapter-bun` でアダプターを開発依存に追加し、`vite.config.ts` の `sveltekit` プラグインでアダプターを指定する。Bun のバージョンは開発環境・ビルド環境・運用ホストで揃え、`bun.lock` を管理する。開発サーバーは `bun run --bun dev`、本番ビルドは `bun run --bun build`、生成したサーバーの起動は `bun ./build` を使う。Vite の CLI も Bun で実行するため、`dev` と `build` に `--bun` を付ける。実行時依存は `dependencies` に置き、ネイティブ依存を使う場合は配備先の Bun・OS・CPU との互換性を確認する。 [adapter-bun](https://svelte.dev/docs/kit/adapter-bun)・[bun install](https://bun.com/docs/pm/cli/install)

| 設定 | 用途 |
| --- | --- |
| `HOST` | 同居プロキシからのみ受ける場合は `127.0.0.1` |
| `PORT` | 内部待ち受けポート。既定は `3000` |
| `ORIGIN` | `https://bagatelle.example.com` のように実際の公開スキームとホストを指定する。予備経路でホスト名が変わる場合は、その起動設定に合わせる |
| 保存領域 | ローカルファイル方式を選んだ場合は、リリースディレクトリの外にパスを設定する |

### nginx で SSE を通す

公開ホストの `server` ブロック内で、画面・API と同じ Bun サーバーに転送する例。公開 HTTPS は上流の Tunnel 側で終端し、SvelteKit は `ORIGIN` にその公開オリジンを設定する。

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_cache off;
}

location = /api/stream {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 60s;
}
```

`adapter-bun` は `text/event-stream` の応答を Bun 自身のアイドルタイムアウトから除外する。nginx 側の読み取りタイムアウトは、アプリが約 15 秒ごとに送る SSE ハートビートより長くする。他の中継区間の上限も調べ、通しで測定する。アプリは `Content-Type: text/event-stream` を返し、動的 API にはキャッシュを使わない。Cloudflare 側にも API をキャッシュするルールがないか確認する。 [Cloudflare Tunnel のストリーミング](https://developers.cloudflare.com/cloudflare-one/troubleshooting/tunnel/#cloudflare-tunnel-is-buffering-my-streaming-response-instead-of-streaming-it-live)

### systemd で常駐させる

`bagatelle` ユーザーを作成し、配備済みバージョンを `/opt/bagatelle/current` から参照する。この例ではサービスユーザーが実行できる Bun を `/usr/local/bin/bun` に配置する。ローカルの永続ファイルが必要な場合は `StateDirectory` で作られる `/var/lib/bagatelle` を使う。アプリ用の秘密が必要になったら、配備環境のアクセス制限された設定から読み込む。

```ini
[Unit]
Description=bagatelle
After=network.target

[Service]
Type=simple
User=bagatelle
Group=bagatelle
WorkingDirectory=/opt/bagatelle/current
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=3000
Environment=ORIGIN=https://bagatelle.example.com
EnvironmentFile=-/etc/bagatelle/bagatelle.env
StateDirectory=bagatelle
StateDirectoryMode=0700
NoNewPrivileges=true
ExecStart=/usr/local/bin/bun ./build
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

## 7. 配備・ロールバック

1. 対象コミットで検査とビルドを実行する。新しい `/opt/bagatelle/releases/<commit>` に `build` ディレクトリ、`package.json`、`bun.lock` を揃え、配備先で `bun install --production --frozen-lockfile` を実行する。
2. 新版を検証用ポートまたは検証環境で起動し、参加画面・発射・スクリーンへの通知を通す。保存ファイルを使う場合は、検証用の保存領域を使う。
3. プレイが止まっている間に `current` を新版に切り替え、サービスを再起動する。公開 HTTPS 経由で同じ動作確認を行う。失敗時は `current` を直前の版へ戻して再起動し、公開 URL を開き直して復旧を確認する。
4. リリース間で保存形式を変える場合は、旧版で読める移行か、切替前のバックアップから復元できることを確認する。本番データを残す運用なら、別のマシンにバックアップを置き、開いて読み出せるところまで確認する。

クリーンな対象コミットから、既存の権限で新しいリリースを準備する例。`build` はディレクトリ名ごと転送し、`current` の切替は準備と動作確認が済んでから行う。

```bash
set -eu
bun install --frozen-lockfile
bun run --bun build

target=deploy@host.example.com
release_dir="/opt/bagatelle/releases/$(git rev-parse --short HEAD)"
ssh "$target" "mkdir '$release_dir'"
rsync -az build package.json bun.lock "$target:$release_dir/"
ssh "$target" "cd '$release_dir' && /usr/local/bin/bun install --production --frozen-lockfile"
```

## 8. 会場での確認

- 会場 Wi-Fi と携帯回線の両方で、iPhone・Android の QR 読み取りから初回表示・初投球まで通す。初回の JS・WASM 取得と、指を離してからスクリーンに玉が出るまでを分けて測る。後者は同じカメラに端末とスクリーンを映せば端末間の時計合わせが要らない。
- 想定する同時参加台数と連投で試し、発射までの p95、受付失敗、見かけ上の消失や二重発射、プロセス負荷を記録する。上限は会場での試遊結果と、待ち時間を含めた運営上の許容範囲から決める。
- 無操作の時間を含む SSE 継続、スマホの Wi-Fi から携帯回線への切替、スクリーンの再接続、Bun サーバーと Tunnel の再起動、配備の切り戻しを試す。停止中の表示と、新しい投球を受けられる状態への復旧を確認する。
- 自宅・会場の回線断をそれぞれ想定し、スタッフが発射受付を止め、予備経路またはローカルデモへ切り替える。当日使う PC・予備 QR・電源を使ってリハーサルする。
