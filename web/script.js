// --- ネイティブブリッジ層（将来の Android / 別ランタイム移植を見据えて集約） ---
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const nativeApi = {
    isAvailable() {
        return Boolean(window.pywebview && window.pywebview.api);
    },
    async waitUntilReady() {
        while (!this.isAvailable()) {
            await sleep(100);
        }
    },
    debugPrint(message) {
        if (this.isAvailable() && window.pywebview.api.debug_print) {
            window.pywebview.api.debug_print(message);
        } else {
            console.log(message);
        }
    },
    getNewPlaylist(params) {
        return window.pywebview.api.get_new_playlist(params);
    },
    checkNiconicoPlayable(videoId, isLink = false) {
        return window.pywebview.api.check_niconico_playable(videoId, isLink);
    },
    triggerNicoClick(cssX, cssY, isRetry = false) {
        return window.pywebview.api.trigger_nico_click(cssX, cssY, isRetry);
    },
    isNicoPlaying() {
        if (this.isAvailable() && window.pywebview.api.is_nico_playing) {
            return window.pywebview.api.is_nico_playing();
        }
        return Promise.resolve(false);
    },
    nicoPlay() {
        if (this.isAvailable() && window.pywebview.api.nico_play) {
            return window.pywebview.api.nico_play();
        }
        return Promise.resolve(false);
    },
    nicoPause() {
        if (this.isAvailable() && window.pywebview.api.nico_pause) {
            return window.pywebview.api.nico_pause();
        }
        return Promise.resolve(false);
    },
    nicoSeek(seconds) {
        if (this.isAvailable() && window.pywebview.api.nico_seek) {
            return window.pywebview.api.nico_seek(seconds);
        }
        return Promise.resolve(false);
    },
    getNicoPlaybackState() {
        if (this.isAvailable() && window.pywebview.api.get_nico_playback_state) {
            return window.pywebview.api.get_nico_playback_state();
        }
        return Promise.resolve({ status: "idle", currentTime: 0, duration: 0, canSeek: false });
    },
    onPlayCurrentSong() {
        if (this.isAvailable() && window.pywebview.api.on_play_current_song) {
            window.pywebview.api.on_play_current_song();
        }
    },
    openUrl(url) {
        if (this.isAvailable() && window.pywebview.api.open_url) {
            window.pywebview.api.open_url(url);
        }
    },
};

function printDebug(...args) {
    const message = args
        .map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
        .join(" ");
    nativeApi.debugPrint(message);
}

// --- 再生・プレイリスト状態 ---
let ytPlayer = null;
let isYtReady = false;
let isYtAPIReady = false;
let pendingYouTubeId = null;

let playlist = [];
let currentIndex = 0;
let isPlaying = false;
let isPaused = false;

let finalCheckIndex = -1; // 最終確認済みのインデックス（右側リストはこの範囲のみ表示）
let isAllChecked = false;
let playlistGeneration = 0; // プレイリスト世代管理（古い非同期ループの抑止用）
let currentCheckPromise = null; // トラック確認の直列実行用
let lastNicoCheckTime = 0; // ニコニコ動画APIの連続アクセス間隔制御用
let isAdvancing = false; // nextSong() の多重実行防止用
let nicoClickTimerId = null; // ニコニコ再生クリック用 setTimeout ハンドル
let currentPlayToken = 0; // 曲切替トークン（古い iframe load / setTimeout / ポーリングの抑止用）

let seekbarTimerId = null;
let isSeeking = false;
let isPollingNicoState = false;
let currentDuration = 0;

// VocaDBSearchParams 準拠の絞り込み条件
const currentFilterParams = {
    songTypes: ["Original", "Remaster", "Remix"],
    artistId: null,
    afterDate: null,
    beforeDate: null,
    min_views: { Youtube: null, NicoNicoDouga: null },
    max_views: { Youtube: null, NicoNicoDouga: null },
    excludedTagIds: null,
    releaseEventId: null,
};

// --- DOM 要素参照 ---
const idlePanel = document.getElementById("idle-panel");
const playerPanel = document.getElementById("player-panel");
const statusBanner = document.getElementById("status-banner");
const statusText = document.getElementById("status-text");
const filterSummaryElement = document.getElementById("filter-summary");

