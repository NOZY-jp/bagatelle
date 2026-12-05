# リアルタイム通信

## 実装した構成

投球、参加者、補充、いいね！は同じ room の Durable Object（DO）が扱います。
SvelteKit Worker は Cookie と Origin を確認し、確認済みの主体だけを内部ヘッダーに付けて namespace に転送します。
ブラウザから来た同名ヘッダーは転送しません。
物理世界とステージの進捗は運営スクリーンに置きます。

投球は remote command `fire` と `POST /api/throw` が同じ受付サービスを呼びます。
投球の stream、phone の assignment/refill、likes の3系統は SSE を維持します。
各イベントに `id:` を付け、応答を `text/event-stream` と `no-store, no-transform` にして body を逐次中継します。
DO が10秒ごとにコメントを送り、接続の取消と abort で購読と timer を解放します。
外部 DO への subrequest は body の取消だけでは解放が伝わらない場合があるため、web は内部の接続 ID を使った解除も `waitUntil()` に登録します。
ブラウザも `connection` イベントで受け取った ID を使って明示的に解除します。
切断通知がどちらも届かない場合に備え、全 transport に45秒の lease を置き、10秒ごとの巡回で解放します。
phone と screen の既存 heartbeat に加え、viewer も10秒ごとに lease を更新します。

## 入口と権限

| メソッドとパス | 権限 | 用途 |
| --- | --- | --- |
| `POST /api/session` | 同一 Origin | phone / viewer の匿名参加、screen token と運営 Cookie の交換 |
| `POST /api/connection/:role` | その role の Cookie と接続所有者 | transport の lease 更新と明示的な解除 |
| remote `fire` / `POST /api/throw` | phone | 永続受付 |
| `GET /api/throw/:throwId` | 発射元 phone | 状態照会 |
| `GET /api/phone-stream` | phone | assignment と refill、再接続で旧接続を置換 |
| `POST /api/phone-stream` | phone | 45秒の lease 更新 |
| `POST /api/screen/register` | screen | 物理世界の世代を登録 |
| `POST /api/screen/heartbeat` | 現世代 screen | ready、visibility、frame progress |
| `GET /api/stream?generation=...` | 現世代 screen | 投球と未 ACK の照合 |
| `POST /api/throw/ack` | 現世代 screen | 物理生成の確認 |
| `POST /api/pocket` | 現世代 screen | 生成済み投球の所有者へ補充 |
| `POST /api/likes` | 現世代 screen | 全埋めの通知 |
| `GET /api/likes-stream` | viewer | いいね！演出 |

Cookie は HMAC-SHA256 署名付きで、HttpOnly / SameSite=Strict、公開 HTTPS では Secure を指定します。
権限ごとに Cookie 名を分け、同じブラウザで3画面を開いても権限を上書きしません。
有効期限は24時間で、期限後は410を返します。
クライアントの `sessionId` は権限として使いません。
公開ホストで `AUTH_SECRET` または運営登録用 `SCREEN_TOKEN` が未設定なら受付を閉じます。
localhost だけは開発用の credential を許します。

公開 POST は Origin 一致と8 KiB の本文上限を検査します。
remote command も正規化した入力のサイズを確認します。
投球の `requestId` は16〜128文字の英数字とハイフンで、phone は UUID を使います。
`angle` は既存の0〜π/2ラジアン（0が真上）、`power` と `randomness` は0〜1へ丸め、非有限値を拒否します。
公開 API の `aim` はこの `angle` の別名として受け付けます。
物理への横振り変換は screen が行うため、負の画面座標の aim を送る契約にはしていません。

## 受付と生成の保証

DO は参加主体と `requestId` の組で入力を照合し、同じ入力なら同じ `throwId` と状態を返します。
同じキーで正規化後の入力が異なれば409を返します。
永続する数値 `id` と `sequence` は既存の物理、補充コードとの互換性を保ち、UUID の `throwId` を照会と ACK に使います。

受付は `accepted`、物理生成の ACK 後は `generated`、10秒の確認期限超過または物理世界の世代終了で未確認投を `expired` にします。
投球ごとのレコードと採番を storage transaction で保存してから SSE を送ります。
保存できない場合は503を返します。
commit と publish の間で停止した場合、再購読が期限内の未確認投を受付順で照合します。
SSE の Last-Event-ID が進んでいても未 ACK の投は照合対象です。

screen は同じ物理世界内の生成済み `throwId` 集合を持ち、重複配信には ACK だけを再送します。
生成 callback が成功してから ACK を送ります。
生成済み集合は物理世界の終了まで保持します。
screen は heartbeat のサーバー時刻と `performance.now()` で確認期限を判定し、端末の wall clock の同期を前提にしません。
DO の再配信だけを根拠に exactly-once とせず、この集合と世代の一致を条件に二重生成を防ぎます。
期限後の ACK は410、古い世代の ACK は409で、失効した投を生成済みに戻しません。

## スクリーンの受付停止と世代

