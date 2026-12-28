import os
import math
import time
import json
import requests
import datetime
import random
import sys
import re
import html
import urllib.request
import urllib.error
from urllib.parse import urlparse, parse_qs
from dotenv import load_dotenv
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from log_utils import safe_print
from settings_store import get_effective_youtube_api_key
from version import USER_AGENT

_BASE_DIR = os.path.dirname(
    os.path.abspath(sys.executable if getattr(sys, "frozen", False) else __file__)
)
load_dotenv(os.path.join(_BASE_DIR, ".env"))
load_dotenv()

HEADERS = {
    # VocaDB APIのルールに従い、識別可能なUser-Agentを指定する
    "User-Agent": USER_AGENT
}

KOTONOHA_AKANE_ID = 40988
KOTONOHA_AOI_ID = 40989
KOTONOHA_COMBINED_ID = 129575

SELECTABLE_VOICEBANKS: tuple[dict, ...] = (
    {"name": "初音ミク", "id": 1},
    {"name": "巡音ルカ", "id": 2},
    {"name": "鏡音リン", "id": 14},
    {"name": "鏡音レン", "id": 15},
    {"name": "MEIKO", "id": 176},
    {"name": "KAITO", "id": 71},
    {"name": "GUMI", "id": 3},
    {"name": "IA", "id": 504},
    {"name": "OИE", "id": 31062},
    {"name": "Lily", "id": 139},
    {"name": "神威がくぽ", "id": 12},
    {"name": "flower", "id": 21165},
    {"name": "歌愛ユキ", "id": 191},
    {"name": "VY1", "id": 117},
    {"name": "VY2", "id": 118},
    {"name": "Fukase", "id": 40866},
    {"name": "音街ウナ", "id": 170649},
    {"name": "猫村いろは", "id": 77},
    {"name": "重音テト", "id": 140308},
    {"name": "足立レイ", "id": 134059},
    {"name": "ゲキヤク", "id": 57096},
    {"name": "カゼヒキ", "id": 43443},
    {"name": "ナースロボ_タイプT", "id": 133742},
    {"name": "可不", "id": 83928},
    {"name": "星界", "id": 99953},
    {"name": "裏命", "id": 105295},
    {"name": "花隈千冬", "id": 103592},
    {"name": "小春六花", "id": 85853},
    {"name": "夏色花梨", "id": 94959},
    {"name": "双葉湊音", "id": 134307},
    {"name": "Mai", "id": 110703},
    {"name": "SOLARIA", "id": 76317},
    {"name": "知声", "id": 99757},
    {"name": "#kzn", "id": 134309},
    {"name": "結月ゆかり", "id": 134288},
    {"name": "紲星あかり", "id": 134289},
    {"name": "琴葉茜", "id": 40988},
    {"name": "琴葉葵", "id": 40989},
    {"name": "ずんだもん", "id": 119812},
    {"name": "東北きりたん", "id": 106530},
    {"name": "AquesTalk - 女声1(ゆっくり霊夢)", "id": 11830},
)

SELECTABLE_VOICEBANK_MAP: dict[int, str] = {
    item["id"]: item["name"] for item in SELECTABLE_VOICEBANKS
}

VOICEBANK_SEARCH_KEYWORDS: dict[int, str] = {
    KOTONOHA_COMBINED_ID: "琴葉",
    11830: "AquesTalk",
    21165: "flower",
    31062: "OИE",
}

VOICEBANK_ARTIST_TYPES: frozenset[str] = frozenset({
    "Vocaloid",
    "CeVIO",
    "SynthesizerV",
    "NEUTRINO",
    "VoiSona",
    "NewType",
    "Voiceroid",
    "VOICEVOX",
    "AIVOICE",
    "UTAU",
    "ACEVirtualSinger",
    "OtherVoiceSynthesizer",
    "Unknown",
})

ALLOWED_SONG_TYPES: frozenset[str] = frozenset({
    "Original",
    "Remaster",
    "Remix",
})

# カバー曲の親曲用に登録された非ボカロ曲タグを常に除外する
DEFAULT_EXCLUDED_TAG_IDS: tuple[int, ...] = (6751,)

# セッション内キャッシュ（子ボイスバンク解決用）
_VOICEBANK_SUBTREE_CACHE: dict[int, frozenset[int]] = {}
_ARTIST_BASE_CACHE: dict[int, int | None] = {}


def get_selectable_voicebanks() -> list[dict]:
    """UI で選択可能なボイスバンク一覧（CSV準拠41キャラ）を返す"""
    return [dict(item) for item in SELECTABLE_VOICEBANKS]


def _is_date_only(value: datetime.datetime | datetime.date | str | None) -> bool:
    if value is None or value == "":
        return False
    if isinstance(value, datetime.datetime):
        return False
    if isinstance(value, datetime.date):
        return True
    if isinstance(value, str):
        text = value.strip()
        return bool(text) and ("T" not in text) and (" " not in text)
    return False


def _normalize_date(value: datetime.datetime | datetime.date | str | None) -> datetime.datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime.datetime):
        return value
    if isinstance(value, datetime.date):
        return datetime.datetime(value.year, value.month, value.day)
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            return datetime.datetime.fromisoformat(text)
        except ValueError as e:
            raise ValueError(f"日付形式が不正です: {value!r}") from e
    raise TypeError(f"日付の型が不正です: {type(value).__name__}")


def _normalize_views_dict(views: dict[str, int | str | None] | None) -> dict[str, int | None]:
    if views is None:
        source: dict[str, int | str | None] = {}
    elif isinstance(views, dict):
        source = views
    else:
        raise TypeError(f"再生数フィルタの型が不正です: {type(views).__name__}")

    result: dict[str, int | None] = {}
    for key in ("Youtube", "NicoNicoDouga"):
        val = source.get(key)
        if val is None or val == "":
            result[key] = None
        else:
            parsed = int(val)
            if parsed < 0:
                raise ValueError(f"{key}の再生数は0以上を指定してください: {parsed}")
            result[key] = parsed
    return result


def _normalize_int_list(values: list[int | str] | None) -> list[int] | None:
    if values is None:
        return None
    if not isinstance(values, list):
        raise TypeError(f"整数リストの型が不正です: {type(values).__name__}")
    normalized = list(dict.fromkeys(int(v) for v in values if v is not None and v != ""))
    return normalized if normalized else None


def _normalize_optional_int(value: int | str | None) -> int | None:
    if value is None or value == "":
        return None
    return int(value)


def _normalize_artist_filter_mode(value: str | None) -> str:
    if value is None or value == "":
        return "OR"
    if not isinstance(value, str):
        raise TypeError(f"artistFilterMode の型が不正です: {type(value).__name__}")
    upper = value.strip().upper()
    if upper not in ("OR", "AND"):
        raise ValueError(f"artistFilterMode は 'OR' または 'AND' を指定してください: {value!r}")
    return upper


def _normalize_artist_match_mode(value: str | None) -> str:
    if value is None or value == "":
        return "partial"
    if not isinstance(value, str):
        raise TypeError(f"artistMatchMode の型が不正です: {type(value).__name__}")
    lower = value.strip().lower()
    if lower not in ("partial", "exact"):
        raise ValueError(f"artistMatchMode は 'partial' または 'exact' を指定してください: {value!r}")
    return lower


def _normalize_views_filter_mode(value: str | None) -> str:
    if value is None or value == "":
        return "OR"
    if not isinstance(value, str):
        raise TypeError(f"viewsFilterMode の型が不正です: {type(value).__name__}")
    upper = value.strip().upper()
    if upper not in ("OR", "AND"):
        raise ValueError(f"viewsFilterMode は 'OR' または 'AND' を指定してください: {value!r}")
    return upper


