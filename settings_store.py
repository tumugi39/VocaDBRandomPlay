import json
import os
import re
import sys
import threading

from log_utils import safe_print


API_KEY_PATTERN = re.compile(r"^[A-Za-z0-9_\-]{10,128}$")


def get_default_settings_path() -> str:
    """アプリ設定ファイル (settings.json) の既定パスを返す"""
    if getattr(sys, "frozen", False):
        base_dir = os.path.dirname(os.path.abspath(sys.executable))
    else:
        base_dir = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(base_dir, "settings.json")


def mask_api_key(key: str | None) -> str:
    """API キーを画面表示用にマスクする（平文は返さない）"""
    if not key:
        return ""
    s = str(key).strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "*" * len(s)
    return f"{s[:4]}{'*' * (len(s) - 8)}{s[-4:]}"


class SettingsStore:
    """YouTube API キーなどのローカル設定を settings.json に保存するスレッド安全なストア"""

    def __init__(self, file_path: str | None = None):
        self._path = file_path or get_default_settings_path()
        self._lock = threading.Lock()

    @property
    def path(self) -> str:
        return self._path

    def _empty_data(self) -> dict:
        return {"version": 1, "youtube_api_key": None}

    def _load_unlocked(self) -> dict:
        if not os.path.exists(self._path):
            return self._empty_data()
        try:
            with open(self._path, "r", encoding="utf-8") as f:
                raw = json.load(f)
            if not isinstance(raw, dict):
                safe_print(f"[警告] 設定ファイルの形式が不正です: {self._path}")
                return self._empty_data()
            raw_key = raw.get("youtube_api_key")
            clean_key = str(raw_key).strip() if isinstance(raw_key, str) and raw_key.strip() else None
            return {"version": 1, "youtube_api_key": clean_key}
        except Exception as e:
            safe_print(f"[警告] 設定ファイルの読み込みに失敗しました: {e}")
            return self._empty_data()

    def _save_unlocked(self, data: dict) -> None:
        parent = os.path.dirname(os.path.abspath(self._path))
        if parent and not os.path.exists(parent):
            os.makedirs(parent, exist_ok=True)
        tmp_path = f"{self._path}.tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp_path, self._path)
        if sys.platform != "win32":
            try:
                os.chmod(self._path, 0o600)
            except OSError:
                pass

    def get_youtube_api_key(self) -> str | None:
        with self._lock:
            return self._load_unlocked().get("youtube_api_key")

    def get_effective_youtube_api_key(self) -> tuple[str | None, str]:
        """有効な YouTube API キーと取得元 ('settings' / 'env' / 'none') を返す"""
        saved = self.get_youtube_api_key()
        if saved:
            return (saved, "settings")
        env_key = (os.getenv("YOUTUBE_API_KEY") or "").strip()
        if env_key:
            return (env_key, "env")
        return (None, "none")

    def get_api_key_status(self) -> dict:
        saved = self.get_youtube_api_key()
        key, source = self.get_effective_youtube_api_key()
        return {
            "configured": bool(key),
            "source": source,
            "masked": mask_api_key(key),
            "hasSavedKey": bool(saved),
        }

    def set_youtube_api_key(self, api_key: str | None) -> dict:
        with self._lock:
            data = self._load_unlocked()
            if api_key is None or str(api_key).strip() == "":
                data["youtube_api_key"] = None
                self._save_unlocked(data)
                key, source = (
                    (os.getenv("YOUTUBE_API_KEY") or "").strip() or None,
                    "env" if (os.getenv("YOUTUBE_API_KEY") or "").strip() else "none",
                )
                return {
                    "ok": True,
                    "status": {
                        "configured": bool(key),
                        "source": source,
                        "masked": mask_api_key(key),
                        "hasSavedKey": False,
                    },
                    "error": None,
                }

            cleaned = str(api_key).strip()
            if not API_KEY_PATTERN.fullmatch(cleaned):
                return {
                    "ok": False,
                    "status": None,
                    "error": "API キーの形式が不正です（10〜128文字の英数字・ハイフン・アンダースコアで入力してください）。",
                }

            data["youtube_api_key"] = cleaned
            self._save_unlocked(data)
            return {
                "ok": True,
                "status": {
                    "configured": True,
                    "source": "settings",
                    "masked": mask_api_key(cleaned),
                    "hasSavedKey": True,
                },
                "error": None,
            }


def get_effective_youtube_api_key(settings_path: str | None = None) -> tuple[str | None, str]:
    """設定ファイル優先・環境変数フォールバックで YouTube API キーを取得する"""
    return SettingsStore(settings_path).get_effective_youtube_api_key()
