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
    getVoicebanks() {
        if (this.isAvailable() && window.pywebview.api.get_voicebanks) {
            return window.pywebview.api.get_voicebanks();
        }
        return Promise.resolve([]);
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
    getNicoStartupState() {
        if (this.isAvailable() && window.pywebview.api.get_nico_startup_state) {
            return window.pywebview.api.get_nico_startup_state();
        }
        return Promise.resolve("idle");
    },
    armNicoManualStart() {
        if (this.isAvailable() && window.pywebview.api.arm_nico_manual_start) {
            return window.pywebview.api.arm_nico_manual_start();
        }
        return Promise.resolve(false);
    },
    prepareNicoPlayback() {
        if (this.isAvailable() && window.pywebview.api.prepare_nico_playback) {
            return window.pywebview.api.prepare_nico_playback();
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
let nicoManualFallbackTimerId = null; // ニコニコ手動再生移行用 setTimeout ハンドル
let isNicoAwaitingManualStart = false; // タイムアウト後の手動再生開始待機中フラグ
let currentNicoFrame = null; // 現在表示中のニコニコ隔離 iframe
let currentPlayToken = 0; // 曲切替トークン（古い iframe load / setTimeout / ポーリングの抑止用）

let seekbarTimerId = null;
let isSeeking = false;
let isPollingNicoState = false;
let currentDuration = 0;

// VocaDBSearchParams 準拠の絞り込み条件（セッション中保持）
const KOTONOHA_AKANE_ID = 40988;
const KOTONOHA_AOI_ID = 40989;

const DEFAULT_FILTER_PARAMS = {
    songTypes: ["Original", "Remaster", "Remix"],
    artistId: null,
    artistFilterMode: "OR",
    artistMatchMode: "partial",
    afterDate: null,
    beforeDate: null,
    min_views: { Youtube: null, NicoNicoDouga: null },
    max_views: { Youtube: null, NicoNicoDouga: null },
    viewsFilterMode: "OR",
    excludedTagIds: null,
    releaseEventId: null,
};

function cloneFilterParams(src = DEFAULT_FILTER_PARAMS) {
    return {
        songTypes: Array.isArray(src.songTypes) ? [...src.songTypes] : [...DEFAULT_FILTER_PARAMS.songTypes],
        artistId: Array.isArray(src.artistId) && src.artistId.length > 0 ? [...src.artistId] : null,
        artistFilterMode: src.artistFilterMode === "AND" ? "AND" : "OR",
        artistMatchMode: src.artistMatchMode === "exact" ? "exact" : "partial",
        afterDate: src.afterDate || null,
        beforeDate: src.beforeDate || null,
        min_views: {
            Youtube: src.min_views?.Youtube ?? null,
            NicoNicoDouga: src.min_views?.NicoNicoDouga ?? null,
        },
        max_views: {
            Youtube: src.max_views?.Youtube ?? null,
            NicoNicoDouga: src.max_views?.NicoNicoDouga ?? null,
        },
        viewsFilterMode: src.viewsFilterMode === "AND" ? "AND" : "OR",
        excludedTagIds: Array.isArray(src.excludedTagIds) ? [...src.excludedTagIds] : null,
        releaseEventId: src.releaseEventId ?? null,
    };
}

let currentFilterParams = cloneFilterParams(DEFAULT_FILTER_PARAMS);
let activeFilterParams = cloneFilterParams(DEFAULT_FILTER_PARAMS);

// ボイスバンク一覧・モーダル編集中の下書き状態
let voicebankList = [];
const voicebankNameById = new Map();
let voicebanksLoadPromise = null;
let draftSelectedArtistIds = new Set();
let draftArtistFilterMode = "OR";
let draftArtistMatchMode = "partial";
let draftViewsFilterMode = "OR";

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
const nicoLoadBanner = document.getElementById("nico-load-banner");
const nicoLoadText = document.getElementById("nico-load-text");
const nicoRetryButton = document.getElementById("nico-retry-button");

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
const filterCloseXButton = document.getElementById("filter-close-x");
const filterErrorElement = document.getElementById("filter-error");
const songTypeCheckboxes = Array.from(document.querySelectorAll('input[name="songType"]'));
const characterSelectedCountElement = document.getElementById("character-selected-count");
const characterClearButton = document.getElementById("character-clear-button");
const artistFilterModeButtons = Array.from(document.querySelectorAll("[data-artist-filter-mode]"));
const artistMatchModeButtons = Array.from(document.querySelectorAll("[data-artist-match-mode]"));
const characterModeHintElement = document.getElementById("character-mode-hint");
const kotonohaPairNoteElement = document.getElementById("kotonoha-pair-note");
const characterSearchInput = document.getElementById("character-search-input");
const characterGridElement = document.getElementById("character-grid");
const filterAfterDateInput = document.getElementById("filter-after-date");
const filterBeforeDateInput = document.getElementById("filter-before-date");
const dateClearButton = document.getElementById("date-clear-button");
const filterYtMinInput = document.getElementById("filter-yt-min");
const filterYtMaxInput = document.getElementById("filter-yt-max");
const filterNicoMinInput = document.getElementById("filter-nico-min");
const filterNicoMaxInput = document.getElementById("filter-nico-max");
const viewsFilterModeButtons = Array.from(document.querySelectorAll("[data-views-filter-mode]"));
const viewsModeHintElement = document.getElementById("views-mode-hint");
const filterResetButton = document.getElementById("filter-reset-button");
const filterCancelButton = document.getElementById("filter-cancel-button");
const filterApplyButton = document.getElementById("filter-apply-button");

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

function formatCharacterSummary() {
    const ids = currentFilterParams.artistId;
    if (!Array.isArray(ids) || ids.length === 0) {
        return "指定なし";
    }
    const names = ids.map((id) => voicebankNameById.get(id) || `ID:${id}`);
    const namesText = names.length <= 3
        ? names.join("・")
        : `${names.slice(0, 3).join("・")} ほか ${names.length - 3} 人`;
    const matchLabel = currentFilterParams.artistMatchMode === "exact" ? "完全一致" : "部分一致";
    if (ids.length === 1) {
        return `${namesText}（${matchLabel}）`;
    }
    const logicLabel = currentFilterParams.artistFilterMode === "AND" ? "AND" : "OR";
    return `${namesText}（${logicLabel} / ${matchLabel}）`;
}

function renderFilterSummary() {
    if (!filterSummaryElement) return;

    const typesText = currentFilterParams.songTypes && currentFilterParams.songTypes.length > 0
        ? currentFilterParams.songTypes.map((t) => SONG_TYPE_LABELS[t] || t).join(" / ")
        : "すべて";

    const characterText = formatCharacterSummary();

    const dateText = currentFilterParams.afterDate || currentFilterParams.beforeDate
        ? `${currentFilterParams.afterDate || "指定なし"} 〜 ${currentFilterParams.beforeDate || "指定なし"}`
        : "指定なし";

    const fmtRange = (minVal, maxVal) => {
        if (minVal == null && maxVal == null) return "指定なし";
        return `${minVal != null ? minVal.toLocaleString("ja-JP") : "0"} 〜 ${maxVal != null ? maxVal.toLocaleString("ja-JP") : "上限なし"}`;
    };

    const hasYtViews = currentFilterParams.min_views?.Youtube != null || currentFilterParams.max_views?.Youtube != null;
    const hasNicoViews = currentFilterParams.min_views?.NicoNicoDouga != null || currentFilterParams.max_views?.NicoNicoDouga != null;
    const ytViews = fmtRange(currentFilterParams.min_views?.Youtube, currentFilterParams.max_views?.Youtube);
    const nicoViews = fmtRange(currentFilterParams.min_views?.NicoNicoDouga, currentFilterParams.max_views?.NicoNicoDouga);

    const items = [
        { label: "曲タイプ", value: typesText },
        { label: "キャラクター", value: characterText },
        { label: "投稿期間", value: dateText },
        { label: "YouTube 再生数", value: ytViews },
        { label: "ニコニコ 再生数", value: nicoViews },
    ];
    if (hasYtViews && hasNicoViews) {
        items.push({
            label: "再生数条件",
            value: currentFilterParams.viewsFilterMode === "AND" ? "AND（両方）" : "OR（いずれか）",
        });
    }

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
    if (nicoManualFallbackTimerId !== null) {
        clearTimeout(nicoManualFallbackTimerId);
        nicoManualFallbackTimerId = null;
    }
}

function showNicoLoadingBanner() {
    if (nicoLoadBanner) {
        nicoLoadBanner.classList.remove("manual");
        nicoLoadBanner.hidden = false;
    }
    if (nicoLoadText) {
        nicoLoadText.textContent = "ニコニコ動画を読み込んでいます...";
    }
    if (nicoRetryButton) {
        nicoRetryButton.hidden = true;
    }
}

function exitNicoStartupUI() {
    isNicoAwaitingManualStart = false;
    if (playerShield && playerShield.style) {
        playerShield.style.pointerEvents = "auto";
    }
    if (nicoLoadBanner) {
        nicoLoadBanner.classList.remove("manual");
        nicoLoadBanner.hidden = true;
    }
    if (nicoRetryButton) {
        nicoRetryButton.hidden = true;
    }
}

async function enterNicoManualStartMode(playToken) {
    nicoManualFallbackTimerId = null;
    if (playToken !== currentPlayToken) return;

    clearNicoClickTimer();

    const started = await nativeApi.isNicoPlaying();
    if (playToken !== currentPlayToken) return;
    if (started) {
        exitNicoStartupUI();
        return;
    }

    await nativeApi.armNicoManualStart();
    if (playToken !== currentPlayToken) return;

    isNicoAwaitingManualStart = true;
    if (playerShield && playerShield.style) {
        playerShield.style.pointerEvents = "none";
    }
    if (nicoLoadBanner) {
        nicoLoadBanner.classList.add("manual");
        nicoLoadBanner.hidden = false;
    }
    if (nicoLoadText) {
        nicoLoadText.textContent = "読み込みに時間がかかっています。動画内の再生ボタンをクリックするか、下の再生ボタンから手動で再生してください。";
    }
    if (nicoRetryButton) {
        nicoRetryButton.hidden = false;
    }
    isPaused = true;
    updatePlayPauseButtonVisual();
}

async function sendNicoCenterClick(isRetry = false) {
    if (!nativeApi.isAvailable()) {
        console.error("pywebview APIが利用できません");
        return null;
    }
    const frame = currentNicoFrame || document.getElementById("nico-container")?.querySelector?.("iframe");
    if (!frame || typeof frame.getBoundingClientRect !== "function") {
        return null;
    }
    const rect = frame.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) {
        return null;
    }
    const cssX = rect.left + rect.width / 2;
    const cssY = rect.top + rect.height / 2;
    let res = null;
    if (playerShield && playerShield.style) playerShield.style.pointerEvents = "none";
    try {
        res = await nativeApi.triggerNicoClick(cssX, cssY, isRetry);
    } finally {
        if (playerShield && playerShield.style) {
            playerShield.style.pointerEvents = isNicoAwaitingManualStart ? "none" : "auto";
        }
    }
    if (res && !res.ok && !res.already_playing) {
        console.error("ニコニコ動画クリック失敗:", res.reason);
    }
    return res;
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
                        clearNicoClickTimer();
                        exitNicoStartupUI();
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

    const searchParams = cloneFilterParams(params || currentFilterParams);
    activeFilterParams = searchParams;

    try {
        await nativeApi.waitUntilReady();
        if (gen !== playlistGeneration) return;

        const fetched = await fetchPlaylist(searchParams);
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
    currentNicoFrame = null;
    exitNicoStartupUI();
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
                const minNico = activeFilterParams.min_views?.NicoNicoDouga;
                const maxNico = activeFilterParams.max_views?.NicoNicoDouga;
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
            if (track.niconico_needs_view_filter && track.niconico_videoId == null) {
                playlist.splice(index, 1);
                counter++;
                continue;
            }
            if (track.niconico_videoId != null) {
                const ok = await waitForNicoRateLimit(gen);
                if (!ok) return false;

                printDebug(`ニコニコ動画のリンクを確認します / videoId: ${track.niconico_videoId}`);
                const res = await nativeApi.checkNiconicoPlayable(track.niconico_videoId, true);
                lastNicoCheckTime = Date.now();
                if (gen !== playlistGeneration) return false;

                const isLinkPlayable = Boolean(res && res.isPlayable);
                const parsedViews = (res && res.views != null && Number.isFinite(Number(res.views)))
                    ? Number(res.views)
                    : null;
                printDebug(`ニコニコ動画のリンク確認結果: ${isLinkPlayable ? "再生可能" : "再生不可"} / videoId: ${track.niconico_videoId}`);

                if (track.niconico_needs_view_filter) {
                    const minNico = activeFilterParams.min_views?.NicoNicoDouga;
                    const maxNico = activeFilterParams.max_views?.NicoNicoDouga;
                    let meetsNicoFilter = isLinkPlayable && parsedViews != null;
                    if (meetsNicoFilter) {
                        if (minNico != null && parsedViews < minNico) meetsNicoFilter = false;
                        if (maxNico != null && parsedViews > maxNico) meetsNicoFilter = false;
                    }
                    if (!meetsNicoFilter) {
                        printDebug(`${index}番目の楽曲はニコニコ再生数条件を満たさないため除外 / videoId: ${track.niconico_videoId}`);
                        playlist.splice(index, 1);
                        counter++;
                        continue;
                    }
                    track.niconico_views = parsedViews;
                    track.niconico_views_is_realtime = true;
                } else if (!isLinkPlayable) {
                    track.niconico_videoId = null;
                    track.niconico_views = null;
                    track.niconico_views_is_realtime = false;
                } else if (parsedViews != null) {
                    track.niconico_views = parsedViews;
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
    currentNicoFrame = null;
    exitNicoStartupUI();
    pendingYouTubeId = null;
    isSeeking = false;

    if (currentIndex >= playlist.length) {
        nativeApi.onPlayCurrentSong();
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
        nativeApi.onPlayCurrentSong();
        if (youtubeContainer) youtubeContainer.hidden = false;
        playYouTube(song.youtube_videoId);
    } else if (song.service === "NicoNicoDouga") {
        if (nicoContainer) nicoContainer.hidden = false;
        playNicoNico(song.niconico_videoId, playToken);
    } else {
        nativeApi.onPlayCurrentSong();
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
        const started = await nativeApi.isNicoPlaying();
        if (!started) {
            await nativeApi.armNicoManualStart();
            await sendNicoCenterClick(true);
            return;
        }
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

// --- ニコニコ動画再生（隔離 iframe + CDP クリック + リトライ + 手動開始移行） ---
const NICO_INITIAL_CLICK_DELAY_MS = 1500;
const NICO_RETRY_DELAYS_MS = [4000, 6000, 8000];
const NICO_LOADING_RECHECK_MS = 3000;
const NICO_MANUAL_FALLBACK_TIMEOUT_MS = 30000;

async function playNicoNico(videoId, playToken) {
    clearNicoClickTimer();
    exitNicoStartupUI();
    const container = document.getElementById("nico-container");
    if (!container) return;

    container.innerHTML = "";
    showNicoLoadingBanner();

    // iframe 挿入前に監視を準備し、初回クリック前の自動再生開始も取りこぼさないようにする
    await nativeApi.prepareNicoPlayback();
    if (playToken !== currentPlayToken) return;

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

    currentNicoFrame = sandboxFrame;

    const scheduleManualFallback = () => {
        if (nicoManualFallbackTimerId !== null) {
            clearTimeout(nicoManualFallbackTimerId);
        }
        nicoManualFallbackTimerId = setTimeout(() => {
            enterNicoManualStartMode(playToken);
        }, NICO_MANUAL_FALLBACK_TIMEOUT_MS);
    };

    // iframe の load 自体が極端に遅い場合も手動再生開始へフォールバックできるようにする
    scheduleManualFallback();

    const attemptNicoClick = async (attempt) => {
        nicoClickTimerId = null;
        if (playToken !== currentPlayToken || isNicoAwaitingManualStart) return;

        if (!nativeApi.isAvailable()) {
            console.error("pywebview APIが利用できません");
            return;
        }

        const isRetry = attempt > 1;
        const startupState = await nativeApi.getNicoStartupState();
        if (playToken !== currentPlayToken || isNicoAwaitingManualStart) return;
        if (startupState === "playing") {
            clearNicoClickTimer();
            exitNicoStartupUI();
            return;
        }
        if (startupState === "loading") {
            // MediaSession が読み込み中なら盲目的なクリックを行わず待機する
            nicoClickTimerId = setTimeout(() => {
                attemptNicoClick(attempt);
            }, NICO_LOADING_RECHECK_MS);
            return;
        }
        if (startupState === "paused") {
            await nativeApi.nicoPlay();
            if (playToken !== currentPlayToken || isNicoAwaitingManualStart) return;
            nicoClickTimerId = setTimeout(() => {
                attemptNicoClick(attempt);
            }, NICO_LOADING_RECHECK_MS);
            return;
        }

        const res = await sendNicoCenterClick(isRetry);
        if (playToken !== currentPlayToken || isNicoAwaitingManualStart) return;
        if (res && res.already_playing) {
            clearNicoClickTimer();
            exitNicoStartupUI();
            return;
        }

        const retryDelay = NICO_RETRY_DELAYS_MS[attempt - 1];
        if (retryDelay != null) {
            nicoClickTimerId = setTimeout(() => {
                attemptNicoClick(attempt + 1);
            }, retryDelay);
        }
    };

    sandboxFrame.addEventListener("load", () => {
        if (playToken !== currentPlayToken) return;
        if (nicoClickTimerId !== null) {
            clearTimeout(nicoClickTimerId);
            nicoClickTimerId = null;
        }
        scheduleManualFallback();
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
if (nicoRetryButton) {
    nicoRetryButton.addEventListener("click", async () => {
        await nativeApi.armNicoManualStart();
        await sendNicoCenterClick(true);
    });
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

// --- 絞り込み設定モーダル ---
function setFilterError(message) {
    if (!filterErrorElement) return;
    if (message) {
        filterErrorElement.textContent = message;
        filterErrorElement.hidden = false;
    } else {
        filterErrorElement.textContent = "";
        filterErrorElement.hidden = true;
    }
}

function updateFilterModeButtons() {
    for (const btn of artistFilterModeButtons) {
        const isActive = btn.dataset.artistFilterMode === draftArtistFilterMode;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-pressed", String(isActive));
    }
    for (const btn of artistMatchModeButtons) {
        const isActive = btn.dataset.artistMatchMode === draftArtistMatchMode;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-pressed", String(isActive));
    }
    for (const btn of viewsFilterModeButtons) {
        const isActive = btn.dataset.viewsFilterMode === draftViewsFilterMode;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-pressed", String(isActive));
    }
}

function updateViewsModeUI() {
    if (!viewsModeHintElement) return;
    const hasYt = Boolean(filterYtMinInput?.value?.trim() || filterYtMaxInput?.value?.trim());
    const hasNico = Boolean(filterNicoMinInput?.value?.trim() || filterNicoMaxInput?.value?.trim());

    if (!hasYt && !hasNico) {
        viewsModeHintElement.textContent = "未指定（再生数による絞り込みなし）";
    } else if (hasYt && !hasNico) {
        viewsModeHintElement.textContent = "YouTube の再生数条件を満たす楽曲のみを対象にします";
    } else if (!hasYt && hasNico) {
        viewsModeHintElement.textContent = "ニコニコ動画の再生数条件を満たす楽曲のみを対象にします";
    } else if (draftViewsFilterMode === "AND") {
        viewsModeHintElement.textContent = "YouTube・ニコニコ動画の両方が条件を満たす楽曲のみを対象にします";
    } else {
        viewsModeHintElement.textContent = "YouTube または ニコニコ動画のいずれかが条件を満たす楽曲を対象にします";
    }
}

function updateCharacterSelectionUI() {
    const count = draftSelectedArtistIds.size;
    if (characterSelectedCountElement) {
        characterSelectedCountElement.textContent = `${count}人選択中`;
    }
    if (characterClearButton) {
        characterClearButton.disabled = count === 0;
    }

    if (characterGridElement) {
        const chips = characterGridElement.querySelectorAll(".char-chip");
        for (const chip of chips) {
            const id = Number(chip.dataset.voicebankId);
            const selected = draftSelectedArtistIds.has(id);
            chip.classList.toggle("selected", selected);
            chip.setAttribute("aria-pressed", String(selected));
        }
    }

    if (kotonohaPairNoteElement) {
        const hasPair = draftSelectedArtistIds.has(KOTONOHA_AKANE_ID)
            && draftSelectedArtistIds.has(KOTONOHA_AOI_ID);
        kotonohaPairNoteElement.hidden = !hasPair;
    }

    if (characterModeHintElement) {
        if (count === 0) {
            characterModeHintElement.textContent = "未選択（すべてのキャラクターが対象）";
        } else if (count === 1) {
            const onlyId = Array.from(draftSelectedArtistIds)[0];
            const name = voicebankNameById.get(onlyId) || `ID:${onlyId}`;
            characterModeHintElement.textContent = draftArtistMatchMode === "exact"
                ? `「${name}」のみが歌唱している楽曲`
                : `「${name}」が参加している楽曲（他キャラとのコラボ含む）`;
        } else if (draftArtistFilterMode === "AND") {
            characterModeHintElement.textContent = draftArtistMatchMode === "exact"
                ? "選択したキャラ全員のみが歌唱している楽曲"
                : "選択したキャラ全員が参加している楽曲（他キャラ含む）";
        } else {
            characterModeHintElement.textContent = draftArtistMatchMode === "exact"
                ? "選択したキャラのみで構成された楽曲（選択外キャラを除外）"
                : "選択したいずれかのキャラが参加している楽曲（他キャラ含む）";
        }
    }
}

function filterCharacterChips(queryText) {
    if (!characterGridElement) return;
    const normalized = String(queryText || "").trim().toLowerCase();
    const chips = characterGridElement.querySelectorAll(".char-chip");
    for (const chip of chips) {
        const name = (chip.dataset.voicebankName || "").toLowerCase();
        chip.hidden = Boolean(normalized) && !name.includes(normalized);
    }
}

function renderCharacterGrid() {
    if (!characterGridElement) return;
    characterGridElement.innerHTML = "";

    for (const vb of voicebankList) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "char-chip";
        btn.textContent = vb.name;
        btn.dataset.voicebankId = String(vb.id);
        btn.dataset.voicebankName = vb.name;
        btn.setAttribute("aria-pressed", "false");
        btn.addEventListener("click", () => {
            if (draftSelectedArtistIds.has(vb.id)) {
                draftSelectedArtistIds.delete(vb.id);
            } else {
                draftSelectedArtistIds.add(vb.id);
            }
            updateCharacterSelectionUI();
        });
        characterGridElement.appendChild(btn);
    }

    updateCharacterSelectionUI();
    if (characterSearchInput) {
        filterCharacterChips(characterSearchInput.value);
    }
}

async function loadVoicebanks() {
    if (voicebankList.length > 0) return voicebankList;
    if (!voicebanksLoadPromise) {
        voicebanksLoadPromise = (async () => {
            try {
                await nativeApi.waitUntilReady();
                const list = await nativeApi.getVoicebanks();
                if (Array.isArray(list) && list.length > 0) {
                    voicebankList = list.map((item) => ({
                        id: Number(item.id),
                        name: String(item.name),
                    }));
                    voicebankNameById.clear();
                    for (const vb of voicebankList) {
                        voicebankNameById.set(vb.id, vb.name);
                    }
                    renderCharacterGrid();
                    renderFilterSummary();
                }
            } catch (e) {
                console.error("ボイスバンク一覧の読み込みに失敗しました:", e);
            } finally {
                if (voicebankList.length === 0) {
                    voicebanksLoadPromise = null;
                }
            }
            return voicebankList;
        })();
    }
    return voicebanksLoadPromise;
}

function syncFilterModalFromParams(params) {
    const selectedTypes = new Set(params.songTypes || DEFAULT_FILTER_PARAMS.songTypes);
    for (const cb of songTypeCheckboxes) {
        cb.checked = selectedTypes.has(cb.value);
    }

    draftSelectedArtistIds = new Set(Array.isArray(params.artistId) ? params.artistId : []);
    draftArtistFilterMode = params.artistFilterMode === "AND" ? "AND" : "OR";
    draftArtistMatchMode = params.artistMatchMode === "exact" ? "exact" : "partial";
    draftViewsFilterMode = params.viewsFilterMode === "AND" ? "AND" : "OR";

    if (filterAfterDateInput) filterAfterDateInput.value = params.afterDate || "";
    if (filterBeforeDateInput) filterBeforeDateInput.value = params.beforeDate || "";
    if (filterYtMinInput) filterYtMinInput.value = params.min_views?.Youtube != null ? String(params.min_views.Youtube) : "";
    if (filterYtMaxInput) filterYtMaxInput.value = params.max_views?.Youtube != null ? String(params.max_views.Youtube) : "";
    if (filterNicoMinInput) filterNicoMinInput.value = params.min_views?.NicoNicoDouga != null ? String(params.min_views.NicoNicoDouga) : "";
    if (filterNicoMaxInput) filterNicoMaxInput.value = params.max_views?.NicoNicoDouga != null ? String(params.max_views.NicoNicoDouga) : "";
    if (characterSearchInput) characterSearchInput.value = "";

    setFilterError(null);
    updateFilterModeButtons();
    updateCharacterSelectionUI();
    updateViewsModeUI();
    filterCharacterChips("");
}

async function openFilterModal() {
    if (!filterModal) return;
    syncFilterModalFromParams(currentFilterParams);
    filterModal.hidden = false;
    if (voicebankList.length === 0) {
        await loadVoicebanks();
        updateCharacterSelectionUI();
    }
}

function closeFilterModal() {
    if (!filterModal) return;
    setFilterError(null);
    filterModal.hidden = true;
}

function parseOptionalNonNegativeInt(inputEl, label) {
    if (!inputEl) return { ok: true, value: null };
    const raw = String(inputEl.value ?? "").trim();
    if (!raw) return { ok: true, value: null };
    if (!/^\d+$/.test(raw)) {
        return { ok: false, error: `${label}は 0 以上の整数で入力してください。` };
    }
    const num = Number(raw);
    if (!Number.isSafeInteger(num) || num < 0) {
        return { ok: false, error: `${label}の数値が範囲外です。` };
    }
    return { ok: true, value: num };
}

function applyFilterModal() {
    setFilterError(null);

    const selectedSongTypes = songTypeCheckboxes
        .filter((cb) => cb.checked)
        .map((cb) => cb.value);
    if (selectedSongTypes.length === 0) {
        setFilterError("曲タイプを1つ以上選択してください。");
        return false;
    }

    const afterDate = filterAfterDateInput?.value?.trim() || null;
    const beforeDate = filterBeforeDateInput?.value?.trim() || null;
    if (afterDate && beforeDate && afterDate > beforeDate) {
        setFilterError("投稿期間の開始日は終了日以前を指定してください。");
        return false;
    }

    const ytMin = parseOptionalNonNegativeInt(filterYtMinInput, "YouTube の最低再生数");
    if (!ytMin.ok) {
        setFilterError(ytMin.error);
        return false;
    }
    const ytMax = parseOptionalNonNegativeInt(filterYtMaxInput, "YouTube の最高再生数");
    if (!ytMax.ok) {
        setFilterError(ytMax.error);
        return false;
    }
    if (ytMin.value != null && ytMax.value != null && ytMin.value > ytMax.value) {
        setFilterError("YouTube の最低再生数は最高再生数以下を指定してください。");
        return false;
    }

    const nicoMin = parseOptionalNonNegativeInt(filterNicoMinInput, "ニコニコ動画の最低再生数");
    if (!nicoMin.ok) {
        setFilterError(nicoMin.error);
        return false;
    }
    const nicoMax = parseOptionalNonNegativeInt(filterNicoMaxInput, "ニコニコ動画の最高再生数");
    if (!nicoMax.ok) {
        setFilterError(nicoMax.error);
        return false;
    }
    if (nicoMin.value != null && nicoMax.value != null && nicoMin.value > nicoMax.value) {
        setFilterError("ニコニコ動画の最低再生数は最高再生数以下を指定してください。");
        return false;
    }

    // CSV 順を保って artistId 配列を構築
    const orderedArtistIds = voicebankList.length > 0
        ? voicebankList.filter((vb) => draftSelectedArtistIds.has(vb.id)).map((vb) => vb.id)
        : Array.from(draftSelectedArtistIds);

    currentFilterParams = {
        ...currentFilterParams,
        songTypes: selectedSongTypes,
        artistId: orderedArtistIds.length > 0 ? orderedArtistIds : null,
        artistFilterMode: draftArtistFilterMode,
        artistMatchMode: draftArtistMatchMode,
        afterDate,
        beforeDate,
        min_views: { Youtube: ytMin.value, NicoNicoDouga: nicoMin.value },
        max_views: { Youtube: ytMax.value, NicoNicoDouga: nicoMax.value },
        viewsFilterMode: draftViewsFilterMode,
    };

    renderFilterSummary();
    closeFilterModal();
    return true;
}

function resetFilterModalForm() {
    syncFilterModalFromParams(DEFAULT_FILTER_PARAMS);
}

if (filterButton && filterModal) {
    filterButton.addEventListener("click", () => {
        openFilterModal();
    });
}
if (filterCloseXButton) {
    filterCloseXButton.addEventListener("click", () => closeFilterModal());
}
if (filterCancelButton) {
    filterCancelButton.addEventListener("click", () => closeFilterModal());
}
if (filterApplyButton) {
    filterApplyButton.addEventListener("click", () => applyFilterModal());
}
if (filterResetButton) {
    filterResetButton.addEventListener("click", () => resetFilterModalForm());
}
if (characterClearButton) {
    characterClearButton.addEventListener("click", () => {
        draftSelectedArtistIds.clear();
        updateCharacterSelectionUI();
    });
}
if (dateClearButton) {
    dateClearButton.addEventListener("click", () => {
        if (filterAfterDateInput) filterAfterDateInput.value = "";
        if (filterBeforeDateInput) filterBeforeDateInput.value = "";
    });
}
if (characterSearchInput) {
    characterSearchInput.addEventListener("input", (event) => {
        filterCharacterChips(event.target.value);
    });
}
for (const btn of artistFilterModeButtons) {
    btn.addEventListener("click", () => {
        const mode = btn.dataset.artistFilterMode;
        if (mode === "OR" || mode === "AND") {
            draftArtistFilterMode = mode;
            updateFilterModeButtons();
            updateCharacterSelectionUI();
        }
    });
}
for (const btn of artistMatchModeButtons) {
    btn.addEventListener("click", () => {
        const mode = btn.dataset.artistMatchMode;
        if (mode === "partial" || mode === "exact") {
            draftArtistMatchMode = mode;
            updateFilterModeButtons();
            updateCharacterSelectionUI();
        }
    });
}
for (const btn of viewsFilterModeButtons) {
    btn.addEventListener("click", () => {
        const mode = btn.dataset.viewsFilterMode;
        if (mode === "OR" || mode === "AND") {
            draftViewsFilterMode = mode;
            updateFilterModeButtons();
            updateViewsModeUI();
        }
    });
}
for (const inputEl of [filterYtMinInput, filterYtMaxInput, filterNicoMinInput, filterNicoMaxInput]) {
    if (inputEl) {
        inputEl.addEventListener("input", () => updateViewsModeUI());
    }
}
if (filterModal) {
    filterModal.addEventListener("click", (event) => {
        if (event.target === filterModal) {
            closeFilterModal();
        }
    });
}
if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && filterModal && !filterModal.hidden) {
            closeFilterModal();
        }
    });
}

// 初期描画
renderFilterSummary();
renderPlaylist();
updateSeekbarVisual(0, 0);
updatePlayPauseButtonVisual();
loadVoicebanks();