def _normalize_song_types(values: list[str] | None) -> list[str] | None:
    if values is None:
        return None
    if not isinstance(values, list):
        raise TypeError(f"songTypes の型が不正です: {type(values).__name__}")
    normalized = list(dict.fromkeys(str(v).strip() for v in values if v is not None and str(v).strip()))
    if not normalized:
        return None
    invalid = [v for v in normalized if v not in ALLOWED_SONG_TYPES]
    if invalid:
        raise ValueError(f"未対応の曲タイプが含まれています: {invalid}")
    return normalized


class VocaDBSearchParams:
    ALLOWED_KEYS = frozenset({
        "songTypes",
        "artistId",
        "artistFilterMode",
        "artistMatchMode",
        "afterDate",
        "beforeDate",
        "min_views",
        "max_views",
        "viewsFilterMode",
        "excludedTagIds",
        "releaseEventId",
    })

    def __init__(
        self,
        songTypes: list[str] | None = None,
        artistId: list[int] | None = None,
        artistFilterMode: str | None = "OR",
        artistMatchMode: str | None = "partial",
        afterDate: datetime.datetime | datetime.date | str | None = None,
        beforeDate: datetime.datetime | datetime.date | str | None = None,
        min_views: dict[str, int | None] | None = None,
        max_views: dict[str, int | None] | None = None,
        viewsFilterMode: str | None = "OR",
        excludedTagIds: list[int] | None = None,
        releaseEventId: int | None = None,
    ):
        """
        VocaDBの検索パラメータを表すクラス
        Parameters:
            songTypes: 曲の種類
            artistId: アーティストID
            artistFilterMode: 複数アーティスト条件（'OR' または 'AND'）
            artistMatchMode: アーティスト一致条件（'partial' または 'exact'）
            afterDate: 指定日付以降
            beforeDate: 指定日付以前
            min_views: 最小再生数
            max_views: 最大再生数
            viewsFilterMode: 両プラットフォーム再生数条件の結合方式（'OR' または 'AND'）
            excludedTagIds: 除外するタグID
            releaseEventId: リリースイベントID
        """
        self.songTypes = _normalize_song_types(songTypes)
        self.artistId = _normalize_int_list(artistId)
        self.artistFilterMode = _normalize_artist_filter_mode(artistFilterMode)
        self.artistMatchMode = _normalize_artist_match_mode(artistMatchMode)
        self.afterDate = _normalize_date(afterDate)
        self.beforeDate = _normalize_date(beforeDate)
        self._before_date_is_date_only = _is_date_only(beforeDate)
        self.min_views = _normalize_views_dict(min_views)
        self.max_views = _normalize_views_dict(max_views)
        self.viewsFilterMode = _normalize_views_filter_mode(viewsFilterMode)
        self.excludedTagIds = _normalize_int_list(excludedTagIds)
        self.releaseEventId = _normalize_optional_int(releaseEventId)

        if self.afterDate and self.beforeDate and self.afterDate > self.beforeDate:
            raise ValueError("投稿期間の開始日は終了日以前を指定してください。")

        platform_labels = {"Youtube": "YouTube", "NicoNicoDouga": "ニコニコ動画"}
        for key, label in platform_labels.items():
            min_v = self.min_views.get(key)
            max_v = self.max_views.get(key)
            if min_v is not None and max_v is not None and min_v > max_v:
                raise ValueError(f"{label}の最低再生数は最高再生数以下を指定してください。")

    @classmethod
    def from_dict(cls, params: dict | None) -> "VocaDBSearchParams":
        if params is None:
            return cls()
        if not isinstance(params, dict):
            raise TypeError(f"検索パラメータは dict で指定してください: {type(params).__name__}")

        unknown_keys = set(params.keys()) - cls.ALLOWED_KEYS
        if unknown_keys:
            safe_print(f"[警告] 未対応の検索パラメータを無視しました: {sorted(unknown_keys)}")

        filtered = {k: v for k, v in params.items() if k in cls.ALLOWED_KEYS}
        return cls(**filtered)

def select_non_overlapping_numbers(
    min_val, max_val, count=10, gap=50, inclusive=False
):
    """
        指定範囲内から [x, x+gap] が重ならないように count 個の数字をランダムに選ぶ

        Parameters:
            min_val: 最小値
            max_val: 最大値
            count: 選ぶ個数（デフォルト10）
            gap: かぶらないようにする幅（デフォルト50）
            inclusive: Trueなら「以上・以下（差が51以上）」、Falseなら「以上・未満（差が50以上）」
        """
    if count <= 0:
        return []
    if gap < 0:
        raise ValueError("gapは0以上を指定してください。")

    # random.sampleで重複なしに選ぶ時点で隣接要素の差は最低1あるため、
    # 必要な最小差(min_diff)から1を引いた分だけを足し戻す
    min_diff = gap + 1 if inclusive else max(1, gap)
    extra_step = min_diff - 1

    # count個選ぶために必要な追加間隔の合計
    total_gap = extra_step * (count - 1)

    # 余裕分の範囲を計算
    adjusted_max = max_val - total_gap

    # 範囲が狭すぎて条件を満たせない場合のエラー処理
    if adjusted_max - min_val + 1 < count:
        raise ValueError("指定された範囲が狭すぎて、条件を満たす数字を選べません。")

    # 1. 縮小した範囲から重複なしでランダムにcount個選び、昇順に並べる
    base_numbers = sorted(random.sample(range(min_val, adjusted_max + 1), count))

    # 2. 順番に追加間隔を足し戻す
    result = [num + i * extra_step for i, num in enumerate(base_numbers)]

    # 必要であればシャッフルする
    # random.shuffle(result)

    return result

def _get_artist_base_id(artist_id: int) -> int | None:
    if artist_id in _ARTIST_BASE_CACHE:
        return _ARTIST_BASE_CACHE[artist_id]

    url = f"https://vocadb.net/api/artists/{artist_id}"
    try:
        res = requests.get(url, params={"fields": "BaseVoicebank"}, headers=HEADERS, timeout=15)
        res.raise_for_status()
        data = res.json()
        base = data.get("baseVoicebank")
        base_id = base.get("id") if isinstance(base, dict) else None
    except Exception:
        base_id = None

    _ARTIST_BASE_CACHE[artist_id] = base_id
    return base_id


def _get_voicebank_subtree_ids(base_id: int) -> frozenset[int]:
    """指定ベースボイスバンクIDと全子ボイスバンクIDの集合を返す（セッション内キャッシュ付き）"""
    if base_id in _VOICEBANK_SUBTREE_CACHE:
        return _VOICEBANK_SUBTREE_CACHE[base_id]

    keyword = VOICEBANK_SEARCH_KEYWORDS.get(base_id) or SELECTABLE_VOICEBANK_MAP.get(base_id)
    if not keyword:
        try:
            res = requests.get(
                f"https://vocadb.net/api/artists/{base_id}",
                params={"fields": "BaseVoicebank", "lang": "Japanese"},
                headers=HEADERS,
                timeout=15,
            )
            res.raise_for_status()
            info = res.json()
            keyword = info.get("name") or ""
            base = info.get("baseVoicebank")
            _ARTIST_BASE_CACHE[base_id] = base.get("id") if isinstance(base, dict) else None
        except Exception:
            keyword = ""

    parent_map: dict[int, int | None] = {}
    if keyword:
        try:
            res = requests.get(
                "https://vocadb.net/api/artists",
                params={
                    "query": keyword,
                    "nameMatchMode": "Partial",
                    "allowBaseVoicebanks": True,
                    "fields": "BaseVoicebank",
                    "maxResults": 100,
                    "lang": "Japanese",
                },
                headers=HEADERS,
                timeout=15,
            )
            res.raise_for_status()
            items = res.json().get("items", [])
            for item in items:
                item_id = item.get("id")
                if item_id is None:
                    continue
                bv = item.get("baseVoicebank")
                bv_id = bv.get("id") if isinstance(bv, dict) else None
                parent_map[item_id] = bv_id
                _ARTIST_BASE_CACHE[item_id] = bv_id
        except Exception:
            pass

    subtree: set[int] = {base_id}
    for candidate_id in parent_map:
        curr: int | None = candidate_id
        visited: set[int] = set()
        while curr is not None and curr not in visited and len(visited) < 8:
            visited.add(curr)
            if curr == base_id:
                subtree.add(candidate_id)
                break
            if curr in parent_map:
                curr = parent_map[curr]
            elif curr in _ARTIST_BASE_CACHE:
                curr = _ARTIST_BASE_CACHE[curr]
            else:
                break

    result = frozenset(subtree)
    _VOICEBANK_SUBTREE_CACHE[base_id] = result
    return result


