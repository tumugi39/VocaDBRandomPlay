# Changelog

このプロジェクトの主な変更履歴を [Keep a Changelog](https://keepachangelog.com/ja/1.1.0/) および [Semantic Versioning](https://semver.org/lang/ja/) に準拠して記録します。

## [1.0.2] - 2026-12-28

### Fixed
- VocaDB API のタグ除外パラメータを `excludedTagIds[0]` 形式から `excludedTagIds[]` 形式へ修正し、`out of scope (cover unifier)`（Tag ID: 6751）が実際に除外されるように改善
- VocaDB 楽曲検索の初回総件数プローブで不要な `fields`・ソートを省略し、本取得リクエストで重複していた `getTotalCount=True` の解除および `fields="PVs,Artists"`・`sort="AdditionDate"` への軽量化を実施
- VocaDB API 呼び出しのタイムアウト上限見直しおよび一時的なタイムアウト・5xx 応答に対するリトライを追加

## [1.0.1] - 2026-12-08
- このプロジェクトはこのバージョンで一旦完成とし、今後の開発は非公開のWeb版で行います。

### Added
- Android 版の実装（あくまで個人プロジェクトです。また、非公開APIを使用しています）

### Fixed
- `out of scope (cover unifier)` (Tag ID: 6751) を絞り込み条件に関わらず除外する設定に変更

## [1.0.0] - 2026-12-07

### Added
- VocaDB Public API・YouTube Data API v3・ニコニコ動画スナップショット検索 API v2 を用いたランダム連続再生機能（YouTube 優先＋ニコニコ動画フォールバック）
- 2 カラム UI と共通コントロールバー（再生/一時停止・前へ・次へ・シークバー・確認済みプレイリスト表示＆全削除）
- Windows WebView2 CDP＋WinRT GSMTC によるニコニコ動画の自動再生開始・制御・終了検知（低速回線時の手動再生移行対応）
- 絞り込み検索（曲タイプ・41 キャラクター OR/AND・部分/完全一致・琴葉茜＆葵合体ボイスバンク対応・投稿期間・プラットフォーム別再生数 OR/AND）およびプリセット複数保存（`filter_presets.json`）
- 複数マイリスト機能（作成・改名・削除・楽曲保存・順番/シャッフル/指定曲再生、`mylists.json`）
- アプリ内「設定」モーダルによる YouTube Data API v3 キー管理（`settings.json` 保存・削除・マスク表示・`.env` / 環境変数フォールバック・未設定時の再生ブロック）
- `version.py` によるバージョン一元管理および設定モーダルでのバージョン表示
- `requirements.txt`・オフライン自動テストスイート（`tests/`）・GitHub Actions（CI / Windows exe 自動リリース）

### Fixed
- 境界条件バグ（`select_non_overlapping_numbers`）・YouTube PV 0 件時の `KeyError`・非同期競合・プレイリスト末尾ナビゲーション制御
- クロスプラットフォーム対応（WinRT 条件付きインポート・CWD 非依存パス解決）および URL allowlist・`videoId` サニタイズ
- PyInstaller Windows 実行環境における `cp932` 標準出力エンコードエラー（`UnicodeEncodeError`）および `--windowed` 環境での出力安全性
