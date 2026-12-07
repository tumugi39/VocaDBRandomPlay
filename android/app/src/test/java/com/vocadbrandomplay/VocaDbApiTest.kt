package com.vocadbrandomplay

import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.time.LocalDateTime

class VocaDbApiTest {

    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun baseUrl(): String = server.url("/").toString().trimEnd('/')

    private fun makeSong(
        id: Int,
        name: String = "Test Song",
        artist: String = "Test Artist",
        songType: String = "Original",
        ytId: String? = null,
        nicoId: String? = null,
        nicoPublishDate: String? = null,
        vocalists: JSONArray? = null,
    ): JSONObject {
        val pvs = JSONArray()
        if (ytId != null) {
            pvs.put(JSONObject().apply {
                put("service", "Youtube")
                put("pvId", ytId)
                put("disabled", false)
                put("pvType", "Original")
            })
        }
        if (nicoId != null) {
            pvs.put(JSONObject().apply {
                put("service", "NicoNicoDouga")
                put("pvId", nicoId)
                put("disabled", false)
                put("pvType", "Original")
                if (nicoPublishDate != null) put("publishDate", nicoPublishDate)
            })
        }
        val artists = vocalists ?: JSONArray().put(JSONObject().apply {
            put("categories", "Vocalist")
            put("artist", JSONObject().apply {
                put("id", 1)
                put("name", "初音ミク")
                put("artistType", "Vocaloid")
            })
        })
        return JSONObject().apply {
            put("id", id)
            put("name", name)
            put("artistString", artist)
            put("songType", songType)
            put("pvs", pvs)
            put("artists", artists)
        }
    }

    @Test
    fun testSelectNonOverlappingNumbers() {
        val nums = VocaDbApi.selectNonOverlappingNumbers(0, 500 - 50, 10, 50, inclusive = false)
        assertEquals(10, nums.size)
        assertEquals((0 until 10).map { it * 50 }, nums)

        assertEquals(emptyList<Int>(), VocaDbApi.selectNonOverlappingNumbers(0, 100, 0, 10))

        var threwNeg = false
        try {
            VocaDbApi.selectNonOverlappingNumbers(0, 100, 3, -1)
        } catch (_: IllegalArgumentException) {
            threwNeg = true
        }
        assertTrue(threwNeg)

        var threwSmall = false
        try {
            VocaDbApi.selectNonOverlappingNumbers(0, 10, 5, 5, inclusive = true)
        } catch (_: IllegalArgumentException) {
            threwSmall = true
        }
        assertTrue(threwSmall)
    }

    @Test
    fun testSearchParamsFromJsonAndVoicebanks() {
        val defaults = VocaDBSearchParams.fromJson(null)
        assertNull(defaults.songTypes)
        assertEquals("OR", defaults.artistFilterMode)
        assertEquals("partial", defaults.artistMatchMode)
        assertEquals("OR", defaults.viewsFilterMode)

        val parsed = VocaDBSearchParams.fromJson(JSONObject().apply {
            put("songTypes", JSONArray(listOf("Original")))
            put("artistId", JSONArray(listOf(1, 14)))
            put("artistFilterMode", "and")
            put("artistMatchMode", "EXACT")
            put("afterDate", "2024-01-01")
            put("beforeDate", "2024-12-31")
            put("min_views", JSONObject().apply { put("Youtube", "1000"); put("NicoNicoDouga", 500) })
            put("max_views", JSONObject().apply { put("Youtube", 5000); put("NicoNicoDouga", JSONObject.NULL) })
            put("viewsFilterMode", "and")
            put("unknownKey", "ignored")
        })
        assertEquals(LocalDateTime.of(2024, 1, 1, 0, 0), parsed.afterDate)
        assertTrue(parsed.beforeDateIsDateOnly)
        assertEquals("AND", parsed.artistFilterMode)
        assertEquals("exact", parsed.artistMatchMode)
        assertEquals("AND", parsed.viewsFilterMode)
        assertEquals(1000, parsed.minViews["Youtube"])

        // 41 voicebanks, 129575 excluded
        assertEquals(41, VocaDbApi.SELECTABLE_VOICEBANKS.size)
        val ids = VocaDbApi.SELECTABLE_VOICEBANKS.map { it.id }.toSet()
        assertFalse(VocaDbApi.KOTONOHA_COMBINED_ID in ids)
        assertTrue(VocaDbApi.KOTONOHA_AKANE_ID in ids)
        assertTrue(VocaDbApi.KOTONOHA_AOI_ID in ids)

        // invalid songType throws
        var threw = false
        try {
            VocaDBSearchParams.fromJson(JSONObject().apply { put("songTypes", JSONArray(listOf("Cover"))) })
        } catch (_: IllegalArgumentException) {
            threw = true
        }
        assertTrue(threw)
    }