def _resolve_vocalist_ancestors(
    artist_id: int,
    precomputed_subtrees: dict[int, frozenset[int]],
    lookup_budget: list[int],
) -> set[int]:
    ancestors: set[int] = {artist_id}
    for base_id, subtree in precomputed_subtrees.items():
        if artist_id in subtree:
            ancestors.add(base_id)

    curr: int | None = artist_id
    visited: set[int] = set()
    while curr is not None and curr not in visited and len(visited) < 6:
        visited.add(curr)
        if curr in _ARTIST_BASE_CACHE:
            parent_id = _ARTIST_BASE_CACHE[curr]
        elif lookup_budget[0] > 0:
            lookup_budget[0] -= 1
            parent_id = _get_artist_base_id(curr)
        else:
            break
        if parent_id is None:
            break
        ancestors.add(parent_id)
        for base_id, subtree in precomputed_subtrees.items():
            if parent_id in subtree:
                ancestors.add(base_id)
        curr = parent_id

    return ancestors


def _extract_song_vocalists(song: dict) -> list[dict]:
    return [
        entry
        for entry in song.get("artists", [])
        if "Vocalist" in (entry.get("categories") or "")
    ]


def _classify_vocalist_token(
    ancestors: set[int],
    selected_set: set[int],
    has_kotonoha_pair: bool,
) -> int | str | None:
    # 琴葉茜(40988)・琴葉葵(40989)は親が129575のため、必ず129575より先に判定する
    if KOTONOHA_AKANE_ID in ancestors:
        return KOTONOHA_AKANE_ID if KOTONOHA_AKANE_ID in selected_set else None
    if KOTONOHA_AOI_ID in ancestors:
        return KOTONOHA_AOI_ID if KOTONOHA_AOI_ID in selected_set else None
    if KOTONOHA_COMBINED_ID in ancestors:
        return "kotonoha_combined" if has_kotonoha_pair else None

    for base_id in selected_set:
        if base_id in ancestors:
            return base_id
    return None


def _song_matches_artist_rules(
    song: dict,
    selected_ids: list[int],
    filter_mode: str,
    match_mode: str,
    subtrees: dict[int, frozenset[int]],
    lookup_budget: list[int],
    single_group_exact_fastpath: bool = False,
) -> bool:
    vocalists = _extract_song_vocalists(song)
    if not vocalists:
        return False

    if single_group_exact_fastpath and len(vocalists) == 1:
        return True

    selected_set = set(selected_ids)
    has_kotonoha_pair = (
        KOTONOHA_AKANE_ID in selected_set and KOTONOHA_AOI_ID in selected_set
    )

    matched_tokens: set[int | str] = set()
    has_outsider = False

    for entry in vocalists:
        artist_obj = entry.get("artist")
        if not isinstance(artist_obj, dict) or artist_obj.get("id") is None:
            has_outsider = True
            if match_mode == "exact":
                return False
            continue

        vid = artist_obj["id"]
        atype = artist_obj.get("artistType", "")

        quick_ancestors: set[int] = {vid}
        for base_id, subtree in subtrees.items():
            if vid in subtree:
                quick_ancestors.add(base_id)

        token = _classify_vocalist_token(quick_ancestors, selected_set, has_kotonoha_pair)

        if token is None:
            # 他の既知ベースキャラ、またはボイスバンク以外のアーティスト種別なら即座に選択外と判定
            if (vid in SELECTABLE_VOICEBANK_MAP and vid not in selected_set) or (
                atype and atype not in VOICEBANK_ARTIST_TYPES
            ):
                has_outsider = True
                if match_mode == "exact":
                    return False
                continue

            # 未キャッシュの子ボイスバンク候補のみ遅延解決
            full_ancestors = _resolve_vocalist_ancestors(vid, subtrees, lookup_budget)
            token = _classify_vocalist_token(full_ancestors, selected_set, has_kotonoha_pair)

        if token is None:
            has_outsider = True
            if match_mode == "exact":
                return False
        else:
            matched_tokens.add(token)

    if match_mode == "exact" and has_outsider:
        return False

    covered: set[int] = {t for t in matched_tokens if isinstance(t, int)}
    if "kotonoha_combined" in matched_tokens:
        covered.add(KOTONOHA_AKANE_ID)
        covered.add(KOTONOHA_AOI_ID)

    if filter_mode == "OR":
        return bool(covered & selected_set)
    return selected_set.issubset(covered)


def _build_artist_query_groups(
    artist_ids: list[int] | None,
    filter_mode: str,
) -> list[list[int]]:
    if not artist_ids:
        return [[]]

    has_kotonoha_pair = (
        KOTONOHA_AKANE_ID in artist_ids and KOTONOHA_AOI_ID in artist_ids
    )

    if filter_mode == "OR" or len(artist_ids) == 1:
        if has_kotonoha_pair:
            effective_ids: list[int] = []
            kotonoha_added = False
            for aid in artist_ids:
                if aid in (KOTONOHA_AKANE_ID, KOTONOHA_AOI_ID):
                    if not kotonoha_added:
                        effective_ids.append(KOTONOHA_COMBINED_ID)
                        kotonoha_added = True
                else:
                    effective_ids.append(aid)
            return [[aid] for aid in effective_ids]
        return [[aid] for aid in artist_ids]

    # AND (2人以上)
    if has_kotonoha_pair:
        others = [
            aid for aid in artist_ids if aid not in (KOTONOHA_AKANE_ID, KOTONOHA_AOI_ID)
        ]
        return [
            others + [KOTONOHA_AKANE_ID, KOTONOHA_AOI_ID],
            others + [KOTONOHA_COMBINED_ID],
        ]
    return [list(artist_ids)]


def _allocate_fetch_slots(
    active_groups: list[tuple[list[int], int]],
    total_budget: int,
    once_fetch_count: int,
) -> list[tuple[list[int], int, int]]:
    """各クエリグループに対して合計 total_budget 枠以内で取得回数を配分する"""
    if not active_groups:
        return []
    if len(active_groups) == 1:
        group, total_count = active_groups[0]
        return [(group, total_count, total_budget)]

    if len(active_groups) > total_budget:
        sampled = random.sample(active_groups, total_budget)
        return [(group, total_count, 1) for group, total_count in sampled]

    max_fetches = [
        max(1, math.ceil(total_count / once_fetch_count))
        for _, total_count in active_groups
    ]
    slots = [1] * len(active_groups)
    remaining = total_budget - sum(slots)

    while remaining > 0:
        candidates = [
            idx for idx in range(len(active_groups)) if slots[idx] < max_fetches[idx]
        ]
        if not candidates:
            break

        total_weight = sum(active_groups[idx][1] for idx in candidates)
        if total_weight <= 0:
            for idx in candidates:
                if remaining <= 0:
                    break
                slots[idx] += 1
                remaining -= 1
            break

        exact_shares = [
            (idx, remaining * active_groups[idx][1] / total_weight)
            for idx in candidates
        ]
        added_any = False
        for idx, share in exact_shares:
            add = min(int(share), max_fetches[idx] - slots[idx], remaining)
            if add > 0:
                slots[idx] += add
                remaining -= add
                added_any = True

        if remaining > 0:
            exact_shares.sort(key=lambda pair: (pair[1] - int(pair[1]), active_groups[pair[0]][1]), reverse=True)
            for idx, _ in exact_shares:
                if remaining <= 0:
                    break
                if slots[idx] < max_fetches[idx]:
                    slots[idx] += 1
                    remaining -= 1
                    added_any = True

        if not added_any:
            break

    return [
        (group, total_count, slot)
        for (group, total_count), slot in zip(active_groups, slots)
    ]