const playButton = document.getElementById("play-button");
const filterButton = document.getElementById("filter-button");
const prevButton = document.getElementById("prev-button");
const playPauseButton = document.getElementById("play-pause-button");
const iconPlay = document.getElementById("icon-play");
const iconPause = document.getElementById("icon-pause");
const nextButton = document.getElementById("next-button");
const seekBar = document.getElementById("seek-bar");
const timeCurrentElement = document.getElementById("time-current");
const timeDurationElement = document.getElementById("time-duration");
const playerShield = document.getElementById("player-interaction-shield");

const songTitleElement = document.getElementById("song-title");
const songArtistElement = document.getElementById("song-artist");
const songTypeBadge = document.getElementById("song-type-badge");
const songServiceBadge = document.getElementById("song-service-badge");
const songViewsContainer = document.getElementById("song-views");
const youtubeViewsItem = document.getElementById("youtube-views-item");
const youtubeViewsCount = document.getElementById("youtube-views-count");
const niconicoViewsItem = document.getElementById("niconico-views-item");
const niconicoViewsCount = document.getElementById("niconico-views-count");
const niconicoViewsNote = document.getElementById("niconico-views-note");
const openYoutubeButton = document.getElementById("open-youtube-button");
const openNicoButton = document.getElementById("open-nico-button");
const openVocadbButton = document.getElementById("open-vocadb-button");
const vocadbReportNote = document.getElementById("vocadb-report-note");

const playlistStatusElement = document.getElementById("playlist-status");
const playlistEmptyElement = document.getElementById("playlist-empty");
const playlistListElement = document.getElementById("playlist-list");
const clearPlaylistButton = document.getElementById("clear-playlist-button");

const confirmModal = document.getElementById("confirm-modal");
const confirmCancelButton = document.getElementById("confirm-cancel-button");
const confirmDeleteButton = document.getElementById("confirm-delete-button");

const filterModal = document.getElementById("filter-modal");
const filterCloseButton = document.getElementById("filter-close-button");

// YouTube IFrame API の読み込み
const ytApiTag = document.createElement("script");
ytApiTag.src = "https://www.youtube.com/iframe_api";
document.head.appendChild(ytApiTag);

