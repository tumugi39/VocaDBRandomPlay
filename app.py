from __future__ import annotations

import socket
import threading
import concurrent.futures
import time
import datetime
import sys
import os
import json
import asyncio
import urllib.request
from urllib.parse import urlparse
import webbrowser
from server import run_server
from mylist_store import MylistStore
from filter_preset_store import FilterPresetStore
from settings_store import SettingsStore
from version import APP_VERSION
from vocadb_api import (
    VocaDBSearchParams,
    create_music_playlist,
    get_selectable_voicebanks,
    isPlayable_nicovideo_embed_html,
)
import webview

HAS_WINRT_MEDIA_CONTROL = False
GlobalSystemMediaTransportControlsSessionManager = None
GlobalSystemMediaTransportControlsSessionPlaybackStatus = None
STATUS_MAP: dict = {}

if sys.platform == "win32":
    try:
        from winrt.windows.media.control import (
            GlobalSystemMediaTransportControlsSessionManager,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus,
        )
        HAS_WINRT_MEDIA_CONTROL = True
        # 再生状態の数値（Enum）を分かりやすい文字に変換する辞書
        STATUS_MAP = {
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.CLOSED: "終了",
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.OPENED: "準備完了",
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.CHANGING: "切り替え中",
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.STOPPED: "停止",
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.PLAYING: "再生中",
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.PAUSED: "一時停止",
        }
    except ImportError as e:
        print(f"[警告] winrt.windows.media.control の読み込みに失敗しました: {e}")

ALLOWED_EXTERNAL_HOSTS = frozenset({
    "youtu.be",
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "nico.ms",
    "nicovideo.jp",
    "www.nicovideo.jp",
    "vocadb.net",
    "www.vocadb.net",
})

WINDOW_TITLE = "VocaDB Random Play"


def configure_console_encoding() -> None:
    """Windows / PyInstaller 環境で cp932 出力時の UnicodeEncodeError を防ぐ"""
    for stream in (sys.stdout, sys.stderr):
        if stream is None or not hasattr(stream, "reconfigure"):
            continue
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            try:
                stream.reconfigure(errors="replace")
            except Exception:
                pass


def safe_print(*args, **kwargs) -> None:
    """stdout が None (--windowed) や cp932 の環境でも例外を出さずにログ出力する"""
    target = kwargs.get("file", sys.stdout)
    if target is None:
        return
    try:
        print(*args, **kwargs)
    except UnicodeEncodeError:
        sep = kwargs.get("sep", " ")
        end = kwargs.get("end", "\n")
        flush = kwargs.get("flush", False)
        text = sep.join(str(a) for a in args) + end
        encoding = getattr(target, "encoding", None) or "utf-8"
        safe_text = text.encode(encoding, errors="replace").decode(encoding, errors="replace")
        try:
            target.write(safe_text)
            if flush:
                target.flush()
        except Exception:
            pass
    except Exception:
        pass

