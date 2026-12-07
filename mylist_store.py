import copy
import datetime
import json
import os
import sys
import threading
import uuid

from log_utils import safe_print


MAX_MYLIST_NAME_LENGTH = 80
JST = datetime.timezone(datetime.timedelta(hours=9))


def get_default_mylist_path() -> str:
    """マイリスト保存先 (mylists.json) の既定パスを返す"""
    if getattr(sys, "frozen", False):
        base_dir = os.path.dirname(os.path.abspath(sys.executable))
    else:
        base_dir = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(base_dir, "mylists.json")


def _now_iso() -> str:
    return datetime.datetime.now(JST).isoformat(timespec="seconds")


def _normalize_name(name: str) -> str:
    if not isinstance(name, str):
        raise ValueError("マイリスト名は文字列で指定してください。")
    cleaned = name.strip()
    if not cleaned:
        raise ValueError("マイリスト名を入力してください。")
    if len(cleaned) > MAX_MYLIST_NAME_LENGTH:
        raise ValueError(f"マイリスト名は {MAX_MYLIST_NAME_LENGTH} 文字以内で入力してください。")
    return cleaned


def make_track_key(track: dict) -> str:
    """マイリスト内での重複判定に使う一意キーを生成する"""
    if not isinstance(track, dict):
        raise ValueError("楽曲データは dict で指定してください。")
    song_id = track.get("songId")
    if song_id is not None and song_id != "":
        return f"song:{int(song_id)}"
    yt_id = track.get("youtube_videoId")
    if yt_id and str(yt_id).strip():
        return f"yt:{str(yt_id).strip()}"
    nico_id = track.get("niconico_videoId")
    if nico_id and str(nico_id).strip():
        return f"nico:{str(nico_id).strip()}"
    raise ValueError("楽曲を識別できるIDがありません。")


def _normalize_optional_int(value) -> int | None:
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _normalize_track(track: dict, added_at: str | None = None) -> dict:
    track_key = make_track_key(track)
    yt_id = str(track["youtube_videoId"]).strip() if track.get("youtube_videoId") else None
    nico_id = str(track["niconico_videoId"]).strip() if track.get("niconico_videoId") else None

    service = track.get("service")
    if service not in ("Youtube", "NicoNicoDouga"):
        if yt_id:
            service = "Youtube"
        elif nico_id:
            service = "NicoNicoDouga"
        else:
            service = "Youtube"

    return {
        "trackKey": track_key,
        "songId": _normalize_optional_int(track.get("songId")),
        "songType": str(track["songType"]) if track.get("songType") else None,
        "musicName": str(track.get("musicName") or "（不明のタイトル）"),
        "artistName": str(track.get("artistName") or "（不明のアーティスト）"),
        "service": service,
        "youtube_videoId": yt_id,
        "youtube_views": _normalize_optional_int(track.get("youtube_views")),
        "niconico_videoId": nico_id,
        "niconico_views": _normalize_optional_int(track.get("niconico_views")),
        "niconico_views_is_realtime": bool(track.get("niconico_views_is_realtime", False)),
        "addedAt": added_at or str(track.get("addedAt") or _now_iso()),
    }