// --- ユーティリティ ---
function formatTime(seconds) {
    const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function setStatusMessage(message) {
    if (!statusBanner || !statusText) return;
    if (message) {
        statusText.textContent = message;
        statusBanner.hidden = false;
    } else {
        statusBanner.hidden = true;
    }
}

function updateSeekbarVisual(currentSec, durationSec) {
    const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
    const safeCurrent = Number.isFinite(currentSec) && currentSec > 0
        ? (safeDuration > 0 ? Math.min(currentSec, safeDuration) : currentSec)
        : 0;
    currentDuration = safeDuration;

    if (seekBar) {
        seekBar.max = String(safeDuration);
        if (!isSeeking) {
            seekBar.value = String(safeCurrent);
        }
        const pct = safeDuration > 0 ? (safeCurrent / safeDuration) * 100 : 0;
        if (seekBar.style && seekBar.style.setProperty) {
            seekBar.style.setProperty("--progress", `${Math.min(100, Math.max(0, pct))}%`);
        }
        seekBar.disabled = safeDuration <= 0;
    }
    if (timeCurrentElement) {
        timeCurrentElement.textContent = formatTime(safeCurrent);
    }
    if (timeDurationElement) {
        timeDurationElement.textContent = formatTime(safeDuration);
    }
}

function updatePlayPauseButtonVisual() {
    if (!playPauseButton) return;
    const showPlayIcon = isPaused || !isPlaying;
    if (iconPlay) {
        if (typeof iconPlay.toggleAttribute === "function") {
            iconPlay.toggleAttribute("hidden", !showPlayIcon);
        }
        if (iconPlay.style) {
            iconPlay.style.display = showPlayIcon ? "block" : "none";
        }
    }
    if (iconPause) {
        if (typeof iconPause.toggleAttribute === "function") {
            iconPause.toggleAttribute("hidden", showPlayIcon);
        }
        if (iconPause.style) {
            iconPause.style.display = showPlayIcon ? "none" : "block";
        }
    }
    if (showPlayIcon) {
        playPauseButton.title = "再生";
        playPauseButton.setAttribute("aria-label", "再生");
    } else {
        playPauseButton.title = "一時停止";
        playPauseButton.setAttribute("aria-label", "一時停止");
    }
}

const SONG_TYPE_LABELS = {
    Original: "オリジナル",
    Remix: "リミックス",
    Remaster: "リマスター",
};

function renderSongTypeBadge(songType) {
    if (!songTypeBadge) return;
    if (!songType) {
        songTypeBadge.textContent = "";
        songTypeBadge.className = "service-badge song-type";
        songTypeBadge.hidden = true;
        return;
    }
    const label = SONG_TYPE_LABELS[songType] || String(songType);
    const typeClass = `type-${String(songType).toLowerCase()}`;
    songTypeBadge.textContent = label;
    songTypeBadge.title = String(songType);
    songTypeBadge.className = `service-badge song-type ${typeClass}`;
    songTypeBadge.hidden = false;
}

function formatViewCount(views) {
    const num = Number(views);
    if (!Number.isFinite(num) || num < 0) return "";
    return `${Math.floor(num).toLocaleString("ja-JP")} 回`;
}

function renderSongViews(song) {
    if (!songViewsContainer) return;

    const hasYtViews = Boolean(song && song.youtube_views != null && Number.isFinite(Number(song.youtube_views)));
    const hasNicoViews = Boolean(song && song.niconico_views != null && Number.isFinite(Number(song.niconico_views)));

    if (youtubeViewsItem) youtubeViewsItem.hidden = !hasYtViews;
    if (youtubeViewsCount) {
        youtubeViewsCount.textContent = hasYtViews ? formatViewCount(song.youtube_views) : "";
    }

    if (niconicoViewsItem) niconicoViewsItem.hidden = !hasNicoViews;
    if (niconicoViewsCount) {
        niconicoViewsCount.textContent = hasNicoViews ? formatViewCount(song.niconico_views) : "";
    }

    if (niconicoViewsNote) {
        const isRealtime = Boolean(song && song.niconico_views_is_realtime);
        niconicoViewsNote.hidden = !(hasNicoViews && !isRealtime);
    }

    songViewsContainer.hidden = !(hasYtViews || hasNicoViews);
}

function renderFilterSummary() {
    if (!filterSummaryElement) return;

    const typesText = currentFilterParams.songTypes && currentFilterParams.songTypes.length > 0
        ? currentFilterParams.songTypes.join(" / ")
        : "すべて";

    const dateText = currentFilterParams.afterDate || currentFilterParams.beforeDate
        ? `${currentFilterParams.afterDate || "指定なし"} 〜 ${currentFilterParams.beforeDate || "指定なし"}`
        : "指定なし";

    const fmtRange = (minVal, maxVal) => {
        if (minVal == null && maxVal == null) return "指定なし";
        return `${minVal != null ? minVal.toLocaleString() : "0"} 〜 ${maxVal != null ? maxVal.toLocaleString() : "上限なし"}`;
    };

    const ytViews = fmtRange(currentFilterParams.min_views?.Youtube, currentFilterParams.max_views?.Youtube);
    const nicoViews = fmtRange(currentFilterParams.min_views?.NicoNicoDouga, currentFilterParams.max_views?.NicoNicoDouga);

    const items = [
        { label: "曲タイプ", value: typesText },
        { label: "投稿期間", value: dateText },
        { label: "YouTube 再生数", value: ytViews },
        { label: "ニコニコ 再生数", value: nicoViews },
    ];

    filterSummaryElement.innerHTML = "";
    for (const item of items) {
        const div = document.createElement("div");
        div.className = "filter-summary-item";

        const labelEl = document.createElement("span");
        labelEl.className = "filter-summary-label";
        labelEl.textContent = item.label;

        const valEl = document.createElement("span");
        valEl.className = "filter-summary-value";
        valEl.textContent = item.value;

        div.appendChild(labelEl);
        div.appendChild(valEl);
        filterSummaryElement.appendChild(div);
    }
}

// --- 右側プレイリスト描画（検証済み楽曲 0 .. finalCheckIndex のみ表示） ---
function renderPlaylist() {
    if (!playlistListElement || !playlistEmptyElement || !playlistStatusElement) return;

    const verifiedCount = finalCheckIndex >= 0 && playlist.length > 0
        ? Math.min(finalCheckIndex + 1, playlist.length)
        : 0;

    if (verifiedCount === 0) {
        playlistListElement.innerHTML = "";
        playlistListElement.hidden = true;
        playlistEmptyElement.hidden = false;
        playlistStatusElement.textContent = "未設定";
        if (clearPlaylistButton) clearPlaylistButton.hidden = true;
        return;
    }

    playlistEmptyElement.hidden = true;
    playlistListElement.hidden = false;
    if (clearPlaylistButton) clearPlaylistButton.hidden = false;

    playlistStatusElement.textContent = isAllChecked
        ? `全 ${verifiedCount} 曲（確認完了）`
        : `確認済み ${verifiedCount} 曲（確認中...）`;

    playlistListElement.innerHTML = "";
    for (let i = 0; i < verifiedCount; i++) {
        const track = playlist[i];
        const li = document.createElement("li");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = i === currentIndex ? "playlist-item active" : "playlist-item";
        btn.addEventListener("click", () => playTrackAt(i));

        const idxSpan = document.createElement("span");
        idxSpan.className = "playlist-item-index";
        idxSpan.textContent = String(i + 1);

        const textDiv = document.createElement("div");
        textDiv.className = "playlist-item-text";

        const titleDiv = document.createElement("div");
        titleDiv.className = "playlist-item-title";
        titleDiv.textContent = track.musicName || "（不明のタイトル）";

        const artistDiv = document.createElement("div");
        artistDiv.className = "playlist-item-artist";
        artistDiv.textContent = track.artistName || "（不明のアーティスト）";

        textDiv.appendChild(titleDiv);
        textDiv.appendChild(artistDiv);

        const pill = document.createElement("span");
        const isYt = track.service === "Youtube";
        pill.className = `playlist-item-pill ${isYt ? "youtube" : "niconico"}`;
        pill.textContent = isYt ? "YT" : "ニコ";

        btn.appendChild(idxSpan);
        btn.appendChild(textDiv);
        btn.appendChild(pill);
        li.appendChild(btn);
        playlistListElement.appendChild(li);
    }
}

// --- プレイリスト取得 ---
async function fetchPlaylist(params) {
    try {
        const result = await nativeApi.getNewPlaylist(params);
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
            warnings: result.warnings || [],
        };
    } catch (e) {
        console.error("プレイリスト取得エラー:", e);
        return {
            data: [],
            error: e.message || String(e),
            warnings: [],
        };
    }
}

