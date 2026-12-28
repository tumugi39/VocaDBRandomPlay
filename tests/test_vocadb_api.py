import datetime
import json
import unittest
from unittest.mock import MagicMock, patch

import requests

import vocadb_api


def _make_song(
    song_id: int,
    name: str = "Test Song",
    artist: str = "Test Artist",
    song_type: str = "Original",
    yt_id: str | None = None,
    nico_id: str | None = None,
    nico_publish_date: str | None = None,
    vocalists: list[dict] | None = None,
) -> dict:
    pvs = []
    if yt_id:
        pvs.append({
            "service": "Youtube",
            "pvId": yt_id,
            "disabled": False,
            "pvType": "Original",
        })
    if nico_id:
        pv = {
            "service": "NicoNicoDouga",
            "pvId": nico_id,
            "disabled": False,
            "pvType": "Original",
        }
        if nico_publish_date:
            pv["publishDate"] = nico_publish_date
        pvs.append(pv)

    artists = []
    if vocalists is not None:
        artists = vocalists
    else:
        artists = [{
            "categories": "Vocalist",
            "artist": {"id": 1, "name": "初音ミク", "artistType": "Vocaloid"},
        }]

    return {
        "id": song_id,
        "name": name,
        "artistString": artist,
        "songType": song_type,
        "pvs": pvs,
        "artists": artists,
    }


def _mock_json_response(payload: dict, status_code: int = 200) -> MagicMock:
    resp = MagicMock()
    resp.status_code = status_code
    resp.json.return_value = payload
    if status_code >= 400:
        resp.raise_for_status.side_effect = requests.exceptions.HTTPError(
            f"HTTP {status_code}", response=resp
        )
    else:
        resp.raise_for_status.return_value = None
    return resp


class TestSelectNonOverlappingNumbers(unittest.TestCase):
    def test_boundary_500_with_10_x_50(self):
        nums = vocadb_api.select_non_overlapping_numbers(
            0, 500 - 50, 10, 50, inclusive=False
        )
        self.assertEqual(len(nums), 10)
        self.assertEqual(nums, [i * 50 for i in range(10)])

    def test_count_zero_returns_empty(self):
        self.assertEqual(vocadb_api.select_non_overlapping_numbers(0, 100, 0, 10), [])

    def test_negative_gap_raises(self):
        with self.assertRaises(ValueError):
            vocadb_api.select_non_overlapping_numbers(0, 100, 3, -1)

    def test_range_too_small_raises(self):
        with self.assertRaises(ValueError):
            vocadb_api.select_non_overlapping_numbers(0, 10, 5, 5, inclusive=True)

    def test_non_overlapping_spacing(self):
        nums = vocadb_api.select_non_overlapping_numbers(0, 1000, 10, 50, inclusive=True)
        self.assertEqual(len(nums), 10)
        for a, b in zip(nums, nums[1:]):
            self.assertGreaterEqual(b - a, 50)


