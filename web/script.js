// --- ネイティブブリッジ層（デスクトップ pywebview / Android WebView 共通） ---
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isPyWebViewRuntime() {
    return Boolean(window.pywebview && window.pywebview.api);
}

function isAndroidRuntime() {
    return Boolean(window.VocaDBAndroid);
}

async function callAndroidApi(method, payload = {}) {
    const token = window.VocaDBAndroid && typeof window.VocaDBAndroid.getBridgeToken === "function"
        ? window.VocaDBAndroid.getBridgeToken()
        : "";
    const resp = await fetch(`/api/${method}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-VocaDB-Token": token,
        },
        body: JSON.stringify(payload || {}),
    });
    if (!resp.ok) {
        let errText = `HTTP ${resp.status}`;
        try {
            const errJson = await resp.json();
            if (errJson && errJson.error) errText = errJson.error;
        } catch (_) {
            // ignore
        }
        throw new Error(errText);
    }
    return resp.json();
}

function getNicoAndroidPlayer() {
    return isAndroidRuntime() && window.NicoAndroidPlayer ? window.NicoAndroidPlayer : null;
}

const nativeApi = {
    isAvailable() {
        return isPyWebViewRuntime() || isAndroidRuntime();
    },
    async waitUntilReady() {
        while (!this.isAvailable()) {
            await sleep(100);
        }
    },
    debugPrint(message) {
        if (isPyWebViewRuntime() && window.pywebview.api.debug_print) {
            window.pywebview.api.debug_print(message);
        } else if (isAndroidRuntime() && window.VocaDBAndroid.debugPrint) {
            window.VocaDBAndroid.debugPrint(String(message));
        } else {
            console.log(message);
        }
    },
    getVoicebanks() {
        if (isPyWebViewRuntime() && window.pywebview.api.get_voicebanks) {
            return window.pywebview.api.get_voicebanks();
        }
        if (isAndroidRuntime()) return callAndroidApi("get_voicebanks");
        return Promise.resolve([]);
    },
    getMylists() {
        if (isPyWebViewRuntime() && window.pywebview.api.get_mylists) {
            return window.pywebview.api.get_mylists();
        }
        if (isAndroidRuntime()) return callAndroidApi("get_mylists");
        return Promise.resolve([]);
    },
    createMylist(name) {
        if (isPyWebViewRuntime() && window.pywebview.api.create_mylist) {
            return window.pywebview.api.create_mylist(name);
        }
        if (isAndroidRuntime()) return callAndroidApi("create_mylist", { name });
        return Promise.resolve({ ok: false, error: "マイリストAPIが利用できません" });
    },
    renameMylist(mylistId, newName) {
        if (isPyWebViewRuntime() && window.pywebview.api.rename_mylist) {
            return window.pywebview.api.rename_mylist(mylistId, newName);
        }
        if (isAndroidRuntime()) return callAndroidApi("rename_mylist", { mylistId, newName });
        return Promise.resolve({ ok: false, error: "マイリストAPIが利用できません" });
    },
    deleteMylist(mylistId) {
        if (isPyWebViewRuntime() && window.pywebview.api.delete_mylist) {
            return window.pywebview.api.delete_mylist(mylistId);
        }
        if (isAndroidRuntime()) return callAndroidApi("delete_mylist", { mylistId });
        return Promise.resolve({ ok: false, error: "マイリストAPIが利用できません" });
    },
    setTrackMylists(track, mylistIds) {
        if (isPyWebViewRuntime() && window.pywebview.api.set_track_mylists) {
            return window.pywebview.api.set_track_mylists(track, mylistIds);
        }
        if (isAndroidRuntime()) return callAndroidApi("set_track_mylists", { track, mylistIds });
        return Promise.resolve({ ok: false, error: "マイリストAPIが利用できません" });
    },
    removeTrackFromMylist(mylistId, trackKey) {
        if (isPyWebViewRuntime() && window.pywebview.api.remove_track_from_mylist) {
            return window.pywebview.api.remove_track_from_mylist(mylistId, trackKey);
        }
        if (isAndroidRuntime()) return callAndroidApi("remove_track_from_mylist", { mylistId, trackKey });
        return Promise.resolve({ ok: false, error: "マイリストAPIが利用できません" });
    },
    getFilterPresets() {
        if (isPyWebViewRuntime() && window.pywebview.api.get_filter_presets) {
            return window.pywebview.api.get_filter_presets();
        }
        if (isAndroidRuntime()) return callAndroidApi("get_filter_presets");
        return Promise.resolve([]);
    },
    saveFilterPreset(name, params) {
        if (isPyWebViewRuntime() && window.pywebview.api.save_filter_preset) {
            return window.pywebview.api.save_filter_preset(name, params);
        }
        if (isAndroidRuntime()) return callAndroidApi("save_filter_preset", { name, params });
        return Promise.resolve({ ok: false, error: "絞り込み条件保存APIが利用できません" });
    },
    updateFilterPreset(presetId, name = null, params = null) {
        if (isPyWebViewRuntime() && window.pywebview.api.update_filter_preset) {
            return window.pywebview.api.update_filter_preset(presetId, name, params);
        }
        if (isAndroidRuntime()) return callAndroidApi("update_filter_preset", { presetId, name, params });
        return Promise.resolve({ ok: false, error: "絞り込み条件保存APIが利用できません" });
    },
    deleteFilterPreset(presetId) {
        if (isPyWebViewRuntime() && window.pywebview.api.delete_filter_preset) {
            return window.pywebview.api.delete_filter_preset(presetId);
        }
        if (isAndroidRuntime()) return callAndroidApi("delete_filter_preset", { presetId });
        return Promise.resolve({ ok: false, error: "絞り込み条件保存APIが利用できません" });
    },
    getApiKeyStatus() {
        if (isPyWebViewRuntime() && window.pywebview.api.get_api_key_status) {
            return window.pywebview.api.get_api_key_status();
        }
        if (isAndroidRuntime()) return callAndroidApi("get_api_key_status");
        return Promise.resolve({ configured: false, source: "none", masked: "", hasSavedKey: false });
    },
    saveYoutubeApiKey(apiKey) {
        if (isPyWebViewRuntime() && window.pywebview.api.save_youtube_api_key) {
            return window.pywebview.api.save_youtube_api_key(apiKey);
        }
        if (isAndroidRuntime()) return callAndroidApi("save_youtube_api_key", { apiKey });
        return Promise.resolve({ ok: false, error: "設定APIが利用できません" });
    },
    clearYoutubeApiKey() {
        if (isPyWebViewRuntime() && window.pywebview.api.clear_youtube_api_key) {
            return window.pywebview.api.clear_youtube_api_key();
        }
        if (isAndroidRuntime()) return callAndroidApi("clear_youtube_api_key");
        return Promise.resolve({ ok: false, error: "設定APIが利用できません" });
    },
    getAppVersion() {
        if (isPyWebViewRuntime() && window.pywebview.api.get_app_version) {
            return window.pywebview.api.get_app_version();
        }
        if (isAndroidRuntime()) return callAndroidApi("get_app_version");
        return Promise.resolve("");
    },
    getNewPlaylist(params) {
        if (isPyWebViewRuntime()) return window.pywebview.api.get_new_playlist(params);
        if (isAndroidRuntime()) return callAndroidApi("get_new_playlist", { params });
        return Promise.resolve({ data: [], error: "ネイティブAPIが利用できません", warnings: [] });
    },
    checkNiconicoPlayable(videoId, isLink = false) {
        if (isPyWebViewRuntime()) return window.pywebview.api.check_niconico_playable(videoId, isLink);
        if (isAndroidRuntime()) return callAndroidApi("check_niconico_playable", { videoId, isLink });
        return Promise.resolve({ isPlayable: false, reason: "ネイティブAPIが利用できません", views: null });
    },
    async triggerNicoClick(cssX, cssY, isRetry = false) {
        if (isPyWebViewRuntime()) return window.pywebview.api.trigger_nico_click(cssX, cssY, isRetry);
        if (isAndroidRuntime()) {
            const nicoPlayer = getNicoAndroidPlayer();
            if (nicoPlayer && nicoPlayer.hasStarted()) {
                return { ok: true, already_playing: true, reason: null };
            }
            if (nicoPlayer) nicoPlayer.play();
            if (window.VocaDBAndroid.triggerNicoTap) {
                window.VocaDBAndroid.triggerNicoTap(Number(cssX), Number(cssY));
            }
            await sleep(180);
            return { ok: true, already_playing: Boolean(nicoPlayer && nicoPlayer.hasStarted()), reason: null };
        }
        return { ok: false, already_playing: false, reason: "未対応" };
    },
    isNicoPlaying() {
        if (isPyWebViewRuntime() && window.pywebview.api.is_nico_playing) {
            return window.pywebview.api.is_nico_playing();
        }
        const nicoPlayer = getNicoAndroidPlayer();
        if (nicoPlayer) return Promise.resolve(nicoPlayer.hasStarted());
        return Promise.resolve(false);
    },
    getNicoStartupState() {
        if (isPyWebViewRuntime() && window.pywebview.api.get_nico_startup_state) {
            return window.pywebview.api.get_nico_startup_state();
        }
        const nicoPlayer = getNicoAndroidPlayer();
        if (nicoPlayer) return Promise.resolve(nicoPlayer.getStartupState());
        return Promise.resolve("idle");
    },
    armNicoManualStart() {
        if (isPyWebViewRuntime() && window.pywebview.api.arm_nico_manual_start) {
            return window.pywebview.api.arm_nico_manual_start();
        }
        if (isAndroidRuntime()) return Promise.resolve(true);
        return Promise.resolve(false);
    },
    prepareNicoPlayback() {
        if (isPyWebViewRuntime() && window.pywebview.api.prepare_nico_playback) {
            return window.pywebview.api.prepare_nico_playback();
        }
        const nicoPlayer = getNicoAndroidPlayer();
        if (nicoPlayer) {
            nicoPlayer.reset();
            return Promise.resolve(true);
        }
        return Promise.resolve(false);
    },
    nicoPlay() {
        if (isPyWebViewRuntime() && window.pywebview.api.nico_play) {
            return window.pywebview.api.nico_play();
        }
        const nicoPlayer = getNicoAndroidPlayer();
        if (nicoPlayer) return Promise.resolve(nicoPlayer.play());
        return Promise.resolve(false);
    },
    nicoPause() {
        if (isPyWebViewRuntime() && window.pywebview.api.nico_pause) {
            return window.pywebview.api.nico_pause();
        }
        const nicoPlayer = getNicoAndroidPlayer();
        if (nicoPlayer) return Promise.resolve(nicoPlayer.pause());
        return Promise.resolve(false);
    },
    nicoSeek(seconds) {
        if (isPyWebViewRuntime() && window.pywebview.api.nico_seek) {
            return window.pywebview.api.nico_seek(seconds);
        }
        const nicoPlayer = getNicoAndroidPlayer();
        if (nicoPlayer) return Promise.resolve(nicoPlayer.seek(seconds));
        return Promise.resolve(false);
    },
    getNicoPlaybackState() {
        if (isPyWebViewRuntime() && window.pywebview.api.get_nico_playback_state) {
            return window.pywebview.api.get_nico_playback_state();
        }
        const nicoPlayer = getNicoAndroidPlayer();
        if (nicoPlayer) return Promise.resolve(nicoPlayer.getPlaybackState());
        return Promise.resolve({ status: "idle", currentTime: 0, duration: 0, canSeek: false });
    },
    onPlayCurrentSong() {
        if (isPyWebViewRuntime() && window.pywebview.api.on_play_current_song) {
            window.pywebview.api.on_play_current_song();
        }
        const nicoPlayer = getNicoAndroidPlayer();
        if (nicoPlayer) nicoPlayer.reset();
    },
    openUrl(url) {
        if (isPyWebViewRuntime() && window.pywebview.api.open_url) {
            window.pywebview.api.open_url(url);
        } else if (isAndroidRuntime() && window.VocaDBAndroid.openUrl) {
            window.VocaDBAndroid.openUrl(url);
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
let isLoadingPlaylist = false; // プレイリスト取得・初期確認中の操作ロック用
let isApiKeyConfigured = false; // YouTube API キー設定済みフラグ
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

// マイリスト状態
let mylistsCache = [];
let selectedMylistId = null;
let activePlaylistSourceLabel = null;
let saveModalTargetTrack = null;
let saveModalCheckedIds = new Set();

// 保存済み絞り込み条件（プリセット）状態
let filterPresetsCache = [];
let activeFilterPresetId = null;
let draftSelectedPresetId = "";

// --- DOM 要素参照 ---
const idlePanel = document.getElementById("idle-panel");
const playerPanel = document.getElementById("player-panel");
const statusBanner = document.getElementById("status-banner");
const statusText = document.getElementById("status-text");
const filterSummaryElement = document.getElementById("filter-summary");
const idlePresetsRow = document.getElementById("idle-presets-row");
const idlePresetChips = document.getElementById("idle-preset-chips");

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
const saveToMylistButton = document.getElementById("save-to-mylist-button");
const vocadbReportNote = document.getElementById("vocadb-report-note");

const openMylistsButton = document.getElementById("open-mylists-button");
const mylistsTotalBadge = document.getElementById("mylists-total-badge");
const openSettingsButton = document.getElementById("open-settings-button");
const settingsWarnDot = document.getElementById("settings-warn-dot");
const apiKeyRequiredBanner = document.getElementById("api-key-required-banner");
const openSettingsFromBannerButton = document.getElementById("open-settings-from-banner");
const settingsAppVersionElement = document.getElementById("settings-app-version");

const settingsModal = document.getElementById("settings-modal");
const settingsCloseX = document.getElementById("settings-close-x");
const settingsErrorElement = document.getElementById("settings-error");
const settingsStatusBanner = document.getElementById("settings-status-banner");
const settingsApiStatusElement = document.getElementById("settings-api-status");
const settingsYtApiKeyInput = document.getElementById("settings-yt-api-key-input");
const settingsClearButton = document.getElementById("settings-clear-button");
const settingsCancelButton = document.getElementById("settings-cancel-button");
const settingsSaveButton = document.getElementById("settings-save-button");

const saveMylistModal = document.getElementById("save-mylist-modal");
const saveMylistCloseX = document.getElementById("save-mylist-close-x");
const saveMylistError = document.getElementById("save-mylist-error");
const saveMylistTrackTitle = document.getElementById("save-mylist-track-title");
const saveMylistTrackArtist = document.getElementById("save-mylist-track-artist");
const saveMylistEmpty = document.getElementById("save-mylist-empty");
const saveMylistList = document.getElementById("save-mylist-list");
const saveMylistNewNameInput = document.getElementById("save-mylist-new-name");
const saveMylistCreateButton = document.getElementById("save-mylist-create-button");
const saveMylistCancelButton = document.getElementById("save-mylist-cancel-button");
const saveMylistApplyButton = document.getElementById("save-mylist-apply-button");

const mylistManagerModal = document.getElementById("mylist-manager-modal");
const mylistManagerCloseX = document.getElementById("mylist-manager-close-x");
const mylistManagerError = document.getElementById("mylist-manager-error");
const mylistCreateInput = document.getElementById("mylist-create-input");
const mylistCreateButton = document.getElementById("mylist-create-button");
const mylistSidebarEmpty = document.getElementById("mylist-sidebar-empty");
const mylistSidebarList = document.getElementById("mylist-sidebar-list");
const mylistDetailEmpty = document.getElementById("mylist-detail-empty");
const mylistDetailContent = document.getElementById("mylist-detail-content");
const mylistTitleView = document.getElementById("mylist-title-view");
const mylistDetailTitle = document.getElementById("mylist-detail-title");
const mylistDetailCount = document.getElementById("mylist-detail-count");
const mylistRenameForm = document.getElementById("mylist-rename-form");
const mylistRenameInput = document.getElementById("mylist-rename-input");
const mylistRenameSaveButton = document.getElementById("mylist-rename-save-button");
const mylistRenameCancelButton = document.getElementById("mylist-rename-cancel-button");
const mylistPlayOrderButton = document.getElementById("mylist-play-order-button");
const mylistPlayShuffleButton = document.getElementById("mylist-play-shuffle-button");
const mylistRenameButton = document.getElementById("mylist-rename-button");
const mylistDeleteButton = document.getElementById("mylist-delete-button");
const mylistDeleteConfirm = document.getElementById("mylist-delete-confirm");
const mylistDeleteConfirmText = document.getElementById("mylist-delete-confirm-text");
const mylistDeleteCancelButton = document.getElementById("mylist-delete-cancel-button");
const mylistDeleteConfirmButton = document.getElementById("mylist-delete-confirm-button");
const mylistTracksEmpty = document.getElementById("mylist-tracks-empty");
const mylistTracksList = document.getElementById("mylist-tracks-list");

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
const filterPresetSelect = document.getElementById("filter-preset-select");
const filterPresetOverwriteButton = document.getElementById("filter-preset-overwrite-button");
const filterPresetDeleteButton = document.getElementById("filter-preset-delete-button");
const filterPresetDeleteConfirm = document.getElementById("filter-preset-delete-confirm");
const filterPresetDeleteConfirmText = document.getElementById("filter-preset-delete-confirm-text");
const filterPresetDeleteCancelButton = document.getElementById("filter-preset-delete-cancel-button");
const filterPresetDeleteConfirmButton = document.getElementById("filter-preset-delete-confirm-button");
const filterPresetNameInput = document.getElementById("filter-preset-name-input");
const filterPresetSaveButton = document.getElementById("filter-preset-save-button");
const filterPresetStatus = document.getElementById("filter-preset-status");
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
const NICO_VIDEO_ID_PATTERN = /^[a-z]{2}\d+$/;
const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

function sanitizeNicoVideoId(videoId) {
    const s = String(videoId ?? "").trim();
    return NICO_VIDEO_ID_PATTERN.test(s) ? s : null;
}

function sanitizeYouTubeVideoId(videoId) {
    const s = String(videoId ?? "").trim();
    return YOUTUBE_VIDEO_ID_PATTERN.test(s) ? s : null;
}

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

function updatePlayButtonState() {
    if (playButton) {
        playButton.disabled = isLoadingPlaylist || !isApiKeyConfigured;
        playButton.title = isApiKeyConfigured ? "" : "YouTube API キーを設定すると再生できます";
    }
    if (apiKeyRequiredBanner) {
        apiKeyRequiredBanner.hidden = isApiKeyConfigured;
    }
}

function setPlaylistLoadingState(loading) {
    isLoadingPlaylist = Boolean(loading);
    updatePlayButtonState();
    if (filterButton) filterButton.disabled = isLoadingPlaylist;
    if (openMylistsButton) openMylistsButton.disabled = isLoadingPlaylist;
    if (openSettingsButton) openSettingsButton.disabled = isLoadingPlaylist;
    if (idlePresetChips) {
        const chips = idlePresetChips.querySelectorAll(".idle-preset-chip");
        for (const chip of chips) {
            chip.disabled = isLoadingPlaylist;
        }
    }
    if (isLoadingPlaylist) {
        if (filterModal && !filterModal.hidden) closeFilterModal();
        if (mylistManagerModal && !mylistManagerModal.hidden) closeMylistManagerModal();
        if (saveMylistModal && !saveMylistModal.hidden) closeSaveMylistModal();
        if (settingsModal && !settingsModal.hidden) closeSettingsModal();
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

function updateNavigationButtons() {
    const hasTracks = Array.isArray(playlist) && playlist.length > 0;
    if (prevButton) {
        prevButton.disabled = !hasTracks || currentIndex <= 0;
    }
    if (nextButton) {
        const atConfirmedEnd = !hasTracks || (isAllChecked && currentIndex >= playlist.length - 1);
        nextButton.disabled = isAdvancing || atConfirmedEnd;
    }
}

// --- 右側プレイリスト描画（検証済み楽曲 0 .. finalCheckIndex のみ表示） ---
function renderPlaylist() {
    if (!playlistListElement || !playlistEmptyElement || !playlistStatusElement) {
        updateNavigationButtons();
        return;
    }

    const verifiedCount = finalCheckIndex >= 0 && playlist.length > 0
        ? Math.min(finalCheckIndex + 1, playlist.length)
        : 0;

    if (verifiedCount === 0) {
        playlistListElement.innerHTML = "";
        playlistListElement.hidden = true;
        playlistEmptyElement.hidden = false;
        playlistStatusElement.textContent = "未設定";
        if (clearPlaylistButton) clearPlaylistButton.hidden = true;
        updateNavigationButtons();
        return;
    }

    playlistEmptyElement.hidden = true;
    playlistListElement.hidden = false;
    if (clearPlaylistButton) clearPlaylistButton.hidden = false;

    const statusPrefix = activePlaylistSourceLabel ? `${activePlaylistSourceLabel}・` : "";
    playlistStatusElement.textContent = isAllChecked
        ? `${statusPrefix}全 ${verifiedCount} 曲（確認完了）`
        : `${statusPrefix}確認済み ${verifiedCount} 曲（確認中...）`;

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

    updateNavigationButtons();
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
    let rect = frame.getBoundingClientRect();
    if (isAndroidRuntime() && typeof frame.scrollIntoView === "function") {
        const vh = window.innerHeight || 0;
        if (rect.top < 0 || (vh > 0 && rect.bottom > vh)) {
            frame.scrollIntoView({ block: "center" });
            await new Promise((r) => requestAnimationFrame(r));
            rect = frame.getBoundingClientRect();
        }
    }
    if (!(rect.width > 0 && rect.height > 0)) {
        return null;
    }
    const cssX = rect.left + rect.width / 2;
    const cssY = rect.top + rect.height / 2;
    let res = null;
    if (playerShield && playerShield.style) playerShield.style.pointerEvents = "none";
    if (isAndroidRuntime()) {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    try {
        res = await nativeApi.triggerNicoClick(cssX, cssY, isRetry);
    } finally {
        if (playerShield && playerShield.style) {
            const nicoPlayer = getNicoAndroidPlayer();
            const keepOpen = isNicoAwaitingManualStart || Boolean(nicoPlayer && !nicoPlayer.hasStarted());
            playerShield.style.pointerEvents = keepOpen ? "none" : "auto";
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
    if (!isApiKeyConfigured) {
        await loadApiKeyStatus();
        if (!isApiKeyConfigured) {
            await openSettingsModal();
            return;
        }
    }
    if (!navigator.onLine) {
        alert("インターネットに接続されていません。接続を確認してください。");
        return;
    }

    const gen = ++playlistGeneration;
    activePlaylistSourceLabel = null;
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
    setPlaylistLoadingState(true);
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
            setPlaylistLoadingState(false);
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
    activePlaylistSourceLabel = null;

    updateSeekbarVisual(0, 0);
    updatePlayPauseButtonVisual();
    renderSongTypeBadge(null);
    renderSongViews(null);
    updateSaveToMylistButton();
    if (vocadbReportNote) vocadbReportNote.hidden = true;
    setStatusMessage(null);

    if (playerPanel) playerPanel.hidden = true;
    if (idlePanel) idlePanel.hidden = false;
    setPlaylistLoadingState(false);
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
            if (finalCheckIndex >= playlist.length - 1) {
                isAllChecked = true;
            }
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
            if (finalCheckIndex >= playlist.length - 1) {
                isAllChecked = true;
            }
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
    const safeId = sanitizeYouTubeVideoId(song?.youtube_videoId);
    if (safeId) {
        nativeApi.openUrl(`https://youtu.be/${safeId}`);
    }
}