function clearNicoClickTimer() {
    if (nicoClickTimerId !== null) {
        clearTimeout(nicoClickTimerId);
        nicoClickTimerId = null;
    }
}

function stopSeekbarPolling() {
    if (seekbarTimerId !== null) {
        clearInterval(seekbarTimerId);
        seekbarTimerId = null;
    }
    isPollingNicoState = false;
}

function startSeekbarPolling(playToken) {
    stopSeekbarPolling();
    seekbarTimerId = setInterval(async () => {
        if (playToken !== currentPlayToken || !playlist[currentIndex]) {
            stopSeekbarPolling();
            return;
        }
        const song = playlist[currentIndex];
        if (song.service === "Youtube") {
            if (ytPlayer && isYtReady && typeof ytPlayer.getCurrentTime === "function") {
                const cur = ytPlayer.getCurrentTime() || 0;
                const dur = ytPlayer.getDuration() || 0;
                if (typeof ytPlayer.getPlayerState === "function" && typeof YT !== "undefined") {
                    const state = ytPlayer.getPlayerState();
                    isPaused = state === YT.PlayerState.PAUSED;
                    updatePlayPauseButtonVisual();
                }
                if (!isSeeking) {
                    updateSeekbarVisual(cur, dur);
                }
            }
        } else if (song.service === "NicoNicoDouga") {
            if (isPollingNicoState) return;
            isPollingNicoState = true;
            try {
                const state = await nativeApi.getNicoPlaybackState();
                if (playToken !== currentPlayToken) return;
                if (state) {
                    if (state.status === "playing") {
                        isPaused = false;
                    } else if (state.status === "paused") {
                        isPaused = true;
                    }
                    updatePlayPauseButtonVisual();
                    if (!isSeeking) {
                        updateSeekbarVisual(state.currentTime || 0, state.duration || 0);
                    }
                }
            } finally {
                isPollingNicoState = false;
            }
        }
    }, 250);
}