class TestVocaDBSearchParams(unittest.TestCase):
    def test_defaults(self):
        sp = vocadb_api.VocaDBSearchParams.from_dict(None)
        self.assertIsNone(sp.songTypes)
        self.assertIsNone(sp.artistId)
        self.assertEqual(sp.artistFilterMode, "OR")
        self.assertEqual(sp.artistMatchMode, "partial")
        self.assertEqual(sp.viewsFilterMode, "OR")

    def test_date_only_before_date_flag(self):
        sp = vocadb_api.VocaDBSearchParams.from_dict({
            "afterDate": "2024-01-01",
            "beforeDate": "2024-12-31",
        })
        self.assertEqual(sp.afterDate, datetime.datetime(2024, 1, 1, 0, 0))
        self.assertEqual(sp.beforeDate, datetime.datetime(2024, 12, 31, 0, 0))
        self.assertTrue(sp._before_date_is_date_only)

        sp_dt = vocadb_api.VocaDBSearchParams.from_dict({
            "beforeDate": "2024-12-31T12:30:00",
        })
        self.assertFalse(sp_dt._before_date_is_date_only)

    def test_views_and_modes_validation(self):
        sp = vocadb_api.VocaDBSearchParams.from_dict({
            "songTypes": ["Original"],
            "artistId": [1, 14],
            "artistFilterMode": "and",
            "artistMatchMode": "EXACT",
            "min_views": {"Youtube": "1000", "NicoNicoDouga": 500},
            "max_views": {"Youtube": 5000, "NicoNicoDouga": None},
            "viewsFilterMode": "and",
        })
        self.assertEqual(sp.artistFilterMode, "AND")
        self.assertEqual(sp.artistMatchMode, "exact")
        self.assertEqual(sp.viewsFilterMode, "AND")
        self.assertEqual(sp.min_views, {"Youtube": 1000, "NicoNicoDouga": 500})
        self.assertEqual(sp.max_views, {"Youtube": 5000, "NicoNicoDouga": None})

    def test_invalid_values_raise(self):
        # 未知のキーは無視されエラーにならない
        sp_unknown = vocadb_api.VocaDBSearchParams.from_dict({"unknownKey": 123})
        self.assertIsNone(sp_unknown.songTypes)
        with self.assertRaises(ValueError):
            vocadb_api.VocaDBSearchParams.from_dict({"songTypes": ["Cover"]})
        with self.assertRaises(ValueError):
            vocadb_api.VocaDBSearchParams.from_dict({"artistFilterMode": "XOR"})
        with self.assertRaises(ValueError):
            vocadb_api.VocaDBSearchParams.from_dict({"viewsFilterMode": "NAND"})
        with self.assertRaises(ValueError):
            vocadb_api.VocaDBSearchParams.from_dict({
                "afterDate": "2025-01-01",
                "beforeDate": "2024-01-01",
            })
        with self.assertRaises(ValueError):
            vocadb_api.VocaDBSearchParams.from_dict({
                "min_views": {"Youtube": 5000},
                "max_views": {"Youtube": 1000},
            })

    def test_selectable_voicebanks_count_and_no_kotonoha_combined(self):
        vbs = vocadb_api.get_selectable_voicebanks()
        self.assertEqual(len(vbs), 41)
        ids = {v["id"] for v in vbs}
        self.assertNotIn(vocadb_api.KOTONOHA_COMBINED_ID, ids)
        self.assertIn(vocadb_api.KOTONOHA_AKANE_ID, ids)
        self.assertIn(vocadb_api.KOTONOHA_AOI_ID, ids)