function openNicoNico() {
    const song = playlist[currentIndex];
    const safeId = sanitizeNicoVideoId(song?.niconico_videoId);
    if (safeId) {
        nativeApi.openUrl(`https://nico.ms/${safeId}`);
    }
}

function openVocaDB() {
    const song = playlist[currentIndex];
    if (song && song.songId != null && Number.isInteger(Number(song.songId))) {
        nativeApi.openUrl(`https://vocadb.net/S/${Number(song.songId)}`);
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
    updateSaveToMylistButton();
    renderSongViews(song);

    isPlaying = true;
    isPaused = false;
    updatePlayPauseButtonVisual();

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
function disableYouTubeCaptions(player) {
    if (!player || typeof player.unloadModule !== "function") return;
    try {
        player.unloadModule("captions");
    } catch (_) {
        // 字幕モジュール未ロード時は無視
    }
    try {
        player.unloadModule("cc");
    } catch (_) {
        // 旧字幕モジュール未ロード時は無視
    }
}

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
            cc_load_policy: 0,
            iv_load_policy: 3,
        },
        events: {
            onReady: () => {
                isYtReady = true;
                disableYouTubeCaptions(ytPlayer);
                if (pendingYouTubeId) {
                    ytPlayer.loadVideoById(pendingYouTubeId);
                    pendingYouTubeId = null;
                }
            },
            onApiChange: () => {
                disableYouTubeCaptions(ytPlayer);
            },
            onStateChange: (event) => {
                if (event.data === YT.PlayerState.PLAYING) {
                    disableYouTubeCaptions(ytPlayer);
                    isPaused = false;
                    updatePlayPauseButtonVisual();
                } else if (typeof YT !== "undefined" && event.data === YT.PlayerState.CUED) {
                    disableYouTubeCaptions(ytPlayer);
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

    const safeVideoId = sanitizeNicoVideoId(videoId);
    if (!safeVideoId) {
        console.error("不正なニコニコ動画IDのため再生をスキップします:", videoId);
        container.innerHTML = "";
        nextSong();
        return;
    }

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

    const nicoAndroidPlayer = getNicoAndroidPlayer();
    if (nicoAndroidPlayer) {
        if (playerShield && playerShield.style) {
            playerShield.style.pointerEvents = "none";
        }
        nicoAndroidPlayer.mountIframe(sandboxFrame, safeVideoId, playToken);
    } else {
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
                    src="https://embed.nicovideo.jp/watch/${safeVideoId}/script?w=${embedW}&h=${embedH}"
                    referrerpolicy="no-referrer">
                <\/script>
            </body>
            </html>
        `;
    }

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
async function nextSong(options = {}) {
    const isManual = Boolean(options && options.manual);
    if (isAdvancing || !Array.isArray(playlist) || playlist.length === 0) return;

    if (isManual && isAllChecked && currentIndex >= playlist.length - 1) {
        updateNavigationButtons();
        return;
    }

    const gen = playlistGeneration;
    const targetIndex = currentIndex + 1;

    if (targetIndex > finalCheckIndex && !isAllChecked) {
        isAdvancing = true;
        updateNavigationButtons();
        try {
            await ensureTrackChecked(targetIndex, gen);
        } finally {
            isAdvancing = false;
            updateNavigationButtons();
        }
        if (gen !== playlistGeneration) return;
    }

    if (targetIndex >= playlist.length) {
        isAllChecked = true;
        if (isManual) {
            renderPlaylist();
            return;
        }
        // 自然終了時：最終曲を選択したまま安全に停止する（範囲外インデックスにしない）
        currentIndex = Math.max(0, playlist.length - 1);
        clearNicoClickTimer();
        stopSeekbarPolling();
        exitNicoStartupUI();
        nativeApi.onPlayCurrentSong();
        isPlaying = false;
        isPaused = true;
        updatePlayPauseButtonVisual();
        renderPlaylist();
        printDebug("プレイリスト終了！");
        return;
    }

    currentIndex = targetIndex;
    playCurrentSong();
}

function previousSong() {
    if (!Array.isArray(playlist) || playlist.length === 0) return;
    if (currentIndex >= playlist.length) {
        currentIndex = playlist.length - 1;
    }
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
    nextButton.addEventListener("click", () => nextSong({ manual: true }));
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

function setFilterPresetStatus(message) {
    if (!filterPresetStatus) return;
    if (message) {
        filterPresetStatus.textContent = message;
        filterPresetStatus.hidden = false;
    } else {
        filterPresetStatus.textContent = "";
        filterPresetStatus.hidden = true;
    }
}

function renderIdlePresetChips() {
    if (!idlePresetsRow || !idlePresetChips) return;
    idlePresetChips.innerHTML = "";
    if (filterPresetsCache.length === 0) {
        idlePresetsRow.hidden = true;
        return;
    }
    idlePresetsRow.hidden = false;
    for (const preset of filterPresetsCache) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = preset.id === activeFilterPresetId ? "idle-preset-chip active" : "idle-preset-chip";
        btn.textContent = preset.name;
        btn.disabled = isLoadingPlaylist;
        btn.addEventListener("click", () => {
            if (isLoadingPlaylist) return;
            currentFilterParams = cloneFilterParams(preset.params);
            activeFilterPresetId = preset.id;
            renderFilterSummary();
            renderIdlePresetChips();
        });
        idlePresetChips.appendChild(btn);
    }
}

function renderFilterPresetSelect() {
    if (!filterPresetSelect) return;
    if (draftSelectedPresetId && !filterPresetsCache.some((p) => p.id === draftSelectedPresetId)) {
        draftSelectedPresetId = "";
    }
    filterPresetSelect.innerHTML = "";
    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.textContent = filterPresetsCache.length > 0
        ? "保存済み条件を選択..."
        : "保存済み条件はありません";
    filterPresetSelect.appendChild(defaultOpt);

    for (const preset of filterPresetsCache) {
        const opt = document.createElement("option");
        opt.value = preset.id;
        opt.textContent = preset.name;
        filterPresetSelect.appendChild(opt);
    }
    filterPresetSelect.value = draftSelectedPresetId;

    const hasSelected = Boolean(draftSelectedPresetId);
    if (filterPresetOverwriteButton) filterPresetOverwriteButton.disabled = !hasSelected;
    if (filterPresetDeleteButton) filterPresetDeleteButton.disabled = !hasSelected;
    if (!hasSelected && filterPresetDeleteConfirm) {
        filterPresetDeleteConfirm.hidden = true;
    }
}

async function loadFilterPresets() {
    try {
        await nativeApi.waitUntilReady();
        const list = await nativeApi.getFilterPresets();
        if (Array.isArray(list)) {
            filterPresetsCache = list;
            if (activeFilterPresetId && !filterPresetsCache.some((p) => p.id === activeFilterPresetId)) {
                activeFilterPresetId = null;
            }
            renderIdlePresetChips();
            renderFilterPresetSelect();
        }
    } catch (e) {
        console.error("保存済み絞り込み条件の読み込みに失敗しました:", e);
    }
    return filterPresetsCache;
}

function syncFilterModalFromParams(params, { preservePresetSelection = false } = {}) {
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

    if (!preservePresetSelection) {
        draftSelectedPresetId = "";
        renderFilterPresetSelect();
    }

    setFilterError(null);
    updateFilterModeButtons();
    updateCharacterSelectionUI();
    updateViewsModeUI();
    filterCharacterChips("");
}

async function openFilterModal() {
    if (!filterModal || isLoadingPlaylist) return;
    draftSelectedPresetId = activeFilterPresetId || "";
    syncFilterModalFromParams(currentFilterParams, { preservePresetSelection: true });
    if (filterPresetNameInput) filterPresetNameInput.value = "";
    if (filterPresetDeleteConfirm) filterPresetDeleteConfirm.hidden = true;
    setFilterPresetStatus(null);
    filterModal.hidden = false;
    await loadFilterPresets();
    renderFilterPresetSelect();
    if (voicebankList.length === 0) {
        await loadVoicebanks();
        updateCharacterSelectionUI();
    }
}

function closeFilterModal() {
    if (!filterModal) return;
    setFilterError(null);
    setFilterPresetStatus(null);
    if (filterPresetDeleteConfirm) filterPresetDeleteConfirm.hidden = true;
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

function collectValidatedFilterForm() {
    const selectedSongTypes = songTypeCheckboxes
        .filter((cb) => cb.checked)
        .map((cb) => cb.value);
    if (selectedSongTypes.length === 0) {
        return { ok: false, error: "曲タイプを1つ以上選択してください。" };
    }

    const afterDate = filterAfterDateInput?.value?.trim() || null;
    const beforeDate = filterBeforeDateInput?.value?.trim() || null;
    if (afterDate && beforeDate && afterDate > beforeDate) {
        return { ok: false, error: "投稿期間の開始日は終了日以前を指定してください。" };
    }

    const ytMin = parseOptionalNonNegativeInt(filterYtMinInput, "YouTube の最低再生数");
    if (!ytMin.ok) return { ok: false, error: ytMin.error };
    const ytMax = parseOptionalNonNegativeInt(filterYtMaxInput, "YouTube の最高再生数");
    if (!ytMax.ok) return { ok: false, error: ytMax.error };
    if (ytMin.value != null && ytMax.value != null && ytMin.value > ytMax.value) {
        return { ok: false, error: "YouTube の最低再生数は最高再生数以下を指定してください。" };
    }

    const nicoMin = parseOptionalNonNegativeInt(filterNicoMinInput, "ニコニコ動画の最低再生数");
    if (!nicoMin.ok) return { ok: false, error: nicoMin.error };
    const nicoMax = parseOptionalNonNegativeInt(filterNicoMaxInput, "ニコニコ動画の最高再生数");
    if (!nicoMax.ok) return { ok: false, error: nicoMax.error };
    if (nicoMin.value != null && nicoMax.value != null && nicoMin.value > nicoMax.value) {
        return { ok: false, error: "ニコニコ動画の最低再生数は最高再生数以下を指定してください。" };
    }

    const orderedArtistIds = voicebankList.length > 0
        ? voicebankList.filter((vb) => draftSelectedArtistIds.has(vb.id)).map((vb) => vb.id)
        : Array.from(draftSelectedArtistIds);

    return {
        ok: true,
        params: {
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
        },
    };
}

function applyFilterModal() {
    setFilterError(null);
    const collected = collectValidatedFilterForm();
    if (!collected.ok) {
        setFilterError(collected.error);
        return false;
    }

    currentFilterParams = collected.params;
    activeFilterPresetId = draftSelectedPresetId || null;
    renderFilterSummary();
    renderIdlePresetChips();
    closeFilterModal();
    return true;
}

async function saveNewFilterPreset() {
    if (!filterPresetNameInput) return;
    setFilterError(null);
    setFilterPresetStatus(null);

    const name = String(filterPresetNameInput.value || "").trim();
    if (!name) {
        setFilterError("保存する条件名を入力してください。");
        return;
    }
    const collected = collectValidatedFilterForm();
    if (!collected.ok) {
        setFilterError(collected.error);
        return;
    }

    const res = await nativeApi.saveFilterPreset(name, collected.params);
    if (!res || !res.ok) {
        setFilterError(res?.error || "絞り込み条件の保存に失敗しました。");
        return;
    }
    if (Array.isArray(res.presets)) filterPresetsCache = res.presets;
    if (res.preset && res.preset.id) {
        draftSelectedPresetId = res.preset.id;
    }
    filterPresetNameInput.value = "";
    renderFilterPresetSelect();
    renderIdlePresetChips();
    setFilterPresetStatus(`「${name}」を保存しました。`);
}

async function overwriteSelectedFilterPreset() {
    if (!draftSelectedPresetId) return;
    setFilterError(null);
    setFilterPresetStatus(null);

    const collected = collectValidatedFilterForm();
    if (!collected.ok) {
        setFilterError(collected.error);
        return;
    }

    const res = await nativeApi.updateFilterPreset(draftSelectedPresetId, null, collected.params);
    if (!res || !res.ok) {
        setFilterError(res?.error || "絞り込み条件の上書き保存に失敗しました。");
        return;
    }
    if (Array.isArray(res.presets)) filterPresetsCache = res.presets;
    if (activeFilterPresetId === draftSelectedPresetId) {
        currentFilterParams = cloneFilterParams(collected.params);
        renderFilterSummary();
    }
    renderFilterPresetSelect();
    renderIdlePresetChips();
    const targetName = res.preset?.name || "選択中の条件";
    setFilterPresetStatus(`「${targetName}」を上書き保存しました。`);
}

function resetFilterModalForm() {
    setFilterPresetStatus(null);
    if (filterPresetDeleteConfirm) filterPresetDeleteConfirm.hidden = true;
    syncFilterModalFromParams(DEFAULT_FILTER_PARAMS, { preservePresetSelection: false });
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
if (filterPresetSelect) {
    filterPresetSelect.addEventListener("change", () => {
        draftSelectedPresetId = filterPresetSelect.value || "";
        setFilterPresetStatus(null);
        if (filterPresetDeleteConfirm) filterPresetDeleteConfirm.hidden = true;
        renderFilterPresetSelect();
        const preset = filterPresetsCache.find((p) => p.id === draftSelectedPresetId);
        if (preset) {
            syncFilterModalFromParams(preset.params, { preservePresetSelection: true });
        }
    });
}
if (filterPresetSaveButton) {
    filterPresetSaveButton.addEventListener("click", () => saveNewFilterPreset());
}
if (filterPresetNameInput) {
    filterPresetNameInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            saveNewFilterPreset();
        }
    });
}
if (filterPresetOverwriteButton) {
    filterPresetOverwriteButton.addEventListener("click", () => overwriteSelectedFilterPreset());
}
if (filterPresetDeleteButton) {
    filterPresetDeleteButton.addEventListener("click", () => {
        const preset = filterPresetsCache.find((p) => p.id === draftSelectedPresetId);
        if (!preset || !filterPresetDeleteConfirm) return;
        setFilterError(null);
        setFilterPresetStatus(null);
        if (filterPresetDeleteConfirmText) {
            filterPresetDeleteConfirmText.textContent = `保存済み条件「${preset.name}」を削除しますか？`;
        }
        filterPresetDeleteConfirm.hidden = false;
    });
}
if (filterPresetDeleteCancelButton) {
    filterPresetDeleteCancelButton.addEventListener("click", () => {
        if (filterPresetDeleteConfirm) filterPresetDeleteConfirm.hidden = true;
    });
}
if (filterPresetDeleteConfirmButton) {
    filterPresetDeleteConfirmButton.addEventListener("click", async () => {
        if (!draftSelectedPresetId) return;
        const deletingId = draftSelectedPresetId;
        const res = await nativeApi.deleteFilterPreset(deletingId);
        if (!res || !res.ok) {
            setFilterError(res?.error || "絞り込み条件の削除に失敗しました。");
            return;
        }
        if (Array.isArray(res.presets)) filterPresetsCache = res.presets;
        if (activeFilterPresetId === deletingId) activeFilterPresetId = null;
        draftSelectedPresetId = "";
        if (filterPresetDeleteConfirm) filterPresetDeleteConfirm.hidden = true;
        renderFilterPresetSelect();
        renderIdlePresetChips();
        setFilterPresetStatus("保存済み条件を削除しました。");
    });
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
        if (event.key !== "Escape") return;
        if (settingsModal && !settingsModal.hidden) {
            closeSettingsModal();
        } else if (saveMylistModal && !saveMylistModal.hidden) {
            closeSaveMylistModal();
        } else if (mylistManagerModal && !mylistManagerModal.hidden) {
            closeMylistManagerModal();
        } else if (filterModal && !filterModal.hidden) {
            closeFilterModal();
        }
    });
}

// --- マイリスト機能（複数マイリスト保存・管理・アプリ内再生） ---
function getTrackKey(track) {
    if (!track) return null;
    if (track.trackKey) return String(track.trackKey);
    if (track.songId != null && track.songId !== "") return `song:${Number(track.songId)}`;
    if (track.youtube_videoId) return `yt:${String(track.youtube_videoId).trim()}`;
    if (track.niconico_videoId) return `nico:${String(track.niconico_videoId).trim()}`;
    return null;
}

function getMylistIdsContainingTrack(track) {
    const key = getTrackKey(track);
    if (!key) return [];
    return mylistsCache
        .filter((ml) => Array.isArray(ml.tracks) && ml.tracks.some((tr) => getTrackKey(tr) === key))
        .map((ml) => ml.id);
}

function updateMylistsBadge() {
    if (!mylistsTotalBadge) return;
    const count = mylistsCache.length;
    mylistsTotalBadge.textContent = String(count);
    mylistsTotalBadge.hidden = count === 0;
}

function updateSaveToMylistButton() {
    if (!saveToMylistButton) return;
    const song = playlist[currentIndex];
    if (!song || !getTrackKey(song)) {
        saveToMylistButton.hidden = true;
        saveToMylistButton.classList.remove("saved");
        return;
    }
    const savedIds = getMylistIdsContainingTrack(song);
    saveToMylistButton.hidden = false;
    if (savedIds.length > 0) {
        saveToMylistButton.classList.add("saved");
        saveToMylistButton.textContent = `マイリスト保存済み (${savedIds.length})`;
    } else {
        saveToMylistButton.classList.remove("saved");
        saveToMylistButton.textContent = "マイリストに保存";
    }
}

async function loadMylists() {
    try {
        await nativeApi.waitUntilReady();
        const list = await nativeApi.getMylists();
        if (Array.isArray(list)) {
            mylistsCache = list;
            updateMylistsBadge();
            updateSaveToMylistButton();
        }
    } catch (e) {
        console.error("マイリストの読み込みに失敗しました:", e);
    }
    return mylistsCache;
}

function setSaveMylistError(message) {
    if (!saveMylistError) return;
    if (message) {
        saveMylistError.textContent = message;
        saveMylistError.hidden = false;
    } else {
        saveMylistError.textContent = "";
        saveMylistError.hidden = true;
    }
}

function renderSaveMylistChecklist() {
    if (!saveMylistList) return;
    saveMylistList.innerHTML = "";
    const isEmpty = mylistsCache.length === 0;
    if (saveMylistEmpty) saveMylistEmpty.hidden = !isEmpty;

    for (const ml of mylistsCache) {
        const label = document.createElement("label");
        label.className = "save-mylist-item";

        const left = document.createElement("span");
        left.className = "save-mylist-item-left";

        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.value = ml.id;
        cb.checked = saveModalCheckedIds.has(ml.id);
        cb.addEventListener("change", () => {
            if (cb.checked) {
                saveModalCheckedIds.add(ml.id);
            } else {
                saveModalCheckedIds.delete(ml.id);
            }
        });

        const nameSpan = document.createElement("span");
        nameSpan.className = "save-mylist-item-name";
        nameSpan.textContent = ml.name;

        left.appendChild(cb);
        left.appendChild(nameSpan);

        const countSpan = document.createElement("span");
        countSpan.className = "save-mylist-item-count";
        const trackCount = Array.isArray(ml.tracks) ? ml.tracks.length : 0;
        countSpan.textContent = `${trackCount}曲`;

        label.appendChild(left);
        label.appendChild(countSpan);
        saveMylistList.appendChild(label);
    }
}

async function openSaveMylistModal(track) {
    if (!saveMylistModal || !track || isLoadingPlaylist) return;
    await loadMylists();
    saveModalTargetTrack = { ...track };
    saveModalCheckedIds = new Set(getMylistIdsContainingTrack(track));
    if (saveMylistTrackTitle) saveMylistTrackTitle.textContent = track.musicName || "（不明のタイトル）";
    if (saveMylistTrackArtist) saveMylistTrackArtist.textContent = track.artistName || "（不明のアーティスト）";
    if (saveMylistNewNameInput) saveMylistNewNameInput.value = "";
    setSaveMylistError(null);
    renderSaveMylistChecklist();
    saveMylistModal.hidden = false;
}

function closeSaveMylistModal() {
    if (!saveMylistModal) return;
    setSaveMylistError(null);
    saveMylistModal.hidden = true;
    saveModalTargetTrack = null;
}

async function createMylistFromSaveModal() {
    if (!saveMylistNewNameInput) return;
    setSaveMylistError(null);
    const name = String(saveMylistNewNameInput.value || "").trim();
    if (!name) {
        setSaveMylistError("マイリスト名を入力してください。");
        return;
    }
    const res = await nativeApi.createMylist(name);
    if (!res || !res.ok) {
        setSaveMylistError(res?.error || "マイリストの作成に失敗しました。");
        return;
    }
    if (Array.isArray(res.mylists)) mylistsCache = res.mylists;
    if (res.mylist && res.mylist.id) {
        saveModalCheckedIds.add(res.mylist.id);
    }
    saveMylistNewNameInput.value = "";
    updateMylistsBadge();
    renderSaveMylistChecklist();
}

async function applySaveMylistModal() {
    if (!saveModalTargetTrack) return;
    setSaveMylistError(null);
    const res = await nativeApi.setTrackMylists(saveModalTargetTrack, Array.from(saveModalCheckedIds));
    if (!res || !res.ok) {
        setSaveMylistError(res?.error || "マイリストへの保存に失敗しました。");
        return;
    }
    if (Array.isArray(res.mylists)) mylistsCache = res.mylists;
    updateMylistsBadge();
    updateSaveToMylistButton();
    if (mylistManagerModal && !mylistManagerModal.hidden) {
        renderMylistManager();
    }
    closeSaveMylistModal();
}

function setMylistManagerError(message) {
    if (!mylistManagerError) return;
    if (message) {
        mylistManagerError.textContent = message;
        mylistManagerError.hidden = false;
    } else {
        mylistManagerError.textContent = "";
        mylistManagerError.hidden = true;
    }
}

function hideMylistInlineEditors() {
    if (mylistRenameForm) mylistRenameForm.hidden = true;
    if (mylistTitleView) mylistTitleView.hidden = false;
    if (mylistDeleteConfirm) mylistDeleteConfirm.hidden = true;
}

function renderMylistManager() {
    if (!mylistSidebarList || !mylistDetailEmpty || !mylistDetailContent) return;

    if (selectedMylistId && !mylistsCache.some((ml) => ml.id === selectedMylistId)) {
        selectedMylistId = null;
    }
    if (!selectedMylistId && mylistsCache.length > 0) {
        selectedMylistId = mylistsCache[0].id;
    }

    // 左ペイン描画
    mylistSidebarList.innerHTML = "";
    if (mylistSidebarEmpty) mylistSidebarEmpty.hidden = mylistsCache.length > 0;

    for (const ml of mylistsCache) {
        const li = document.createElement("li");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = ml.id === selectedMylistId ? "mylist-sidebar-item active" : "mylist-sidebar-item";
        btn.addEventListener("click", () => {
            selectedMylistId = ml.id;
            setMylistManagerError(null);
            hideMylistInlineEditors();
            renderMylistManager();
        });

        const nameSpan = document.createElement("span");
        nameSpan.className = "mylist-sidebar-name";
        nameSpan.textContent = ml.name;

        const countSpan = document.createElement("span");
        countSpan.className = "mylist-sidebar-count";
        countSpan.textContent = `${Array.isArray(ml.tracks) ? ml.tracks.length : 0}曲`;

        btn.appendChild(nameSpan);
        btn.appendChild(countSpan);
        li.appendChild(btn);
        mylistSidebarList.appendChild(li);
    }

    // 右ペイン描画
    const selected = mylistsCache.find((ml) => ml.id === selectedMylistId) || null;
    if (!selected) {
        mylistDetailEmpty.hidden = false;
        mylistDetailContent.hidden = true;
        return;
    }

    mylistDetailEmpty.hidden = true;
    mylistDetailContent.hidden = false;

    const tracks = Array.isArray(selected.tracks) ? selected.tracks : [];
    if (mylistDetailTitle) mylistDetailTitle.textContent = selected.name;
    if (mylistDetailCount) mylistDetailCount.textContent = `${tracks.length}曲`;
    if (mylistPlayOrderButton) mylistPlayOrderButton.disabled = tracks.length === 0;
    if (mylistPlayShuffleButton) mylistPlayShuffleButton.disabled = tracks.length === 0;

    if (mylistTracksEmpty) mylistTracksEmpty.hidden = tracks.length > 0;
    if (mylistTracksList) {
        mylistTracksList.innerHTML = "";
        for (let i = 0; i < tracks.length; i++) {
            const tr = tracks[i];
            const li = document.createElement("li");
            li.className = "mylist-track-row";

            const idxSpan = document.createElement("span");
            idxSpan.className = "mylist-track-index";
            idxSpan.textContent = String(i + 1);

            const infoDiv = document.createElement("div");
            infoDiv.className = "mylist-track-info";

            const titleDiv = document.createElement("div");
            titleDiv.className = "mylist-track-title";
            titleDiv.textContent = tr.musicName || "（不明のタイトル）";

            const metaDiv = document.createElement("div");
            metaDiv.className = "mylist-track-meta";

            const artistSpan = document.createElement("span");
            artistSpan.className = "mylist-track-artist";
            artistSpan.textContent = tr.artistName || "（不明のアーティスト）";

            const pill = document.createElement("span");
            const isYt = tr.service === "Youtube";
            pill.className = `playlist-item-pill ${isYt ? "youtube" : "niconico"}`;
            pill.textContent = isYt ? "YT" : "ニコ";

            metaDiv.appendChild(pill);
            metaDiv.appendChild(artistSpan);
            infoDiv.appendChild(titleDiv);
            infoDiv.appendChild(metaDiv);

            const actionsDiv = document.createElement("div");
            actionsDiv.className = "mylist-track-actions";

            const playBtn = document.createElement("button");
            playBtn.type = "button";
            playBtn.className = "btn btn-primary btn-xs";
            playBtn.textContent = "再生";
            playBtn.addEventListener("click", () => {
                startMylistPlayback(selected, { shuffle: false, startIndex: i });
            });
            actionsDiv.appendChild(playBtn);

            const safeYtId = sanitizeYouTubeVideoId(tr.youtube_videoId);
            if (safeYtId) {
                const ytBtn = document.createElement("button");
                ytBtn.type = "button";
                ytBtn.className = "btn btn-secondary btn-xs";
                ytBtn.textContent = "YT";
                ytBtn.title = "YouTubeで開く";
                ytBtn.addEventListener("click", () => nativeApi.openUrl(`https://youtu.be/${safeYtId}`));
                actionsDiv.appendChild(ytBtn);
            }
            const safeNicoId = sanitizeNicoVideoId(tr.niconico_videoId);
            if (safeNicoId) {
                const nicoBtn = document.createElement("button");
                nicoBtn.type = "button";
                nicoBtn.className = "btn btn-secondary btn-xs";
                nicoBtn.textContent = "ニコ";
                nicoBtn.title = "ニコニコ動画で開く";
                nicoBtn.addEventListener("click", () => nativeApi.openUrl(`https://nico.ms/${safeNicoId}`));
                actionsDiv.appendChild(nicoBtn);
            }
            if (tr.songId != null && Number.isInteger(Number(tr.songId))) {
                const vdbBtn = document.createElement("button");
                vdbBtn.type = "button";
                vdbBtn.className = "btn btn-secondary btn-xs";
                vdbBtn.textContent = "VocaDB";
                vdbBtn.title = "VocaDBで開く";
                vdbBtn.addEventListener("click", () => nativeApi.openUrl(`https://vocadb.net/S/${Number(tr.songId)}`));
                actionsDiv.appendChild(vdbBtn);
            }

            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "btn btn-danger-ghost btn-xs";
            delBtn.textContent = "削除";
            delBtn.addEventListener("click", async () => {
                const key = getTrackKey(tr);
                if (!key) return;
                setMylistManagerError(null);
                const res = await nativeApi.removeTrackFromMylist(selected.id, key);
                if (!res || !res.ok) {
                    setMylistManagerError(res?.error || "楽曲の削除に失敗しました。");
                    return;
                }
                if (Array.isArray(res.mylists)) mylistsCache = res.mylists;
                updateMylistsBadge();
                updateSaveToMylistButton();
                renderMylistManager();
            });
            actionsDiv.appendChild(delBtn);

            li.appendChild(idxSpan);
            li.appendChild(infoDiv);
            li.appendChild(actionsDiv);
            mylistTracksList.appendChild(li);
        }
    }
}

async function openMylistManagerModal() {
    if (!mylistManagerModal || isLoadingPlaylist) return;
    setMylistManagerError(null);
    hideMylistInlineEditors();
    if (mylistCreateInput) mylistCreateInput.value = "";
    await loadMylists();
    renderMylistManager();
    mylistManagerModal.hidden = false;
}

function closeMylistManagerModal() {
    if (!mylistManagerModal) return;
    setMylistManagerError(null);
    hideMylistInlineEditors();
    mylistManagerModal.hidden = true;
}

async function createMylistFromManager() {
    if (!mylistCreateInput) return;
    setMylistManagerError(null);
    const name = String(mylistCreateInput.value || "").trim();
    if (!name) {
        setMylistManagerError("マイリスト名を入力してください。");
        return;
    }
    const res = await nativeApi.createMylist(name);
    if (!res || !res.ok) {
        setMylistManagerError(res?.error || "マイリストの作成に失敗しました。");
        return;
    }
    if (Array.isArray(res.mylists)) mylistsCache = res.mylists;
    if (res.mylist && res.mylist.id) {
        selectedMylistId = res.mylist.id;
    }
    mylistCreateInput.value = "";
    hideMylistInlineEditors();
    updateMylistsBadge();
    renderMylistManager();
}

function shuffleTracksCopy(items) {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

async function startMylistPlayback(mylist, { shuffle = false, startIndex = 0 } = {}) {
    if (!navigator.onLine) {
        alert("インターネットに接続されていません。接続を確認してください。");
        return;
    }
    if (!mylist || !Array.isArray(mylist.tracks) || mylist.tracks.length === 0) {
        return;
    }

    let prepared = mylist.tracks.map((tr) => ({
        songId: tr.songId ?? null,
        songType: tr.songType ?? null,
        musicName: tr.musicName || "（不明のタイトル）",
        artistName: tr.artistName || "（不明のアーティスト）",
        service: tr.service === "NicoNicoDouga" ? "NicoNicoDouga" : "Youtube",
        youtube_videoId: tr.youtube_videoId || null,
        youtube_views: tr.youtube_views ?? null,
        niconico_videoId: tr.niconico_videoId || null,
        niconico_views: tr.niconico_views ?? null,
        niconico_views_is_realtime: Boolean(tr.niconico_views_is_realtime),
        niconico_needs_view_filter: false,
    }));

    if (shuffle) {
        prepared = shuffleTracksCopy(prepared);
    } else if (startIndex > 0 && startIndex < prepared.length) {
        prepared = [...prepared.slice(startIndex), ...prepared.slice(0, startIndex)];
    }

    closeMylistManagerModal();

    const gen = ++playlistGeneration;
    clearNicoClickTimer();
    stopSeekbarPolling();
    currentPlayToken++;
    currentNicoFrame = null;
    exitNicoStartupUI();
    pendingYouTubeId = null;
    finalCheckIndex = -1;
    isAllChecked = false;
    isAdvancing = false;
    isPlaying = false;
    isPaused = false;
    activePlaylistSourceLabel = `マイリスト「${mylist.name}」`;

    if (ytPlayer && isYtReady && typeof ytPlayer.stopVideo === "function") {
        ytPlayer.stopVideo();
    }
    const nicoContainer = document.getElementById("nico-container");
    if (nicoContainer) nicoContainer.innerHTML = "";

    if (nextButton) nextButton.disabled = false;
    setPlaylistLoadingState(true);
    setStatusMessage(`マイリスト「${mylist.name}」の楽曲を確認しています...`);
    renderPlaylist();

    try {
        await nativeApi.waitUntilReady();
        if (gen !== playlistGeneration) return;

        playlist = prepared;
        await ensureTrackChecked(0, gen);
        if (gen !== playlistGeneration) return;

        if (!playlist || playlist.length === 0 || finalCheckIndex < 0) {
            activePlaylistSourceLabel = null;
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
            setPlaylistLoadingState(false);
        }
    }
}

// マイリスト関連イベントリスナー
if (openMylistsButton) {
    openMylistsButton.addEventListener("click", () => openMylistManagerModal());
}
if (saveToMylistButton) {
    saveToMylistButton.addEventListener("click", () => {
        const song = playlist[currentIndex];
        if (song) openSaveMylistModal(song);
    });
}
if (saveMylistCloseX) saveMylistCloseX.addEventListener("click", () => closeSaveMylistModal());
if (saveMylistCancelButton) saveMylistCancelButton.addEventListener("click", () => closeSaveMylistModal());
if (saveMylistCreateButton) saveMylistCreateButton.addEventListener("click", () => createMylistFromSaveModal());
if (saveMylistApplyButton) saveMylistApplyButton.addEventListener("click", () => applySaveMylistModal());
if (saveMylistNewNameInput) {
    saveMylistNewNameInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            createMylistFromSaveModal();
        }
    });
}
if (saveMylistModal) {
    saveMylistModal.addEventListener("click", (event) => {
        if (event.target === saveMylistModal) closeSaveMylistModal();
    });
}