// --- 再生開始 ---
async function startPlaylist(params = currentFilterParams) {
    if (!navigator.onLine) {
        alert("インターネットに接続されていません。接続を確認してください。");
        return;
    }

    const gen = ++playlistGeneration;
    clearNicoClickTimer();
    stopSeekbarPolling();
    currentPlayToken++;
    pendingYouTubeId = null;
    finalCheckIndex = -1;
    isAllChecked = false;
    isAdvancing = false;
    isPlaying = false;
    isPaused = false;
    if (nextButton) nextButton.disabled = false;
    if (playButton) playButton.disabled = true;
    setStatusMessage("VocaDB からプレイリストを取得しています...");
    renderPlaylist();

    try {
        await nativeApi.waitUntilReady();
        if (gen !== playlistGeneration) return;

        const fetched = await fetchPlaylist(params);
        if (gen !== playlistGeneration) return;

        if (fetched.error != null) {
            setStatusMessage(null);
            alert(`プレイリストの取得に失敗しました: ${fetched.error}`);
            return;
        }

        playlist = fetched.data;
        setStatusMessage("最初の楽曲の再生可否を確認しています...");

        await ensureTrackChecked(0, gen);
        if (gen !== playlistGeneration) return;

        if (!playlist || playlist.length === 0 || finalCheckIndex < 0) {
            console.error("プレイリストが空です。");
            setStatusMessage(null);
            alert("再生可能な楽曲が見つかりませんでした。");
            return;
        }

        setStatusMessage(null);
        currentIndex = 0;
        if (idlePanel) idlePanel.hidden = true;
        if (playerPanel) playerPanel.hidden = false;
        renderPlaylist();
        playCurrentSong();
        checkAllTracks(gen);
    } finally {
        if (gen === playlistGeneration) {
            setStatusMessage(null);
            if (playButton) playButton.disabled = false;
        }
    }
}

// --- プレイリスト全削除＆完全停止 ---
function clearPlaylist() {
    playlistGeneration++;
    currentPlayToken++;
    clearNicoClickTimer();
    stopSeekbarPolling();
    pendingYouTubeId = null;
    isSeeking = false;
    isAdvancing = false;
    isPlaying = false;
    isPaused = false;

    nativeApi.onPlayCurrentSong();

    if (ytPlayer && isYtReady && typeof ytPlayer.stopVideo === "function") {
        ytPlayer.stopVideo();
    }

    const youtubeContainer = document.getElementById("youtube-container");
    const nicoContainer = document.getElementById("nico-container");
    if (nicoContainer) {
        nicoContainer.innerHTML = "";
        nicoContainer.hidden = true;
    }
    if (youtubeContainer) {
        youtubeContainer.hidden = true;
    }

    playlist = [];
    currentIndex = 0;
    finalCheckIndex = -1;
    isAllChecked = false;

    updateSeekbarVisual(0, 0);
    updatePlayPauseButtonVisual();
    renderSongTypeBadge(null);
    renderSongViews(null);
    if (vocadbReportNote) vocadbReportNote.hidden = true;
    setStatusMessage(null);

    if (playerPanel) playerPanel.hidden = true;
    if (idlePanel) idlePanel.hidden = false;
    if (playButton) playButton.disabled = false;
    if (nextButton) nextButton.disabled = false;
    if (prevButton) prevButton.disabled = true;

    renderPlaylist();
}

// --- 楽曲検証（直列実行＋世代管理） ---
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
        renderPlaylist();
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
            const res = await nativeApi.checkNiconicoPlayable(track.niconico_videoId);
            lastNicoCheckTime = Date.now();
            if (gen !== playlistGeneration) return false;

            let isPlayable = Boolean(res && res.isPlayable);
            if (res && res.views != null && Number.isFinite(Number(res.views))) {
                track.niconico_views = Number(res.views);
                track.niconico_views_is_realtime = true;
            }
            if (isPlayable && track.niconico_needs_view_filter) {
                const minNico = currentFilterParams.min_views?.NicoNicoDouga;
                const maxNico = currentFilterParams.max_views?.NicoNicoDouga;
                if (track.niconico_views == null) {
                    isPlayable = false;
                } else {
                    if (minNico != null && track.niconico_views < minNico) isPlayable = false;
                    if (maxNico != null && track.niconico_views > maxNico) isPlayable = false;
                }
            }
            printDebug(`${index}番目の楽曲の確認結果: ${isPlayable ? "再生可能" : "再生不可"} / videoId: ${track.niconico_videoId}`);

            if (!isPlayable) {
                playlist.splice(index, 1);
                counter++;
                continue;
            }

            finalCheckIndex = index;
            renderPlaylist();
            return true;
        } else {
            printDebug(`${index}番目の楽曲はYouTubeなので確認不要 / videoId: ${track.youtube_videoId}`);
            if (track.niconico_videoId != null) {
                const ok = await waitForNicoRateLimit(gen);
                if (!ok) return false;

                printDebug(`ニコニコ動画のリンクを確認します / videoId: ${track.niconico_videoId}`);
                const res = await nativeApi.checkNiconicoPlayable(track.niconico_videoId, true);
                lastNicoCheckTime = Date.now();
                if (gen !== playlistGeneration) return false;

                const isLinkPlayable = Boolean(res && res.isPlayable);
                printDebug(`ニコニコ動画のリンク確認結果: ${isLinkPlayable ? "再生可能" : "再生不可"} / videoId: ${track.niconico_videoId}`);
                if (!isLinkPlayable) {
                    track.niconico_videoId = null;
                    track.niconico_views = null;
                    track.niconico_views_is_realtime = false;
                } else if (res && res.views != null && Number.isFinite(Number(res.views))) {
                    track.niconico_views = Number(res.views);
                    track.niconico_views_is_realtime = true;
                }
            }
            finalCheckIndex = index;
            renderPlaylist();
            return true;
        }
    }

    if (gen === playlistGeneration) {
        isAllChecked = true;
        renderPlaylist();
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
        renderPlaylist();
        printDebug("全楽曲の再生確認完了\n\n最終プレイリスト\n" + JSON.stringify(playlist));
    }
}