class TestVocaDBSearch(unittest.TestCase):
    def setUp(self):
        vocadb_api._VOICEBANK_SUBTREE_CACHE.clear()
        vocadb_api._ARTIST_BASE_CACHE.clear()

    def test_query_params_before_date_inclusive_and_pv_services(self):
        captured_params = []

        def fake_get(url, params=None, headers=None, timeout=None):
            captured_params.append(dict(params))
            if params.get("maxResults") == 1:
                return _mock_json_response({"totalCount": 1, "items": []})
            return _mock_json_response({"items": [_make_song(10, nico_id="sm10")]})

        sp = vocadb_api.VocaDBSearchParams.from_dict({
            "beforeDate": "2024-05-10",
            "excludedTagIds": [100, 200],
            "min_views": {"NicoNicoDouga": 1000},
        })
        with patch.object(vocadb_api.requests, "get", side_effect=fake_get):
            res = vocadb_api.vocadb_search(sp, test=True)

        self.assertIsNone(res["error"])
        self.assertEqual(len(res["data"]), 1)
        first = captured_params[0]
        second = captured_params[1]
        self.assertEqual(first["beforeDate"], "2024-05-11T00:00:00")
        self.assertEqual(first["excludedTagIds[]"], [6751, 100, 200])
        self.assertNotIn("excludedTagIds[0]", first)
        self.assertTrue(first["childTags"])
        self.assertEqual(first["pvServices"], "NicoNicoDouga")
        # プローブは fields 省略・sort=None・getTotalCount=True
        self.assertNotIn("fields", first)
        self.assertEqual(first["sort"], "None")
        self.assertTrue(first["getTotalCount"])
        # 本取得は getTotalCount=False・PVs,Artists のみ・AdditionDate
        self.assertEqual(second["fields"], "PVs,Artists")
        self.assertEqual(second["sort"], "AdditionDate")
        self.assertFalse(second["getTotalCount"])

        # excludedTagIds 未指定時でも 6751 が自動除外され、重複指定時も重複しない
        captured_params.clear()
        with patch.object(vocadb_api.requests, "get", side_effect=fake_get):
            vocadb_api.vocadb_search(vocadb_api.VocaDBSearchParams(), test=True)
        self.assertEqual(captured_params[0]["excludedTagIds[]"], [6751])
        self.assertNotIn("excludedTagIds[0]", captured_params[0])
        self.assertTrue(captured_params[0]["childTags"])

        captured_params.clear()
        with patch.object(vocadb_api.requests, "get", side_effect=fake_get):
            vocadb_api.vocadb_search(vocadb_api.VocaDBSearchParams.from_dict({"excludedTagIds": [6751]}), test=True)
        self.assertEqual(captured_params[0]["excludedTagIds[]"], [6751])

    def test_vocadb_search_retries_on_transient_timeout(self):
        attempts = {"count": 0}

        def flaky_get(url, params=None, headers=None, timeout=None):
            attempts["count"] += 1
            if attempts["count"] == 1:
                raise requests.exceptions.ReadTimeout("timed out")
            if params.get("maxResults") == 1:
                return _mock_json_response({"totalCount": 1, "items": []})
            return _mock_json_response({"items": [_make_song(99, yt_id="abc12345678")]})

        with (
            patch.object(vocadb_api.requests, "get", side_effect=flaky_get),
            patch.object(vocadb_api.time, "sleep", return_value=None),
        ):
            res = vocadb_api.vocadb_search(vocadb_api.VocaDBSearchParams(), test=True)

        self.assertIsNone(res["error"])
        self.assertEqual(len(res["data"]), 1)
        self.assertEqual(attempts["count"], 3)

    def test_or_mode_dedupes_and_uses_artist_id_array(self):
        captured_artists = []
        s1 = _make_song(
            1,
            vocalists=[{"categories": "Vocalist", "artist": {"id": 1, "artistType": "Vocaloid"}}],
        )
        s2 = _make_song(
            2,
            vocalists=[{"categories": "Vocalist", "artist": {"id": 14, "artistType": "Vocaloid"}}],
        )

        def fake_get(url, params=None, headers=None, timeout=None):
            captured_artists.append(params.get("artistId[]"))
            if params.get("maxResults") == 1:
                return _mock_json_response({"totalCount": 2, "items": []})
            if params.get("artistId[]") == [1]:
                return _mock_json_response({"items": [s1, s2]})
            return _mock_json_response({"items": [s2]})

        sp = vocadb_api.VocaDBSearchParams.from_dict({
            "artistId": [1, 14],
            "artistFilterMode": "OR",
            "artistMatchMode": "partial",
        })
        with patch.object(vocadb_api.requests, "get", side_effect=fake_get):
            res = vocadb_api.vocadb_search(sp, test=True)

        self.assertIsNone(res["error"])
        self.assertEqual({s["id"] for s in res["data"]}, {1, 2})
        self.assertIn([1], captured_artists)
        self.assertIn([14], captured_artists)

    def test_kotonoha_combined_rule_and_exact_child_voicebank(self):
        # 琴葉茜(40988) + 琴葉葵(40989) の両選択時は 129575(combined) 単独曲も AND/exact で一致
        combined_song = _make_song(
            101,
            vocalists=[{
                "categories": "Vocalist",
                "artist": {"id": vocadb_api.KOTONOHA_COMBINED_ID, "artistType": "Unknown"},
            }],
        )
        akane_only_song = _make_song(
            102,
            vocalists=[{
                "categories": "Vocalist",
                "artist": {"id": vocadb_api.KOTONOHA_AKANE_ID, "artistType": "Voiceroid"},
            }],
        )
        subtrees = {
            vocadb_api.KOTONOHA_AKANE_ID: frozenset({vocadb_api.KOTONOHA_AKANE_ID}),
            vocadb_api.KOTONOHA_AOI_ID: frozenset({vocadb_api.KOTONOHA_AOI_ID}),
            vocadb_api.KOTONOHA_COMBINED_ID: frozenset({vocadb_api.KOTONOHA_COMBINED_ID}),
        }
        # AND + exact: combined_song は一致、akane_only_song は不一致
        self.assertTrue(
            vocadb_api._song_matches_artist_rules(
                combined_song,
                [vocadb_api.KOTONOHA_AKANE_ID, vocadb_api.KOTONOHA_AOI_ID],
                "AND",
                "exact",
                subtrees,
                [0],
            )
        )
        self.assertFalse(
            vocadb_api._song_matches_artist_rules(
                akane_only_song,
                [vocadb_api.KOTONOHA_AKANE_ID, vocadb_api.KOTONOHA_AOI_ID],
                "AND",
                "exact",
                subtrees,
                [0],
            )
        )

        # 子ボイスバンク(例: 初音ミク V4X = 50000) の exact マッチ
        child_song = _make_song(
            201,
            vocalists=[{
                "categories": "Vocalist",
                "artist": {"id": 50000, "artistType": "Vocaloid"},
            }],
        )
        vocadb_api._ARTIST_BASE_CACHE[50000] = 1
        self.assertTrue(
            vocadb_api._song_matches_artist_rules(
                child_song,
                [1],
                "OR",
                "exact",
                {1: frozenset({1})},
                [0],
            )
        )


