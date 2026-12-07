package com.vocadbrandomplay

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class StoresAndSecurityTest {

    @get:Rule
    val tmpFolder = TemporaryFolder()

    @Test
    fun testMylistStoreCrudAndCorruptJson() {
        val file = File(tmpFolder.root, "mylists.json")
        val store = MylistStore(file)
        assertEquals(0, store.listMylists().length())

        val created = store.createMylist("お気に入り")
        assertTrue(created.getBoolean("ok"))
        val mlId = created.getJSONObject("mylist").getString("id")

        assertFalse(store.createMylist("お気に入り").getBoolean("ok"))
        assertFalse(store.createMylist("   ").getBoolean("ok"))

        assertTrue(store.renameMylist(mlId, "神曲").getBoolean("ok"))

        val track = JSONObject().apply {
            put("songId", 12345)
            put("musicName", "メルト")
            put("artistName", "ryo")
            put("service", "Youtube")
            put("youtube_videoId", "abcdefghijk")
        }
        val setRes = store.setTrackMylists(track, listOf(mlId))
        assertTrue(setRes.getBoolean("ok"))
        val trackKey = setRes.getString("trackKey")
        assertEquals("song:12345", trackKey)

        val reloaded = MylistStore(file).listMylists()
        assertEquals(1, reloaded.length())
        assertEquals(1, reloaded.getJSONObject(0).getJSONArray("tracks").length())

        assertTrue(store.removeTrack(mlId, trackKey).getBoolean("ok"))
        assertEquals(0, store.listMylists().getJSONObject(0).getJSONArray("tracks").length())
        assertTrue(store.deleteMylist(mlId).getBoolean("ok"))
        assertEquals(0, store.listMylists().length())

        file.writeText("{corrupt json")
        assertEquals(0, store.listMylists().length())
    }

    @Test
    fun testFilterPresetStoreCrudAndValidation() {
        val file = File(tmpFolder.root, "filter_presets.json")
        val store = FilterPresetStore(file)
        val params = JSONObject().apply {
            put("songTypes", JSONArray(listOf("Original")))
            put("artistId", JSONArray(listOf(1, 14)))
            put("artistFilterMode", "AND")
            put("artistMatchMode", "exact")
            put("afterDate", "2023-01-01")
            put("beforeDate", "2024-12-31")
        }
        val saved = store.savePreset("ミクリン厳選", params)
        assertTrue(saved.getBoolean("ok"))
        val presetId = saved.getJSONObject("preset").getString("id")

        assertFalse(store.savePreset("ミクリン厳選", params).getBoolean("ok"))
        assertFalse(store.savePreset("不正", JSONObject().apply { put("songTypes", JSONArray(listOf("Invalid"))) }).getBoolean("ok"))

        val updated = store.updatePreset(presetId, name = "ミクリンv2", params = JSONObject().apply { put("songTypes", JSONArray(listOf("Remix"))) })
        assertTrue(updated.getBoolean("ok"))
        assertEquals("ミクリンv2", updated.getJSONObject("preset").getString("name"))

        assertEquals(1, FilterPresetStore(file).listPresets().length())
        assertTrue(store.deletePreset(presetId).getBoolean("ok"))
        assertEquals(0, store.listPresets().length())

        file.writeText("not valid json")
        assertEquals(0, store.listPresets().length())
    }

    @Test
    fun testSettingsStoreMaskSaveClearAndCorrupt() {
        assertEquals("", SettingsStore.maskApiKey(null))
        assertEquals("********", SettingsStore.maskApiKey("12345678"))
        assertEquals("AIza********1234", SettingsStore.maskApiKey("AIzaSyABCDEF1234"))

        val file = File(tmpFolder.root, "settings.json")
        val store = SettingsStore(file)
        assertFalse(store.getApiKeyStatus().getBoolean("configured"))

        assertFalse(store.setYoutubeApiKey("short").getBoolean("ok"))
        assertFalse(store.setYoutubeApiKey("bad key with spaces!").getBoolean("ok"))

        val saved = store.setYoutubeApiKey("AIzaSavedKey_987654321")
        assertTrue(saved.getBoolean("ok"))
        assertTrue(saved.getJSONObject("status").getBoolean("configured"))
        assertEquals("AIzaSavedKey_987654321", SettingsStore(file).getYoutubeApiKey())

        val cleared = store.setYoutubeApiKey(null)
        assertTrue(cleared.getBoolean("ok"))
        assertFalse(cleared.getJSONObject("status").getBoolean("configured"))
        assertNull(store.getYoutubeApiKey())

        file.writeText("{broken")
        assertNull(store.getYoutubeApiKey())
    }

    @Test
    fun testUrlValidator() {
        assertTrue(UrlValidator.isAllowedExternalUrl("https://youtu.be/dQw4w9WgXcQ"))
        assertTrue(UrlValidator.isAllowedExternalUrl("https://www.nicovideo.jp/watch/sm9"))
        assertTrue(UrlValidator.isAllowedExternalUrl("https://vocadb.net/S/1"))
        assertFalse(UrlValidator.isAllowedExternalUrl("javascript:alert(1)"))
        assertFalse(UrlValidator.isAllowedExternalUrl("file:///etc/passwd"))
        assertFalse(UrlValidator.isAllowedExternalUrl("https://evil.example.com/watch?v=1"))
        assertFalse(UrlValidator.isAllowedExternalUrl("https://youtube.com.evil.com/watch?v=1"))
    }

    @Test
    fun testLocalWebServerStaticAndApiSecurity() {
        val settingsStore = SettingsStore(File(tmpFolder.root, "settings.json"))
        val mylistStore = MylistStore(File(tmpFolder.root, "mylists.json"))
        val presetStore = FilterPresetStore(File(tmpFolder.root, "filter_presets.json"))
        val api = VocaDbApi(apiKeyProvider = { settingsStore.getYoutubeApiKey() }, sleepMs = {})

        val assets = mapOf(
            "web/index.html" to """<html><head><script src="./script.js" defer></script></head><body>OK</body></html>""".toByteArray(Charsets.UTF_8),
            "web/nico_android_jsapi.js" to "window.NicoAndroidPlayer = {};".toByteArray(Charsets.UTF_8),
        )
        val server = LocalWebServer(
            assetReader = { assets[it] },
            vocaDbApi = api,
            mylistStore = mylistStore,
            filterPresetStore = presetStore,
            settingsStore = settingsStore,
            appVersion = "1.0.0",
        )
        server.start()
        val client = OkHttpClient()
        try {
            val base = "http://127.0.0.1:${server.port}"

            // 静的ファイル配信 + Referrer-Policy ヘッダ + Android専用 jsapi スクリプト自動注入確認
            client.newCall(Request.Builder().url("$base/").get().build()).execute().use { resp ->
                assertEquals(200, resp.code)
                assertEquals("strict-origin-when-cross-origin", resp.header("Referrer-Policy"))
                val html = resp.body!!.string()
                assertTrue(html.contains("OK"))
                assertTrue(html.contains("""<script src="./nico_android_jsapi.js" defer></script>"""))
            }

            // トークンなし POST /api/* は 403
            val jsonType = "application/json; charset=utf-8".toMediaType()
            client.newCall(
                Request.Builder()
                    .url("$base/api/get_app_version")
                    .post("{}".toRequestBody(jsonType))
                    .build()
            ).execute().use { resp ->
                assertEquals(403, resp.code)
            }

            // トークンあり get_app_version
            client.newCall(
                Request.Builder()
                    .url("$base/api/get_app_version")
                    .header("X-VocaDB-Token", server.bridgeToken)
                    .post("{}".toRequestBody(jsonType))
                    .build()
            ).execute().use { resp ->
                assertEquals(200, resp.code)
                assertEquals("\"1.0.0\"", resp.body!!.string())
            }

            // API キー未設定時の get_new_playlist はブロックされる
            client.newCall(
                Request.Builder()
                    .url("$base/api/get_new_playlist")
                    .header("X-VocaDB-Token", server.bridgeToken)
                    .post("""{"params":null}""".toRequestBody(jsonType))
                    .build()
            ).execute().use { resp ->
                assertEquals(200, resp.code)
                val body = JSONObject(resp.body!!.string())
                assertEquals(0, body.getJSONArray("data").length())
                assertTrue(body.getString("error").contains("API キー"))
            }
        } finally {
            server.stop()
        }
    }
}