// --- 外部サイトリンク ---
function openYouTube() {
    const song = playlist[currentIndex];
    if (song && song.youtube_videoId) {
        nativeApi.openUrl(`https://youtu.be/${song.youtube_videoId}`);
    }
}

function openNicoNico() {
    const song = playlist[currentIndex];
    if (song && song.niconico_videoId) {
        nativeApi.openUrl(`https://nico.ms/${song.niconico_videoId}`);
    }
}

function openVocaDB() {
    const song = playlist[currentIndex];
    if (song && song.songId != null) {
        nativeApi.openUrl(`https://vocadb.net/S/${song.songId}`);
    }
}

// --- 現在の曲を再生 ---
function playCurrentSong() {
    clearNicoClickTimer();
    stopSeekbarPolling();
    const playToken = ++currentPlayToken;
    pendingYouTubeId = null;
    isSeeking = false;

    nativeApi.onPlayCurrentSong();

    if (currentIndex >= playlist.length) {
        printDebug("プレイリスト終了！");
        isPlaying = false;
        isPaused = false;
        updatePlayPauseButtonVisual();
        updateSeekbarVisual(0, 0);
        renderSongTypeBadge(null);
        renderSongViews(null);
        if (vocadbReportNote) vocadbReportNote.hidden = true;
        if (nextButton) nextButton.disabled = true;
        return;
    }

    const song = playlist[currentIndex];
    printDebug(`再生開始: ${song.musicName} / ${song.artistName}`);

    const youtubeContainer = document.getElementById("youtube-container");
    const nicoContainer = document.getElementById("nico-container");

    if (ytPlayer && isYtReady && typeof ytPlayer.stopVideo === "function") {
        ytPlayer.stopVideo();
    }
    if (nicoContainer) nicoContainer.innerHTML = "";

    if (youtubeContainer) youtubeContainer.hidden = true;
    if (nicoContainer) nicoContainer.hidden = true;

    updateSeekbarVisual(0, 0);

    if (song.service === "Youtube") {
        if (youtubeContainer) youtubeContainer.hidden = false;
        playYouTube(song.youtube_videoId);
    } else if (song.service === "NicoNicoDouga") {
        if (nicoContainer) nicoContainer.hidden = false;
        playNicoNico(song.niconico_videoId, playToken);
    } else {
        console.error("未対応のサービス:", song.service);
        nextSong();
        return;
    }

    if (songTitleElement) songTitleElement.textContent = song.musicName;
    if (songArtistElement) songArtistElement.textContent = song.artistName;
    renderSongTypeBadge(song.songType);

    if (songServiceBadge) {
        const isYt = song.service === "Youtube";
        songServiceBadge.textContent = isYt ? "YouTube" : "ニコニコ動画";
        songServiceBadge.className = `service-badge ${isYt ? "youtube" : "niconico"}`;
        songServiceBadge.hidden = false;
    }

    if (openYoutubeButton) openYoutubeButton.hidden = !song.youtube_videoId;
    if (openNicoButton) openNicoButton.hidden = !song.niconico_videoId;
    if (openVocadbButton) openVocadbButton.hidden = song.songId == null;
    if (vocadbReportNote) vocadbReportNote.hidden = song.songId == null;
    renderSongViews(song);

    isPlaying = true;
    isPaused = false;
    updatePlayPauseButtonVisual();

    if (prevButton) prevButton.disabled = currentIndex <= 0;
    if (nextButton) nextButton.disabled = false;

    renderPlaylist();
    startSeekbarPolling(playToken);
}

