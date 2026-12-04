# bagatelle — 開発ルール

## Issue の扱い

- 作業が終わったと判断したら、**PR 本文のクロージングキーワード**（`Closes #12`、`Fixes #12` など）で Issue を閉じる。人が確認して手動で閉じる運用にはしない。
- 閉じる判断はPRを出したエージェントが行う。作業が未完なら Issue は開いたままにし、残作業を Issue に書く。

## main への変更

- `main` は保護されている。直接 push はできない。作業ブランチと PR を使い、必須チェック `ci` の通過を待つ。レビュー承認は不要。
- PR をマージすると作業ブランチは自動削除される（リポジトリ設定）。

## 技術構成

- SvelteKit 3 + TypeScript + Three.js。物理は `@dimforge/rapier3d-compat`（`docs/architecture.md`）。
- 依存と実行は Bun 1.4 系、`bun.lock` で固定。`bun run --bun check` と `bun run --bun build` を通してから PR を出す。