    @Test
    fun testKotonohaCombinedAndChildVoicebankExactMatch() {
        val api = VocaDbApi(sleepMs = {})
        val combinedSong = makeSong(
            101,
            vocalists = JSONArray().put(JSONObject().apply {
                put("categories", "Vocalist")
                put("artist", JSONObject().apply {
                    put("id", VocaDbApi.KOTONOHA_COMBINED_ID)
                    put("artistType", "Unknown")
                })
            }),
        )
        val akaneOnly = makeSong(
            102,
            vocalists = JSONArray().put(JSONObject().apply {
                put("categories", "Vocalist")
                put("artist", JSONObject().apply {
                    put("id", VocaDbApi.KOTONOHA_AKANE_ID)
                    put("artistType", "Voiceroid")
                })
            }),
        )
        val subtrees = mapOf(
            VocaDbApi.KOTONOHA_AKANE_ID to setOf(VocaDbApi.KOTONOHA_AKANE_ID),
            VocaDbApi.KOTONOHA_AOI_ID to setOf(VocaDbApi.KOTONOHA_AOI_ID),
            VocaDbApi.KOTONOHA_COMBINED_ID to setOf(VocaDbApi.KOTONOHA_COMBINED_ID),
        )
        assertTrue(
            api.songMatchesArtistRules(
                combinedSong,
                listOf(VocaDbApi.KOTONOHA_AKANE_ID, VocaDbApi.KOTONOHA_AOI_ID),
                "AND",
                "exact",
                subtrees,
                intArrayOf(0),
            )
        )
        assertFalse(
            api.songMatchesArtistRules(
                akaneOnly,
                listOf(VocaDbApi.KOTONOHA_AKANE_ID, VocaDbApi.KOTONOHA_AOI_ID),
                "AND",
                "exact",
                subtrees,
                intArrayOf(0),
            )
        )

        val childSong = makeSong(
            201,
            vocalists = JSONArray().put(JSONObject().apply {
                put("categories", "Vocalist")
                put("artist", JSONObject().apply {
                    put("id", 50000)
                    put("artistType", "Vocaloid")
                })
            }),
        )
        api.putArtistBaseCacheForTest(50000, 1)
        assertTrue(
            api.songMatchesArtistRules(
                childSong,
                listOf(1),
                "OR",
                "exact",
                mapOf(1 to setOf(1)),
                intArrayOf(0),
            )
        )
    }