class MylistStore:
    """ローカル JSON ファイルに複数マイリストを保存・管理するスレッド安全なストア"""

    def __init__(self, file_path: str | None = None):
        self._path = file_path or get_default_mylist_path()
        self._lock = threading.Lock()

    @property
    def path(self) -> str:
        return self._path

    def _empty_data(self) -> dict:
        return {"version": 1, "mylists": []}

    def _load_unlocked(self) -> dict:
        if not os.path.exists(self._path):
            return self._empty_data()
        try:
            with open(self._path, "r", encoding="utf-8") as f:
                raw = json.load(f)
            if not isinstance(raw, dict) or not isinstance(raw.get("mylists"), list):
                safe_print(f"[警告] マイリストファイルの形式が不正です: {self._path}")
                return self._empty_data()
            mylists = []
            for item in raw["mylists"]:
                if not isinstance(item, dict) or not item.get("id") or not item.get("name"):
                    continue
                raw_tracks = item.get("tracks")
                tracks = []
                if isinstance(raw_tracks, list):
                    seen_keys: set[str] = set()
                    for tr in raw_tracks:
                        try:
                            norm = _normalize_track(tr)
                        except ValueError:
                            continue
                        if norm["trackKey"] in seen_keys:
                            continue
                        seen_keys.add(norm["trackKey"])
                        tracks.append(norm)
                mylists.append({
                    "id": str(item["id"]),
                    "name": str(item["name"]),
                    "createdAt": str(item.get("createdAt") or _now_iso()),
                    "updatedAt": str(item.get("updatedAt") or _now_iso()),
                    "tracks": tracks,
                })
            return {"version": 1, "mylists": mylists}
        except Exception as e:
            safe_print(f"[警告] マイリストファイルの読み込みに失敗しました: {e}")
            return self._empty_data()

    def _save_unlocked(self, data: dict) -> None:
        parent = os.path.dirname(os.path.abspath(self._path))
        if parent and not os.path.exists(parent):
            os.makedirs(parent, exist_ok=True)
        tmp_path = f"{self._path}.tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp_path, self._path)

    def list_mylists(self) -> list[dict]:
        with self._lock:
            data = self._load_unlocked()
            return copy.deepcopy(data["mylists"])

    def create_mylist(self, name: str) -> dict:
        with self._lock:
            data = self._load_unlocked()
            try:
                clean_name = _normalize_name(name)
            except ValueError as e:
                return {"ok": False, "mylist": None, "mylists": copy.deepcopy(data["mylists"]), "error": str(e)}

            if any(ml["name"] == clean_name for ml in data["mylists"]):
                return {
                    "ok": False,
                    "mylist": None,
                    "mylists": copy.deepcopy(data["mylists"]),
                    "error": f"同じ名前のマイリスト「{clean_name}」が既に存在します。",
                }

            now = _now_iso()
            new_ml = {
                "id": f"ml_{uuid.uuid4().hex[:12]}",
                "name": clean_name,
                "createdAt": now,
                "updatedAt": now,
                "tracks": [],
            }
            data["mylists"].append(new_ml)
            self._save_unlocked(data)
            return {
                "ok": True,
                "mylist": copy.deepcopy(new_ml),
                "mylists": copy.deepcopy(data["mylists"]),
                "error": None,
            }

    def rename_mylist(self, mylist_id: str, new_name: str) -> dict:
        with self._lock:
            data = self._load_unlocked()
            try:
                clean_name = _normalize_name(new_name)
            except ValueError as e:
                return {"ok": False, "mylist": None, "mylists": copy.deepcopy(data["mylists"]), "error": str(e)}

            target = next((ml for ml in data["mylists"] if ml["id"] == mylist_id), None)
            if target is None:
                return {
                    "ok": False,
                    "mylist": None,
                    "mylists": copy.deepcopy(data["mylists"]),
                    "error": "指定されたマイリストが見つかりません。",
                }

            if any(ml["id"] != mylist_id and ml["name"] == clean_name for ml in data["mylists"]):
                return {
                    "ok": False,
                    "mylist": None,
                    "mylists": copy.deepcopy(data["mylists"]),
                    "error": f"同じ名前のマイリスト「{clean_name}」が既に存在します。",
                }

            target["name"] = clean_name
            target["updatedAt"] = _now_iso()
            self._save_unlocked(data)
            return {
                "ok": True,
                "mylist": copy.deepcopy(target),
                "mylists": copy.deepcopy(data["mylists"]),
                "error": None,
            }

    def delete_mylist(self, mylist_id: str) -> dict:
        with self._lock:
            data = self._load_unlocked()
            before_len = len(data["mylists"])
            data["mylists"] = [ml for ml in data["mylists"] if ml["id"] != mylist_id]
            if len(data["mylists"]) == before_len:
                return {
                    "ok": False,
                    "mylists": copy.deepcopy(data["mylists"]),
                    "error": "指定されたマイリストが見つかりません。",
                }
            self._save_unlocked(data)
            return {
                "ok": True,
                "mylists": copy.deepcopy(data["mylists"]),
                "error": None,
            }

    def set_track_mylists(self, track: dict, mylist_ids: list[str]) -> dict:
        with self._lock:
            data = self._load_unlocked()
            if not isinstance(mylist_ids, list):
                return {
                    "ok": False,
                    "trackKey": None,
                    "mylists": copy.deepcopy(data["mylists"]),
                    "error": "マイリストID一覧の形式が不正です。",
                }
            try:
                base_track = _normalize_track(track)
            except ValueError as e:
                return {
                    "ok": False,
                    "trackKey": None,
                    "mylists": copy.deepcopy(data["mylists"]),
                    "error": str(e),
                }

            track_key = base_track["trackKey"]
            target_id_set = {str(mid) for mid in mylist_ids if mid}
            now = _now_iso()

            for ml in data["mylists"]:
                existing_idx = next(
                    (i for i, tr in enumerate(ml["tracks"]) if tr.get("trackKey") == track_key),
                    None,
                )
                if ml["id"] in target_id_set:
                    if existing_idx is not None:
                        preserved_added = ml["tracks"][existing_idx].get("addedAt") or now
                        ml["tracks"][existing_idx] = _normalize_track(track, added_at=preserved_added)
                    else:
                        ml["tracks"].append(_normalize_track(track, added_at=now))
                    ml["updatedAt"] = now
                else:
                    if existing_idx is not None:
                        ml["tracks"].pop(existing_idx)
                        ml["updatedAt"] = now

            self._save_unlocked(data)
            return {
                "ok": True,
                "trackKey": track_key,
                "mylists": copy.deepcopy(data["mylists"]),
                "error": None,
            }

    def remove_track(self, mylist_id: str, track_key: str) -> dict:
        with self._lock:
            data = self._load_unlocked()
            target = next((ml for ml in data["mylists"] if ml["id"] == mylist_id), None)
            if target is None:
                return {
                    "ok": False,
                    "mylists": copy.deepcopy(data["mylists"]),
                    "error": "指定されたマイリストが見つかりません。",
                }
            before_len = len(target["tracks"])
            target["tracks"] = [tr for tr in target["tracks"] if tr.get("trackKey") != track_key]
            if len(target["tracks"]) != before_len:
                target["updatedAt"] = _now_iso()
                self._save_unlocked(data)
            return {
                "ok": True,
                "mylists": copy.deepcopy(data["mylists"]),
                "error": None,
            }