class TestYouTubeAndNiconicoFilters(unittest.TestCase):
    def test_filter_youtube_ids_empty(self):
        res = vocadb_api.filter_youtube_ids([])
        self.assertEqual(res, {"data": [], "not_embedded": [], "error": None})

    def test_filter_youtube_ids_missing_key(self):
        with patch.object(vocadb_api, "get_effective_youtube_api_key", return_value=(None, "none")):
            res = vocadb_api.filter_youtube_ids(["abcdefghijk"])
        self.assertIsNotNone(res["error"])
        self.assertEqual(res["data"], [])

    def test_filter_youtube_ids_embeddable_and_views(self):
        fake_yt = MagicMock()
        fake_yt.videos.return_value.list.return_value.execute.return_value = {
            "items": [
                {"id": "vid_ok_0001", "status": {"embeddable": True}, "statistics": {"viewCount": "2500"}},
                {"id": "vid_low_002", "status": {"embeddable": True}, "statistics": {"viewCount": "500"}},
                {"id": "vid_high_03", "status": {"embeddable": True}, "statistics": {"viewCount": "99999"}},
                {"id": "vid_noemb_4", "status": {"embeddable": False}, "statistics": {"viewCount": "3000"}},
            ]
        }
        with patch.object(vocadb_api, "get_effective_youtube_api_key", return_value=("AIzaTestKey12345", "settings")), \
             patch.object(vocadb_api, "build", return_value=fake_yt):
            res = vocadb_api.filter_youtube_ids(
                ["vid_ok_0001", "vid_low_002", "vid_high_03", "vid_noemb_4"],
                min_views=1000,
                max_views=10000,
            )
        self.assertIsNone(res["error"])
        self.assertEqual(res["data"], [{"id": "vid_ok_0001", "views": 2500}])
        self.assertEqual(res["not_embedded"], [{"id": "vid_noemb_4", "views": 3000}])

    def test_filter_niconico_ids_empty_and_dedupe(self):
        self.assertEqual(vocadb_api.filter_niconico_ids([]), {"data": [], "error": None})

        captured = []

        def fake_get(url, params=None, headers=None, timeout=None):
            captured.append(params)
            return _mock_json_response({"data": [{"contentId": "sm9", "viewCounter": 12345}]})

        with patch.object(vocadb_api.requests, "get", side_effect=fake_get):
            res = vocadb_api.filter_niconico_ids(["sm9", "sm9"], min_views=100)
        self.assertIsNone(res["error"])
        self.assertEqual(res["data"], [{"id": "sm9", "views": 12345}])
        self.assertEqual(captured[0]["_limit"], 1)
        self.assertEqual(captured[0]["filters[viewCounter][gte]"], 100)

    def test_filter_niconico_ids_http_error_and_partial_chunk_failure(self):
        # 単一チャンクで HTTP 429 -> raise_for_status() により error 設定
        with patch.object(
            vocadb_api.requests, "get", return_value=_mock_json_response({}, status_code=429)
        ):
            res = vocadb_api.filter_niconico_ids(["sm1"])
        self.assertIsNotNone(res["error"])
        self.assertEqual(res["data"], [])

        # 2チャンク中2チャンク目が503失敗 -> 1チャンク目のデータと error が返る
        ids = [f"sm{i}" for i in range(105)]
        responses = [
            _mock_json_response({"data": [{"contentId": "sm0", "viewCounter": 100}]}, 200),
            _mock_json_response({}, 503),
        ]
        with patch.object(vocadb_api.requests, "get", side_effect=responses):
            res2 = vocadb_api.filter_niconico_ids(ids)
        self.assertIsNotNone(res2["error"])
        self.assertEqual(len(res2["data"]), 1)


