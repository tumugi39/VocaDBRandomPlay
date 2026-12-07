import datetime
import importlib
import os
import sys
import tempfile
import threading
import types
import unittest
from unittest.mock import MagicMock, patch

import server


def _build_winrt_stubs():
    class FakePlaybackStatus:
        CLOSED = 0
        OPENED = 1
        CHANGING = 2
        STOPPED = 3
        PLAYING = 4
        PAUSED = 5

    class FakeSessionManager:
        pass

    mod_winrt = types.ModuleType("winrt")
    mod_windows = types.ModuleType("winrt.windows")
    mod_media = types.ModuleType("winrt.windows.media")
    mod_control = types.ModuleType("winrt.windows.media.control")
    mod_control.GlobalSystemMediaTransportControlsSessionManager = FakeSessionManager
    mod_control.GlobalSystemMediaTransportControlsSessionPlaybackStatus = FakePlaybackStatus
    mod_media.control = mod_control
    mod_windows.media = mod_media
    mod_winrt.windows = mod_windows
    return {
        "winrt": mod_winrt,
        "winrt.windows": mod_windows,
        "winrt.windows.media": mod_media,
        "winrt.windows.media.control": mod_control,
    }, FakePlaybackStatus


class _DummyLoop:
    def is_closed(self):
        return False


class _FakeTimeline:
    def __init__(self, end_sec: float, pos_sec: float):
        self.end_time = datetime.timedelta(seconds=end_sec)
        self.position = datetime.timedelta(seconds=pos_sec)
        self.last_updated_time = datetime.datetime.now(datetime.timezone.utc)


class _FakePlaybackInfo:
    def __init__(self, status: int):
        self.playback_status = status
        self.playback_rate = 1.0
        self.controls = types.SimpleNamespace(is_playback_position_enabled=True)


class _FakeSession:
    def __init__(self, app_id: str, status: int, end_sec: float = 180.0, pos_sec: float = 0.0):
        self.source_app_user_model_id = app_id
        self.status = status
        self.end_sec = end_sec
        self.pos_sec = pos_sec
        self._callbacks = []

    def get_playback_info(self):
        return _FakePlaybackInfo(self.status)

    def get_timeline_properties(self):
        return _FakeTimeline(self.end_sec, self.pos_sec)

    def add_playback_info_changed(self, cb):
        self._callbacks.append(cb)
        return len(self._callbacks)

    def remove_playback_info_changed(self, token):
        pass


class _FakeManager:
    def __init__(self, sessions):
        self.sessions = sessions

    def get_sessions(self):
        return list(self.sessions)


class TestServerPaths(unittest.TestCase):
    def test_get_web_dir_independent_of_cwd(self):
        expected = os.path.join(os.path.dirname(os.path.abspath(server.__file__)), "web")
        orig_cwd = os.getcwd()
        with tempfile.TemporaryDirectory() as tmpdir:
            try:
                os.chdir(tmpdir)
                self.assertEqual(server.get_web_dir(), expected)
            finally:
                os.chdir(orig_cwd)

    def test_get_web_dir_meipass(self):
        with patch.object(sys, "_MEIPASS", r"C:\fake_meipass", create=True):
            self.assertEqual(server.get_web_dir(), os.path.join(r"C:\fake_meipass", "web"))


