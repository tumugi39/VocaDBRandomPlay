import os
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

load_dotenv()

HEADERS = {
    # VocaDB APIのルールに従い、識別可能なUser-Agentを指定する
    "User-Agent": "VocaDBRandomPlay/1.0 (https://github.com/tumugi39/VocaDBRandomPlay)"
}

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
            result[key] = int(val)
    return result


def _normalize_int_list(values: list[int | str] | None) -> list[int] | None:
    if values is None:
        return None
    if not isinstance(values, list):
        raise TypeError(f"整数リストの型が不正です: {type(values).__name__}")
    normalized = [int(v) for v in values if v is not None and v != ""]
    return normalized if normalized else None


def _normalize_optional_int(value: int | str | None) -> int | None:
    if value is None or value == "":
        return None
    return int(value)


class VocaDBSearchParams:
    ALLOWED_KEYS = frozenset({
        "songTypes",
        "artistId",
        "afterDate",
        "beforeDate",
        "min_views",
        "max_views",
        "excludedTagIds",
        "releaseEventId",
    })

    def __init__(
        self,
        songTypes: list[str] | None = None,
        artistId: list[int] | None = None,
        afterDate: datetime.datetime | datetime.date | str | None = None,
        beforeDate: datetime.datetime | datetime.date | str | None = None,
        min_views: dict[str, int | None] | None = None,
        max_views: dict[str, int | None] | None = None,
        excludedTagIds: list[int] | None = None,
        releaseEventId: int | None = None,
    ):
        self.songTypes = list(songTypes) if songTypes else None
        self.artistId = _normalize_int_list(artistId)
        self.afterDate = _normalize_date(afterDate)
        self.beforeDate = _normalize_date(beforeDate)
        self.min_views = _normalize_views_dict(min_views)
        self.max_views = _normalize_views_dict(max_views)
        self.excludedTagIds = _normalize_int_list(excludedTagIds)
        self.releaseEventId = _normalize_optional_int(releaseEventId)

    @classmethod
    def from_dict(cls, params: dict | None) -> "VocaDBSearchParams":
        if params is None:
            return cls()
        if not isinstance(params, dict):
            raise TypeError(f"検索パラメータは dict で指定してください: {type(params).__name__}")

        unknown_keys = set(params.keys()) - cls.ALLOWED_KEYS
        if unknown_keys:
            print(f"[警告] 未対応の検索パラメータを無視しました: {sorted(unknown_keys)}")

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

def vocadb_search(
        search_params: VocaDBSearchParams = None,
        test: bool = False
    ) -> dict:
    """
    VocaDBでの検索結果を取得します(1回の検索で500件取得します)
    Parameters:
        songTypes (list[str] | None): 検索する曲タイプのリスト。Noneの場合は全ての曲タイプを対象とする。
        artistId (list[int] | None): 検索するアーティストIDのリスト。Noneの場合は全てのアーティストを対象とする。
        afterDate (datetime.datetime | None): 指定した日付以降に公開された曲を検索する。Noneの場合は制限なし。
        beforeDate (datetime.datetime | None): 指定した日付以前に公開された曲を検索する。Noneの場合は制限なし。
        excludedTagIds (list[int] | None): 除外するタグIDのリスト。Noneの場合は除外なし。
        releaseEventId (int | None): 指定したイベントIDで公開された曲を検索する。Noneの場合は制限なし。
        test (bool): Trueの場合、デバッグ用に50件のみ取得する。
    Returns:
        dict: 検索結果のデータとエラー情報を含む辞書。データは "data" キーに、エラー情報は "error" キーに格納される。
    """
    global HEADERS

    URL = "https://vocadb.net/api/songs"

    # 検索条件が指定されていない場合はデフォルト値を使用
    if search_params is None:
        search_params = VocaDBSearchParams()

    song_types = search_params.songTypes if search_params.songTypes else ["Original", "Remaster", "Remix"]

    onceFetchCount = 5 if test else 50 # 1回の検索で取得する件数（最大は100件、デバッグ用は5件、通常は50件）
    loopCount = 10 # 取得回数

    # 2. 検索パラメータの設定
    params = {
        "songTypes": ",".join(song_types),  # 曲タイプ（オリジナル、リミックス、リマスター）
        "childVoicebanks": True,  # 派生音源（Append, V4Xなど）も含める
        "onlyWithPvs": True, # PVがある曲のみ取得
        "sort": "TagUsageCount", # 割とランダムなソート順になる「タグ使用回数」順にソート
        "fields": "PVs,Artists,Tags,ReleaseEvent",  # 動画IDやタグ情報を含める
        "lang": "Japanese",  # 日本語名で取得
        "maxResults": 1, # 1回の検索で取得する件数（初回はそうヒット件数を取得するために1件のみにする）
        "getTotalCount": True,  # 総ヒット件数も取得
    }

    if search_params.artistId:
        params["artistId"] = search_params.artistId

    if search_params.afterDate:
        params["afterDate"] = search_params.afterDate.isoformat()

    if search_params.beforeDate:
        params["beforeDate"] = search_params.beforeDate.isoformat()

    if search_params.excludedTagIds:
        params["excludedTagIds"] = search_params.excludedTagIds
        params["childTags"] = True  # 派生タグも除外する

    if search_params.releaseEventId:
        params["releaseEventId"] = search_params.releaseEventId

    response_data = {
        "data": [],
        "error": None
    }

    try:
        first_response = requests.get(URL, params=params, headers=HEADERS, timeout=10)
        first_response.raise_for_status()
        result = first_response.json()
        total_count = result.get("totalCount", 0)

        offset_flag = False

        if total_count >= loopCount * onceFetchCount:
            offsets = select_non_overlapping_numbers(0, total_count - onceFetchCount, loopCount, onceFetchCount, False)
        elif total_count > 0:
            offset_flag = True
            offsets = []
        else:
            response_data["error"] = "VocaDBの検索結果が存在しないため、ランダムな取得は行えませんでした。"
            return response_data

        params["maxResults"] = onceFetchCount  # 1回の検索で取得する件数を設定

        for offset_count in range(loopCount):

            if offset_flag:
                # 今回の取得位置
                offset = offset_count * onceFetchCount
                if offset >= total_count:
                    break
            else:
                offset = offsets[offset_count]

            params["start"] = offset
            
            # 3. GETリクエストの送信
            response = requests.get(URL, params=params, headers=HEADERS, timeout=10)
            response.raise_for_status()  # HTTPエラー（4xx, 5xx）があれば例外を発生させる

            data = response.json()
            if not data.get("items"):
                break  # データがなければ終了
            response_data["data"].extend(data.get("items"))

            time.sleep(0.2)  # API制限を避けるために少し待機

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

    api_key = os.getenv("YOUTUBE_API_KEY")
    if not api_key:
        filtered_ids["error"] = "YOUTUBE_API_KEY が設定されていません。"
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
        headers={"User-Agent": "VocaDBRandomPlay/1.0 (https://github.com/tumugi39/VocaDBRandomPlay)"}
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