if (mylistManagerCloseX) mylistManagerCloseX.addEventListener("click", () => closeMylistManagerModal());
if (mylistManagerModal) {
    mylistManagerModal.addEventListener("click", (event) => {
        if (event.target === mylistManagerModal) closeMylistManagerModal();
    });
}
if (mylistCreateButton) mylistCreateButton.addEventListener("click", () => createMylistFromManager());
if (mylistCreateInput) {
    mylistCreateInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            createMylistFromManager();
        }
    });
}
if (mylistPlayOrderButton) {
    mylistPlayOrderButton.addEventListener("click", () => {
        const selected = mylistsCache.find((ml) => ml.id === selectedMylistId);
        if (selected) startMylistPlayback(selected, { shuffle: false, startIndex: 0 });
    });
}
if (mylistPlayShuffleButton) {
    mylistPlayShuffleButton.addEventListener("click", () => {
        const selected = mylistsCache.find((ml) => ml.id === selectedMylistId);
        if (selected) startMylistPlayback(selected, { shuffle: true, startIndex: 0 });
    });
}
if (mylistRenameButton) {
    mylistRenameButton.addEventListener("click", () => {
        const selected = mylistsCache.find((ml) => ml.id === selectedMylistId);
        if (!selected) return;
        setMylistManagerError(null);
        if (mylistDeleteConfirm) mylistDeleteConfirm.hidden = true;
        if (mylistTitleView) mylistTitleView.hidden = true;
        if (mylistRenameForm) mylistRenameForm.hidden = false;
        if (mylistRenameInput) {
            mylistRenameInput.value = selected.name;
            if (typeof mylistRenameInput.focus === "function") mylistRenameInput.focus();
        }
    });
}
if (mylistRenameCancelButton) {
    mylistRenameCancelButton.addEventListener("click", () => {
        setMylistManagerError(null);
        hideMylistInlineEditors();
    });
}
async function submitMylistRename() {
    if (!selectedMylistId || !mylistRenameInput) return;
    setMylistManagerError(null);
    const res = await nativeApi.renameMylist(selectedMylistId, mylistRenameInput.value);
    if (!res || !res.ok) {
        setMylistManagerError(res?.error || "マイリスト名の変更に失敗しました。");
        return;
    }
    if (Array.isArray(res.mylists)) mylistsCache = res.mylists;
    hideMylistInlineEditors();
    updateMylistsBadge();
    renderMylistManager();
}
if (mylistRenameSaveButton) mylistRenameSaveButton.addEventListener("click", () => submitMylistRename());
if (mylistRenameInput) {
    mylistRenameInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            submitMylistRename();
        }
    });
}
if (mylistDeleteButton) {
    mylistDeleteButton.addEventListener("click", () => {
        const selected = mylistsCache.find((ml) => ml.id === selectedMylistId);
        if (!selected) return;
        setMylistManagerError(null);
        if (mylistRenameForm) mylistRenameForm.hidden = true;
        if (mylistTitleView) mylistTitleView.hidden = false;
        if (mylistDeleteConfirmText) {
            mylistDeleteConfirmText.textContent = `マイリスト「${selected.name}」を削除しますか？`;
        }
        if (mylistDeleteConfirm) mylistDeleteConfirm.hidden = false;
    });
}
if (mylistDeleteCancelButton) {
    mylistDeleteCancelButton.addEventListener("click", () => {
        if (mylistDeleteConfirm) mylistDeleteConfirm.hidden = true;
    });
}
if (mylistDeleteConfirmButton) {
    mylistDeleteConfirmButton.addEventListener("click", async () => {
        if (!selectedMylistId) return;
        setMylistManagerError(null);
        const res = await nativeApi.deleteMylist(selectedMylistId);
        if (!res || !res.ok) {
            setMylistManagerError(res?.error || "マイリストの削除に失敗しました。");
            return;
        }
        if (Array.isArray(res.mylists)) mylistsCache = res.mylists;
        selectedMylistId = mylistsCache.length > 0 ? mylistsCache[0].id : null;
        hideMylistInlineEditors();
        updateMylistsBadge();
        updateSaveToMylistButton();
        renderMylistManager();
    });
}