function playTrackAt(index) {
    if (index < 0 || index > finalCheckIndex || index >= playlist.length) return;
    currentIndex = index;
    playCurrentSong();
}

// --- 共通コントロールバー操作 ---
async function togglePlayPause() {
    const song = playlist[currentIndex];
    if (!song) return;

    if (song.service === "Youtube") {
        if (!ytPlayer || !isYtReady) return;
        const playingState = typeof YT !== "undefined" ? YT.PlayerState.PLAYING : 1;
        const curState = typeof ytPlayer.getPlayerState === "function" ? ytPlayer.getPlayerState() : (isPaused ? 2 : 1);
        if (curState === playingState) {
            ytPlayer.pauseVideo();
            isPaused = true;
        } else {
            ytPlayer.playVideo();
            isPaused = false;
        }
        updatePlayPauseButtonVisual();
    } else if (song.service === "NicoNicoDouga") {
        if (isPaused) {
            const ok = await nativeApi.nicoPlay();
            if (ok) isPaused = false;
        } else {
            const ok = await nativeApi.nicoPause();
            if (ok) isPaused = true;
        }
        updatePlayPauseButtonVisual();
    }
}

async function seekTo(seconds) {
    const song = playlist[currentIndex];
    if (!song) return;
    const target = Math.max(0, Number(seconds) || 0);

    if (song.service === "Youtube") {
        if (ytPlayer && isYtReady && typeof ytPlayer.seekTo === "function") {
            ytPlayer.seekTo(target, true);
            updateSeekbarVisual(target, currentDuration);
        }
    } else if (song.service === "NicoNicoDouga") {
        const ok = await nativeApi.nicoSeek(target);
        if (ok) {
            updateSeekbarVisual(target, currentDuration);
        }
    }
}

// --- YouTube IFrame API ---
function onYouTubeIframeAPIReady() {
    isYtAPIReady = true;
    if (pendingYouTubeId) {
        createYouTubePlayer();
    }
}

function createYouTubePlayer() {
    if (!isYtAPIReady || ytPlayer) return;

    ytPlayer = new YT.Player("youtube-player", {
        height: "100%",
        width: "100%",
        videoId: "",
        playerVars: {
            autoplay: 1,
            playsinline: 1,
            controls: 0,
            disablekb: 1,
            rel: 0,
            modestbranding: 1,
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
                if (event.data === YT.PlayerState.PLAYING) {
                    isPaused = false;
                    updatePlayPauseButtonVisual();
                } else if (event.data === YT.PlayerState.PAUSED) {
                    isPaused = true;
                    updatePlayPauseButtonVisual();
                } else if (event.data === YT.PlayerState.ENDED) {
                    nextSong();
                }
            },
            onError: (event) => {
                console.error("YouTube再生エラー:", event.data);
                nextSong();
            },
        },
    });
}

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

// --- ニコニコ動画再生（隔離 iframe + CDP クリック + リトライ） ---
const NICO_INITIAL_CLICK_DELAY_MS = 1000;
const NICO_RETRY_INTERVAL_MS = 2000;
const NICO_MAX_CLICK_ATTEMPTS = 3;
const NICO_FINAL_WAIT_MS = 2500;

