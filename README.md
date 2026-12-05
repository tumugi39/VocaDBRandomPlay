# ボカロ曲ランダム連続再生プログラム

## 機能

VOCALOID楽曲をランダムで再生するツール

いくつかの条件で絞り込める

- 曲タイプ：オリジナル / リミックス / リマスター
- キャラクター：複数選択(OR/AND)、完全一致・部分一致
- 投稿期間：開始日、終了日
- 再生数：最低・最高再生数(プラットフォームごとに指定)
- イベント：指定イベント
- その他絞り込み・除外用タグ：ポエムロイドなど

## 制作環境

```
Python 3.14
  ├ requests
  ├ pywebview
  ├ google-api-python-client
  ├ google-auth-oauthlib
  ├ google-auth-httplib2
  ├ winrt.windows.media.control
  └ python-dotenv
```

## 構成

```
.gitignore
README.md
app.py            # メインでpywebviewを動かす
server.py         # pywebviewで動かすようのhttp.serverの設定
vocadb_api.py  # APIを使って楽曲一覧を出す
web
  index.html      # pywebviewで表示するページ
```

### 使用API

- [VocaDB Public API](https://wiki.vocadb.net/docs/public-api)
  - ボカロ曲の検索用に使うメインAPI
- [YouTube Data API](https://developers.google.com/youtube/data/getting-started?hl=ja) ※要APIキー
  - YouTubeの再生数取得用
- [ニコニコ動画 スナップショット検索API v2](https://site.nicovideo.jp/search-api-docs/snapshot)
  - ニコニコ動画の再生数取得用
- [YouTube IFrame Player API](https://developers.google.com/youtube/iframe_api_reference?hl=ja) ※JavaScript API
  - YouTubeの再生用
- [MediaSession API](https://developer.mozilla.org/ja/docs/Web/API/MediaSession) ※JavaScript API
  - ニコニコの再生用に使用

## 設計

### 動作順序

1. 絞り込み条件を指定して再生
2. VocaDB APIで絞り込み条件で500件検索(再生数以外)
   - その後、YouTube Data API と ニコニコ動画 スナップショット検索API v2 を使い、「削除されていないか」をあらかじめ確認する
   - 再生数絞り込みがある場合はYouTube Data API、ニコニコ動画 スナップショット検索API v2で再生数を取得し、条件に合うか確認する。
3. その範囲内でシャッフルして再生する。
   - YouTubeで再生できるならYouTubeで、YouTubeで再生できなくてニコニコ動画で再生できるならニコニコ動画で再生する。
   - 埋め込み再生が禁止されている場合は除外する
4. 再生
   - 再生はアプリ側で制御する。
     - YouTubeはYouTube IFrame Player APIで、ニコニコ動画はMediaSession APIで制御する

### 細かい仕様

- 非公開APIは使用しない。ただし、GETしたHTMLの分析は使用してもいいこととする。
- 現在はWindows専用となっているが、今後macOSやLinuxで動かせるようにしたい
  - というか最終的にWebサイトにしたい
- 最終的にPyInstallerでexeファイル化したい
- ローカルファイルだとYouTube IFrame Player APIが読み込めないので、`http.server`を使ってHTMLを配信する。
- ニコニコ動画の埋め込みは以下の仕様(200x200の場合)
    ```html
    <script type="application/javascript" src="https://embed.nicovideo.jp/watch/(動画ID)/script?w=200&h=200"></script>
    ```