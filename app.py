import socket
import threading
import time
import sys
import os
import json
import asyncio
import urllib.request
import webbrowser
from server import run_server
from vocadb_api import VocaDBSearchParams, create_music_playlist, isPlayable_nicovideo_embed_html
import webview
from winrt.windows.media.control import (
    GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus
)

# 再生状態の数値（Enum）を分かりやすい文字に変換する辞書
STATUS_MAP = {
    GlobalSystemMediaTransportControlsSessionPlaybackStatus.CLOSED: "終了",
    GlobalSystemMediaTransportControlsSessionPlaybackStatus.OPENED: "準備完了",
    GlobalSystemMediaTransportControlsSessionPlaybackStatus.CHANGING: "切り替え中",
    GlobalSystemMediaTransportControlsSessionPlaybackStatus.STOPPED: "停止",
    GlobalSystemMediaTransportControlsSessionPlaybackStatus.PLAYING: "再生中",
    GlobalSystemMediaTransportControlsSessionPlaybackStatus.PAUSED: "一時停止",
}

WINDOW_TITLE = "VocaDB Random Play"

class PlayerApi:
    def __init__(self):
        self._window = None
        self._watcher = None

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

    def trigger_nico_click(self, view_x: float, view_y: float, is_retry: bool = False) -> dict:
        if sys.platform != "win32":
            print("macOSやLinuxではこの機能は準備中です。")
            return {"ok": False, "already_playing": False, "reason": "Windows以外では未対応です"}

        if is_retry and self._watcher and self._watcher.has_nico_started():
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
            print(f"CDP クリック送信に失敗しました: {e}")
            return {"ok": False, "already_playing": False, "reason": str(e)}

        if self._watcher:
            # クリック実行を通知し、再生開始後の終了検知を準備する
            self._watcher.arm_nico_end_detection(reset=not is_retry)

        return {"ok": True, "already_playing": False, "reason": None}

    def is_nico_playing(self) -> bool:
        return bool(self._watcher and self._watcher.has_nico_started())

    def on_play_current_song(self):
        # JS側の playCurrentSong() 開始時に呼び出して監視をリセットする
        if self._watcher:
            self._watcher.disarm_nico_end_detection()

    def get_new_playlist(self, params: dict | None = None):
        print("プレイリスト取得開始 params: ", params)

        try:
            search_params = VocaDBSearchParams.from_dict(params)
        except (TypeError, ValueError) as e:
            error_msg = f"検索パラメータが不正です: {e}"
            print(error_msg)
            return {"data": [], "error": error_msg, "warnings": []}

        playlist = create_music_playlist(search_params)

        print("プレイリスト: ", playlist["data"])

        return playlist
    def check_niconico_playable(self, video_id: str, is_link: bool = False):
        try:
            return isPlayable_nicovideo_embed_html(video_id, is_link)
        except Exception as e:
            print(f"{video_id}の確認中にエラーが発生しました: {e}")
            return {"isPlayable": False, "reason": "Unknown error occurred"}
    def open_url(self, url: str):
        webbrowser.open(url)
    def debug_print(self, message: str):
        print("[api debug]: " + message)