class PlayerApi:
    def __init__(self, stop_event: threading.Event | None = None):
        self._window = None
        self._watcher = None
        self._stop_event = stop_event
        self._mylist_store = MylistStore()
        self._filter_preset_store = FilterPresetStore()
        self._settings_store = SettingsStore()

    def _call_cdp(self, method: str, params: dict, timeout: float = 5.0) -> str:
        native = getattr(self._window, "native", None)
        browser = getattr(native, "browser", None)
        webview_ctrl = getattr(native, "webview", None)
        scheduler = getattr(browser, "syncContextTaskScheduler", None)

        if webview_ctrl is None or browser is None:
            raise RuntimeError("WebView2 コントロールを取得できません")
        if getattr(webview_ctrl, "IsDisposed", False):
            raise RuntimeError("WebView2 コントロールは既に破棄されています")

        import clr  # type: ignore[import-not-found]
        from System import Action, Func, Object, String  # type: ignore[import-not-found]
        from System.Threading.Tasks import Task  # type: ignore[import-not-found]

        params_json = json.dumps(params)
        semaphore = threading.Semaphore(0)
        result_box = {"result": None, "error": None}

        def _on_done(task):
            try:
                if task.IsFaulted:
                    result_box["error"] = str(task.Exception)
                elif task.IsCanceled:
                    result_box["error"] = "CDP task canceled"
                else:
                    result_box["result"] = task.Result
            except Exception as e:
                result_box["error"] = str(e)
            finally:
                semaphore.release()

        def _invoke_on_ui():
            try:
                core = webview_ctrl.CoreWebView2
                if core is None:
                    result_box["error"] = "CoreWebView2 が初期化されていません"
                    semaphore.release()
                    return None
                task = core.CallDevToolsProtocolMethodAsync(method, params_json)
                if scheduler is not None:
                    task.ContinueWith(Action[Task[String]](_on_done), scheduler)
                else:
                    task.ContinueWith(Action[Task[String]](_on_done))
            except Exception as e:
                result_box["error"] = str(e)
                semaphore.release()
            return None

        webview_ctrl.Invoke(Func[Object](_invoke_on_ui))
        if not semaphore.acquire(timeout=timeout):
            raise TimeoutError(f"CDP {method} がタイムアウトしました")
        if result_box["error"] is not None:
            raise RuntimeError(result_box["error"])
        return result_box["result"]

    def prepare_nico_playback(self) -> bool:
        if self._watcher:
            self._watcher.arm_nico_end_detection(reset=True)
            return True
        return False

    def trigger_nico_click(self, view_x: float, view_y: float, is_retry: bool = False) -> dict:
        if sys.platform != "win32":
            safe_print("macOSやLinuxではこの機能は準備中です。")
            return {"ok": False, "already_playing": False, "reason": "Windows以外では未対応です"}

        if self._watcher:
            self._watcher.ensure_nico_armed()
            if self._watcher.has_nico_started():
                return {"ok": True, "already_playing": True, "reason": None}

        x = float(view_x)
        y = float(view_y)

        try:
            self._call_cdp("Input.dispatchMouseEvent", {
                "type": "mouseMoved",
                "x": x,
                "y": y,
            })
            self._call_cdp("Input.dispatchMouseEvent", {
                "type": "mousePressed",
                "x": x,
                "y": y,
                "button": "left",
                "buttons": 1,
                "clickCount": 1,
            })
            self._call_cdp("Input.dispatchMouseEvent", {
                "type": "mouseReleased",
                "x": x,
                "y": y,
                "button": "left",
                "buttons": 0,
                "clickCount": 1,
            })
        except Exception as e:
            safe_print(f"CDP クリック送信に失敗しました: {e}")
            return {"ok": False, "already_playing": False, "reason": str(e)}

        if self._watcher:
            self._watcher.arm_nico_end_detection(reset=False)

        return {"ok": True, "already_playing": False, "reason": None}

    def is_nico_playing(self) -> bool:
        return bool(self._watcher and self._watcher.has_nico_started())

    def get_nico_startup_state(self) -> str:
        if not self._watcher:
            return "idle"
        return self._watcher.get_nico_startup_state()

    def arm_nico_manual_start(self) -> bool:
        return bool(self._watcher and self._watcher.ensure_nico_armed())

    def nico_play(self) -> bool:
        return bool(self._watcher and self._watcher.play_nico())

    def nico_pause(self) -> bool:
        return bool(self._watcher and self._watcher.pause_nico())

    def nico_seek(self, seconds: float) -> bool:
        return bool(self._watcher and self._watcher.seek_nico(seconds))

    def get_nico_playback_state(self) -> dict:
        if not self._watcher:
            return {"status": "idle", "currentTime": 0.0, "duration": 0.0, "canSeek": False}
        return self._watcher.get_nico_playback_state()

    def on_play_current_song(self):
        # JS側の playCurrentSong() 開始時に呼び出して監視をリセットする
        if self._watcher:
            self._watcher.disarm_nico_end_detection()

    def get_voicebanks(self) -> list[dict]:
        return get_selectable_voicebanks()

    def get_mylists(self) -> list[dict]:
        return self._mylist_store.list_mylists()

    def create_mylist(self, name: str) -> dict:
        return self._mylist_store.create_mylist(name)

    def rename_mylist(self, mylist_id: str, new_name: str) -> dict:
        return self._mylist_store.rename_mylist(mylist_id, new_name)

    def delete_mylist(self, mylist_id: str) -> dict:
        return self._mylist_store.delete_mylist(mylist_id)

    def set_track_mylists(self, track: dict, mylist_ids: list[str]) -> dict:
        return self._mylist_store.set_track_mylists(track, mylist_ids)

    def remove_track_from_mylist(self, mylist_id: str, track_key: str) -> dict:
        return self._mylist_store.remove_track(mylist_id, track_key)

    def get_filter_presets(self) -> list[dict]:
        return self._filter_preset_store.list_presets()

    def save_filter_preset(self, name: str, params: dict) -> dict:
        return self._filter_preset_store.save_preset(name, params)

    def update_filter_preset(self, preset_id: str, name: str | None = None, params: dict | None = None) -> dict:
        return self._filter_preset_store.update_preset(preset_id, name=name, params=params)

    def delete_filter_preset(self, preset_id: str) -> dict:
        return self._filter_preset_store.delete_preset(preset_id)

    def get_api_key_status(self) -> dict:
        return self._settings_store.get_api_key_status()

    def save_youtube_api_key(self, api_key: str) -> dict:
        return self._settings_store.set_youtube_api_key(api_key)

    def clear_youtube_api_key(self) -> dict:
        return self._settings_store.set_youtube_api_key(None)

    def get_app_version(self) -> str:
        return APP_VERSION

    def get_new_playlist(self, params: dict | None = None):
        safe_print("プレイリスト取得開始 params:", params)

        api_key, _ = self._settings_store.get_effective_youtube_api_key()
        if not api_key:
            error_msg = "YouTube Data API v3 キーが設定されていません。画面右上の「設定」から API キーを登録してください。"
            safe_print(error_msg)
            return {"data": [], "error": error_msg, "warnings": []}

        try:
            search_params = VocaDBSearchParams.from_dict(params)
        except (TypeError, ValueError) as e:
            error_msg = f"検索パラメータが不正です: {e}"
            safe_print(error_msg)
            return {"data": [], "error": error_msg, "warnings": []}

        playlist = create_music_playlist(search_params)

        safe_print(f"プレイリスト取得完了: {len(playlist.get('data', []))}件")

        return playlist
    def check_niconico_playable(self, video_id: str, is_link: bool = False):
        if self._stop_event is not None and self._stop_event.is_set():
            return {"isPlayable": False, "reason": "App closing"}
        try:
            return isPlayable_nicovideo_embed_html(video_id, is_link)
        except Exception as e:
            safe_print(f"{video_id}の確認中にエラーが発生しました: {e}")
            return {"isPlayable": False, "reason": "Unknown error occurred"}
    def open_url(self, url: str) -> bool:
        if not isinstance(url, str):
            return False
        parsed = urlparse(url.strip())
        host = (parsed.hostname or "").lower()
        if parsed.scheme not in ("https", "http") or host not in ALLOWED_EXTERNAL_HOSTS:
            safe_print(f"[警告] 許可されていない外部URLの起動をブロックしました: {url!r}")
            return False
        return bool(webbrowser.open(url.strip()))
    def debug_print(self, message: str):
        safe_print("[api debug]: " + str(message))


