import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const scriptPath = path.resolve(__dirname, "..", "web", "script.js");
const scriptSource = fs.readFileSync(scriptPath, "utf-8");

function makeFakeElement(id = "", tagName = "div") {
    const classes = new Set();
    const listeners = new Map();
    const children = [];
    const attrs = new Map();
    const el = {
        id,
        tagName: tagName.toUpperCase(),
        hidden: false,
        disabled: false,
        value: "",
        checked: false,
        textContent: "",
        innerHTML: "",
        title: "",
        srcdoc: "",
        src: "",
        style: {
            setProperty() {},
            removeProperty() {},
        },
        dataset: {},
        children,
        classList: {
            add: (...cls) => cls.forEach((c) => classes.add(c)),
            remove: (...cls) => cls.forEach((c) => classes.delete(c)),
            toggle: (c, force) => {
                if (force === undefined) {
                    if (classes.has(c)) classes.delete(c);
                    else classes.add(c);
                } else if (force) {
                    classes.add(c);
                } else {
                    classes.delete(c);
                }
            },
            contains: (c) => classes.has(c),
        },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        removeEventListener() {},
        dispatchEvent(evt) {
            const list = listeners.get(evt.type) || [];
            list.forEach((fn) => fn(evt));
        },
        appendChild(child) {
            children.push(child);
            return child;
        },
        removeChild(child) {
            const idx = children.indexOf(child);
            if (idx >= 0) children.splice(idx, 1);
            return child;
        },
        setAttribute(k, v) {
            attrs.set(k, String(v));
        },
        getAttribute(k) {
            return attrs.has(k) ? attrs.get(k) : null;
        },
        querySelector() {
            return null;
        },
        querySelectorAll() {
            return [];
        },
        getBoundingClientRect() {
            return { left: 0, top: 0, width: 640, height: 360 };
        },
        focus() {},
        scrollIntoView() {},
    };
    return el;
}

function createTestEnv(apiOverrides = {}) {
    const elements = new Map();
    const getEl = (id) => {
        if (!elements.has(id)) {
            const el = makeFakeElement(id);
            if (id.endsWith("-modal")) el.hidden = true;
            elements.set(id, el);
        }
        return elements.get(id);
    };

    const apiState = {
        keyStatus: { configured: false, source: "none", masked: "", hasSavedKey: false },
        savedKeys: [],
        clearedCount: 0,
        openedUrls: [],
    };

    const pywebviewApi = {
        debug_print() {},
        get_voicebanks: async () => [],
        get_mylists: async () => [],
        get_filter_presets: async () => [],
        get_api_key_status: async () => ({ ...apiState.keyStatus }),
        get_app_version: async () => "1.0.0",
        save_youtube_api_key: async (key) => {
            apiState.savedKeys.push(key);
            apiState.keyStatus = {
                configured: true,
                source: "settings",
                masked: "AIza****1234",
                hasSavedKey: true,
            };
            return { ok: true, status: { ...apiState.keyStatus }, error: null };
        },
        clear_youtube_api_key: async () => {
            apiState.clearedCount += 1;
            apiState.keyStatus = {
                configured: false,
                source: "none",
                masked: "",
                hasSavedKey: false,
            };
            return { ok: true, status: { ...apiState.keyStatus }, error: null };
        },
        on_play_current_song() {},
        prepare_nico_playback: async () => true,
        open_url: async (url) => {
            apiState.openedUrls.push(url);
            return true;
        },
        ...apiOverrides,
    };

    const document = {
        getElementById: (id) => getEl(id),
        querySelectorAll: () => [],
        querySelector: () => null,
        createElement: (tag) => makeFakeElement("", tag),
        createDocumentFragment: () => makeFakeElement("", "fragment"),
        addEventListener() {},
        head: makeFakeElement("head", "head"),
        body: makeFakeElement("body", "body"),
    };

    const windowObj = {
        pywebview: { api: pywebviewApi },
        addEventListener() {},
        removeEventListener() {},
        YT: undefined,
    };

    const context = {
        window: windowObj,
        document,
        console,
        setTimeout,
        clearTimeout,
        setInterval: () => 1,
        clearInterval() {},
        requestAnimationFrame: (fn) => fn(),
        Promise,
        Number,
        String,
        Boolean,
        Array,
        Object,
        Set,
        Map,
        Math,
        Date,
        RegExp,
        JSON,
        Error,
        parseInt,
        parseFloat,
        isNaN,
        isFinite,
    };
    context.globalThis = context;
    vm.createContext(context);
    vm.runInContext(scriptSource, context, { filename: "web/script.js" });
    return { context, elements, getEl, apiState };
}