// --- 設定モーダル（YouTube API キー管理） ---
function setSettingsError(message) {
    if (!settingsErrorElement) return;
    if (message) {
        settingsErrorElement.textContent = message;
        settingsErrorElement.hidden = false;
    } else {
        settingsErrorElement.textContent = "";
        settingsErrorElement.hidden = true;
    }
}

function setSettingsStatusBanner(message) {
    if (!settingsStatusBanner) return;
    if (message) {
        settingsStatusBanner.textContent = message;
        settingsStatusBanner.hidden = false;
    } else {
        settingsStatusBanner.textContent = "";
        settingsStatusBanner.hidden = true;
    }
}

function renderApiKeyStatus(status) {
    const configured = Boolean(status && status.configured);
    isApiKeyConfigured = configured;
    updatePlayButtonState();
    if (settingsWarnDot) {
        settingsWarnDot.hidden = configured;
    }
    if (settingsClearButton) {
        settingsClearButton.disabled = !Boolean(status && status.hasSavedKey);
    }
    if (!settingsApiStatusElement) return;

    settingsApiStatusElement.classList.toggle("configured", configured);
    settingsApiStatusElement.classList.toggle("missing", !configured);

    if (!configured) {
        settingsApiStatusElement.textContent = "未設定（YouTube の再生数取得・再生には API キーが必要です）";
    } else if (status.source === "settings") {
        settingsApiStatusElement.textContent = `設定済み（アプリ設定）: ${status.masked || "****"}`;
    } else {
        settingsApiStatusElement.textContent = `設定済み（.env / 環境変数）: ${status.masked || "****"}`;
    }
}

