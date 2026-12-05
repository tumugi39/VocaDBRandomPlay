let ytPlayer = null;
let isYtReady = false;
let isYtAPIReady = false;
let pendingYouTubeId = null;

let playlist = [];
let currentIndex = 0;
let isPlaying = false;

let finalCheckIndex = -1; // 最終確認済みのインデックスを追跡する変数(後々プレイリスト表示を行う際に、未確認の楽曲を非表示にするために使う)
let isAllChecked = false; // 全ての楽曲が確認済みかどうかを追跡するフラグ

const nextButton = document.getElementById("next-button");

window.addEventListener("click", (event) => {
    console.log("クリックイベント:", event.x, event.y);
});

// YouTube IFrame APIの読み込み
const tag = document.createElement('script');
tag.src = "https://www.youtube.com/iframe_api";
document.head.appendChild(tag);

const songTitleElement = document.getElementById("song-title");
const songArtistElement = document.getElementById("song-artist");

// プレイリスト取得
async function fetchPlaylist(params) {
    try {
        const result = await window.pywebview.api.get_new_playlist(params);
        if (result.error != null) {
            throw new Error(result  .error);
        } else if (!result.data || result.data.length === 0) {
            throw new Error("検索結果が空です。");
        }
        return result.data; // ← ここで直接配列（result.data）を返すように統一
    } catch (e) {
        console.error("プレイリスト取得エラー:", e);
        return [];
    }
}

async function waitForPywebviewApi() {
    while (!(window.pywebview && window.pywebview.api)) {
        await sleep(100); // 0.1秒ごとに確認
    }
}