class MediaSessionWatcher:
    def __init__(
        self,
        loop: asyncio.AbstractEventLoop,
        window: webview.Window,
        stop_event: threading.Event | None = None,
    ):
        self.loop = loop
        self.window = window
        self._stop_event = stop_event
        self.manager = None
        self.sessions_token = None
        self._bound_sessions: list[tuple[object, object]] = []
        allowed_ids: set[str] = {
            os.path.basename(sys.executable).lower(),
            os.path.basename(getattr(sys, "_base_executable", "") or "").lower(),
            "msedgewebview2.exe",
        }
        if not getattr(sys, "frozen", False):
            allowed_ids.update({"python.exe", "pythonw.exe"})
        self._allowed_app_ids: set[str] = {x for x in allowed_ids if x}

        # ニコニコ終了検知用の状態（self.loop 上でのみ読み書きする）
        self.nico_click_triggered = False
        self.nico_has_played = False
        self._locked_session = None
        self._preexisting_playing_sessions: list[tuple[object, float, float]] = []
        self._preexisting_session_statuses: list[tuple[object, object]] = []

    @staticmethod
    def _same_session(a, b) -> bool:
        try:
            return bool(a == b)
        except Exception:
            return a is b

    def _is_own_session(self, session) -> bool:
        aumid = (getattr(session, "source_app_user_model_id", None) or "").strip().lower()
        if not aumid:
            return False
        if aumid in self._allowed_app_ids:
            return True
        if os.path.basename(aumid) in self._allowed_app_ids:
            return True
        if "msedgewebview2" in aumid:
            return True
        return False

    @staticmethod
    def _get_playback_status(session):
        try:
            return session.get_playback_info().playback_status
        except Exception:
            return None

    @staticmethod
    def _get_timeline_snapshot(session) -> tuple[float, float]:
        try:
            tl = session.get_timeline_properties()
            if tl is None:
                return (0.0, 0.0)
            end_sec = max(0.0, float(tl.end_time.total_seconds())) if getattr(tl, "end_time", None) is not None else 0.0
            pos_sec = max(0.0, float(tl.position.total_seconds())) if getattr(tl, "position", None) is not None else 0.0
            return (end_sec, pos_sec)
        except Exception:
            return (0.0, 0.0)

    @staticmethod
    def _timeline_indicates_new_track(
        pre_end: float,
        pre_pos: float,
        cur_end: float,
        cur_pos: float,
    ) -> bool:
        if cur_end > 0.0 and pre_end > 0.0 and abs(cur_end - pre_end) > 1.0:
            return True
        if pre_end == 0.0 and cur_end > 0.0:
            return True
        if pre_pos > 2.0 and cur_pos + 2.0 < pre_pos:
            return True
        return False

    def _get_own_sessions_on_loop(self) -> list:
        if self.manager is None:
            return []
        try:
            sessions = list(self.manager.get_sessions())
        except Exception:
            return []
        return [s for s in sessions if self._is_own_session(s)]

    def _is_on_loop_thread(self) -> bool:
        try:
            return asyncio.get_running_loop() is self.loop
        except RuntimeError:
            return False

    def _run_on_loop_sync(self, fn, *args, timeout: float = 1.0, default=None):
        if self.loop is None or self.loop.is_closed():
            return default
        if self._is_on_loop_thread():
            return fn(*args)

        future: concurrent.futures.Future = concurrent.futures.Future()

        def _runner():
            if future.cancelled():
                return
            try:
                future.set_result(fn(*args))
            except Exception as e:
                future.set_exception(e)

        try:
            self.loop.call_soon_threadsafe(_runner)
            return future.result(timeout=timeout)
        except Exception:
            return default

    # --- 外部スレッド（PlayerApi 等）から安全に呼べる公開メソッド ---

    def arm_nico_end_detection(self, reset: bool = True):
        """trigger_nico_click() から呼ばれる（スレッド安全）"""
        self._run_on_loop_sync(self._arm_on_loop, reset)

    def disarm_nico_end_detection(self):
        """playCurrentSong() 実行時などに呼ばれ、切り替え中の誤検知を防ぐ（スレッド安全）"""
        if self.loop is None or self.loop.is_closed():
            return
        if self._is_on_loop_thread():
            self._disarm_on_loop()
        else:
            self.loop.call_soon_threadsafe(self._disarm_on_loop)

    def has_nico_started(self) -> bool:
        """クリック後にニコニコ動画が再生開始したかを返す（スレッド安全）"""
        return bool(self._run_on_loop_sync(self._has_started_on_loop, timeout=1.0, default=False))

    def get_nico_startup_state(self) -> str:
        """ニコニコ動画の再生開始待機中の状態を返す（playing / loading / paused / idle）"""
        return str(self._run_on_loop_sync(self._get_startup_state_on_loop, timeout=1.0, default="idle"))

    def ensure_nico_armed(self) -> bool:
        """未監視状態の場合のみ終了検知を準備する（手動再生開始移行用・スレッド安全）"""
        return bool(self._run_on_loop_sync(self._ensure_armed_on_loop, timeout=1.0, default=False))

    def _run_coro_on_loop_sync(self, coro_factory, timeout: float = 2.0, default=False):
        if self.loop is None or self.loop.is_closed():
            return default
        try:
            future = asyncio.run_coroutine_threadsafe(coro_factory(), self.loop)
            return future.result(timeout=timeout)
        except Exception:
            return default

    def _get_active_nico_session_on_loop(self):
        if self._locked_session is not None:
            return self._locked_session
        if self.nico_click_triggered and self.manager is not None:
            self._refresh_sessions_on_loop(check_events=True)
        return self._locked_session

    def _compute_playback_state_on_loop(self) -> dict:
        default_state = {"status": "idle", "currentTime": 0.0, "duration": 0.0, "canSeek": False}
        session = self._get_active_nico_session_on_loop()
        if session is None:
            return default_state

        try:
            info = session.get_playback_info()
            tl = session.get_timeline_properties()
        except Exception:
            return default_state

        raw_status = getattr(info, "playback_status", None)
        if raw_status == GlobalSystemMediaTransportControlsSessionPlaybackStatus.PLAYING:
            status = "playing"
        elif raw_status == GlobalSystemMediaTransportControlsSessionPlaybackStatus.PAUSED:
            status = "paused"
        elif raw_status in (
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.STOPPED,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus.CLOSED,
        ):
            status = "stopped"
        else:
            status = "idle"

        duration = 0.0
        pos = 0.0
        if tl is not None:
            if getattr(tl, "end_time", None) is not None:
                duration = max(0.0, float(tl.end_time.total_seconds()))
            if getattr(tl, "position", None) is not None:
                pos = max(0.0, float(tl.position.total_seconds()))
            if status == "playing" and getattr(tl, "last_updated_time", None) is not None:
                now_utc = datetime.datetime.now(datetime.timezone.utc)
                last_upd = tl.last_updated_time
                if last_upd.tzinfo is None:
                    last_upd = last_upd.replace(tzinfo=datetime.timezone.utc)
                elapsed = max(0.0, (now_utc - last_upd).total_seconds())
                rate = getattr(info, "playback_rate", None)
                rate_val = float(rate) if rate is not None else 1.0
                pos = pos + elapsed * rate_val

        if duration > 0.0:
            pos = min(pos, duration)

        controls = getattr(info, "controls", None)
        can_seek = bool(getattr(controls, "is_playback_position_enabled", False)) if controls else False

        return {
            "status": status,
            "currentTime": pos,
            "duration": duration,
            "canSeek": can_seek,
        }

    def get_nico_playback_state(self) -> dict:
        default_state = {"status": "idle", "currentTime": 0.0, "duration": 0.0, "canSeek": False}
        return self._run_on_loop_sync(self._compute_playback_state_on_loop, timeout=1.0, default=default_state)

    def play_nico(self) -> bool:
        async def _coro():
            session = self._get_active_nico_session_on_loop()
            if session is None:
                return False
            return bool(await session.try_play_async())

        return bool(self._run_coro_on_loop_sync(_coro, timeout=2.0, default=False))

    def pause_nico(self) -> bool:
        async def _coro():
            session = self._get_active_nico_session_on_loop()
            if session is None:
                return False
            return bool(await session.try_pause_async())

        return bool(self._run_coro_on_loop_sync(_coro, timeout=2.0, default=False))

    def seek_nico(self, seconds: float) -> bool:
        ticks = max(0, int(float(seconds) * 10_000_000))

        async def _coro():
            session = self._get_active_nico_session_on_loop()
            if session is None:
                return False
            return bool(await session.try_change_playback_position_async(ticks))

        return bool(self._run_coro_on_loop_sync(_coro, timeout=2.0, default=False))

    # --- 以下、self.loop（watcher_thread）上でのみ実行される内部メソッド ---

    def _arm_on_loop(self, reset: bool = True):
        self._refresh_sessions_on_loop(check_events=False)
        if reset:
            self.nico_has_played = False
            self._locked_session = None
            self._preexisting_session_statuses = [
                (s, self._get_playback_status(s))
                for s, _ in self._bound_sessions
            ]
            self._preexisting_playing_sessions = [
                (s, *self._get_timeline_snapshot(s))
                for s, st in self._preexisting_session_statuses
                if st == GlobalSystemMediaTransportControlsSessionPlaybackStatus.PLAYING
            ]
        self.nico_click_triggered = True
        if not reset:
            self._prune_preexisting_on_loop([s for s, _ in self._bound_sessions])
            for s, _ in list(self._bound_sessions):
                self._check_session_state_on_loop(s)

    def _prune_preexisting_on_loop(self, own_sessions: list):
        if self._preexisting_playing_sessions:
            kept_playing: list[tuple[object, float, float]] = []
            for pre_s, pre_end, pre_pos in self._preexisting_playing_sessions:
                cur_s = next((s for s in own_sessions if self._same_session(s, pre_s)), None)
                if cur_s is None:
                    continue
                if self._get_playback_status(cur_s) != GlobalSystemMediaTransportControlsSessionPlaybackStatus.PLAYING:
                    continue
                cur_end, cur_pos = self._get_timeline_snapshot(cur_s)
                if self._timeline_indicates_new_track(pre_end, pre_pos, cur_end, cur_pos):
                    continue
                kept_playing.append((pre_s, pre_end, max(pre_pos, cur_pos)))
            self._preexisting_playing_sessions = kept_playing

        if self._preexisting_session_statuses:
            kept_statuses: list[tuple[object, object]] = []
            for pre_s, pre_st in self._preexisting_session_statuses:
                cur_s = next((s for s in own_sessions if self._same_session(s, pre_s)), None)
                if cur_s is None:
                    continue
                if self._get_playback_status(cur_s) != pre_st:
                    continue
                kept_statuses.append((pre_s, pre_st))
            self._preexisting_session_statuses = kept_statuses

    def _disarm_on_loop(self):
        self.nico_click_triggered = False
        self.nico_has_played = False
        self._locked_session = None
        self._preexisting_playing_sessions = []
        self._preexisting_session_statuses = []

    def _ensure_armed_on_loop(self) -> bool:
        if not self.nico_click_triggered:
            self._arm_on_loop(reset=True)
        return True

    def _was_same_preexisting_status(self, session, status) -> bool:
        return any(
            self._same_session(session, pre_s) and pre_st == status
            for pre_s, pre_st in self._preexisting_session_statuses
        )

    def _get_startup_state_on_loop(self) -> str:
        if self.nico_has_played:
            return "playing"
        if not self.nico_click_triggered:
            return "idle"
        if self.manager is not None:
            self._refresh_sessions_on_loop(check_events=True)
        else:
            for s, _ in list(self._bound_sessions):
                self._check_session_state_on_loop(s)
        if self.nico_has_played:
            return "playing"

        has_paused = False
        for s, _ in list(self._bound_sessions):
            st = self._get_playback_status(s)
            if st in (
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.OPENED,
                GlobalSystemMediaTransportControlsSessionPlaybackStatus.CHANGING,
            ) and not self._was_same_preexisting_status(s, st):
                return "loading"
            if (
                st == GlobalSystemMediaTransportControlsSessionPlaybackStatus.PAUSED
                and not self._was_same_preexisting_status(s, st)
            ):
                has_paused = True

        if has_paused:
            return "paused"
        return "idle"

    def _has_started_on_loop(self) -> bool:
        if self.nico_has_played:
            return True
        if not self.nico_click_triggered:
            return False
        if self.manager is not None:
            self._refresh_sessions_on_loop(check_events=True)
        else:
            for s, _ in list(self._bound_sessions):
                self._check_session_state_on_loop(s)
        return self.nico_has_played

    async def start(self):
        self.manager = await GlobalSystemMediaTransportControlsSessionManager.request_async()
        self.sessions_token = self.manager.add_sessions_changed(self.on_sessions_changed)
        self._refresh_sessions_on_loop(check_events=False)

    def stop(self):
        self._unbind_all_sessions()
        if self.manager and self.sessions_token is not None:
            try:
                self.manager.remove_sessions_changed(self.sessions_token)
            except Exception:
                pass
            self.sessions_token = None

    def on_sessions_changed(self, manager, args):
        if self.loop is not None and not self.loop.is_closed():
            self.loop.call_soon_threadsafe(self._refresh_sessions_on_loop, True)

    def _unbind_all_sessions(self):
        for session, token in self._bound_sessions:
            if token is not None:
                try:
                    session.remove_playback_info_changed(token)
                except Exception:
                    pass
        self._bound_sessions.clear()

    def _refresh_sessions_on_loop(self, check_events: bool = True):
        own_sessions = self._get_own_sessions_on_loop()
        self._unbind_all_sessions()

        for session in own_sessions:
            token = None
            try:
                token = session.add_playback_info_changed(self.on_playback_info_changed)
            except Exception:
                pass
            self._bound_sessions.append((session, token))

        if not check_events or not self.nico_click_triggered:
            return

        if self.nico_has_played and self._locked_session is not None:
            matched = next(
                (s for s in own_sessions if self._same_session(s, self._locked_session)),
                None,
            )
            if matched is None:
                # ロックオンしていたニコニコセッションが消滅した -> 次の曲へ
                self._disarm_on_loop()
                self._trigger_next_song()
            else:
                self._check_session_state_on_loop(matched)
        elif not self.nico_has_played:
            self._prune_preexisting_on_loop(own_sessions)
            for session in own_sessions:
                self._check_session_state_on_loop(session)
                if self.nico_has_played:
                    break

    def _trigger_next_song(self):
        if self._stop_event is not None and self._stop_event.is_set():
            return

        def _invoke():
            if self._stop_event is not None and self._stop_event.is_set():
                return
            try:
                self.window.evaluate_js("nextSong()")
            except Exception:
                pass

        # evaluate_js の戻り値待ちによるデッドロックを防ぐため別スレッドで実行
        threading.Thread(target=_invoke, daemon=True).start()

    def on_playback_info_changed(self, session, args):
        if self.loop is not None and not self.loop.is_closed():
            self.loop.call_soon_threadsafe(self._check_session_state_on_loop, session)

    def _check_session_state_on_loop(self, session):
        if not self.nico_click_triggered or not self._is_own_session(session):
            return

        status = self._get_playback_status(session)
        status_text = STATUS_MAP.get(status)

        if not self.nico_has_played:
            if status_text != "再生中":
                # 既存 PLAYING セッションが停止・一時停止等に遷移したら除外対象から外す
                self._preexisting_playing_sessions = [
                    entry
                    for entry in self._preexisting_playing_sessions
                    if not self._same_session(session, entry[0])
                ]
                return

            # 既存 PLAYING セッションでもタイムライン変化があれば新曲再生とみなして除外解除
            cur_end, cur_pos = self._get_timeline_snapshot(session)
            still_preexisting = False
            updated_preexisting: list[tuple[object, float, float]] = []
            for pre_s, pre_end, pre_pos in self._preexisting_playing_sessions:
                if self._same_session(session, pre_s):
                    if self._timeline_indicates_new_track(pre_end, pre_pos, cur_end, cur_pos):
                        continue
                    still_preexisting = True
                    updated_preexisting.append((pre_s, pre_end, max(pre_pos, cur_pos)))
                else:
                    updated_preexisting.append((pre_s, pre_end, pre_pos))
            self._preexisting_playing_sessions = updated_preexisting

            if not still_preexisting:
                self._locked_session = session
                self.nico_has_played = True
            return

        # ロックオン済みの場合、対象セッション以外の変化は無視する
        if self._locked_session is not None and not self._same_session(session, self._locked_session):
            return

        # 再生開始後に CLOSED または STOPPED になった場合は終了とみなす
        if status_text in ("終了", "停止"):
            self._disarm_on_loop()
            self._trigger_next_song()