async function loadApiKeyStatus() {
    try {
        await nativeApi.waitUntilReady();
        const status = await nativeApi.getApiKeyStatus();
        renderApiKeyStatus(status);
        return status;
    } catch (e) {
        console.error("API キー設定状況の取得に失敗しました:", e);
        return null;
    }
}

async function loadAppVersion() {
    try {
        await nativeApi.waitUntilReady();
        const version = await nativeApi.getAppVersion();
        if (settingsAppVersionElement) {
            const clean = String(version || "").trim();
            settingsAppVersionElement.textContent = clean ? `v${clean}` : "-";
        }
        return version;
    } catch (e) {
        console.error("アプリバージョンの取得に失敗しました:", e);
        return "";
    }
}

async function openSettingsModal() {
    if (!settingsModal || isLoadingPlaylist) return;
    setSettingsError(null);
    setSettingsStatusBanner(null);
    if (settingsYtApiKeyInput) settingsYtApiKeyInput.value = "";
    settingsModal.hidden = false;
    await loadApiKeyStatus();
}

function closeSettingsModal() {
    if (!settingsModal) return;
    setSettingsError(null);
    setSettingsStatusBanner(null);
    if (settingsYtApiKeyInput) settingsYtApiKeyInput.value = "";
    settingsModal.hidden = true;
}