async function runTests() {
    // 1. videoId サニタイズの検証
    {
        const { context } = createTestEnv();
        assert.equal(vm.runInContext('sanitizeNicoVideoId("sm9")', context), "sm9");
        assert.equal(vm.runInContext('sanitizeNicoVideoId("nm123456")', context), "nm123456");
        assert.equal(vm.runInContext('sanitizeNicoVideoId("so98765")', context), "so98765");
        assert.equal(vm.runInContext('sanitizeNicoVideoId(\'sm9"><script>alert(1)</script>\')', context), null);
        assert.equal(vm.runInContext('sanitizeNicoVideoId("../sm9")', context), null);
        assert.equal(vm.runInContext('sanitizeNicoVideoId("")', context), null);

        assert.equal(vm.runInContext('sanitizeYouTubeVideoId("dQw4w9WgXcQ")', context), "dQw4w9WgXcQ");
        assert.equal(vm.runInContext('sanitizeYouTubeVideoId("abc_DEF-123")', context), "abc_DEF-123");
        assert.equal(vm.runInContext('sanitizeYouTubeVideoId("short")', context), null);
        assert.equal(vm.runInContext('sanitizeYouTubeVideoId("dQw4w9WgXcQ?x=1")', context), null);
        assert.equal(vm.runInContext('sanitizeYouTubeVideoId("")', context), null);
        console.log("PASS: videoId sanitization");
    }

    // 2. 不正な videoId で playNicoNico が iframe を生成せず nextSong() を呼ぶこと
    {
        const { context, getEl } = createTestEnv();
        let nextCalled = 0;
        context.__testNext = () => { nextCalled += 1; };
        vm.runInContext(`
            nextSong = () => { __testNext(); };
            playNicoNico('sm9"><script>alert(1)</script>', 1);
        `, context);
        const container = getEl("nico-player-container");
        assert.equal(container.children.length, 0);
        assert.equal(nextCalled, 1);
        console.log("PASS: playNicoNico rejects malicious videoId without injecting srcdoc");
    }

    // 3. 設定モーダル（APIキー未設定時の再生ブロック・保存・削除・ロード中ロック）
    {
        let getNewPlaylistCalls = 0;
        const { context, getEl, apiState } = createTestEnv({
            get_new_playlist: async () => {
                getNewPlaylistCalls += 1;
                return { data: [], error: null, warnings: [] };
            },
        });
        await new Promise((r) => setTimeout(r, 20));

        // 初期状態は未設定なので警告ドット＆案内バナーが表示され、再生ボタンは無効
        const warnDot = getEl("settings-warn-dot");
        const banner = getEl("api-key-required-banner");
        const playBtn = getEl("play-button");
        assert.equal(warnDot.hidden, false);
        assert.equal(banner.hidden, false);
        assert.equal(playBtn.disabled, true);
        assert.equal(getEl("settings-app-version").textContent, "v1.0.0");

        // 未設定状態で startPlaylist を呼んでも get_new_playlist は呼ばれず設定モーダルが開く
        await vm.runInContext("startPlaylist()", context);
        assert.equal(getNewPlaylistCalls, 0);
        assert.equal(getEl("settings-modal").hidden, false);

        // API キー保存後は再生ボタン有効・警告バナー非表示
        getEl("settings-yt-api-key-input").value = "AIzaTestKey_0123456789";
        await vm.runInContext("saveSettingsApiKey()", context);
        assert.equal(apiState.savedKeys.length, 1);
        assert.equal(warnDot.hidden, true);
        assert.equal(banner.hidden, true);
        assert.equal(playBtn.disabled, false);
        assert.equal(getEl("settings-yt-api-key-input").value, "");

        // API キー削除後は再び再生ボタン無効・警告バナー表示
        await vm.runInContext("clearSettingsApiKey()", context);
        assert.equal(apiState.clearedCount, 1);
        assert.equal(warnDot.hidden, false);
        assert.equal(banner.hidden, false);
        assert.equal(playBtn.disabled, true);
        assert.equal(getEl("settings-app-version").textContent, "v1.0.0");

        // プレイリスト取得中ロック時は設定ボタン無効・解除後も未設定なら再生ボタン無効のまま
        vm.runInContext("setPlaylistLoadingState(true)", context);
        assert.equal(getEl("open-settings-button").disabled, true);
        getEl("settings-modal").hidden = true;
        await vm.runInContext("openSettingsModal()", context);
        assert.equal(getEl("settings-modal").hidden, true);

        vm.runInContext("setPlaylistLoadingState(false)", context);
        assert.equal(getEl("open-settings-button").disabled, false);
        assert.equal(playBtn.disabled, true);
        console.log("PASS: settings modal, API key playback block & loading lock");
    }

    // 4. プレイリスト末尾での「次の曲へ」ガード
    {
        const { context, getEl } = createTestEnv();
        vm.runInContext(`
            playlist = [
                { songId: 1, musicName: "Track 1", artistName: "A", service: "Youtube", youtube_videoId: "aaaaaaaaaaa" },
                { songId: 2, musicName: "Track 2", artistName: "B", service: "Youtube", youtube_videoId: "bbbbbbbbbbb" }
            ];
            currentIndex = 1;
            finalCheckIndex = 1;
            isAllChecked = true;
            updateNavigationButtons();
        `, context);
        assert.equal(getEl("next-button").disabled, true);
        assert.equal(getEl("prev-button").disabled, false);

        const idxAfter = vm.runInContext(`
            nextSong({ manual: true });
            currentIndex;
        `, context);
        assert.equal(idxAfter, 1);
        console.log("PASS: end-of-playlist navigation guard");
    }

    console.log("All frontend tests passed!");
}

runTests().catch((err) => {
    console.error(err);
    process.exit(1);
});
