import copy
import datetime
import json
import os
import sys
import threading
import uuid

from log_utils import safe_print
from vocadb_api import VocaDBSearchParams, _is_date_only


MAX_PRESET_NAME_LENGTH = 80
JST = datetime.timezone(datetime.timedelta(hours=9))


def get_default_filter_preset_path() -> str:
    """絞り込み条件プリセット保存先 (filter_presets.json) の既定パスを返す"""
    if getattr(sys, "frozen", False):
        base_dir = os.path.dirname(os.path.abspath(sys.executable))
    else:
        base_dir = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(base_dir, "filter_presets.json")


def _now_iso() -> str:
    return datetime.datetime.now(JST).isoformat(timespec="seconds")


def _normalize_preset_name(name: str) -> str:
    if not isinstance(name, str):
        raise ValueError("条件名は文字列で指定してください。")
    cleaned = name.strip()
    if not cleaned:
        raise ValueError("条件名を入力してください。")
    if len(cleaned) > MAX_PRESET_NAME_LENGTH:
        raise ValueError(f"条件名は {MAX_PRESET_NAME_LENGTH} 文字以内で入力してください。")
    return cleaned


def _format_date_for_json(dt: datetime.datetime | None, date_only: bool) -> str | None:
    if dt is None:
        return None
    if date_only:
        return dt.date().isoformat()
    return dt.isoformat()


def _normalize_preset_params(params: dict | None) -> dict:
    if params is None:
        raw: dict = {}
    elif isinstance(params, dict):
        raw = params
    else:
        raise TypeError(f"絞り込み条件は dict で指定してください: {type(params).__name__}")

    sp = VocaDBSearchParams.from_dict(raw)
    after_date_only = _is_date_only(raw.get("afterDate"))
    return {
        "songTypes": list(sp.songTypes) if sp.songTypes else ["Original", "Remaster", "Remix"],
        "artistId": list(sp.artistId) if sp.artistId else None,
        "artistFilterMode": sp.artistFilterMode,
        "artistMatchMode": sp.artistMatchMode,
        "afterDate": _format_date_for_json(sp.afterDate, after_date_only),
        "beforeDate": _format_date_for_json(sp.beforeDate, sp._before_date_is_date_only),
        "min_views": {
            "Youtube": sp.min_views.get("Youtube"),
            "NicoNicoDouga": sp.min_views.get("NicoNicoDouga"),
        },
        "max_views": {
            "Youtube": sp.max_views.get("Youtube"),
            "NicoNicoDouga": sp.max_views.get("NicoNicoDouga"),
        },
        "viewsFilterMode": sp.viewsFilterMode,
        "excludedTagIds": list(sp.excludedTagIds) if sp.excludedTagIds else None,
        "releaseEventId": sp.releaseEventId,
    }