def _filter_songs_by_artist_rules(
    songs: list[dict],
    search_params: VocaDBSearchParams,
) -> list[dict]:
    selected_ids = search_params.artistId or []
    if not selected_ids:
        return songs

    has_kotonoha_pair = (
        KOTONOHA_AKANE_ID in selected_ids and KOTONOHA_AOI_ID in selected_ids
    )
    subtree_targets: list[int] = list(selected_ids)
    if has_kotonoha_pair and KOTONOHA_COMBINED_ID not in subtree_targets:
        subtree_targets.append(KOTONOHA_COMBINED_ID)
    elif KOTONOHA_AKANE_ID in selected_ids or KOTONOHA_AOI_ID in selected_ids:
        # 茜または葵の片方のみ選択時でも、合体ボイスバンクや姉妹の誤一致を防ぐため3系統を把握しておく
        for kid in (KOTONOHA_AKANE_ID, KOTONOHA_AOI_ID, KOTONOHA_COMBINED_ID):
            if kid not in subtree_targets:
                subtree_targets.append(kid)

    subtrees: dict[int, frozenset[int]] = {
        tid: _get_voicebank_subtree_ids(tid) for tid in subtree_targets
    }

    single_group_exact_fastpath = (
        len(selected_ids) == 1 and search_params.artistMatchMode == "exact"
    )
    lookup_budget = [25]

    return [
        song
        for song in songs
        if _song_matches_artist_rules(
            song,
            selected_ids,
            search_params.artistFilterMode,
            search_params.artistMatchMode,
            subtrees,
            lookup_budget,
            single_group_exact_fastpath=single_group_exact_fastpath,
        )
    ]


def _has_view_filter(search_params: VocaDBSearchParams, service: str) -> bool:
    return (
        search_params.min_views.get(service) is not None
        or search_params.max_views.get(service) is not None
    )


def _matches_view_range(
    views: int | None,
    min_views: int | None,
    max_views: int | None,
) -> bool:
    if views is None:
        return False
    if min_views is not None and views < min_views:
        return False
    if max_views is not None and views > max_views:
        return False
    return True


def _vocadb_get_json(
    url: str,
    params: dict,
    timeout: float,
    max_retries: int = 2,
) -> dict:
    """VocaDB API へ GET リクエストを送り JSON を返す（一時的なタイムアウト / 5xx のみリトライ）"""
    last_exc: Exception | None = None
    for attempt in range(max_retries):
        try:
            response = requests.get(url, params=params, headers=HEADERS, timeout=timeout)
            if response.status_code in (502, 503, 504) and attempt < max_retries - 1:
                time.sleep(1.0 * (attempt + 1))
                continue
            response.raise_for_status()
            return response.json()
        except requests.exceptions.Timeout as e:
            last_exc = e
            if attempt < max_retries - 1:
                time.sleep(1.0 * (attempt + 1))
                continue
            raise
    if last_exc is not None:
        raise last_exc
    raise requests.exceptions.RequestException("VocaDB API request failed")


def vocadb_search(
        search_params: VocaDBSearchParams = None,
        test: bool = False
    ) -> dict:
    """
    VocaDBでの検索結果を取得します(1回の検索で最大500件取得します)
    Parameters:
        search_params (VocaDBSearchParams | None): 検索条件。Noneの場合はデフォルト条件を使用。
        test (bool): Trueの場合、デバッグ用に50件のみ取得する。
    Returns:
        dict: 検索結果のデータとエラー情報を含む辞書。データは "data" キーに、エラー情報は "error" キーに格納される。
    """
    URL = "https://vocadb.net/api/songs"

    # 検索条件が指定されていない場合はデフォルト値を使用
    if search_params is None:
        search_params = VocaDBSearchParams()

    song_types = search_params.songTypes if search_params.songTypes else ["Original", "Remaster", "Remix"]

    onceFetchCount = 5 if test else 50 # 1回の検索で取得する件数（最大は100件、デバッグ用は5件、通常は50件）
    loopCount = 10 # 取得回数

    # 2. 検索パラメータの共通設定（プローブと本取得で不要な負荷を分離する）
    base_params = {
        "songTypes": ",".join(song_types),  # 曲タイプ（オリジナル、リミックス、リマスター）
        "childVoicebanks": True,  # 派生音源（Append, V4Xなど）も含める
        "onlyWithPvs": True, # PVがある曲のみ取得
        "lang": "Japanese",  # 日本語名で取得
    }

    if search_params.afterDate:
        base_params["afterDate"] = search_params.afterDate.isoformat()

    if search_params.beforeDate:
        effective_before = (
            search_params.beforeDate + datetime.timedelta(days=1)
            if search_params._before_date_is_date_only
            else search_params.beforeDate
        )
        base_params["beforeDate"] = effective_before.isoformat()

    effective_excluded_tags = list(dict.fromkeys([
        *DEFAULT_EXCLUDED_TAG_IDS,
        *(search_params.excludedTagIds or []),
    ]))
    if effective_excluded_tags:
        base_params["excludedTagIds[]"] = effective_excluded_tags
        base_params["childTags"] = True  # 派生タグも除外する

    if search_params.releaseEventId:
        base_params["releaseEventId"] = search_params.releaseEventId

    has_yt_view_filter = _has_view_filter(search_params, "Youtube")
    has_nico_view_filter = _has_view_filter(search_params, "NicoNicoDouga")
    if has_yt_view_filter and not has_nico_view_filter:
        base_params["pvServices"] = "Youtube"
    elif has_nico_view_filter and not has_yt_view_filter:
        base_params["pvServices"] = "NicoNicoDouga"
    elif has_yt_view_filter and has_nico_view_filter and search_params.viewsFilterMode == "AND":
        base_params["pvServices"] = "Youtube"

    response_data = {
        "data": [],
        "error": None
    }

    query_groups = _build_artist_query_groups(
        search_params.artistId,
        search_params.artistFilterMode,
    )

    try:
        active_groups: list[tuple[list[int], int]] = []
        for idx, group in enumerate(query_groups):
            # 総件数プローブ時は fields・ソートを省略して VocaDB 側の負荷を抑える
            probe_params = {
                **base_params,
                "sort": "None",
                "maxResults": 1,
                "getTotalCount": True,
            }
            if group:
                probe_params["artistId[]"] = group
            result = _vocadb_get_json(URL, probe_params, timeout=45)
            total_count = result.get("totalCount", 0)
            if total_count > 0:
                active_groups.append((group, total_count))
            if idx < len(query_groups) - 1:
                time.sleep(0.1)

        if not active_groups:
            response_data["error"] = "指定された条件に一致する楽曲が VocaDB に見つかりませんでした。"
            return response_data

        allocated = _allocate_fetch_slots(active_groups, loopCount, onceFetchCount)
        seen_song_ids: set[int] = set()
        merged_items: list[dict] = []

        for group, total_count, slots in allocated:
            # 本取得では getTotalCount=False・必要最小限の fields のみ要求する
            fetch_params = {
                **base_params,
                "sort": "AdditionDate",
                "fields": "PVs,Artists",
                "maxResults": onceFetchCount,
                "getTotalCount": False,
            }
            if group:
                fetch_params["artistId[]"] = group

            offset_flag = False
            if total_count >= slots * onceFetchCount:
                offsets = select_non_overlapping_numbers(
                    0,
                    total_count - onceFetchCount,
                    slots,
                    onceFetchCount,
                    False,
                )
            else:
                offset_flag = True
                offsets = []

            for offset_count in range(slots):
                if offset_flag:
                    offset = offset_count * onceFetchCount
                    if offset >= total_count:
                        break
                else:
                    offset = offsets[offset_count]

                fetch_params["start"] = offset
                data = _vocadb_get_json(URL, fetch_params, timeout=30)
                items = data.get("items")
                if not items:
                    break

                for item in items:
                    song_id = item.get("id")
                    if song_id is not None:
                        if song_id in seen_song_ids:
                            continue
                        seen_song_ids.add(song_id)
                    merged_items.append(item)

                time.sleep(0.2)  # API制限を避けるために少し待機

        has_kotonoha_and = bool(
            search_params.artistId
            and search_params.artistFilterMode == "AND"
            and KOTONOHA_AKANE_ID in search_params.artistId
            and KOTONOHA_AOI_ID in search_params.artistId
        )
        needs_post_filter = bool(
            search_params.artistId
            and (search_params.artistMatchMode == "exact" or has_kotonoha_and)
        )
        if needs_post_filter:
            merged_items = _filter_songs_by_artist_rules(merged_items, search_params)
            if not merged_items:
                response_data["error"] = "指定されたキャラクター条件に一致する楽曲が見つかりませんでした。"
                return response_data

        response_data["data"] = merged_items
        return response_data
    except requests.exceptions.RequestException as e:
        response_data["error"] = (
            f"VocaDB API request failed: {e}"
        )
    except Exception as e:
        response_data["error"] = (
            f"VocaDB API response error: {e}"
        )

    return response_data

