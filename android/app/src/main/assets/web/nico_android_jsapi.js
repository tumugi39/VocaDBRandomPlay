// Android WebView 専用: ニコニコ動画埋め込みプレイヤー非公開 JS API (jsapi=1) 制御モジュール
// PC 版 (web/script.js) からは分離し、Android の LocalWebServer 経由でのみ読み込む。
(function attachNicoAndroidPlayer() {
    const NICO_EMBED_ORIGIN = "https://embed.nicovideo.jp";

    const state = {
        activePlayerId: null,
        activePlayToken: -1,
        iframe: null,
        status: "idle",
        hasStarted: false,
        endedFired: false,
        currentTime: 0,
        duration: 0,
        timeScale: 1,
    };

    let callbacks = {
        getCurrentPlayToken: () => -1,
        onDebug: () => {},
        onPlaying: () => {},
        onPaused: () => {},
        onEnded: () => {},
    };
    let listenerBound = false;

    function reset() {
        state.activePlayerId = null;
        state.activePlayToken = -1;
        state.iframe = null;
        state.status = "idle";
        state.hasStarted = false;
        state.endedFired = false;
        state.currentTime = 0;
        state.duration = 0;
        state.timeScale = 1;
    }

    function postCommand(eventName, data = null) {
        if (!state.iframe || !state.iframe.contentWindow || !state.activePlayerId) {
            return false;
        }
        try {
            const msg = {
                eventName,
                sourceConnectorType: 1,
                playerId: state.activePlayerId,
            };
            if (data !== null) msg.data = data;
            state.iframe.contentWindow.postMessage(msg, NICO_EMBED_ORIGIN);
            return true;
        } catch (_) {
            return false;
        }
    }

    function handleMessage(event) {
        if (!window.VocaDBAndroid) return;
        if (event.origin !== NICO_EMBED_ORIGIN) return;
        const payload = event.data;
        if (!payload || typeof payload !== "object") return;
        if (!state.activePlayerId) return;
        if (
            payload.playerId != null &&
            String(payload.playerId) !== "" &&
            String(payload.playerId) !== state.activePlayerId
        ) {
            return;
        }
        if (state.activePlayToken !== callbacks.getCurrentPlayToken()) return;

        const { eventName, data } = payload;
        if (eventName && eventName !== "playerMetadataChange") {
            callbacks.onDebug("Android nico postMessage:", eventName, data || "");
        }
        if (eventName === "loadComplete") {
            if (!state.hasStarted) {
                postCommand("play");
            }
        } else if (eventName === "playerStatusChange" && data) {
            const st = Number(data.playerStatus);
            if (st === 1) {
                state.status = "loading";
            } else if (st === 2) {
                state.status = "playing";
                state.hasStarted = true;
                callbacks.onPlaying();
            } else if (st === 3) {
                state.status = "paused";
                callbacks.onPaused();
            } else if (st === 4) {
                state.status = "stopped";
                if (!state.endedFired && state.activePlayToken === callbacks.getCurrentPlayToken()) {
                    state.endedFired = true;
                    callbacks.onEnded();
                }
            }
        } else if (eventName === "playerMetadataChange" && data) {
            const rawDur = Number(data.duration);
            const rawCur = Number(data.currentTime);
            if (Number.isFinite(rawDur) && rawDur > 0) {
                state.timeScale = rawDur > 36000 ? 1000 : 1;
                state.duration = rawDur / state.timeScale;
            }
            if (Number.isFinite(rawCur) && rawCur >= 0) {
                state.currentTime = rawCur / state.timeScale;
            }
        }
    }

    function init(nextCallbacks = {}) {
        callbacks = {
            ...callbacks,
            ...nextCallbacks,
        };
        if (!listenerBound && typeof window.addEventListener === "function") {
            window.addEventListener("message", handleMessage);
            listenerBound = true;
        }
    }

    function mountIframe(iframe, safeVideoId, playToken) {
        const playerId = String(playToken);
        reset();
        state.activePlayerId = playerId;
        state.activePlayToken = playToken;
        state.iframe = iframe;
        iframe.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
        iframe.src = `${NICO_EMBED_ORIGIN}/watch/${safeVideoId}?jsapi=1&playerId=${playerId}`;
    }

    function play() {
        return postCommand("play");
    }

    function pause() {
        return postCommand("pause");
    }

    function seek(seconds) {
        const target = Math.max(0, Number(seconds) || 0) * state.timeScale;
        return postCommand("seek", { time: target });
    }

    function hasStarted() {
        return Boolean(state.hasStarted);
    }

    function getStartupState() {
        if (state.hasStarted || state.status === "playing") return "playing";
        if (state.status === "loading") return "loading";
        if (state.status === "paused") return "paused";
        return "idle";
    }

    function getPlaybackState() {
        return {
            status: state.status,
            currentTime: state.currentTime,
            duration: state.duration,
            canSeek: state.duration > 0,
        };
    }

    window.NicoAndroidPlayer = {
        init,
        reset,
        mountIframe,
        play,
        pause,
        seek,
        hasStarted,
        getStartupState,
        getPlaybackState,
    };
})();