class TestParseNicovideoEmbedHtml(unittest.TestCase):
    def test_playable_with_realtime_views(self):
        props = json.dumps({"viewCounter": 54321})
        html_body = f'<div id="ext-player" data-props="{props.replace(chr(34), "&quot;")}"></div>'
        res = vocadb_api.parse_nicovideo_embed_html(
            html_body, "https://embed.nicovideo.jp/watch/sm9", 200, is_link=False
        )
        self.assertTrue(res["isPlayable"])
        self.assertIsNone(res["reason"])
        self.assertEqual(res["views"], 54321)

    def test_externally_unwatchable(self):
        props = json.dumps({
            "errorParams": {"code": "externally_unwatchable"},
            "viewCounter": 1000,
        })
        html_body = f'<div data-props="{props.replace(chr(34), "&quot;")}"></div>'
        res_embed = vocadb_api.parse_nicovideo_embed_html(
            html_body, "https://embed.nicovideo.jp/watch/sm9", 200, is_link=False
        )
        self.assertFalse(res_embed["isPlayable"])
        self.assertEqual(res_embed["views"], 1000)

        res_link = vocadb_api.parse_nicovideo_embed_html(
            html_body, "https://embed.nicovideo.jp/watch/sm9", 200, is_link=True
        )
        self.assertTrue(res_link["isPlayable"])

    def test_possibly_deleted_and_http_404(self):
        res_del = vocadb_api.parse_nicovideo_embed_html(
            "",
            "https://embed.nicovideo.jp/watch/sm9?code=possibly_deleted_video",
            404,
            is_link=False,
        )
        self.assertFalse(res_del["isPlayable"])
        self.assertIn("削除", res_del["reason"])

        res_404 = vocadb_api.parse_nicovideo_embed_html(
            "<html>Not Found</html>",
            "https://embed.nicovideo.jp/watch/sm9",
            404,
            is_link=False,
        )
        self.assertFalse(res_404["isPlayable"])
        self.assertIn("404", res_404["reason"])