async function saveSettingsApiKey() {
    if (!settingsYtApiKeyInput) return;
    setSettingsError(null);
    setSettingsStatusBanner(null);
    const key = String(settingsYtApiKeyInput.value || "").trim();
    if (!key) {
        setSettingsError("YouTube Data API v3 キーを入力してください。");
        return;
    }
    const res = await nativeApi.saveYoutubeApiKey(key);
    if (!res || !res.ok) {
        setSettingsError(res?.error || "API キーの保存に失敗しました。");
        return;
    }
    settingsYtApiKeyInput.value = "";
    if (res.status) renderApiKeyStatus(res.status);
    setSettingsStatusBanner("YouTube API キーを保存しました。");
}

async function clearSettingsApiKey() {
    setSettingsError(null);
    setSettingsStatusBanner(null);
    const res = await nativeApi.clearYoutubeApiKey();
    if (!res || !res.ok) {
        setSettingsError(res?.error || "保存キーの削除に失敗しました。");
        return;
    }
    if (res.status) renderApiKeyStatus(res.status);
    setSettingsStatusBanner("保存済みの API キーを削除しました。");
}

if (openSettingsButton) {
    openSettingsButton.addEventListener("click", () => openSettingsModal());
}
if (openSettingsFromBannerButton) {
    openSettingsFromBannerButton.addEventListener("click", () => openSettingsModal());
}
if (settingsCloseX) settingsCloseX.addEventListener("click", () => closeSettingsModal());
if (settingsCancelButton) settingsCancelButton.addEventListener("click", () => closeSettingsModal());
if (settingsSaveButton) settingsSaveButton.addEventListener("click", () => saveSettingsApiKey());
if (settingsClearButton) settingsClearButton.addEventListener("click", () => clearSettingsApiKey());
if (settingsYtApiKeyInput) {
    settingsYtApiKeyInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            saveSettingsApiKey();
        }
    });
}
if (settingsModal) {
    settingsModal.addEventListener("click", (event) => {
        if (event.target === settingsModal) closeSettingsModal();
    });
}