class FilterPresetStore:
    """ローカル JSON ファイルに複数の絞り込み条件を保存・管理するスレッド安全なストア"""

    def __init__(self, file_path: str | None = None):
        self._path = file_path or get_default_filter_preset_path()
        self._lock = threading.Lock()

    @property
    def path(self) -> str:
        return self._path

    def _empty_data(self) -> dict:
        return {"version": 1, "presets": []}

    def _load_unlocked(self) -> dict:
        if not os.path.exists(self._path):
            return self._empty_data()
        try:
            with open(self._path, "r", encoding="utf-8") as f:
                raw = json.load(f)
            if not isinstance(raw, dict) or not isinstance(raw.get("presets"), list):
                safe_print(f"[警告] 絞り込み条件ファイルの形式が不正です: {self._path}")
                return self._empty_data()
            presets = []
            for item in raw["presets"]:
                if not isinstance(item, dict) or not item.get("id") or not item.get("name"):
                    continue
                try:
                    clean_params = _normalize_preset_params(item.get("params"))
                except (TypeError, ValueError):
                    continue
                presets.append({
                    "id": str(item["id"]),
                    "name": str(item["name"]),
                    "params": clean_params,
                    "createdAt": str(item.get("createdAt") or _now_iso()),
                    "updatedAt": str(item.get("updatedAt") or _now_iso()),
                })
            return {"version": 1, "presets": presets}
        except Exception as e:
            safe_print(f"[警告] 絞り込み条件ファイルの読み込みに失敗しました: {e}")
            return self._empty_data()

    def _save_unlocked(self, data: dict) -> None:
        parent = os.path.dirname(os.path.abspath(self._path))
        if parent and not os.path.exists(parent):
            os.makedirs(parent, exist_ok=True)
        tmp_path = f"{self._path}.tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp_path, self._path)

    def list_presets(self) -> list[dict]:
        with self._lock:
            data = self._load_unlocked()
            return copy.deepcopy(data["presets"])

    def save_preset(self, name: str, params: dict) -> dict:
        with self._lock:
            data = self._load_unlocked()
            try:
                clean_name = _normalize_preset_name(name)
                clean_params = _normalize_preset_params(params)
            except (TypeError, ValueError) as e:
                return {
                    "ok": False,
                    "preset": None,
                    "presets": copy.deepcopy(data["presets"]),
                    "error": str(e),
                }

            if any(p["name"] == clean_name for p in data["presets"]):
                return {
                    "ok": False,
                    "preset": None,
                    "presets": copy.deepcopy(data["presets"]),
                    "error": f"同じ名前の条件「{clean_name}」が既に存在します。",
                }

            now = _now_iso()
            new_preset = {
                "id": f"fp_{uuid.uuid4().hex[:12]}",
                "name": clean_name,
                "params": clean_params,
                "createdAt": now,
                "updatedAt": now,
            }
            data["presets"].append(new_preset)
            self._save_unlocked(data)
            return {
                "ok": True,
                "preset": copy.deepcopy(new_preset),
                "presets": copy.deepcopy(data["presets"]),
                "error": None,
            }

    def update_preset(
        self,
        preset_id: str,
        name: str | None = None,
        params: dict | None = None,
    ) -> dict:
        with self._lock:
            data = self._load_unlocked()
            target = next((p for p in data["presets"] if p["id"] == preset_id), None)
            if target is None:
                return {
                    "ok": False,
                    "preset": None,
                    "presets": copy.deepcopy(data["presets"]),
                    "error": "指定された保存済み条件が見つかりません。",
                }

            try:
                if name is not None:
                    clean_name = _normalize_preset_name(name)
                    if any(p["id"] != preset_id and p["name"] == clean_name for p in data["presets"]):
                        return {
                            "ok": False,
                            "preset": None,
                            "presets": copy.deepcopy(data["presets"]),
                            "error": f"同じ名前の条件「{clean_name}」が既に存在します。",
                        }
                    target["name"] = clean_name
                if params is not None:
                    target["params"] = _normalize_preset_params(params)
            except (TypeError, ValueError) as e:
                return {
                    "ok": False,
                    "preset": None,
                    "presets": copy.deepcopy(data["presets"]),
                    "error": str(e),
                }

            target["updatedAt"] = _now_iso()
            self._save_unlocked(data)
            return {
                "ok": True,
                "preset": copy.deepcopy(target),
                "presets": copy.deepcopy(data["presets"]),
                "error": None,
            }

    def delete_preset(self, preset_id: str) -> dict:
        with self._lock:
            data = self._load_unlocked()
            before_len = len(data["presets"])
            data["presets"] = [p for p in data["presets"] if p["id"] != preset_id]
            if len(data["presets"]) == before_len:
                return {
                    "ok": False,
                    "presets": copy.deepcopy(data["presets"]),
                    "error": "指定された保存済み条件が見つかりません。",
                }
            self._save_unlocked(data)
            return {
                "ok": True,
                "presets": copy.deepcopy(data["presets"]),
                "error": None,
            }