async def main_async(stop_event: threading.Event, api: PlayerApi, window: webview.Window):
    loop = asyncio.get_running_loop()
    watcher = MediaSessionWatcher(loop, window, stop_event)
    api._watcher = watcher
    await watcher.start()

    await asyncio.to_thread(stop_event.wait)
    watcher.stop()

def run_watcher_thread(stop_event: threading.Event, api: PlayerApi, window: webview.Window):
    if not HAS_WINRT_MEDIA_CONTROL:
        return
    asyncio.run(main_async(stop_event, api, window))

def configure_webview_autoplay():
    if sys.platform == "win32":
        # Windows (WebView2) 用：webview.settings ではなく環境変数に設定する
        os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = (
            "--autoplay-policy=no-user-gesture-required "
            "--disable-background-timer-throttling "
            "--disable-renderer-backgrounding"
        )
    elif sys.platform == "darwin":
        # macOS (WKWebView) 用
        try:
            from WebKit import WKWebViewConfiguration
            orig_init = WKWebViewConfiguration.init
            def custom_init(self):
                config = orig_init(self)
                if config is not None:
                    config.setMediaTypesRequiringUserActionForPlayback_(0)
                return config
            WKWebViewConfiguration.init = custom_init
        except Exception:
            pass


def get_port(preferred_port: int = 54321) -> int:
    # 優先ポートが空いていれば使い、埋まっていれば空きポートを自動取得
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("127.0.0.1", preferred_port))
            return preferred_port
        except OSError:
            s.bind(("127.0.0.1", 0))
            return s.getsockname()[1]