def filter_youtube_ids(
    video_ids: list[str],
    min_views: int | None = None,
    max_views: int | None = None,
) -> dict:
    """
    非公開・削除済み動画を除外し、指定した再生数範囲に収まるYouTube動画IDのリストを返す(1度に500件入れると20トークン消費されるので1日に1000回しか使えない)
    Parameters:
        video_ids (list[str]): YouTube動画IDのリスト
        min_views (int | None): 最小再生数。Noneの場合は制限なし。
        max_views (int | None): 最大再生数。Noneの場合は制限なし。
    Returns:
        dict: 条件を満たすYouTube動画IDのリストとエラー情報。
    """

    filtered_ids = {"data": [], "not_embedded": [], "error": None}

    if not video_ids:
        return filtered_ids

    unique_video_ids = list(dict.fromkeys(video_ids))
    request_video_ids = [unique_video_ids[i : i + 50] for i in range(0, len(unique_video_ids), 50)] # YouTube Data APIの制限により、1回のリクエストで最大50件まで

    api_key, _ = get_effective_youtube_api_key()
    if not api_key:
        filtered_ids["error"] = "YOUTUBE_API_KEY が設定されていません。画面右上の「設定」から YouTube Data API キーを登録してください。"
        return filtered_ids

    try:
        youtube = build("youtube", "v3", developerKey=api_key)
        for ids in request_video_ids:
            request = youtube.videos().list(
                part="statistics,status",
                id=",".join(ids),
            )
            # 非公開・削除済み動画は結果自体から除外され、エラーも発生しない。
            response = request.execute()

            for item in response.get("items", []):
                status = item.get("status", {})
                view_count_str = item.get("statistics", {}).get("viewCount")
                views = int(view_count_str) if view_count_str is not None else None

                if not status.get("embeddable", False):   # 埋め込み不可を除外
                    filtered_ids["not_embedded"].append({"id": item["id"], "views": views})
                    continue

                if views is None:
                    continue

                if min_views is not None and views < min_views:
                    continue
                if max_views is not None and views > max_views:
                    continue

                filtered_ids["data"].append({"id": item["id"], "views": views})
    except HttpError as e:
        filtered_ids["error"] = (
            f"YouTube API request failed: {e}"
        )
    except Exception as e:
        filtered_ids["error"] = f"YouTube API request failed: {e}"

    return filtered_ids

def filter_niconico_ids(
    video_ids: list[str],
    min_views: int | None = None,
    max_views: int | None = None,
) -> dict:
    """
    非公開・削除済み動画を除外し、指定した再生数範囲に収まる条件を満たすニコニコ動画IDのリストを返す
    Parameters:
        video_ids (list[str]): ニコニコ動画IDのリスト
        min_views (int | None): 最小再生数。Noneの場合は制限なし。
        max_views (int | None): 最大再生数。Noneの場合は制限なし
    Returns:
        dict: 条件を満たすニコニコ動画IDのリストとエラー情報。
    """
    
    global HEADERS
    URL = "https://snapshot.search.nicovideo.jp/api/v2/snapshot/video/contents/search"

    filtered_ids = {"data": [], "error": None}

    if not video_ids:
        return filtered_ids

    unique_video_ids = list(dict.fromkeys(video_ids))
    request_video_ids = [unique_video_ids[i : i + 100] for i in range(0, len(unique_video_ids), 100)] # ニコニコ動画のAPI制限により、1回のリクエストで最大100件まで

    params_base = {
        "q": "",
        "fields": "contentId,viewCounter",
        "_sort": "viewCounter",
        "_context": "VocaDBRandomPlay",
    }

    # 再生数フィルター（公式仕様の filters[viewCounter][gte/lte] を使用）
    if min_views is not None:
        params_base["filters[viewCounter][gte]"] = min_views
    if max_views is not None:
        params_base["filters[viewCounter][lte]"] = max_views

    try:
        for chunk_ids in request_video_ids:
            params = params_base.copy()

            params["_limit"] = len(chunk_ids)  # 取得件数を指定
        
            # 動画IDを filters[contentId][0], [1]... の形式で追加
            for idx, vid in enumerate(chunk_ids):
                params[f"filters[contentId][{idx}]"] = vid

            response = requests.get(URL, params=params, headers=HEADERS, timeout=10)
            response.raise_for_status()

            data = response.json().get("data", [])

            filtered_ids["data"].extend([
                {"id": item["contentId"], "views": int(item.get("viewCounter", 0))}
                for item in data
            ])
    except requests.exceptions.RequestException as e:
        filtered_ids["error"] = f"ニコニコ動画APIリクエストに失敗しました: {e}"
    except Exception as e:
        filtered_ids["error"] = f"ニコニコ動画APIリクエストに失敗しました: {e}"

    return filtered_ids

def parse_nicovideo_embed_html(
    html_body: str,
    final_url: str,
    http_status: int,
    is_link: bool,
) -> dict:
    """embed.nicovideo.jp の HTML から再生可否とリアルタイム再生数 (viewCounter) を抽出する"""
    props = None
    views: int | None = None

    if html_body:
        match_props = re.search(r'data-props="([^"]+)"', html_body)
        if match_props:
            try:
                parsed = json.loads(html.unescape(match_props.group(1)))
                if isinstance(parsed, dict):
                    props = parsed
                    raw_views = props.get("viewCounter")
                    if raw_views is not None and not isinstance(raw_views, bool):
                        views = int(raw_views)
            except (ValueError, TypeError):
                pass

    unescaped_html = html.unescape(html_body) if html_body else ""
    if views is None and unescaped_html:
        match_views = re.search(r'"viewCounter"\s*:\s*(\d+)', unescaped_html)
        if match_views:
            views = int(match_views.group(1))

    # 1. リダイレクト後のURLパラメータ（?code=...）から取得を試みる
    error_code = parse_qs(urlparse(final_url).query).get("code", [None])[0]

    # 2. URLにない場合、data-props または HTML内のJSONから抜き出す
    if not error_code and isinstance(props, dict):
        error_params = props.get("errorParams")
        if isinstance(error_params, dict):
            error_code = error_params.get("code")

    if not error_code and unescaped_html:
        match_code = re.search(r'"errorParams"\s*:\s*\{[^}]*"code"\s*:\s*"([^"]+)"', unescaped_html)
        if match_code:
            error_code = match_code.group(1)

    # 3. 取得した error_code に応じて判定
    match error_code:
        case "externally_unwatchable":
            return {"isPlayable": is_link, "reason": "外部プレイヤーで視聴できない動画です", "views": views}
        case "possibly_deleted_video":
            return {"isPlayable": False, "reason": "非公開・あるいは削除されている可能性があります", "views": None}
        case None:
            if http_status != 200:
                return {"isPlayable": False, "reason": f"HTTPエラー ({http_status})", "views": None}
            return {"isPlayable": True, "reason": None, "views": views}
        case _:
            return {"isPlayable": False, "reason": f"予期しないエラーコード: {error_code}", "views": None}