    @Test
    fun testVocadbSearchBeforeDateInclusiveAndOrDedupe() {
        val capturedUrls = mutableListOf<String>()
        val s1 = makeSong(1, nicoId = "sm1")
        val s2 = makeSong(2, nicoId = "sm2")
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val url = request.requestUrl!!
                capturedUrls.add(url.toString())
                return if (url.queryParameter("maxResults") == "1") {
                    MockResponse().setBody("""{"totalCount":2,"items":[]}""")
                } else {
                    MockResponse().setBody(JSONObject().apply {
                        put("items", JSONArray().put(s1).put(s2))
                    }.toString())
                }
            }
        }
        val api = VocaDbApi(vocadbBaseUrl = baseUrl(), sleepMs = {})
        val params = VocaDBSearchParams.fromJson(JSONObject().apply {
            put("beforeDate", "2024-05-10")
            put("artistId", JSONArray(listOf(1, 14)))
            put("artistFilterMode", "OR")
            put("excludedTagIds", JSONArray(listOf(100)))
            put("min_views", JSONObject().apply { put("NicoNicoDouga", 1000) })
        })
        val (songs, err) = api.vocadbSearch(params, test = true)
        assertNull(err)
        assertEquals(setOf(1, 2), songs.map { it.getInt("id") }.toSet())
        assertTrue(capturedUrls[0].contains("beforeDate=2024-05-11T00%3A00"))
        assertTrue(capturedUrls[0].contains("pvServices=NicoNicoDouga"))
        assertTrue(capturedUrls[0].contains("excludedTagIds%5B0%5D=6751"))
        assertTrue(capturedUrls[0].contains("excludedTagIds%5B1%5D=100"))
        assertFalse(capturedUrls[0].contains("excludedTagIds%5B%5D="))
        assertTrue(capturedUrls[0].contains("childTags=true"))
    }

    @Test
    fun testFilterYoutubeAndNiconicoIds() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path ?: ""
                return when {
                    path.startsWith("/youtube/v3/videos") -> MockResponse().setBody(
                        """
                        {
                          "items": [
                            {"id":"vid_ok_0001","status":{"embeddable":true},"statistics":{"viewCount":"2500"}},
                            {"id":"vid_low_002","status":{"embeddable":true},"statistics":{"viewCount":"500"}},
                            {"id":"vid_noemb_4","status":{"embeddable":false},"statistics":{"viewCount":"3000"}}
                          ]
                        }
                        """.trimIndent()
                    )
                    path.startsWith("/api/v2/snapshot/video/contents/search") -> {
                        if (request.requestUrl?.queryParameter("filters[contentId][0]") == "sm429") {
                            MockResponse().setResponseCode(429)
                        } else {
                            MockResponse().setBody("""{"data":[{"contentId":"sm9","viewCounter":12345}]}""")
                        }
                    }
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }

        val apiNoKey = VocaDbApi(youtubeBaseUrl = baseUrl(), apiKeyProvider = { null }, sleepMs = {})
        assertNotNull(apiNoKey.filterYoutubeIds(listOf("vid_ok_0001")).error)

        val api = VocaDbApi(
            youtubeBaseUrl = baseUrl(),
            niconicoSnapshotBaseUrl = baseUrl(),
            apiKeyProvider = { "AIzaTestKey_0123456789" },
            sleepMs = {},
        )
        val ytRes = api.filterYoutubeIds(listOf("vid_ok_0001", "vid_low_002", "vid_noemb_4"), minViews = 1000, maxViews = 10000)
        assertNull(ytRes.error)
        assertEquals(mapOf("vid_ok_0001" to 2500), ytRes.data)
        assertEquals(mapOf("vid_noemb_4" to 3000), ytRes.notEmbedded)

        val nicoOk = api.filterNiconicoIds(listOf("sm9", "sm9"), minViews = 100)
        assertNull(nicoOk.error)
        assertEquals(mapOf("sm9" to 12345), nicoOk.data)

        val nicoErr = api.filterNiconicoIds(listOf("sm429"))
        assertNotNull(nicoErr.error)
    }

    @Test
    fun testParseNicovideoEmbedHtml() {
        val htmlPlayable = """<div data-props="{&quot;viewCounter&quot;:54321}"></div>"""
        val r1 = VocaDbApi.parseNicovideoEmbedHtml(htmlPlayable, "https://embed.nicovideo.jp/watch/sm9", 200, false)
        assertTrue(r1.getBoolean("isPlayable"))
        assertEquals(54321, r1.getInt("views"))

        val htmlUnwatchable = """<div data-props="{&quot;errorParams&quot;:{&quot;code&quot;:&quot;externally_unwatchable&quot;},&quot;viewCounter&quot;:1000}"></div>"""
        val r2 = VocaDbApi.parseNicovideoEmbedHtml(htmlUnwatchable, "https://embed.nicovideo.jp/watch/sm9", 200, false)
        assertFalse(r2.getBoolean("isPlayable"))
        assertEquals(1000, r2.getInt("views"))
        val r2Link = VocaDbApi.parseNicovideoEmbedHtml(htmlUnwatchable, "https://embed.nicovideo.jp/watch/sm9", 200, true)
        assertTrue(r2Link.getBoolean("isPlayable"))

        val r3 = VocaDbApi.parseNicovideoEmbedHtml("", "https://embed.nicovideo.jp/watch/sm9?code=possibly_deleted_video", 404, false)
        assertFalse(r3.getBoolean("isPlayable"))
        assertTrue(r3.getString("reason").contains("削除"))
    }

    @Test
    fun testCreateMusicPlaylistNicoOnlyAndRecentFallback() {
        val nowIso = Instant.now().toString()
        val songs = JSONArray()
            .put(makeSong(1, "NicoOnlyMatch", nicoId = "sm100"))
            .put(makeSong(2, "YtOnly", ytId = "yt_only_001"))
            .put(makeSong(3, "BrandNewNico", nicoId = "sm99999999", nicoPublishDate = nowIso))

        val ytRequests = mutableListOf<String>()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path ?: ""
                return when {
                    path.startsWith("/api/songs") -> {
                        if (request.requestUrl?.queryParameter("maxResults") == "1") {
                            MockResponse().setBody("""{"totalCount":3,"items":[]}""")
                        } else {
                            MockResponse().setBody(JSONObject().apply { put("items", songs) }.toString())
                        }
                    }
                    path.startsWith("/api/v2/snapshot/video/contents/search") -> {
                        MockResponse().setBody("""{"data":[{"contentId":"sm100","viewCounter":15000}]}""")
                    }
                    path.startsWith("/youtube/v3/videos") -> {
                        ytRequests.add(path)
                        MockResponse().setBody("""{"items":[]}""")
                    }
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }

        val api = VocaDbApi(
            vocadbBaseUrl = baseUrl(),
            youtubeBaseUrl = baseUrl(),
            niconicoSnapshotBaseUrl = baseUrl(),
            apiKeyProvider = { "AIzaTestKey_0123456789" },
            sleepMs = {},
        )
        val params = VocaDBSearchParams.fromJson(JSONObject().apply {
            put("min_views", JSONObject().apply { put("NicoNicoDouga", 10000) })
        })
        val res = api.createMusicPlaylist(params, test = true)
        assertTrue(res.isNull("error"))
        val data = res.getJSONArray("data")
        val ids = (0 until data.length()).map { data.getJSONObject(it).getInt("songId") }.toSet()
        assertEquals(setOf(1, 3), ids)
        // ニコニコ通過曲に YouTube PV がないので YouTube API は呼ばれない（クォータ節約）
        assertEquals(0, ytRequests.size)
    }
}