// Android 端末の戻るボタン用フック（モーダルが開いていれば閉じて true を返す）
window.handleAndroidBack = () => {
    if (settingsModal && !settingsModal.hidden) {
        closeSettingsModal();
        return true;
    }
    if (filterModal && !filterModal.hidden) {
        closeFilterModal();
        return true;
    }
    if (saveMylistModal && !saveMylistModal.hidden) {
        closeSaveMylistModal();
        return true;
    }
    if (mylistManagerModal && !mylistManagerModal.hidden) {
        closeMylistManagerModal();
        return true;
    }
    if (confirmModal && !confirmModal.hidden) {
        confirmModal.hidden = true;
        return true;
    }
    return false;
};

// Android 専用ニコニコプレイヤーモジュールが読み込まれている場合のみ接続
const _nicoAndroidPlayer = getNicoAndroidPlayer();
if (_nicoAndroidPlayer && typeof _nicoAndroidPlayer.init === "function") {
    _nicoAndroidPlayer.init({
        getCurrentPlayToken: () => currentPlayToken,
        onDebug: (...args) => printDebug(...args),
        onPlaying: () => {
            isPaused = false;
            clearNicoClickTimer();
            exitNicoStartupUI();
            updatePlayPauseButtonVisual();
        },
        onPaused: () => {
            isPaused = true;
            updatePlayPauseButtonVisual();
        },
        onEnded: () => {
            nextSong();
        },
    });
}

// 初期描画
renderFilterSummary();
renderPlaylist();
updatePlayButtonState();
updateSeekbarVisual(0, 0);
updatePlayPauseButtonVisual();
loadVoicebanks();
loadMylists();
loadFilterPresets();
loadApiKeyStatus();
loadAppVersion();