def isPlayable_nicovideo_embed_html(video_id: str, is_link: bool, max_retries: int = 3) -> dict:
    clean_id = video_id.strip()
    url = f"https://embed.nicovideo.jp/watch/{clean_id}"
    req = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT}
    )

    final_url = url
    html_body = ""
    http_status = 200

    for attempt in range(max_retries):
        try:
            with urllib.request.urlopen(req, timeout=10) as response:
                final_url = response.url
                html_body = response.read().decode("utf-8", errors="ignore")
                break

        except urllib.error.HTTPError as e:
            if e.code in (429, 503):
                time.sleep((attempt + 1) * 10)
                continue
            
            http_status = e.code
            final_url = e.url
            # 403や404などのHTTPError時でも、エラーページのHTML本体を読み取る
            html_body = e.read().decode("utf-8", errors="ignore")
            break

        except urllib.error.URLError as e:
            if attempt < max_retries - 1:
                time.sleep(5)
                continue
            return {"isPlayable": False, "reason": f"通信エラー: {e.reason}", "views": None}

        except Exception as e:
            return {"isPlayable": False, "reason": f"予期しない通信エラー: {e}", "views": None}
    else:
        return {"isPlayable": False, "reason": "リトライ上限に達しました", "views": None}

    return parse_nicovideo_embed_html(html_body, final_url, http_status, is_link)


def _get_niconico_snapshot_cutoff_utc(now_utc: datetime.datetime | None = None) -> datetime.datetime:
    """スナップショット検索API v2（毎日JST 5:00更新）に未反映となり得る直近投稿のカットオフ時刻（UTC）を返す"""
    jst = datetime.timezone(datetime.timedelta(hours=9))
    now_jst = (now_utc or datetime.datetime.now(datetime.timezone.utc)).astimezone(jst)
    latest_snapshot_jst = now_jst.replace(hour=5, minute=0, second=0, microsecond=0)
    if now_jst < latest_snapshot_jst:
        latest_snapshot_jst -= datetime.timedelta(days=1)
    # タイムゾーン差・反映遅延への安全マージンとして24時間前までを対象にする
    cutoff_jst = latest_snapshot_jst - datetime.timedelta(hours=24)
    return cutoff_jst.astimezone(datetime.timezone.utc)


def _is_recent_niconico_pv(pv: dict, song: dict, cutoff_utc: datetime.datetime) -> bool:
    date_str = pv.get("publishDate") or song.get("publishDate")
    if not date_str or not isinstance(date_str, str):
        return False
    try:
        published = datetime.datetime.fromisoformat(date_str.strip())
    except ValueError:
        return False
    if published.tzinfo is None:
        published = published.replace(tzinfo=datetime.timezone.utc)
    else:
        published = published.astimezone(datetime.timezone.utc)
    return published >= cutoff_utc


def _collect_pv_ids(songs: list[dict], service_name: str) -> list[str]:
    return [
        pv.get("pvId")
        for song in songs
        for pv in song.get("pvs", [])
        if pv.get("service") == service_name
        and pv.get("disabled") == False
        and pv.get("pvType") == "Original"
        and pv.get("pvId")
    ]


def _find_recent_niconico_pv(song: dict, cutoff_utc: datetime.datetime) -> dict | None:
    return next(
        (
            pv
            for pv in song.get("pvs", [])
            if pv.get("service") == "NicoNicoDouga"
            and pv.get("disabled") == False
            and pv.get("pvType") == "Original"
            and pv.get("pvId")
            and _is_recent_niconico_pv(pv, song, cutoff_utc)
        ),
        None,
    )