function playNicoNico(videoId, playToken) {
    clearNicoClickTimer();
    const container = document.getElementById("nico-container");
    if (!container) return;

    container.innerHTML = "";

    const containerRect = container.getBoundingClientRect();
    const embedW = Math.max(320, Math.round(containerRect.width || 640));
    const embedH = Math.max(180, Math.round(containerRect.height || 360));

    const sandboxFrame = document.createElement("iframe");
    sandboxFrame.style.width = "100%";
    sandboxFrame.style.height = "100%";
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
                iframe {
                    width: 100% !important;
                    height: 100% !important;
                }
            </style>
        </head>
        <body>
            <script
                src="https://embed.nicovideo.jp/watch/${videoId}/script?w=${embedW}&h=${embedH}"
                referrerpolicy="no-referrer">
            <\/script>
        </body>
        </html>
    `;

    const attemptNicoClick = async (attempt) => {
        nicoClickTimerId = null;
        if (playToken !== currentPlayToken) return;

        if (!nativeApi.isAvailable()) {
            console.error("pywebview APIが利用できません");
            return;
        }

        const isRetry = attempt > 1;
        if (isRetry) {
            const started = await nativeApi.isNicoPlaying();
            if (playToken !== currentPlayToken || started) return;
        }

        const rect = sandboxFrame.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
            const cssX = rect.left + rect.width / 2;
            const cssY = rect.top + rect.height / 2;
            let res = null;
            // CDP クリックの瞬間だけシールドを透過させ、直後に必ず戻す
            if (playerShield) playerShield.style.pointerEvents = "none";
            try {
                res = await nativeApi.triggerNicoClick(cssX, cssY, isRetry);
            } finally {
                if (playerShield) playerShield.style.pointerEvents = "auto";
            }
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
                const started = await nativeApi.isNicoPlaying();
                if (playToken !== currentPlayToken || started) return;
                console.warn("ニコニコ動画の再生開始を確認できなかったためスキップします");
                nextSong();
            }, NICO_FINAL_WAIT_MS);
        }
    };

    sandboxFrame.addEventListener("load", () => {
        if (playToken !== currentPlayToken) return;
        clearNicoClickTimer();
        nicoClickTimerId = setTimeout(() => {
            attemptNicoClick(1);
        }, NICO_INITIAL_CLICK_DELAY_MS);
    });

    container.appendChild(sandboxFrame);
}

// --- 曲送り・曲戻し ---
async function nextSong() {
    if (isAdvancing) return;

    const gen = playlistGeneration;
    const targetIndex = currentIndex + 1;

    if (targetIndex > finalCheckIndex && !isAllChecked) {
        isAdvancing = true;
        if (nextButton) nextButton.disabled = true;
        try {
            await ensureTrackChecked(targetIndex, gen);
        } finally {
            isAdvancing = false;
            if (nextButton) nextButton.disabled = false;
        }
        if (gen !== playlistGeneration) return;
    }

    currentIndex = targetIndex;
    playCurrentSong();
}

function previousSong() {
    if (currentIndex > 0) {
        currentIndex--;
        playCurrentSong();
    }
}

// --- イベントリスナー登録 ---
if (playButton) {
    playButton.addEventListener("click", async () => {
        await startPlaylist(currentFilterParams);
    });
}
if (prevButton) {
    prevButton.addEventListener("click", () => previousSong());
}
if (playPauseButton) {
    playPauseButton.addEventListener("click", () => togglePlayPause());
}
if (nextButton) {
    nextButton.addEventListener("click", () => nextSong());
}
if (openYoutubeButton) {
    openYoutubeButton.addEventListener("click", () => openYouTube());
}
if (openNicoButton) {
    openNicoButton.addEventListener("click", () => openNicoNico());
}
if (openVocadbButton) {
    openVocadbButton.addEventListener("click", () => openVocaDB());
}
if (seekBar) {
    seekBar.addEventListener("input", (event) => {
        isSeeking = true;
        const val = Number(event.target.value) || 0;
        if (timeCurrentElement) timeCurrentElement.textContent = formatTime(val);
        const pct = currentDuration > 0 ? (val / currentDuration) * 100 : 0;
        if (seekBar.style && seekBar.style.setProperty) {
            seekBar.style.setProperty("--progress", `${Math.min(100, Math.max(0, pct))}%`);
        }
    });
    seekBar.addEventListener("change", async (event) => {
        const val = Number(event.target.value) || 0;
        await seekTo(val);
        isSeeking = false;
    });
}

// プレイリスト削除確認モーダル
if (clearPlaylistButton && confirmModal) {
    clearPlaylistButton.addEventListener("click", () => {
        confirmModal.hidden = false;
    });
}
if (confirmCancelButton && confirmModal) {
    confirmCancelButton.addEventListener("click", () => {
        confirmModal.hidden = true;
    });
}
if (confirmDeleteButton && confirmModal) {
    confirmDeleteButton.addEventListener("click", () => {
        confirmModal.hidden = true;
        clearPlaylist();
    });
}

// 絞り込み設定モーダル
if (filterButton && filterModal) {
    filterButton.addEventListener("click", () => {
        filterModal.hidden = false;
    });
}
if (filterCloseButton && filterModal) {
    filterCloseButton.addEventListener("click", () => {
        filterModal.hidden = true;
    });
}

// 初期描画
renderFilterSummary();
renderPlaylist();
updateSeekbarVisual(0, 0);
updatePlayPauseButtonVisual();