class MediaSessionWatcher:
    def __init__(self, loop: asyncio.AbstractEventLoop, window: webview.Window):
        self.loop = loop
        self.window = window
        self.manager = None
        self.current_session = None
        self.session_token = None
        self.playback_token = None

        # ニコニコ終了検知用の状態フラグ
        self.nico_click_triggered = False
        self.nico_has_played = False

    def arm_nico_end_detection(self, reset: bool = True):
        """trigger_nico_click() 実行時に呼ばれる"""
        self.nico_click_triggered = True
        if reset:
            self.nico_has_played = False
        if self.current_session:
            try:
                status = self.current_session.get_playback_info().playback_status
                if status == GlobalSystemMediaTransportControlsSessionPlaybackStatus.PLAYING:
                    self.nico_has_played = True
            except Exception:
                pass

    def has_nico_started(self) -> bool:
        """クリック後にニコニコ動画が再生開始したかを返す"""
        if self.nico_has_played:
            return True
        if self.nico_click_triggered and self.current_session:
            try:
                status = self.current_session.get_playback_info().playback_status
                if status == GlobalSystemMediaTransportControlsSessionPlaybackStatus.PLAYING:
                    self.nico_has_played = True
                    return True
            except Exception:
                pass
        return False

    def disarm_nico_end_detection(self):
        """playCurrentSong() 実行時に呼ばれ、切り替え中の誤検知を防ぐ"""
        self.nico_click_triggered = False
        self.nico_has_played = False

    async def start(self):
        self.manager = await GlobalSystemMediaTransportControlsSessionManager.request_async()
        self.session_token = self.manager.add_current_session_changed(self.on_current_session_changed)
        self.bind_session(self.manager.get_current_session())

    def stop(self):
        if self.current_session and self.playback_token is not None:
            try:
                self.current_session.remove_playback_info_changed(self.playback_token)
            except Exception:
                pass
        if self.manager and self.session_token is not None:
            try:
                self.manager.remove_current_session_changed(self.session_token)
            except Exception:
                pass

    def on_current_session_changed(self, manager, args):
        if not self.loop.is_closed():
            self.loop.call_soon_threadsafe(self.bind_session, manager.get_current_session())

    def bind_session(self, session):
        if self.current_session and self.playback_token is not None:
            try:
                self.current_session.remove_playback_info_changed(self.playback_token)
            except Exception:
                pass
            self.playback_token = None

        self.current_session = session

        if session:
            self.playback_token = session.add_playback_info_changed(self.on_playback_info_changed)
            self.check_session_state(session)
        else:
            # セッションが None になった瞬間
            if self.nico_click_triggered and self.nico_has_played:
                # print("ニコニコ動画のセッションが None になりました -> nextSong() を実行")
                self.disarm_nico_end_detection()
                self._trigger_next_song()

    def _trigger_next_song(self):
        # evaluate_js の戻り値待ちによるデッドロックを防ぐため別スレッドで実行
        threading.Thread(
            target=lambda: self .window.evaluate_js("nextSong()"), daemon=True
        ).start()

    def on_playback_info_changed(self, session, args):
        if not self.loop.is_closed():
            self.loop.call_soon_threadsafe(self.check_session_state, session)

    def check_session_state(self, session):
        playback = session.get_playback_info()
        status = playback.playback_status

        if not self.nico_click_triggered:
            return

        status_text = STATUS_MAP.get(status)
        # クリック後に再生開始(PLAYING)を確認したらフラグを立てる
        if status_text == "再生中":
            self.nico_has_played = True

        # 再生開始後に CLOSED または STOPPED になった場合も終了とみなす
        elif self.nico_has_played and status_text in (
            "終了",
            "停止",
        ):
            # print("ニコニコ動画が停止/終了しました -> nextSong() を実行")
            self.disarm_nico_end_detection()
            self._trigger_next_song()

async def main_async(stop_event: threading.Event, api: PlayerApi, window: webview.Window):
    loop = asyncio.get_running_loop()
    watcher = MediaSessionWatcher(loop, window)
    api._watcher = watcher
    await watcher.start()

    await asyncio.to_thread(stop_event.wait)
    watcher.stop()

def run_watcher_thread(stop_event: threading.Event, api: PlayerApi, window: webview.Window):
    asyncio.run(main_async(stop_event, api, window))

def format_time(seconds: float) -> str:
    """秒数を mm:ss または hh:mm:ss 形式に変換"""
    seconds = max(0, int(seconds))
    m, s = divmod(seconds, 60)
    h, m = divmod(m, 60)
    return f"{h:02d}:{m:02d}:{s:02d}" if h > 0 else f"{m:02d}:{s:02d}"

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

if __name__ == "__main__":
    configure_webview_autoplay()
    port = get_port(54321)
    # 127.0.0.1 ではなく localhost を指定する
    url = f"http://localhost:{port}"

    t = threading.Thread(target=run_server, args=(port,), daemon=True)
    t.start()

    wait_for_server(f"http://127.0.0.1:{port}")

    # フルスクリーン再生を許可するため fullscreen=True を推奨
    api = PlayerApi()
    stop_event = threading.Event()
    window = webview.create_window(WINDOW_TITLE, url, width=1000, height=700, js_api=api)
    api._window = window

    watcher_thread = threading.Thread(target=run_watcher_thread, args=(stop_event, api, window), daemon=True)
    watcher_thread.start()

    webview.start()

    stop_event.set()
    watcher_thread.join(timeout=1.0)
    os._exit(0)