class TestCreateMusicPlaylist(unittest.TestCase):
    def test_niconico_only_view_filter_excludes_yt_only_and_skips_yt_api_for_excluded(self):
        songs = [
            _make_song(1, "NicoOnlyMatch", nico_id="sm100"),
            _make_song(2, "YtOnly", yt_id="yt_only_001"),
            _make_song(3, "BothMatch", yt_id="yt_both_002", nico_id="sm200"),
        ]
        sp = vocadb_api.VocaDBSearchParams.from_dict({
            "min_views": {"NicoNicoDouga": 10000},
        })

        with patch.object(vocadb_api, "vocadb_search", return_value={"data": songs, "error": None}), \
             patch.object(
                 vocadb_api,
                 "filter_niconico_ids",
                 return_value={
                     "data": [{"id": "sm100", "views": 15000}, {"id": "sm200", "views": 20000}],
                     "error": None,
                 },
             ) as mock_nico, \
             patch.object(
                 vocadb_api,
                 "filter_youtube_ids",
                 return_value={"data": [{"id": "yt_both_002", "views": 500}], "not_embedded": [], "error": None},
             ) as mock_yt:
            res = vocadb_api.create_music_playlist(sp)

        self.assertIsNone(res["error"])
        ids = {item["songId"] for item in res["data"]}
        self.assertEqual(ids, {1, 3})
        # YouTube API にはニコニコ通過済みの song3 の YouTube ID だけが渡される（クォータ節約）
        mock_yt.assert_called_once_with(["yt_both_002"], None, None)
        mock_nico.assert_called_once()

    def test_youtube_only_view_filter(self):
        songs = [
            _make_song(1, "YtMatch", yt_id="yt_match_01"),
            _make_song(2, "NicoOnly", nico_id="sm200"),
        ]
        sp = vocadb_api.VocaDBSearchParams.from_dict({
            "min_views": {"Youtube": 5000},
        })
        with patch.object(vocadb_api, "vocadb_search", return_value={"data": songs, "error": None}), \
             patch.object(
                 vocadb_api,
                 "filter_youtube_ids",
                 return_value={"data": [{"id": "yt_match_01", "views": 8000}], "not_embedded": [], "error": None},
             ), \
             patch.object(vocadb_api, "filter_niconico_ids", return_value={"data": [], "error": None}) as mock_nico:
            res = vocadb_api.create_music_playlist(sp)

        self.assertIsNone(res["error"])
        self.assertEqual([item["songId"] for item in res["data"]], [1])
        # YouTube通過曲にニコニコPVがないので空リストで呼ばれる（APIリクエストなし）
        mock_nico.assert_called_once_with([], None, None)

    def test_both_views_and_vs_or_mode(self):
        songs = [
            _make_song(1, "BothPass", yt_id="yt_11111111", nico_id="sm1"),
            _make_song(2, "OnlyYtPass", yt_id="yt_22222222", nico_id="sm2"),
            _make_song(3, "OnlyNicoPass", yt_id="yt_33333333", nico_id="sm3"),
        ]

        # AND モード: 両方満たす song 1 のみ
        sp_and = vocadb_api.VocaDBSearchParams.from_dict({
            "min_views": {"Youtube": 1000, "NicoNicoDouga": 1000},
            "viewsFilterMode": "AND",
        })
        with patch.object(vocadb_api, "vocadb_search", return_value={"data": songs, "error": None}), \
             patch.object(
                 vocadb_api,
                 "filter_youtube_ids",
                 return_value={
                     "data": [{"id": "yt_11111111", "views": 2000}, {"id": "yt_22222222", "views": 3000}],
                     "not_embedded": [],
                     "error": None,
                 },
             ), \
             patch.object(
                 vocadb_api,
                 "filter_niconico_ids",
                 return_value={"data": [{"id": "sm1", "views": 4000}], "error": None},
             ):
            res_and = vocadb_api.create_music_playlist(sp_and)
        self.assertEqual([item["songId"] for item in res_and["data"]], [1])

        # OR モード: いずれか満たす song 1, 2, 3 すべて
        sp_or = vocadb_api.VocaDBSearchParams.from_dict({
            "min_views": {"Youtube": 1000, "NicoNicoDouga": 1000},
            "viewsFilterMode": "OR",
        })
        with patch.object(vocadb_api, "vocadb_search", return_value={"data": songs, "error": None}), \
             patch.object(
                 vocadb_api,
                 "filter_youtube_ids",
                 return_value={
                     "data": [
                         {"id": "yt_11111111", "views": 2000},
                         {"id": "yt_22222222", "views": 3000},
                         {"id": "yt_33333333", "views": 100},
                     ],
                     "not_embedded": [],
                     "error": None,
                 },
             ), \
             patch.object(
                 vocadb_api,
                 "filter_niconico_ids",
                 return_value={
                     "data": [
                         {"id": "sm1", "views": 4000},
                         {"id": "sm2", "views": 200},
                         {"id": "sm3", "views": 5000},
                     ],
                     "error": None,
                 },
             ):
            res_or = vocadb_api.create_music_playlist(sp_or)
        self.assertEqual({item["songId"] for item in res_or["data"]}, {1, 2, 3})

    def test_api_warning_when_youtube_fails_but_niconico_succeeds(self):
        songs = [_make_song(1, "Hybrid", yt_id="yt_11111111", nico_id="sm1")]
        with patch.object(vocadb_api, "vocadb_search", return_value={"data": songs, "error": None}), \
             patch.object(
                 vocadb_api,
                 "filter_youtube_ids",
                 return_value={"data": [], "not_embedded": [], "error": "YOUTUBE_API_KEY missing"},
             ), \
             patch.object(
                 vocadb_api,
                 "filter_niconico_ids",
                 return_value={"data": [{"id": "sm1", "views": 1000}], "error": None},
             ):
            res = vocadb_api.create_music_playlist(vocadb_api.VocaDBSearchParams())
        self.assertIsNone(res["error"])
        self.assertEqual(len(res["data"]), 1)
        self.assertEqual(res["data"][0]["service"], "NicoNicoDouga")
        self.assertTrue(len(res["warnings"]) >= 1)

    def test_recent_niconico_pv_fallback(self):
        now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
        songs = [_make_song(99, "BrandNew", nico_id="sm99999999", nico_publish_date=now_iso)]
        with patch.object(vocadb_api, "vocadb_search", return_value={"data": songs, "error": None}), \
             patch.object(vocadb_api, "filter_youtube_ids", return_value={"data": [], "not_embedded": [], "error": None}), \
             patch.object(vocadb_api, "filter_niconico_ids", return_value={"data": [], "error": None}):
            res = vocadb_api.create_music_playlist(vocadb_api.VocaDBSearchParams())
        self.assertIsNone(res["error"])
        self.assertEqual(len(res["data"]), 1)
        self.assertEqual(res["data"][0]["niconico_videoId"], "sm99999999")
        self.assertIsNone(res["data"][0]["niconico_views"])


if __name__ == "__main__":
    unittest.main()