class TestAppCrossPlatformAndSecurity(unittest.TestCase):
    def setUp(self):
        self._saved_modules = {
            name: sys.modules.get(name)
            for name in (
                "webview",
                "winrt",
                "winrt.windows",
                "winrt.windows.media",
                "winrt.windows.media.control",
                "app",
            )
        }
        self._saved_platform = sys.platform

    def tearDown(self):
        sys.platform = self._saved_platform
        for name, mod in self._saved_modules.items():
            if mod is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = mod

    def _import_app_with_stubs(self, platform_name: str = "win32", include_winrt: bool = True):
        sys.modules["webview"] = types.ModuleType("webview")
        winrt_stubs, status_cls = _build_winrt_stubs()
        for k in list(winrt_stubs.keys()):
            if include_winrt:
                sys.modules[k] = winrt_stubs[k]
            else:
                sys.modules.pop(k, None)
        sys.modules.pop("app", None)
        sys.platform = platform_name
        app_mod = importlib.import_module("app")
        return app_mod, status_cls

    def test_cross_platform_import_without_winrt(self):
        app_mod, _ = self._import_app_with_stubs(platform_name="linux", include_winrt=False)
        self.assertFalse(app_mod.HAS_WINRT_MEDIA_CONTROL)

        # 非Windowsでは window.native.webview なしで safe_evaluate_js が動作する
        called = []
        fake_win = types.SimpleNamespace(evaluate_js=lambda js, cb=None: called.append(js) or "ok")
        app_mod.install_safe_evaluate_js(fake_win, threading.Event())
        self.assertEqual(fake_win.evaluate_js("1+1"), "ok")
        self.assertEqual(called, ["1+1"])

    def test_open_url_allowlist(self):
        app_mod, _ = self._import_app_with_stubs(platform_name="win32", include_winrt=True)
        api = app_mod.PlayerApi()

        with patch.object(app_mod.webbrowser, "open", return_value=True) as mock_open:
            self.assertTrue(api.open_url("https://youtu.be/dQw4w9WgXcQ"))
            self.assertTrue(api.open_url("https://www.nicovideo.jp/watch/sm9"))
            self.assertTrue(api.open_url("https://vocadb.net/S/1"))
            self.assertEqual(mock_open.call_count, 3)

            self.assertFalse(api.open_url("javascript:alert(1)"))
            self.assertFalse(api.open_url("file:///C:/Windows/System32/calc.exe"))
            self.assertFalse(api.open_url("https://evil.example.com/watch?v=1"))
            self.assertFalse(api.open_url("https://youtube.com.evil.com/watch?v=1"))
            self.assertEqual(mock_open.call_count, 3)

    def test_media_session_watcher_aumid_preexisting_eviction_and_skip_cdp(self):
        app_mod, Status = self._import_app_with_stubs(platform_name="win32", include_winrt=True)
        fake_win = types.SimpleNamespace(evaluate_js=MagicMock())
        watcher = app_mod.MediaSessionWatcher(fake_win, MagicMock())
        watcher.loop = _DummyLoop()
        watcher._is_on_loop_thread = lambda: True

        # 自プロセスの実行ファイル名に一致する AUMID のみ許可
        own_exe = os.path.basename(sys.executable)
        self.assertTrue(watcher._is_own_session(_FakeSession(own_exe, Status.PLAYING)))
        self.assertFalse(watcher._is_own_session(_FakeSession("msedge.exe", Status.PLAYING)))
        self.assertFalse(watcher._is_own_session(_FakeSession("Spotify.exe", Status.PLAYING)))

        # 既存 PLAYING セッションは reset=True で退避され、そのままでは新曲開始扱いにならない
        own_session = _FakeSession(own_exe, Status.PLAYING, end_sec=200.0, pos_sec=50.0)
        other_session = _FakeSession("msedge.exe", Status.PLAYING, end_sec=100.0, pos_sec=10.0)
        watcher.manager = _FakeManager([own_session, other_session])

        watcher.arm_nico_end_detection(reset=True)
        self.assertFalse(watcher.has_nico_started())

        # 新曲に切り替わり（duration 変化 or position リセット）で既存 PLAYING 除外が解除される
        own_session.end_sec = 240.0
        own_session.pos_sec = 1.0
        self.assertTrue(watcher.has_nico_started())
        self.assertEqual(watcher.get_nico_startup_state(), "playing")

        # すでに再生中なら trigger_nico_click は CDP を呼ばずに already_playing=True を返す
        api = app_mod.PlayerApi()
        api._watcher = watcher
        api._call_cdp = MagicMock()
        click_res = api.trigger_nico_click(100, 100)
        self.assertTrue(click_res["ok"])
        self.assertTrue(click_res["already_playing"])
        api._call_cdp.assert_not_called()


if __name__ == "__main__":
    unittest.main()
