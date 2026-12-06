let ytPlayer = null;
let isYtReady = false;
let isYtAPIReady = false;
let pendingYouTubeId = null;

let playlist = [];
let currentIndex = 0;
let isPlaying = false;

let finalCheckIndex = -1; // 最終確認済みのインデックスを追跡する変数(後々プレイリスト表示を行う際に、未確認の楽曲を非表示にするために使う)
let isAllChecked = false; // 全ての楽曲が確認済みかどうかを追跡するフラグ
let playlistGeneration = 0; // プレイリスト世代管理（古い非同期ループの抑止用）
let currentCheckPromise = null; // トラック確認の直列実行用
let lastNicoCheckTime = 0; // ニコニコ動画APIの連続アクセス間隔制御用
let isAdvancing = false; // nextSong() の多重実行防止用
let nicoClickTimerId = null; // ニコニコ再生クリック用 setTimeout ハンドル
let currentPlayToken = 0; // 曲切替トークン（古いiframe load / setTimeout の誤発火防止）

async function printDebug(message) {
    printDebug(message);
}

const playButton = document.getElementById("play-button");
const nextButton = document.getElementById("next-button");

window.addEventListener("click", (event) => {
    printDebug("クリックイベント:", event.x, event.y);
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
        if (result.warnings && result.warnings.length > 0) {
            console.warn("プレイリスト取得時の警告:", result.warnings);
        }
        if (result.error != null) {
            throw new Error(result.error);
        } else if (!result.data || result.data.length === 0) {
            throw new Error("検索結果が空です。");
        }
        return {
            data: result.data,
            error: null,
            warnings: result.warnings || []
        };
    } catch (e) {
        console.error("プレイリスト取得エラー:", e);
        return {
            data: [],
            error: e.message || String(e),
            warnings: []
        };
    }
}

async function waitForPywebviewApi() {
    while (!(window.pywebview && window.pywebview.api)) {
        await sleep(100); // 0.1秒ごとに確認
    }
}

function clearNicoClickTimer() {
    if (nicoClickTimerId !== null) {
        clearTimeout(nicoClickTimerId);
        nicoClickTimerId = null;
    }
}