def wait_for_server(url: str, timeout: float = 5.0):
    start_time = time.time()
    while time.time() - start_time < timeout:
        try:
            urllib.request.urlopen(url, timeout=0.5)
            return
        except Exception:
            time.sleep(0.1)

def install_safe_evaluate_js(window: webview.Window, stop_event: threading.Event):
    """ウィンドウ閉鎖・WebView2 破棄後の evaluate_js 呼び出しによる例外を防ぐ"""
    orig_evaluate_js = window.evaluate_js

    def safe_evaluate_js(*args, **kwargs):
        if stop_event.is_set():
            return None
        webview_ctrl = None
        if sys.platform == "win32":
            native = getattr(window, "native", None)
            webview_ctrl = getattr(native, "webview", None)
            if webview_ctrl is None:
                return None
            if getattr(webview_ctrl, "IsDisposed", False) or not getattr(webview_ctrl, "IsHandleCreated", True):
                return None
        try:
            return orig_evaluate_js(*args, **kwargs)
        except Exception:
            if stop_event.is_set() or (webview_ctrl is not None and getattr(webview_ctrl, "IsDisposed", False)):
                return None
            raise

    window.evaluate_js = safe_evaluate_js


if __name__ == "__main__":
    configure_console_encoding()
    configure_webview_autoplay()
    port = get_port(54321)
    # 127.0.0.1 ではなく localhost を指定する
    url = f"http://localhost:{port}"

    t = threading.Thread(target=run_server, args=(port,), daemon=True)
    t.start()

    wait_for_server(f"http://127.0.0.1:{port}")

    # フルスクリーン再生を許可するため fullscreen=True を推奨
    stop_event = threading.Event()
    api = PlayerApi(stop_event)
    window = webview.create_window(
        WINDOW_TITLE,
        url,
        width=1180,
        height=740,
        min_size=(900, 600),
        js_api=api,
    )
    api._window = window
    install_safe_evaluate_js(window, stop_event)

    def _on_window_closing():
        stop_event.set()
        if api._watcher:
            api._watcher.disarm_nico_end_detection()

    window.events.closing += _on_window_closing
    window.events.closed += _on_window_closing

    watcher_thread = None
    if sys.platform == "win32" and HAS_WINRT_MEDIA_CONTROL:
        watcher_thread = threading.Thread(target=run_watcher_thread, args=(stop_event, api, window), daemon=True)
        watcher_thread.start()

    webview.start()

    stop_event.set()
    if watcher_thread is not None:
        watcher_thread.join(timeout=1.0)
    os._exit(0)
