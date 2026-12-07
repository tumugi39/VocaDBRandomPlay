# ボカロ曲ランダム連続再生プログラム（VocaDB Random Play）

VocaDB Public API を利用して VOCALOID / 合成音声楽曲を検索し、YouTube / ニコニコ動画でランダム連続再生するデスクトップアプリです。

## 主な機能

- **ランダム連続再生（YouTube 優先＋ニコニコ動画フォールバック）**
  - VocaDB からランダムに最大 500 件を取得し、YouTube Data API / ニコニコ動画スナップショット検索 API で生存・埋め込み可否・再生数を確認したうえでシャッフル再生します。
  - YouTube 再生時は字幕をデフォルト OFF で再生します。
  - ニコニコ動画は 1 曲目を即時確認して再生を開始し、残りの楽曲はバックグラウンドで順次確認します。
- **共通コントロールバー & 2 カラム UI**
  - 左側に動画プレイヤー＋共通コントロールバー（再生/一時停止・前へ・次へ・シークバー）と楽曲情報、右側に確認済みプレイリスト一覧を表示します。
- **絞り込み検索 & プリセット保存**
  - 曲タイプ（オリジナル / リマスター / リミックス）
  - キャラクター（41 キャラ複数選択、OR / AND、部分一致 / 完全一致、琴葉茜＆葵同時選択時の合体ボイスバンク対応）
  - 投稿期間（開始日・終了日、終了日は当日を含む）
  - 再生数（YouTube / ニコニコ動画それぞれの最低・最高再生数、OR / AND 切替／片方のみ指定時は該当プラットフォームのみで絞り込み）
  - 絞り込み条件の複数保存（`filter_presets.json` へローカル保存、読込・上書き・削除・ワンクリック切替）
- **複数マイリスト機能**
  - ローカル JSON（`mylists.json`）に複数のマイリストを作成・改名・削除・楽曲登録できます。
  - マイリスト管理モーダルから順番再生・シャッフル再生・指定曲からの再生が可能です。
- **アプリ内設定（YouTube API キー管理）**
  - ヘッダー右上の「設定」ボタンから YouTube Data API v3 キーをローカル（`settings.json`）に保存・削除できます（`.env` / 環境変数 `YOUTUBE_API_KEY` へのフォールバックにも対応）。

## 動作環境

- Python 3.12+（開発確認環境: Python 3.14）
- **Windows**：全機能対応（WebView2 CDP によるニコニコ動画自動再生開始＋WinRT GSMTC による再生制御・終了検知）
- **macOS / Linux**：アプリ起動・VocaDB 検索・YouTube 再生・マイリスト・設定機能に対応（ニコニコ動画の自動再生開始・WinRT 連携は Windows 専用のため手動再生となります）

依存パッケージは [requirements.txt](./requirements.txt) で管理しています。

- `requests`
- `pywebview`
- `google-api-python-client`
- `python-dotenv`
- `winrt-*`（Windows のみ `sys_platform == "win32"` で自動インストール）

## ディレクトリ構成

```text
.
├── app.py                  # pywebview アプリ本体・Python API ブリッジ・WinRT 監視（Windows）
├── server.py               # ローカル HTTP サーバー（web/ 配信・Referrer-Policy 付与）
├── vocadb_api.py           # VocaDB / YouTube / ニコニコ動画 API 連携・検索・フィルタ
├── mylist_store.py         # 複数マイリスト永続化（mylists.json）
├── filter_preset_store.py  # 絞り込み条件プリセット永続化（filter_presets.json）
├── settings_store.py       # YouTube API キー設定永続化（settings.json）
├── version.py              # アプリバージョン・User-Agent の単一定義
├── CHANGELOG.md            # バージョン別変更履歴
├── requirements.txt        # Python 依存パッケージ定義
├── .github/workflows/      # GitHub Actions（CI テスト・タグ push 時の Windows exe 自動リリース）
├── android/                # Android 版（Kotlin + WebView、共通 web/ を Gradle で自動同梱）
│   ├── app/src/main/java/com/vocadbrandomplay/
│   └── app/src/main/assets/web/nico_android_jsapi.js  # Android 専用ニコニコ埋め込み jsapi=1 制御
├── web/
│   ├── index.html          # メイン UI
│   ├── styles.css          # スタイルシート
│   └── script.js           # フロントエンド制御・ネイティブブリッジ
└── tests/
    ├── test_vocadb_api.py      # API・検索・フィルタ単体テスト
    ├── test_stores.py          # 各種ストア単体テスト
    ├── test_app_and_server.py  # パス解決・クロスプラットフォーム・URL検証・監視テスト
    └── test_frontend.mjs       # フロントエンド（サニタイズ・設定・末尾ガード）テスト
```