// 再生開始
async function startPlaylist(params = null) {
    if (!navigator.onLine) {
        // インターネット未接続時の処理
        alert("インターネットに接続されていません。接続を確認してください。");
        return;
    }

    const gen = ++playlistGeneration;
    clearNicoClickTimer();
    currentPlayToken++;
    pendingYouTubeId = null;
    finalCheckIndex = -1; // 最終確認済みのインデックスをリセット
    isAllChecked = false; // 全ての楽曲が確認済みかどうかをリセット
    isAdvancing = false;
    nextButton.disabled = false;
    playButton.disabled = true;

    try {
        await waitForPywebviewApi();
        if (gen !== playlistGeneration) return;

        const fetched = await fetchPlaylist(params);
        if (gen !== playlistGeneration) return;

        if (fetched.error != null) {
            alert(`プレイリストの取得に失敗しました: ${fetched.error}`);
            return;
        }

        playlist = fetched.data;

        await ensureTrackChecked(0, gen); // 一旦最初の楽曲が再生可能か確認(プレイリストが空でも動作する)
        if (gen !== playlistGeneration) return;

        if (!playlist || playlist.length === 0) { // 確認時にプレイリストが空になる場合もあるため
            console.error("プレイリストが空です。");
            alert("再生可能な楽曲が見つかりませんでした。");
            return;
        }
        currentIndex = 0;
        const songDataElement = document.getElementById("song-info");
        if (songDataElement.hidden) {
            songDataElement.hidden = false;
        }
        playCurrentSong();
        checkAllTracks(gen); // 後は非同期で残りを確認する
    } finally {
        if (gen === playlistGeneration) {
            playButton.disabled = false;
        }
    }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForNicoRateLimit(gen) {
    if (lastNicoCheckTime > 0) {
        const elapsed = Date.now() - lastNicoCheckTime;
        if (elapsed < 700) {
            await sleep(700 - elapsed);
            if (gen !== playlistGeneration) return false;
        }
    }
    return true;
}

async function verifyNextTrack(gen) {
    if (gen !== playlistGeneration) return false;

    const index = finalCheckIndex + 1;
    if (!playlist || index >= playlist.length) {
        isAllChecked = true;
        return false;
    }

    let counter = 0;
    while (index < playlist.length) {
        if (gen !== playlistGeneration) return false;

        const track = playlist[index];
        if (track.service === "NicoNicoDouga") {
            const ok = await waitForNicoRateLimit(gen);
            if (!ok) return false;

            printDebug(`${index}番目の楽曲の確認: API呼び出し${counter + 1}回目 / videoId: ${track.niconico_videoId}`);
            const res = await window.pywebview.api.check_niconico_playable(track.niconico_videoId);
            lastNicoCheckTime = Date.now();
            if (gen !== playlistGeneration) return false;

            const isPlayable = Boolean(res && res.isPlayable);
            printDebug(`${index}番目の楽曲の確認結果: ${isPlayable ? "再生可能" : "再生不可"} / videoId: ${track.niconico_videoId}`);

            if (!isPlayable) {
                playlist.splice(index, 1); // 再生不可ならプレイリストから削除
                counter++;
                continue;
            }

            finalCheckIndex = index;
            return true;
        } else {
            printDebug(`${index}番目の楽曲はYouTubeなので確認不要 / videoId: ${track.youtube_videoId}`);
            if (track.niconico_videoId != null) {
                const ok = await waitForNicoRateLimit(gen);
                if (!ok) return false;

                printDebug(`ニコニコ動画のリンクを確認します / videoId: ${track.niconico_videoId}`);
                const res = await window.pywebview.api.check_niconico_playable(track.niconico_videoId, true);
                lastNicoCheckTime = Date.now();
                if (gen !== playlistGeneration) return false;

                const isLinkPlayable = Boolean(res && res.isPlayable);
                printDebug(`ニコニコ動画のリンク確認結果: ${isLinkPlayable ? "再生可能" : "再生不可"} / videoId: ${track.niconico_videoId}`);
                if (!isLinkPlayable) {
                    track.niconico_videoId = null; // 削除済みならリンクを削除
                }
            }
            finalCheckIndex = index;
            return true;
        }
    }

    if (gen === playlistGeneration) {
        isAllChecked = true;
    }
    return false;
}

async function ensureTrackChecked(targetIndex, gen) {
    while (gen === playlistGeneration && finalCheckIndex < targetIndex && !isAllChecked) {
        if (!currentCheckPromise) {
            const p = verifyNextTrack(gen).finally(() => {
                if (currentCheckPromise === p) {
                    currentCheckPromise = null;
                }
            });
            currentCheckPromise = p;
        }
        await currentCheckPromise;
    }
}

async function checkAllTracks(gen) {
    printDebug("全楽曲の再生確認開始");

    while (gen === playlistGeneration && !isAllChecked) {
        await ensureTrackChecked(finalCheckIndex + 1, gen);
    }

    if (gen === playlistGeneration) {
        printDebug("全楽曲の再生確認完了\n\n最終プレイリスト\n" + JSON.stringify(playlist));
    }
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
    clearNicoClickTimer();
    const playToken = ++currentPlayToken;
    pendingYouTubeId = null;

    if (window.pywebview && window.pywebview.api && window.pywebview.api.on_play_current_song) {
        window.pywebview.api.on_play_current_song();
    }
    
    if (currentIndex >= playlist.length) {
        printDebug("プレイリスト終了！");
        isPlaying = false;
        nextButton.hidden = true;
        return;
    }

    const song = playlist[currentIndex];

    printDebug(`再生開始: ${song.musicName} / ${song.artistName}`);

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
        playNicoNico(song.niconico_videoId, playToken);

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

const NICO_INITIAL_CLICK_DELAY_MS = 1000;
const NICO_RETRY_INTERVAL_MS = 2000;
const NICO_MAX_CLICK_ATTEMPTS = 3;
const NICO_FINAL_WAIT_MS = 2500;

// ニコニコ動画再生（公式scriptを隔離iframe内で実行してno-referrerにする）
function playNicoNico(videoId, playToken) {
    clearNicoClickTimer();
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

    const attemptNicoClick = async (attempt) => {
        nicoClickTimerId = null;
        if (playToken !== currentPlayToken) return;

        if (!(window.pywebview && window.pywebview.api)) {
            console.error("pywebview APIが利用できません");
            return;
        }

        const isRetry = attempt > 1;
        if (isRetry && window.pywebview.api.is_nico_playing) {
            const started = await window.pywebview.api.is_nico_playing();
            if (playToken !== currentPlayToken || started) return;
        }

        const rect = sandboxFrame.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
            const cssX = rect.left + rect.width / 2;
            const cssY = rect.top + rect.height / 2;
            const res = await window.pywebview.api.trigger_nico_click(cssX, cssY, isRetry);
            if (playToken !== currentPlayToken) return;
            if (res && res.already_playing) return;
            if (res && !res.ok) {
                console.error("ニコニコ動画クリック失敗:", res.reason);
            }
        }

        if (playToken !== currentPlayToken) return;

        if (attempt < NICO_MAX_CLICK_ATTEMPTS) {
            nicoClickTimerId = setTimeout(() => {
                attemptNicoClick(attempt + 1);
            }, NICO_RETRY_INTERVAL_MS);
        } else {
            nicoClickTimerId = setTimeout(async () => {
                nicoClickTimerId = null;
                if (playToken !== currentPlayToken) return;
                if (window.pywebview && window.pywebview.api && window.pywebview.api.is_nico_playing) {
                    const started = await window.pywebview.api.is_nico_playing();
                    if (playToken !== currentPlayToken || started) return;
                    console.warn("ニコニコ動画の再生開始を確認できなかったためスキップします");
                    nextSong();
                }
            }, NICO_FINAL_WAIT_MS);
        }
    };

    // 親ページ側で外側のフレームのCSS座標を計測し、CDPでクリックする
    sandboxFrame.addEventListener("load", () => {
        if (playToken !== currentPlayToken) return;
        clearNicoClickTimer();
        nicoClickTimerId = setTimeout(() => {
            attemptNicoClick(1);
        }, NICO_INITIAL_CLICK_DELAY_MS);
    });

    container.appendChild(sandboxFrame);
}


// 次の曲
async function nextSong() {
    if (isAdvancing) return;

    const gen = playlistGeneration;
    const targetIndex = currentIndex + 1;

    if (targetIndex > finalCheckIndex && !isAllChecked) {
        isAdvancing = true;
        nextButton.disabled = true;
        try {
            await ensureTrackChecked(targetIndex, gen);
        } finally {
            isAdvancing = false;
            nextButton.disabled = false;
        }
        if (gen !== playlistGeneration) return;
    }

    currentIndex = targetIndex;
    playCurrentSong();
}

// 前の曲
function previousSong() {
    if (currentIndex > 0) {
        currentIndex--;
        playCurrentSong();
    }
}