def create_music_playlist(
    search_params: VocaDBSearchParams,
    test: bool = False
) -> dict:
    vocadb_data = vocadb_search(search_params, test)
    if vocadb_data.get("error"):
        return {"data": [], "error": vocadb_data["error"]}

    songs = vocadb_data.get("data", [])
    yt_min = search_params.min_views.get("Youtube")
    yt_max = search_params.max_views.get("Youtube")
    nico_min = search_params.min_views.get("NicoNicoDouga")
    nico_max = search_params.max_views.get("NicoNicoDouga")

    has_yt_view_filter = _has_view_filter(search_params, "Youtube")
    has_nico_view_filter = _has_view_filter(search_params, "NicoNicoDouga")
    yt_only_view_filter = has_yt_view_filter and not has_nico_view_filter
    nico_only_view_filter = has_nico_view_filter and not has_yt_view_filter
    both_and_view_filter = (
        has_yt_view_filter
        and has_nico_view_filter
        and search_params.viewsFilterMode == "AND"
    )

    snapshot_cutoff_utc = _get_niconico_snapshot_cutoff_utc()

    if both_and_view_filter:
        # 両プラットフォームAND時は、両方のオリジナルPVを持つ楽曲のみを対象にニコニコ→YouTubeの順で絞り込む
        dual_pv_songs = [
            song
            for song in songs
            if any(
                pv.get("service") == "Youtube"
                and pv.get("disabled") == False
                and pv.get("pvType") == "Original"
                and pv.get("pvId")
                for pv in song.get("pvs", [])
            )
            and any(
                pv.get("service") == "NicoNicoDouga"
                and pv.get("disabled") == False
                and pv.get("pvType") == "Original"
                and pv.get("pvId")
                for pv in song.get("pvs", [])
            )
        ]
        filtered_niconico_ids = filter_niconico_ids(
            _collect_pv_ids(dual_pv_songs, "NicoNicoDouga"),
            nico_min,
            nico_max,
        )
        niconico_playable_views_tmp = {
            item["id"]: item.get("views")
            for item in filtered_niconico_ids.get("data", [])
        }
        candidate_songs = [
            song
            for song in dual_pv_songs
            if any(
                pv.get("service") == "NicoNicoDouga" and pv.get("pvId") in niconico_playable_views_tmp
                for pv in song.get("pvs", [])
            )
            or _find_recent_niconico_pv(song, snapshot_cutoff_utc) is not None
        ]
        filtered_youtube_ids = filter_youtube_ids(
            _collect_pv_ids(candidate_songs, "Youtube"),
            yt_min,
            yt_max,
        )
    elif nico_only_view_filter:
        # ニコニコ動画のみ再生数絞り込みがある場合、先にニコニコ条件を満たす楽曲へ絞ってからYouTubeを確認する
        filtered_niconico_ids = filter_niconico_ids(
            _collect_pv_ids(songs, "NicoNicoDouga"),
            nico_min,
            nico_max,
        )
        niconico_playable_views = {
            item["id"]: item.get("views")
            for item in filtered_niconico_ids.get("data", [])
        }
        candidate_songs = [
            song
            for song in songs
            if any(
                pv.get("service") == "NicoNicoDouga" and pv.get("pvId") in niconico_playable_views
                for pv in song.get("pvs", [])
            )
            or _find_recent_niconico_pv(song, snapshot_cutoff_utc) is not None
        ]
        filtered_youtube_ids = filter_youtube_ids(
            _collect_pv_ids(candidate_songs, "Youtube"),
            yt_min,
            yt_max,
        )
    elif yt_only_view_filter:
        # YouTubeのみ再生数絞り込みがある場合、先にYouTube条件を満たす楽曲へ絞ってからニコニコを確認する
        filtered_youtube_ids = filter_youtube_ids(
            _collect_pv_ids(songs, "Youtube"),
            yt_min,
            yt_max,
        )
        youtube_playable_views_tmp = {
            item["id"]: item.get("views")
            for item in filtered_youtube_ids.get("data", [])
        }
        youtube_not_embedded_views_tmp = {
            item["id"]: item.get("views")
            for item in filtered_youtube_ids.get("not_embedded", [])
        }
        candidate_songs = [
            song
            for song in songs
            if any(
                pv.get("service") == "Youtube"
                and (
                    pv.get("pvId") in youtube_playable_views_tmp
                    or (
                        pv.get("pvId") in youtube_not_embedded_views_tmp
                        and _matches_view_range(
                            youtube_not_embedded_views_tmp.get(pv.get("pvId")),
                            yt_min,
                            yt_max,
                        )
                    )
                )
                for pv in song.get("pvs", [])
            )
        ]
        filtered_niconico_ids = filter_niconico_ids(
            _collect_pv_ids(candidate_songs, "NicoNicoDouga"),
            nico_min,
            nico_max,
        )
    else:
        filtered_youtube_ids = filter_youtube_ids(
            _collect_pv_ids(songs, "Youtube"),
            yt_min,
            yt_max,
        )
        filtered_niconico_ids = filter_niconico_ids(
            _collect_pv_ids(songs, "NicoNicoDouga"),
            nico_min,
            nico_max,
        )

    youtube_playable_views = {
        item["id"]: item.get("views")
        for item in filtered_youtube_ids.get("data", [])
    }
    youtube_not_embedded_views = {
        item["id"]: item.get("views")
        for item in filtered_youtube_ids.get("not_embedded", [])
    }
    niconico_playable_views = {
        item["id"]: item.get("views")
        for item in filtered_niconico_ids.get("data", [])
    }

    api_errors = [
        err for err in (
            filtered_youtube_ids.get("error"),
            filtered_niconico_ids.get("error"),
        )
        if err
    ]

    playlist = {"data": [], "error": None, "warnings": []}

    for song in songs:
        pvs = song.get("pvs", [])
        youtube_pv = next((pv for pv in pvs if pv.get("service") == "Youtube" and pv.get("pvId") in youtube_playable_views), None)
        niconico_pv = next((pv for pv in pvs if pv.get("service") == "NicoNicoDouga" and pv.get("pvId") in niconico_playable_views), None)
        not_embedded_youtube = next((pv for pv in pvs if pv.get("service") == "Youtube" and pv.get("pvId") in youtube_not_embedded_views), None)
        recent_niconico_pv = _find_recent_niconico_pv(song, snapshot_cutoff_utc) if niconico_pv is None else None

        if both_and_view_filter:
            matching_not_embedded_youtube = (
                not_embedded_youtube
                if (
                    not_embedded_youtube is not None
                    and _matches_view_range(
                        youtube_not_embedded_views.get(not_embedded_youtube["pvId"]),
                        yt_min,
                        yt_max,
                    )
                )
                else None
            )
            if (youtube_pv is None and matching_not_embedded_youtube is None) or (
                niconico_pv is None and recent_niconico_pv is None
            ):
                continue

            if youtube_pv is not None:
                append_data = {
                    "songId": song.get("id"),
                    "songType": song.get("songType"),
                    "musicName": song.get("name", "（不明のタイトル）"),
                    "artistName": song.get("artistString", "（不明のアーティスト）"),
                    "service": "Youtube",
                    "youtube_videoId": youtube_pv["pvId"],
                    "youtube_views": youtube_playable_views[youtube_pv["pvId"]],
                    "niconico_videoId": niconico_pv["pvId"] if niconico_pv is not None else recent_niconico_pv["pvId"],
                    "niconico_views": niconico_playable_views[niconico_pv["pvId"]] if niconico_pv is not None else None,
                    "niconico_views_is_realtime": False,
                    "niconico_needs_view_filter": niconico_pv is None,
                }
                playlist["data"].append(append_data)
            elif matching_not_embedded_youtube is not None:
                append_data = {
                    "songId": song.get("id"),
                    "songType": song.get("songType"),
                    "musicName": song.get("name", "（不明のタイトル）"),
                    "artistName": song.get("artistString", "（不明のアーティスト）"),
                    "service": "NicoNicoDouga",
                    "youtube_videoId": matching_not_embedded_youtube["pvId"],
                    "youtube_views": youtube_not_embedded_views[matching_not_embedded_youtube["pvId"]],
                    "niconico_videoId": niconico_pv["pvId"] if niconico_pv is not None else recent_niconico_pv["pvId"],
                    "niconico_views": niconico_playable_views[niconico_pv["pvId"]] if niconico_pv is not None else None,
                    "niconico_views_is_realtime": False,
                    "niconico_needs_view_filter": niconico_pv is None,
                }
                playlist["data"].append(append_data)
            continue

        if nico_only_view_filter:
            if niconico_pv is None and recent_niconico_pv is None:
                continue

            if youtube_pv is not None:
                append_data = {
                    "songId": song.get("id"),
                    "songType": song.get("songType"),
                    "musicName": song.get("name", "（不明のタイトル）"),
                    "artistName": song.get("artistString", "（不明のアーティスト）"),
                    "service": "Youtube",
                    "youtube_videoId": youtube_pv["pvId"],
                    "youtube_views": youtube_playable_views[youtube_pv["pvId"]],
                    "niconico_videoId": niconico_pv["pvId"] if niconico_pv is not None else recent_niconico_pv["pvId"],
                    "niconico_views": niconico_playable_views[niconico_pv["pvId"]] if niconico_pv is not None else None,
                    "niconico_views_is_realtime": False,
                    "niconico_needs_view_filter": niconico_pv is None,
                }
                playlist["data"].append(append_data)
            elif niconico_pv is not None:
                append_data = {
                    "songId": song.get("id"),
                    "songType": song.get("songType"),
                    "musicName": song.get("name", "（不明のタイトル）"),
                    "artistName": song.get("artistString", "（不明のアーティスト）"),
                    "service": "NicoNicoDouga",
                    "youtube_videoId": None,
                    "youtube_views": None,
                    "niconico_videoId": niconico_pv["pvId"],
                    "niconico_views": niconico_playable_views[niconico_pv["pvId"]],
                    "niconico_views_is_realtime": False,
                    "niconico_needs_view_filter": False,
                }
                if not_embedded_youtube is not None:
                    append_data["youtube_videoId"] = not_embedded_youtube["pvId"]
                    append_data["youtube_views"] = youtube_not_embedded_views[not_embedded_youtube["pvId"]]
                playlist["data"].append(append_data)
            elif recent_niconico_pv is not None:
                append_data = {
                    "songId": song.get("id"),
                    "songType": song.get("songType"),
                    "musicName": song.get("name", "（不明のタイトル）"),
                    "artistName": song.get("artistString", "（不明のアーティスト）"),
                    "service": "NicoNicoDouga",
                    "youtube_videoId": None,
                    "youtube_views": None,
                    "niconico_videoId": recent_niconico_pv["pvId"],
                    "niconico_views": None,
                    "niconico_views_is_realtime": False,
                    "niconico_needs_view_filter": True,
                }
                if not_embedded_youtube is not None:
                    append_data["youtube_videoId"] = not_embedded_youtube["pvId"]
                    append_data["youtube_views"] = youtube_not_embedded_views[not_embedded_youtube["pvId"]]
                playlist["data"].append(append_data)
            continue

        if yt_only_view_filter:
            matching_not_embedded_youtube = (
                not_embedded_youtube
                if (
                    not_embedded_youtube is not None
                    and _matches_view_range(
                        youtube_not_embedded_views.get(not_embedded_youtube["pvId"]),
                        yt_min,
                        yt_max,
                    )
                )
                else None
            )
            if youtube_pv is None and matching_not_embedded_youtube is None:
                continue

            if youtube_pv is not None:
                append_data = {
                    "songId": song.get("id"),
                    "songType": song.get("songType"),
                    "musicName": song.get("name", "（不明のタイトル）"),
                    "artistName": song.get("artistString", "（不明のアーティスト）"),
                    "service": "Youtube",
                    "youtube_videoId": youtube_pv["pvId"],
                    "youtube_views": youtube_playable_views[youtube_pv["pvId"]],
                    "niconico_videoId": None,
                    "niconico_views": None,
                    "niconico_views_is_realtime": False,
                    "niconico_needs_view_filter": False,
                }
                if niconico_pv is not None:
                    append_data["niconico_videoId"] = niconico_pv["pvId"]
                    append_data["niconico_views"] = niconico_playable_views[niconico_pv["pvId"]]
                elif recent_niconico_pv is not None:
                    append_data["niconico_videoId"] = recent_niconico_pv["pvId"]
                playlist["data"].append(append_data)
            elif matching_not_embedded_youtube is not None:
                if niconico_pv is not None:
                    append_data = {
                        "songId": song.get("id"),
                        "songType": song.get("songType"),
                        "musicName": song.get("name", "（不明のタイトル）"),
                        "artistName": song.get("artistString", "（不明のアーティスト）"),
                        "service": "NicoNicoDouga",
                        "youtube_videoId": matching_not_embedded_youtube["pvId"],
                        "youtube_views": youtube_not_embedded_views[matching_not_embedded_youtube["pvId"]],
                        "niconico_videoId": niconico_pv["pvId"],
                        "niconico_views": niconico_playable_views[niconico_pv["pvId"]],
                        "niconico_views_is_realtime": False,
                        "niconico_needs_view_filter": False,
                    }
                    playlist["data"].append(append_data)
                elif recent_niconico_pv is not None:
                    append_data = {
                        "songId": song.get("id"),
                        "songType": song.get("songType"),
                        "musicName": song.get("name", "（不明のタイトル）"),
                        "artistName": song.get("artistString", "（不明のアーティスト）"),
                        "service": "NicoNicoDouga",
                        "youtube_videoId": matching_not_embedded_youtube["pvId"],
                        "youtube_views": youtube_not_embedded_views[matching_not_embedded_youtube["pvId"]],
                        "niconico_videoId": recent_niconico_pv["pvId"],
                        "niconico_views": None,
                        "niconico_views_is_realtime": False,
                        "niconico_needs_view_filter": False,
                    }
                    playlist["data"].append(append_data)
            continue

        if youtube_pv is not None:
            append_data = {
                "songId": song.get("id"),
                "songType": song.get("songType"),
                "musicName": song.get("name", "（不明のタイトル）"),
                "artistName": song.get("artistString", "（不明のアーティスト）"),
                "service": "Youtube",
                "youtube_videoId": youtube_pv["pvId"],
                "youtube_views": youtube_playable_views[youtube_pv["pvId"]],
                "niconico_videoId": None,
                "niconico_views": None,
                "niconico_views_is_realtime": False,
                "niconico_needs_view_filter": False,
            }
            if niconico_pv is not None:
                append_data["niconico_videoId"] = niconico_pv["pvId"]
                append_data["niconico_views"] = niconico_playable_views[niconico_pv["pvId"]]
            elif recent_niconico_pv is not None:
                append_data["niconico_videoId"] = recent_niconico_pv["pvId"]
            
            playlist["data"].append(append_data)
        elif niconico_pv is not None:
            append_data = {
                "songId": song.get("id"),
                "songType": song.get("songType"),
                "musicName": song.get("name", "（不明のタイトル）"),
                "artistName": song.get("artistString", "（不明のアーティスト）"),
                "service": "NicoNicoDouga",
                "youtube_videoId": None,
                "youtube_views": None,
                "niconico_videoId": niconico_pv["pvId"],
                "niconico_views": niconico_playable_views[niconico_pv["pvId"]],
                "niconico_views_is_realtime": False,
                "niconico_needs_view_filter": False,
            }
            if not_embedded_youtube is not None:
                append_data["youtube_videoId"] = not_embedded_youtube["pvId"]
                append_data["youtube_views"] = youtube_not_embedded_views[not_embedded_youtube["pvId"]]
            
            playlist["data"].append(append_data)
        elif recent_niconico_pv is not None:
            append_data = {
                "songId": song.get("id"),
                "songType": song.get("songType"),
                "musicName": song.get("name", "（不明のタイトル）"),
                "artistName": song.get("artistString", "（不明のアーティスト）"),
                "service": "NicoNicoDouga",
                "youtube_videoId": None,
                "youtube_views": None,
                "niconico_videoId": recent_niconico_pv["pvId"],
                "niconico_views": None,
                "niconico_views_is_realtime": False,
                "niconico_needs_view_filter": has_nico_view_filter,
            }
            if not_embedded_youtube is not None:
                append_data["youtube_videoId"] = not_embedded_youtube["pvId"]
                append_data["youtube_views"] = youtube_not_embedded_views[not_embedded_youtube["pvId"]]

            playlist["data"].append(append_data)

    if api_errors:
        for err in api_errors:
            safe_print(f"[警告] APIフィルタリング中にエラーが発生しました: {err}")
        playlist["warnings"] = api_errors
        if not playlist["data"]:
            playlist["error"] = " / ".join(api_errors)

    random.shuffle(playlist["data"])  # プレイリストをランダムに並び替える

    return playlist

