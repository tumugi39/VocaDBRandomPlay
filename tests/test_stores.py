import os
import tempfile
import unittest
from unittest.mock import patch

from filter_preset_store import FilterPresetStore
from mylist_store import MylistStore, make_track_key
from settings_store import SettingsStore, mask_api_key


class TestMylistStore(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self._tmpdir.name, "mylists.json")
        self.store = MylistStore(self.path)

    def tearDown(self):
        self._tmpdir.cleanup()

    def test_crud_and_persistence(self):
        self.assertEqual(self.store.list_mylists(), [])

        r1 = self.store.create_mylist("お気に入り")
        self.assertTrue(r1["ok"])
        ml_id = r1["mylist"]["id"]

        # 重複名・空名はエラー
        self.assertFalse(self.store.create_mylist("お気に入り")["ok"])
        self.assertFalse(self.store.create_mylist("   ")["ok"])

        # リネーム
        r_ren = self.store.rename_mylist(ml_id, "神曲リスト")
        self.assertTrue(r_ren["ok"])
        self.assertEqual(r_ren["mylist"]["name"], "神曲リスト")

        # 楽曲登録・削除
        track = {
            "songId": 12345,
            "musicName": "メルト",
            "artistName": "ryo",
            "service": "Youtube",
            "youtube_videoId": "abcdefghijk",
            "youtube_views": 100000,
        }
        r_set = self.store.set_track_mylists(track, [ml_id])
        self.assertTrue(r_set["ok"])
        self.assertEqual(r_set["trackKey"], make_track_key(track))

        # 別インスタンスで永続化確認
        reloaded = MylistStore(self.path).list_mylists()
        self.assertEqual(len(reloaded), 1)
        self.assertEqual(len(reloaded[0]["tracks"]), 1)
        self.assertEqual(reloaded[0]["tracks"][0]["musicName"], "メルト")

        r_rem = self.store.remove_track(ml_id, r_set["trackKey"])
        self.assertTrue(r_rem["ok"])
        self.assertEqual(len(self.store.list_mylists()[0]["tracks"]), 0)

        r_del = self.store.delete_mylist(ml_id)
        self.assertTrue(r_del["ok"])
        self.assertEqual(self.store.list_mylists(), [])

    def test_corrupt_json_falls_back_gracefully(self):
        with open(self.path, "w", encoding="utf-8") as f:
            f.write("{broken json")
        self.assertEqual(self.store.list_mylists(), [])


class TestFilterPresetStore(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self._tmpdir.name, "filter_presets.json")
        self.store = FilterPresetStore(self.path)

    def tearDown(self):
        self._tmpdir.cleanup()

    def test_crud_validation_and_persistence(self):
        params = {
            "songTypes": ["Original"],
            "artistId": [1, 14],
            "artistFilterMode": "AND",
            "artistMatchMode": "exact",
            "afterDate": "2023-01-01",
            "beforeDate": "2024-12-31",
            "min_views": {"Youtube": 10000, "NicoNicoDouga": None},
            "max_views": {"Youtube": None, "NicoNicoDouga": None},
            "viewsFilterMode": "OR",
        }
        r1 = self.store.save_preset("ミクリン厳選", params)
        self.assertTrue(r1["ok"])
        preset_id = r1["preset"]["id"]

        # 不正なパラメータや重複名は拒否
        self.assertFalse(self.store.save_preset("ミクリン厳選", params)["ok"])
        self.assertFalse(self.store.save_preset("不正", {"songTypes": ["Invalid"]})["ok"])

        # 更新（名前・パラメータ両方）
        r_upd = self.store.update_preset(preset_id, name="ミクリン厳選v2", params={"songTypes": ["Remix"]})
        self.assertTrue(r_upd["ok"])
        self.assertEqual(r_upd["preset"]["name"], "ミクリン厳選v2")
        self.assertEqual(r_upd["preset"]["params"]["songTypes"], ["Remix"])

        # 再読み込み
        reloaded = FilterPresetStore(self.path).list_presets()
        self.assertEqual(len(reloaded), 1)
        self.assertEqual(reloaded[0]["name"], "ミクリン厳選v2")

        # 削除
        self.assertTrue(self.store.delete_preset(preset_id)["ok"])
        self.assertEqual(self.store.list_presets(), [])

    def test_corrupt_json_falls_back_gracefully(self):
        with open(self.path, "w", encoding="utf-8") as f:
            f.write("not valid json")
        self.assertEqual(self.store.list_presets(), [])


class TestSettingsStore(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self._tmpdir.name, "settings.json")
        self.store = SettingsStore(self.path)

    def tearDown(self):
        self._tmpdir.cleanup()

    def test_mask_api_key(self):
        self.assertEqual(mask_api_key(None), "")
        self.assertEqual(mask_api_key(""), "")
        self.assertEqual(mask_api_key("12345678"), "********")
        self.assertEqual(mask_api_key("AIzaSyABCDEF1234"), "AIza********1234")

    def test_save_load_clear_and_env_fallback(self):
        with patch.dict(os.environ, {}, clear=True):
            st0 = self.store.get_api_key_status()
            self.assertFalse(st0["configured"])
            self.assertEqual(st0["source"], "none")

        with patch.dict(os.environ, {"YOUTUBE_API_KEY": "AIzaEnvKey_0123456789"}, clear=True):
            key, source = self.store.get_effective_youtube_api_key()
            self.assertEqual(key, "AIzaEnvKey_0123456789")
            self.assertEqual(source, "env")

            # settings.json に保存すると env より優先される
            res = self.store.set_youtube_api_key("AIzaSavedKey_987654321")
            self.assertTrue(res["ok"])
            self.assertEqual(res["status"]["source"], "settings")
            self.assertTrue(res["status"]["hasSavedKey"])

            reloaded = SettingsStore(self.path)
            self.assertEqual(
                reloaded.get_effective_youtube_api_key(),
                ("AIzaSavedKey_987654321", "settings"),
            )

            # クリアすると env にフォールバックする
            clr = reloaded.set_youtube_api_key(None)
            self.assertTrue(clr["ok"])
            self.assertEqual(clr["status"]["source"], "env")
            self.assertFalse(clr["status"]["hasSavedKey"])

    def test_invalid_key_rejected_and_corrupt_json(self):
        bad_short = self.store.set_youtube_api_key("short")
        self.assertFalse(bad_short["ok"])
        bad_chars = self.store.set_youtube_api_key("AIza invalid key with spaces!")
        self.assertFalse(bad_chars["ok"])

        with open(self.path, "w", encoding="utf-8") as f:
            f.write("{corrupt")
        self.assertIsNone(self.store.get_youtube_api_key())


if __name__ == "__main__":
    unittest.main()