※ ユーザーデータ（`settings.json` / `mylists.json` / `filter_presets.json` / `.env`）は `.gitignore` 対象です。

## セットアップ & 実行方法

```bash
# 1. 依存パッケージをインストール
pip install -r requirements.txt

# 2. アプリを起動（どのカレントディレクトリからでも起動可能）
python app.py
```

### YouTube Data API v3 キーの設定

以下のいずれかの方法で設定できます（アプリ内設定が優先されます）。

1. **アプリ内から設定（推奨）**：起動後、画面右上の「設定」ボタンから YouTube Data API v3 キーを入力して保存（ローカルの `settings.json` に保存されます）。
2. **`.env` または環境変数**：プロジェクト直下に `.env` を作成し、`YOUTUBE_API_KEY=あなたのAPIキー` を記載する。

※ 再生を開始するには YouTube Data API v3 キーの設定が必要です（未設定時は再生ボタンが無効になり、画面上の案内または右上の「設定」から登録すると再生できます）。

## テストの実行方法

すべてオフライン（モックベース）で実行できます。

```bash
# Python 単体テスト
python -m unittest discover -s tests -v

# フロントエンドテスト（Node.js 20+）
node tests/test_frontend.mjs
```

## Android 版のビルド・実機インストール

`android/` は Android Studio でそのまま開ける標準 Gradle プロジェクトです（ビルド時に共通の `web/` が自動でアセット同梱されます）。

```powershell
# Android JVM 単体テスト & Debug APK ビルド
cd android
.\gradlew.bat testDebugUnitTest assembleDebug

# USB デバッグ接続した Android 実機へインストール
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

※ 環境変数 `JAVA_HOME` に JDK 17 以上（推奨 JDK 21）を設定してください。

## リリース・バージョン管理

アプリのバージョンは [version.py](./version.py) の `APP_VERSION`（セマンティックバージョニング：`MAJOR.MINOR.PATCH`）で一元管理しています。

```bash
# 1. version.py と CHANGELOG.md を更新してコミット
git add version.py CHANGELOG.md
git commit -m "chore: release v1.0.0"

# 2. バージョンタグを push（GitHub Actions が自動でテスト→exe ビルド→GitHub Release 公開を実行）
git tag -a v1.0.0 -m "Release v1.0.0"
git push origin main
git push origin v1.0.0
```

## 使用 API

- [VocaDB Public API](https://wiki.vocadb.net/docs/public-api) — 楽曲・ボイスバンク検索
- [YouTube Data API v3](https://developers.google.com/youtube/data/getting-started?hl=ja)（※要 API キー）— YouTube 埋め込み可否・再生数取得
- [ニコニコ動画 スナップショット検索 API v2](https://site.nicovideo.jp/search-api-docs/snapshot) — ニコニコ動画の生存・再生数取得
- [YouTube IFrame Player API](https://developers.google.com/youtube/iframe_api_reference?hl=ja) — YouTube プレイヤー制御
- Windows Runtime `GlobalSystemMediaTransportControls`（GSMTC）＋ WebView2 CDP（Windows のみ）— ニコニコ動画埋め込みの再生開始・一時停止・シーク・終了検知
- ニコニコ動画埋め込みプレイヤー JS API（`jsapi=1`・Android 版のみ）— Android WebView 上でのニコニコ動画制御・終了検知（[nico_android_jsapi.js](./android/app/src/main/assets/web/nico_android_jsapi.js) に分離）

## 設計・補足仕様

- **PC 版では非公開 API は使用しません**（公開 API および埋め込み HTML の解析のみ使用）。Android 版のみニコニコ動画の再生制御に埋め込みプレイヤーの非公開APIである `jsapi=1`（`postMessage`）を使用しており、該当コードは [nico_android_jsapi.js](./android/app/src/main/assets/web/nico_android_jsapi.js) として PC 版の [web/script.js](./web/script.js) から分離しています。
- ローカルファイル (`file://`) では YouTube IFrame Player API のリファラ制約で再生できないため、ローカル `http.server`（[server.py](./server.py)）で `web/` を配信しています。
- 外部ブラウザ遷移時は許可ドメイン（YouTube / ニコニコ動画 / VocaDB）のみに制限し、埋め込み用 `videoId` はフロントエンド側で形式検証を行っています。
- 将来的な PyInstaller exe 化（`sys._MEIPASS` / `sys.frozen` 分岐）および Android 等への移植を見据え、フロントエンドのネイティブ呼び出しは `nativeApi` ブリッジ層に集約しています。