if __name__ == "__main__":
    # デバッグ用のテスト(50件取得)
    # 引数無しなら50件取得し、そこからランダムに5件表示する。
    
    # コマンドライン引数:
    # "test" が指定されていれば、取得した50件のjsonデータをそのまま表示する
    # "full_test" が指定されていれば、50件ではなく500件取得する
    # "embed_test" が指定されていれば、ニコニコ動画の埋め込みプレイヤーでの再生可否関数をテストする

    is_test_mode = True
    is_print_data = False
    if len(sys.argv) > 1:
        if sys.argv[1] == "test":
            is_print_data = True
        elif sys.argv[1] == "embed_test":
            video_ids = ["sm47104468", "sm28636906", "sm40000000"] # テスト用(視聴可能、視聴不可、非公開)

            for i, vid in enumerate(video_ids, 1):
                result = isPlayable_nicovideo_embed_html(vid, False)
                print(f"{vid} / 再生可否: {result.get('isPlayable')}, 理由: {result.get('reason')}")

                # テスト用に最後の1件は間隔を空けない
                if i < len(video_ids):
                    time.sleep(0.75) # 0.75秒待機
                else:
                    sys.exit(0)
        elif sys.argv[1] == "full_test":
            is_print_data = True
            is_test_mode = False

    search_params = VocaDBSearchParams()
    playlist = create_music_playlist(search_params, test=is_test_mode)
    if playlist["error"]:
        print(f"Error: {playlist['error']}")
    else:
        if is_print_data:
            print(playlist["data"])
        else:
            print(f"取得件数: {len(playlist['data'])}件")
            picked = random.sample(playlist["data"], min(5, len(playlist["data"])))  # 取得したプレイリストの中からランダムに5件表示
            print("ランダムに選ばれた5件の曲情報")
            for song in picked:
                print(f"{('https://youtu.be/'+song['youtube_videoId']) if song['youtube_videoId'] is not None else ('https://nico.ms/'+song['niconico_videoId'])} - {song['musicName']} by {song['artistName']}")