def create_music_playlist(
    search_params: VocaDBSearchParams,
    test: bool = False
) -> dict:
    vocadb_data = vocadb_search(search_params, test)
    if vocadb_data.get("error"):
        return {"data": [], "error": vocadb_data["error"]}
    
    pv_ids = {
        service_name: [
            pv.get("pvId")
            for song in vocadb_data.get("data", [])
            for pv in song.get("pvs", [])
            if pv.get("service") == service_name and pv.get("disabled") == False and pv.get("pvType") == "Original"
        ]
        for service_name in ("Youtube", "NicoNicoDouga")
    }

    # YouTube動画IDのフィルタリング
    filtered_youtube_ids = filter_youtube_ids(
        pv_ids["Youtube"],
        search_params.min_views.get("Youtube"),
        search_params.max_views.get("Youtube"),
    )

    # ニコニコ動画IDのフィルタリング
    filtered_niconico_ids = filter_niconico_ids(
        pv_ids["NicoNicoDouga"],
        search_params.min_views.get("NicoNicoDouga"),
        search_params.max_views.get("NicoNicoDouga"),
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

    snapshot_cutoff_utc = _get_niconico_snapshot_cutoff_utc()
    has_nico_view_filter = (
        search_params.min_views.get("NicoNicoDouga") is not None
        or search_params.max_views.get("NicoNicoDouga") is not None
    )

    playlist = {"data": [], "error": None, "warnings": []}

    for song in vocadb_data.get("data", []):
        pvs = song.get("pvs", [])
        youtube_pv = next((pv for pv in pvs if pv.get("service") == "Youtube" and pv.get("pvId") in youtube_playable_views), None)
        niconico_pv = next((pv for pv in pvs if pv.get("service") == "NicoNicoDouga" and pv.get("pvId") in niconico_playable_views), None)

        not_embedded_youtube = next((pv for pv in pvs if pv.get("service") == "Youtube" and pv.get("pvId") in youtube_not_embedded_views), None)

        recent_niconico_pv = None
        if niconico_pv is None:
            recent_niconico_pv = next(
                (
                    pv for pv in pvs
                    if pv.get("service") == "NicoNicoDouga"
                    and pv.get("disabled") == False
                    and pv.get("pvType") == "Original"
                    and pv.get("pvId")
                    and _is_recent_niconico_pv(pv, song, snapshot_cutoff_utc)
                ),
                None,
            )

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
            print(f"[警告] APIフィルタリング中にエラーが発生しました: {err}")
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