// 再生開始
async function startPlaylist(params = null) {
    if (!navigator.onLine) {
        // インターネット未接続時の処理
        alert("インターネットに接続されていません。接続を確認してください。");
        return;
    }

    finalCheckIndex = -1; // 最終確認済みのインデックスをリセット
    isAllChecked = false; // 全ての楽曲が確認済みかどうかをリセット
    playlist = await fetchPlaylist(params); // ← params を渡す＆直接 playlist に代入

    await waitForPywebviewApi();

    await CheckTrack(0); // 一旦最初の楽曲が再生可能か確認(プレイリストが空でも動作する)
    if (!playlist || playlist.length === 0) { // 確認時にプレイリストが空になる場合もあるため
        console.error("プレイリストが空です。");
        return;
    }
    finalCheckIndex = 0; // 最初の楽曲は確認済みとしてマーク
    currentIndex = 0;
    const songDataElement = document.getElementById("song-info");
    if (songDataElement.hidden) {
        songDataElement.hidden = false;
    }
    playCurrentSong();
    CheckAllTracks(); // 後は非同期で残りを確認する
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function CheckTrack(index) {

    let isPlayable = false;

    if (!playlist || playlist.length === 0) return;

    let counter = 0;
    while (!isPlayable && playlist.length > index) {
        const track = playlist[index];
        if (track.service === "NicoNicoDouga") {
            window.pywebview.api.debug_print(`${index}番目の楽曲の確認: API呼び出し${counter + 1}回目 / videoId: ${track.niconico_videoId}`);
            const res = await window.pywebview.api.check_niconico_playable(track.niconico_videoId);
            isPlayable = res.isPlayable;
            window.pywebview.api.debug_print(`${index}番目の楽曲の確認結果: ${isPlayable ? "再生可能" : "再生不可"} / videoId: ${track.niconico_videoId}`);
            await sleep(700); // ニコニコ動画のアクセス制限を避けるために0.7秒待機

            if (!isPlayable) {
                playlist.splice(index, 1); // 再生不可ならプレイリストから削除
            }
            else {
                break; // 再生可能ならループを抜ける
            }

            counter++;
        }
        else {
            window.pywebview.api.debug_print(`${index}番目の楽曲はYouTubeなので確認不要 / videoId: ${track.youtube_videoId}`);
            isPlayable = true;
            if (track.niconico_videoId != null) {
                window.pywebview.api.debug_print(`ニコニコ動画のリンクを確認します / videoId: ${track.niconico_videoId}`);
                const res = await window.pywebview.api.check_niconico_playable(track.niconico_videoId, true);
                window.pywebview.api.debug_print(`ニコニコ動画のリンク確認結果: ${res.isPlayable ? "再生可能" : "再生不可"} / videoId: ${track.niconico_videoId}`);
                if (!res.isPlayable) {
                    track.niconico_videoId = null; // 削除済みならリンクを削除
                    track.niconico_url = null; // 削除済みならリンクを削除
                }
                await sleep(700);
            }
            break; // YouTubeは確認不要なのでループを抜ける
        }
    }

}

async function CheckAllTracks() {
    window.pywebview.api.debug_print("全楽曲の再生確認開始");

    for (let i = 1; i < playlist.length; i++) {
        await CheckTrack(i);
        if (i < playlist.length) {
            finalCheckIndex = i; // 確認済みのインデックスを更新
        }
        else {
            break; // これ以上確認する曲がない場合はループを抜ける
        }
    }
    isAllChecked = true; // 全ての楽曲が確認済みであることをマーク
    window.pywebview.api.debug_print("全楽曲の再生確認完了\n\n最終プレイリスト\n"+JSON.stringify(playlist));
}

document.getElementById("play-button").addEventListener("click", async () => { 
    await startPlaylist();
});

function openYouTube() {
    const song = playlist[currentIndex];
    if (song && song.youtube_videoId) {
        window.pywebview.api.open_url(`https://youtu.be/${song.youtube_videoId}`);
    }
}

function openNicoNico() {
    const song = playlist[currentIndex];
    if (song && song.niconico_videoId) {
        window.pywebview.api.open_url(`https://nico.ms/${song.niconico_videoId}`);
    }
}

// 現在の曲を再生

function playCurrentSong() {    
    if (window.pywebview && window.pywebview.api && window.pywebview.api.on_play_current_song) {
        window.pywebview.api.on_play_current_song();
    }
    
    if (currentIndex >= playlist.length) {
        console.log("プレイリスト終了！");
        isPlaying = false;
        nextButton.hidden = true;
        return;
    }

    const song = playlist[currentIndex];

    console.log(`再生開始: ${song.musicName} / ${song.artistName}`);

    const youtubeContainer =
        document.getElementById("youtube-container");

    const nicoContainer =
        document.getElementById("nico-container");

    // 現在のプレイヤーを停止・破棄
    if (ytPlayer && isYtReady) {
        ytPlayer.stopVideo();
    }

    nicoContainer.innerHTML = "";

    // 両方非表示
    youtubeContainer.hidden = true;
    nicoContainer.hidden = true;

    // 再生対象を表示
    if (song.service === "Youtube") {
        youtubeContainer.hidden = false;
        playYouTube(song.youtube_videoId);

    } else if (song.service === "NicoNicoDouga") {
        nicoContainer.hidden = false;
        playNicoNico(song.niconico_videoId);

    } else {
        console.error("未対応のサービス:", song.service);
        nextSong();
        return;
    }

    songTitleElement.textContent = song.musicName;
    songArtistElement.textContent = song.artistName;

    if (song.youtube_videoId) {
        document.getElementById("open-youtube-button").hidden = false;
    } else {
        document.getElementById("open-youtube-button").hidden = true;
    }

    if (song.niconico_videoId) {
        document.getElementById("open-nico-button").hidden = false;
    } else {
        document.getElementById("open-nico-button").hidden = true;
    }

    isPlaying = true;
    nextButton.hidden = false;
}


// YouTube API準備完了
function onYouTubeIframeAPIReady() {
    isYtAPIReady = true;

    if (pendingYouTubeId) {
        createYouTubePlayer();
    }
}

// YouTubeプレイヤー生成
function createYouTubePlayer() {
    if (!isYtAPIReady || ytPlayer) return;

    ytPlayer = new YT.Player('youtube-player', {
        height: '360',
        width: '640',
        videoId: '',
        playerVars: {
            autoplay: 1,
            playsinline: 1
        },
        events: {
            onReady: () => {
                isYtReady = true;

                if (pendingYouTubeId) {
                    ytPlayer.loadVideoById(pendingYouTubeId);
                    pendingYouTubeId = null;
                }
            },
            onStateChange: (event) => {
                if (event.data === YT.PlayerState.ENDED) {
                    nextSong();
                }
            },
            onError: (event) => {
                console.error("YouTube再生エラー:", event.data);
                nextSong();
            }
        }
    });
}

// YouTube再生
function playYouTube(videoId) {
    pendingYouTubeId = videoId;

    if (!isYtAPIReady) return;

    if (!ytPlayer) {
        createYouTubePlayer();
        return;
    }

    if (isYtReady) {
        ytPlayer.loadVideoById(videoId);
        pendingYouTubeId = null;
    }
}

// ニコニコ動画再生（公式scriptを隔離iframe内で実行してno-referrerにする）
function playNicoNico(videoId) {
    const container = document.getElementById("nico-container");

    // 古いプレイヤーを破棄
    container.innerHTML = "";

    // 隔離用のiframeを作成
    const sandboxFrame = document.createElement("iframe");
    sandboxFrame.width = "640";
    sandboxFrame.height = "360";
    sandboxFrame.style.border = "none";
    sandboxFrame.setAttribute("allowfullscreen", "");
    sandboxFrame.setAttribute("allow", "autoplay; fullscreen");

    sandboxFrame.srcdoc = `
        <!DOCTYPE html>
        <html>
        <head>
            <meta name="referrer" content="no-referrer">
            <style>
                html, body {
                    margin: 0;
                    padding: 0;
                    width: 100%;
                    height: 100%;
                    overflow: hidden;
                    background: #000;
                }
            </style>
        </head>
        <body>
            <script
                src="https://embed.nicovideo.jp/watch/${videoId}/script?w=640&h=360"
                referrerpolicy="no-referrer">
            <\/script>
        </body>
        </html>
    `;

    // 親ページ側で外側のフレームのサイズを計測し、クリックする
    sandboxFrame.addEventListener("load", () => {
        setTimeout(() => {
            sandboxFrame.focus();
            if (window.pywebview && window.pywebview.api) {
                const dpr = window.devicePixelRatio || 1;
                const rect = sandboxFrame.getBoundingClientRect();
                window.pywebview.api.trigger_nico_click(
                    (rect.left + rect.width / 2) * dpr,
                    (rect.top + rect.height / 2) * dpr
                );
            } else {
                console.error("pywebview APIが利用できません");
            }
        }, 1000);
    });

    container.appendChild(sandboxFrame);
}


// 次の曲
function nextSong() {
    currentIndex++;
    playCurrentSong();
}

// 前の曲
function previousSong() {
    if (currentIndex > 0) {
        currentIndex--;
        playCurrentSong();
    }
}