物理 runtime の作成完了後に登録用の冪等キーを送り、DO が新しい UUID 世代を発行します。
同じ登録の再送では同じ世代を返します。
その世代で投球 SSE を開いて ready を送ります。
heartbeat は2秒ごとで、frame progress が更新されない状態が8秒続くと新規受付を503にします。
非表示と初期化中も受付を閉じます。
表示復帰後は同じ世代の期限内未確認投を照合します。

`createScreenRelay()` は `suspend()`、`pause()`、`ready(callback)`、`frame()`、`dispose()` を公開します。
カルーセルは移動開始時に `suspend()` で受付を止め、全埋め通知の保存応答（または60秒の再送期限）を待ってから世代を終了します。
通知 HTTP は3秒で取消し、同じ operation ID で再送します。
`startStage()` は runtime の破棄前に `pause()`、新 runtime の作成後に `ready()` を呼びます。
#59 のカルーセルによる物理世界再作成も同じ順序で接続しています。
終了した世代のローカル送信待ちを捨て、未確認投を次のステージへ移しません。
別の運営画面が登録すると旧 screen の接続を閉じ、旧世代の heartbeat と ACK を拒否します。

phone は返答不明の投を同じ requestId で再送します。
503では「盤面への接続を待っています」と表示し、確認できた失効は送信待ちから外します。
最初の受付応答だけでは生成成功と見なしません。
生成後に10秒を超えて ACK が失われた場合は、見えている玉があっても台帳は失効になり得ます。
その投を自動で新規 ID に変えて再生成しません。

## 補充といいね！

参加者の active な36種割当は、空いている見た目を優先し、全種利用中なら利用数の少ない種から選びます。
同一主体の再接続は割当を再利用し、古い SSE を閉じます。
接続がない参加者の割当を24時間記憶します。

pocket は数値 `throwId`（互換 `id`）と現在の世代を照合し、生成済みの投だけを発射元に補充します。
台帳の `paid` と補充イベントを一緒に保存し、同じ投への重複通知は再払い出ししません。
同じ投で count が変わると409です。
補充イベントは60秒間再配信し、phone はイベント ID で重複を除きます。
phone の生成済み補充集合が失われる完全なページ再読み込みでは、手持ちも初期化されるため、永続する財布の保証はありません。

likes は全埋めごとの `operationId` を24時間記録します。
同じ ID の異なる本文を409、演出の再開期間60秒を超えた再送を410にします。
再接続した `/likes` は60秒以内のイベントだけを受け、ID の重複を除きます。
これは演出であり、永続的ないいね！総数やランキングは保存しません。

## 上限と失効処理

| 対象 | 初期上限 |
| --- | --- |
| room 内の SSE 接続 | 256 |
| 接続ごとの送信待ち | 256 KiB。超過した接続を閉じる |
| 投球の受付 | 端末ごと10件/秒、room ごと100件/秒 |
| 24時間の台帳 | 8,192投、4,096参加者、4,096 likes 操作 |
| screen の HTTP 送信待ち | 512操作、ACK は10秒以内、演出は60秒以内 |

DO の10秒 alarm が投球の確認期限、phone lease、24時間の記録、60秒の補充再開期間を掃除します。
台帳を単一の巨大な値にまとめず、レコードごとに保存して KV の値サイズ上限を避けます。
接続ごとの enqueue は独立して行い、遅い1接続の書き込み待ちで他の購読を止めません。
上限と保存期間は初期値で、長時間の公開試験後に調整します。

## 検証の範囲

`bun run test:workers` は実際の2 Worker と SQLite storage を使います。
同時50投の順序、36種割当、旧接続置換、他人の照会拒否、同一キーの本文衝突、ACK 再送、期限切れ、世代変更、補充の所有者、likes の重複、workerd プロセス再起動後の復元を検査します。
256接続の上限と、明示的な切断後に接続枠を再利用できることも確認します。
ブラウザで remote command と物理生成、全埋め通知を確認する smoke test も含めます。

公開 HTTPS の60分試験、実機と回線切替、storage の障害注入、遅い受信者による queue 超過、配備時の切断、遅延と課金の実測は残っています。
過去の別プロジェクトのループバック3〜5msは Workers の測定値として使いません。
[配備と会場での検証手順](infra.md)を満たすまで、Issue #60 の本番移行は完了扱いにしません。

## 後続の Hibernation WebSocket

[後続 Issue #64](https://github.com/NOZY-jp/bagatelle/issues/64) では3系統の購読を `/api/realtime` 等の WebSocket upgrade にまとめ、web を経由した101応答と `webSocket` の保持を先に確認します。
DO では `ctx.acceptWebSocket()`、`getWebSockets()`、attachment による主体と世代の復元を使い、投球台帳は storage に残します。
SSE、phone の HTTP heartbeat、常駐 interval が残っている間は休止できたと判定しません。
protocol ping/pong とアプリの物理進行確認は別に扱います。
再接続の backoff、jitter、再認証、保留照合と SSE fallback を用意し、両 transport から同じ投を二重処理しないことを確認します。
本番の duration、request、storage と遅延の実測値を後続 Issue に引き継ぎます。
