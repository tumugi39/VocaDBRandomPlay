package com.vocadbrandomplay

import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URI
import java.net.URLDecoder
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeParseException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.math.ceil
import kotlin.random.Random

data class VoicebankItem(val name: String, val id: Int)

data class VocaDBSearchParams(
    val songTypes: List<String>? = null,
    val artistId: List<Int>? = null,
    val artistFilterMode: String = "OR",
    val artistMatchMode: String = "partial",
    val afterDate: LocalDateTime? = null,
    val beforeDate: LocalDateTime? = null,
    val beforeDateIsDateOnly: Boolean = false,
    val afterDateIsDateOnly: Boolean = false,
    val minViews: Map<String, Int?> = mapOf("Youtube" to null, "NicoNicoDouga" to null),
    val maxViews: Map<String, Int?> = mapOf("Youtube" to null, "NicoNicoDouga" to null),
    val viewsFilterMode: String = "OR",
    val excludedTagIds: List<Int>? = null,
    val releaseEventId: Int? = null,
) {
    companion object {
        val ALLOWED_KEYS = setOf(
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
        )

        val ALLOWED_SONG_TYPES = setOf("Original", "Remaster", "Remix")

        fun isDateOnly(value: String?): Boolean {
            if (value.isNullOrBlank()) return false
            val text = value.trim()
            return text.isNotEmpty() && !text.contains('T') && !text.contains(' ')
        }

        private fun normalizeDate(value: String?): LocalDateTime? {
            if (value.isNullOrBlank()) return null
            val text = value.trim()
            return try {
                if (isDateOnly(text)) {
                    LocalDate.parse(text).atStartOfDay()
                } else {
                    try {
                        LocalDateTime.parse(text)
                    } catch (_: DateTimeParseException) {
                        OffsetDateTime.parse(text).toLocalDateTime()
                    }
                }
            } catch (e: Exception) {
                throw IllegalArgumentException("日付形式が不正です: $value", e)
            }
        }

        private fun normalizeViewsDict(obj: JSONObject?): Map<String, Int?> {
            val result = mutableMapOf<String, Int?>("Youtube" to null, "NicoNicoDouga" to null)
            if (obj == null) return result
            for (key in listOf("Youtube", "NicoNicoDouga")) {
                if (!obj.has(key) || obj.isNull(key)) {
                    result[key] = null
                    continue
                }
                val raw = obj.opt(key)
                if (raw is Boolean) {
                    throw IllegalArgumentException("${key}の再生数が不正です")
                }
                val parsed = when (raw) {
                    is Number -> raw.toInt()
                    is String -> {
                        val t = raw.trim()
                        if (t.isEmpty()) null else t.toIntOrNull()
                            ?: throw IllegalArgumentException("${key}の再生数は整数で指定してください: $raw")
                    }
                    else -> throw IllegalArgumentException("${key}の再生数の型が不正です")
                }
                if (parsed != null && parsed < 0) {
                    throw IllegalArgumentException("${key}の再生数は0以上を指定してください: $parsed")
                }
                result[key] = parsed
            }
            return result
        }

        private fun normalizeIntList(arr: JSONArray?): List<Int>? {
            if (arr == null) return null
            val seen = LinkedHashSet<Int>()
            for (i in 0 until arr.length()) {
                if (arr.isNull(i)) continue
                val raw = arr.opt(i)
                val v = when (raw) {
                    is Number -> raw.toInt()
                    is String -> {
                        val t = raw.trim()
                        if (t.isEmpty()) continue
                        t.toIntOrNull() ?: throw IllegalArgumentException("整数リストに不正な値が含まれています: $raw")
                    }
                    else -> throw IllegalArgumentException("整数リストの要素型が不正です")
                }
                seen.add(v)
            }
            return if (seen.isEmpty()) null else seen.toList()
        }

        private fun normalizeSongTypes(arr: JSONArray?): List<String>? {
            if (arr == null) return null
            val seen = LinkedHashSet<String>()
            for (i in 0 until arr.length()) {
                if (arr.isNull(i)) continue
                val s = arr.optString(i, "").trim()
                if (s.isNotEmpty()) seen.add(s)
            }
            if (seen.isEmpty()) return null
            val invalid = seen.filter { it !in ALLOWED_SONG_TYPES }
            if (invalid.isNotEmpty()) {
                throw IllegalArgumentException("未対応の曲タイプが含まれています: $invalid")
            }
            return seen.toList()
        }

        fun fromJson(raw: JSONObject?): VocaDBSearchParams {
            if (raw == null) return VocaDBSearchParams()

            val songTypes = if (!raw.has("songTypes") || raw.isNull("songTypes")) {
                null
            } else {
                val arr = raw.optJSONArray("songTypes")
                    ?: throw IllegalArgumentException("songTypes は配列で指定してください")
                normalizeSongTypes(arr)
            }

            val artistId = if (!raw.has("artistId") || raw.isNull("artistId")) {
                null
            } else {
                val arr = raw.optJSONArray("artistId")
                    ?: throw IllegalArgumentException("artistId は配列で指定してください")
                normalizeIntList(arr)
            }

            val artistFilterMode = if (!raw.has("artistFilterMode") || raw.isNull("artistFilterMode")) {
                "OR"
            } else {
                val v = raw.optString("artistFilterMode", "").trim().uppercase()
                if (v.isEmpty()) "OR"
                else if (v == "OR" || v == "AND") v
                else throw IllegalArgumentException("artistFilterMode は 'OR' または 'AND' を指定してください: $v")
            }

            val artistMatchMode = if (!raw.has("artistMatchMode") || raw.isNull("artistMatchMode")) {
                "partial"
            } else {
                val v = raw.optString("artistMatchMode", "").trim().lowercase()
                if (v.isEmpty()) "partial"
                else if (v == "partial" || v == "exact") v
                else throw IllegalArgumentException("artistMatchMode は 'partial' または 'exact' を指定してください: $v")
            }

            val viewsFilterMode = if (!raw.has("viewsFilterMode") || raw.isNull("viewsFilterMode")) {
                "OR"
            } else {
                val v = raw.optString("viewsFilterMode", "").trim().uppercase()
                if (v.isEmpty()) "OR"
                else if (v == "OR" || v == "AND") v
                else throw IllegalArgumentException("viewsFilterMode は 'OR' または 'AND' を指定してください: $v")
            }

            val afterRaw = if (!raw.has("afterDate") || raw.isNull("afterDate")) null else raw.optString("afterDate", "").trim().takeIf { it.isNotEmpty() }
            val beforeRaw = if (!raw.has("beforeDate") || raw.isNull("beforeDate")) null else raw.optString("beforeDate", "").trim().takeIf { it.isNotEmpty() }
            val afterDate = normalizeDate(afterRaw)
            val beforeDate = normalizeDate(beforeRaw)

            val minViews = if (!raw.has("min_views") || raw.isNull("min_views")) {
                normalizeViewsDict(null)
            } else {
                val obj = raw.optJSONObject("min_views")
                    ?: throw IllegalArgumentException("min_views はオブジェクトで指定してください")
                normalizeViewsDict(obj)
            }

            val maxViews = if (!raw.has("max_views") || raw.isNull("max_views")) {
                normalizeViewsDict(null)
            } else {
                val obj = raw.optJSONObject("max_views")
                    ?: throw IllegalArgumentException("max_views はオブジェクトで指定してください")
                normalizeViewsDict(obj)
            }

            val excludedTagIds = if (!raw.has("excludedTagIds") || raw.isNull("excludedTagIds")) {
                null
            } else {
                val arr = raw.optJSONArray("excludedTagIds")
                    ?: throw IllegalArgumentException("excludedTagIds は配列で指定してください")
                normalizeIntList(arr)
            }

            val releaseEventId = if (!raw.has("releaseEventId") || raw.isNull("releaseEventId")) {
                null
            } else {
                val v = raw.opt("releaseEventId")
                when (v) {
                    is Number -> v.toInt()
                    is String -> v.trim().takeIf { it.isNotEmpty() }?.toIntOrNull()
                        ?: throw IllegalArgumentException("releaseEventId は整数で指定してください: $v")
                    else -> throw IllegalArgumentException("releaseEventId の型が不正です")
                }
            }

            if (afterDate != null && beforeDate != null && afterDate.isAfter(beforeDate)) {
                throw IllegalArgumentException("投稿期間の開始日は終了日以前を指定してください。")
            }

            val labels = mapOf("Youtube" to "YouTube", "NicoNicoDouga" to "ニコニコ動画")
            for ((key, label) in labels) {
                val minV = minViews[key]
                val maxV = maxViews[key]
                if (minV != null && maxV != null && minV > maxV) {
                    throw IllegalArgumentException("${label}の最低再生数は最高再生数以下を指定してください。")
                }
            }

            return VocaDBSearchParams(
                songTypes = songTypes,
                artistId = artistId,
                artistFilterMode = artistFilterMode,
                artistMatchMode = artistMatchMode,
                afterDate = afterDate,
                beforeDate = beforeDate,
                beforeDateIsDateOnly = isDateOnly(beforeRaw),
                afterDateIsDateOnly = isDateOnly(afterRaw),
                minViews = minViews,
                maxViews = maxViews,
                viewsFilterMode = viewsFilterMode,
                excludedTagIds = excludedTagIds,
                releaseEventId = releaseEventId,
            )
        }
    }
}

class VocaDbApi(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build(),
    private val vocadbBaseUrl: String = "https://vocadb.net",
    private val youtubeBaseUrl: String = "https://www.googleapis.com",
    private val niconicoSnapshotBaseUrl: String = "https://snapshot.search.nicovideo.jp",
    private val niconicoEmbedBaseUrl: String = "https://embed.nicovideo.jp",
    private val apiKeyProvider: () -> String? = { null },
    private val sleepMs: (Long) -> Unit = { Thread.sleep(it) },
    private val userAgent: String = "VocaDBRandomPlay/1.0.0 (https://github.com/tumugi39/VocaDBRandomPlay)",
) {
    private val voicebankSubtreeCache = ConcurrentHashMap<Int, Set<Int>>()
    private val artistBaseCache = ConcurrentHashMap<Int, Int>() // -1 means null

    companion object {
        const val KOTONOHA_AKANE_ID = 40988
        const val KOTONOHA_AOI_ID = 40989
        const val KOTONOHA_COMBINED_ID = 129575
        // カバー曲の親曲用に登録された非ボカロ曲タグを常に除外する
        val DEFAULT_EXCLUDED_TAG_IDS: List<Int> = listOf(6751)

        val SELECTABLE_VOICEBANKS: List<VoicebankItem> = listOf(
            VoicebankItem("初音ミク", 1),
            VoicebankItem("巡音ルカ", 2),
            VoicebankItem("鏡音リン", 14),
            VoicebankItem("鏡音レン", 15),
            VoicebankItem("MEIKO", 176),
            VoicebankItem("KAITO", 71),
            VoicebankItem("GUMI", 3),
            VoicebankItem("IA", 504),
            VoicebankItem("OИE", 31062),
            VoicebankItem("Lily", 139),
            VoicebankItem("神威がくぽ", 12),
            VoicebankItem("flower", 21165),
            VoicebankItem("歌愛ユキ", 191),
            VoicebankItem("VY1", 117),
            VoicebankItem("VY2", 118),
            VoicebankItem("Fukase", 40866),
            VoicebankItem("音街ウナ", 170649),
            VoicebankItem("猫村いろは", 77),
            VoicebankItem("重音テト", 140308),
            VoicebankItem("足立レイ", 134059),
            VoicebankItem("ゲキヤク", 57096),
            VoicebankItem("カゼヒキ", 43443),
            VoicebankItem("ナースロボ_タイプT", 133742),
            VoicebankItem("可不", 83928),
            VoicebankItem("星界", 99953),
            VoicebankItem("裏命", 105295),
            VoicebankItem("花隈千冬", 103592),
            VoicebankItem("小春六花", 85853),
            VoicebankItem("夏色花梨", 94959),
            VoicebankItem("双葉湊音", 134307),
            VoicebankItem("Mai", 110703),
            VoicebankItem("SOLARIA", 76317),
            VoicebankItem("知声", 99757),
            VoicebankItem("#kzn", 134309),
            VoicebankItem("結月ゆかり", 134288),
            VoicebankItem("紲星あかり", 134289),
            VoicebankItem("琴葉茜", 40988),
            VoicebankItem("琴葉葵", 40989),
            VoicebankItem("ずんだもん", 119812),
            VoicebankItem("東北きりたん", 106530),
            VoicebankItem("AquesTalk - 女声1(ゆっくり霊夢)", 11830),
        )

        val SELECTABLE_VOICEBANK_MAP: Map<Int, String> =
            SELECTABLE_VOICEBANKS.associate { it.id to it.name }

        val VOICEBANK_SEARCH_KEYWORDS: Map<Int, String> = mapOf(
            KOTONOHA_COMBINED_ID to "琴葉",
            11830 to "AquesTalk",
            21165 to "flower",
            31062 to "OИE",
        )

        val VOICEBANK_ARTIST_TYPES: Set<String> = setOf(
            "Vocaloid", "CeVIO", "SynthesizerV", "NEUTRINO", "VoiSona",
            "NewType", "Voiceroid", "VOICEVOX", "AIVOICE", "UTAU",
            "ACEVirtualSinger", "OtherVoiceSynthesizer", "Unknown",
        )

        private val DATA_PROPS_REGEX = Regex("""data-props="([^"]+)"""")
        private val VIEW_COUNTER_REGEX = Regex(""""viewCounter"\s*:\s*(\d+)""")
        private val ERROR_CODE_REGEX = Regex(""""errorParams"\s*:\s*\{[^}]*"code"\s*:\s*"([^"]+)"""")

        fun getSelectableVoicebanksJson(): JSONArray {
            val arr = JSONArray()
            for (vb in SELECTABLE_VOICEBANKS) {
                arr.put(JSONObject().apply {
                    put("name", vb.name)
                    put("id", vb.id)
                })
            }
            return arr
        }

        fun selectNonOverlappingNumbers(
            minVal: Int,
            maxVal: Int,
            count: Int = 10,
            gap: Int = 50,
            inclusive: Boolean = false,
            random: Random = Random.Default,
        ): List<Int> {
            if (count <= 0) return emptyList()
            if (gap < 0) throw IllegalArgumentException("gapは0以上を指定してください。")

            val minDiff = if (inclusive) gap + 1 else maxOf(1, gap)
            val extraStep = minDiff - 1
            val totalGap = extraStep * (count - 1)
            val adjustedMax = maxVal - totalGap

            val poolSize = adjustedMax - minVal + 1
            if (poolSize < count) {
                throw IllegalArgumentException("指定された範囲が狭すぎて、条件を満たす数字を選べません。")
            }

            // Floyd's algorithm for sampling without replacement (memory-safe even for huge ranges)
            val chosen = HashSet<Int>(count * 2)
            for (i in (poolSize - count) until poolSize) {
                val pick = random.nextInt(i + 1)
                if (!chosen.add(minVal + pick)) {
                    chosen.add(minVal + i)
                }
            }
            val sorted = chosen.sorted()
            return sorted.mapIndexed { idx, num -> num + idx * extraStep }
        }

        private fun htmlUnescape(input: String): String {
            return input
                .replace("&quot;", "\"")
                .replace("&#34;", "\"")
                .replace("&apos;", "'")
                .replace("&#39;", "'")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&amp;", "&")
        }

        private fun parseQueryParam(url: String, paramName: String): String? {
            return try {
                val query = URI(url).rawQuery ?: return null
                for (pair in query.split("&")) {
                    val idx = pair.indexOf('=')
                    val k = if (idx >= 0) pair.substring(0, idx) else pair
                    if (URLDecoder.decode(k, "UTF-8") == paramName) {
                        val v = if (idx >= 0) pair.substring(idx + 1) else ""
                        return URLDecoder.decode(v, "UTF-8").takeIf { it.isNotEmpty() }
                    }
                }
                null
            } catch (_: Exception) {
                null
            }
        }

        fun parseNicovideoEmbedHtml(
            htmlBody: String,
            finalUrl: String,
            httpStatus: Int,
            isLink: Boolean,
        ): JSONObject {
            var props: JSONObject? = null
            var views: Int? = null

            if (htmlBody.isNotEmpty()) {
                val matchProps = DATA_PROPS_REGEX.find(htmlBody)
                if (matchProps != null) {
                    try {
                        val parsed = JSONObject(htmlUnescape(matchProps.groupValues[1]))
                        props = parsed
                        if (parsed.has("viewCounter") && !parsed.isNull("viewCounter")) {
                            val rawV = parsed.opt("viewCounter")
                            if (rawV !is Boolean) {
                                views = when (rawV) {
                                    is Number -> rawV.toInt()
                                    is String -> rawV.toIntOrNull()
                                    else -> null
                                }
                            }
                        }
                    } catch (_: Exception) {
                    }
                }
            }

            val unescapedHtml = if (htmlBody.isNotEmpty()) htmlUnescape(htmlBody) else ""
            if (views == null && unescapedHtml.isNotEmpty()) {
                val m = VIEW_COUNTER_REGEX.find(unescapedHtml)
                if (m != null) {
                    views = m.groupValues[1].toIntOrNull()
                }
            }

            var errorCode = parseQueryParam(finalUrl, "code")
            if (errorCode == null && props != null) {
                val errParams = props.optJSONObject("errorParams")
                if (errParams != null && !errParams.isNull("code")) {
                    errorCode = errParams.optString("code", "").takeIf { it.isNotEmpty() }
                }
            }
            if (errorCode == null && unescapedHtml.isNotEmpty()) {
                val m = ERROR_CODE_REGEX.find(unescapedHtml)
                if (m != null) errorCode = m.groupValues[1]
            }

            return when (errorCode) {
                "externally_unwatchable" -> JSONObject().apply {
                    put("isPlayable", isLink)
                    put("reason", "外部プレイヤーで視聴できない動画です")
                    put("views", views ?: JSONObject.NULL)
                }
                "possibly_deleted_video" -> JSONObject().apply {
                    put("isPlayable", false)
                    put("reason", "非公開・あるいは削除されている可能性があります")
                    put("views", JSONObject.NULL)
                }
                null -> {
                    if (httpStatus != 200) {
                        JSONObject().apply {
                            put("isPlayable", false)
                            put("reason", "HTTPエラー ($httpStatus)")
                            put("views", JSONObject.NULL)
                        }
                    } else {
                        JSONObject().apply {
                            put("isPlayable", true)
                            put("reason", JSONObject.NULL)
                            put("views", views ?: JSONObject.NULL)
                        }
                    }
                }
                else -> JSONObject().apply {
                    put("isPlayable", false)
                    put("reason", "予期しないエラーコード: $errorCode")
                    put("views", JSONObject.NULL)
                }
            }
        }

        fun getNiconicoSnapshotCutoffUtc(nowUtc: Instant = Instant.now()): Instant {
            val jst = ZoneOffset.ofHours(9)
            val nowJst = nowUtc.atOffset(jst)
            var latestSnapshot = nowJst.withHour(5).withMinute(0).withSecond(0).withNano(0)
            if (nowJst.isBefore(latestSnapshot)) {
                latestSnapshot = latestSnapshot.minusDays(1)
            }
            return latestSnapshot.minusHours(24).toInstant()
        }

        private fun isRecentNiconicoPv(pv: JSONObject, song: JSONObject, cutoffUtc: Instant): Boolean {
            val dateStr = pv.optString("publishDate", "").ifBlank { song.optString("publishDate", "") }.trim()
            if (dateStr.isEmpty()) return false
            val publishedInstant = try {
                OffsetDateTime.parse(dateStr).toInstant()
            } catch (_: Exception) {
                try {
                    LocalDateTime.parse(dateStr).toInstant(ZoneOffset.UTC)
                } catch (_: Exception) {
                    try {
                        LocalDate.parse(dateStr).atStartOfDay().toInstant(ZoneOffset.UTC)
                    } catch (_: Exception) {
                        return false
                    }
                }
            }
            return !publishedInstant.isBefore(cutoffUtc)
        }

        private fun hasViewFilter(params: VocaDBSearchParams, service: String): Boolean {
            return params.minViews[service] != null || params.maxViews[service] != null
        }

        private fun matchesViewRange(views: Int?, minViews: Int?, maxViews: Int?): Boolean {
            if (views == null) return false
            if (minViews != null && views < minViews) return false
            if (maxViews != null && views > maxViews) return false
            return true
        }

        fun buildArtistQueryGroups(artistIds: List<Int>?, filterMode: String): List<List<Int>> {
            if (artistIds.isNullOrEmpty()) return listOf(emptyList())
            val hasKotonohaPair = KOTONOHA_AKANE_ID in artistIds && KOTONOHA_AOI_ID in artistIds
            if (filterMode == "OR" || artistIds.size == 1) {
                if (hasKotonohaPair) {
                    val effective = mutableListOf<Int>()
                    var kotonohaAdded = false
                    for (aid in artistIds) {
                        if (aid == KOTONOHA_AKANE_ID || aid == KOTONOHA_AOI_ID) {
                            if (!kotonohaAdded) {
                                effective.add(KOTONOHA_COMBINED_ID)
                                kotonohaAdded = true
                            }
                        } else {
                            effective.add(aid)
                        }
                    }
                    return effective.map { listOf(it) }
                }
                return artistIds.map { listOf(it) }
            }
            if (hasKotonohaPair) {
                val others = artistIds.filter { it != KOTONOHA_AKANE_ID && it != KOTONOHA_AOI_ID }
                return listOf(
                    others + listOf(KOTONOHA_AKANE_ID, KOTONOHA_AOI_ID),
                    others + listOf(KOTONOHA_COMBINED_ID),
                )
            }
            return listOf(artistIds.toList())
        }

        fun allocateFetchSlots(
            activeGroups: List<Pair<List<Int>, Int>>,
            totalBudget: Int,
            onceFetchCount: Int,
        ): List<Triple<List<Int>, Int, Int>> {
            if (activeGroups.isEmpty()) return emptyList()
            if (activeGroups.size == 1) {
                val (g, tc) = activeGroups[0]
                return listOf(Triple(g, tc, totalBudget))
            }
            if (activeGroups.size > totalBudget) {
                val sampled = activeGroups.shuffled().take(totalBudget)
                return sampled.map { Triple(it.first, it.second, 1) }
            }
            val maxFetches = activeGroups.map { maxOf(1, ceil(it.second.toDouble() / onceFetchCount).toInt()) }
            val slots = IntArray(activeGroups.size) { 1 }
            var remaining = totalBudget - slots.sum()

            while (remaining > 0) {
                val candidates = (activeGroups.indices).filter { slots[it] < maxFetches[it] }
                if (candidates.isEmpty()) break
                val totalWeight = candidates.sumOf { activeGroups[it].second }
                if (totalWeight <= 0) {
                    for (idx in candidates) {
                        if (remaining <= 0) break
                        slots[idx] += 1
                        remaining -= 1
                    }
                    break
                }
                val exactShares = candidates.map { idx ->
                    idx to (remaining.toDouble() * activeGroups[idx].second / totalWeight)
                }
                var addedAny = false
                for ((idx, share) in exactShares) {
                    val add = minOf(share.toInt(), maxFetches[idx] - slots[idx], remaining)
                    if (add > 0) {
                        slots[idx] += add
                        remaining -= add
                        addedAny = true
                    }
                }
                if (remaining > 0) {
                    val sorted = exactShares.sortedWith(
                        compareByDescending<Pair<Int, Double>> { it.second - it.second.toInt() }
                            .thenByDescending { activeGroups[it.first].second }
                    )
                    for ((idx, _) in sorted) {
                        if (remaining <= 0) break
                        if (slots[idx] < maxFetches[idx]) {
                            slots[idx] += 1
                            remaining -= 1
                            addedAny = true
                        }
                    }
                }
                if (!addedAny) break
            }
            return activeGroups.mapIndexed { i, (g, tc) -> Triple(g, tc, slots[i]) }
        }
    }

    fun clearCaches() {
        voicebankSubtreeCache.clear()
        artistBaseCache.clear()
    }

    internal fun putArtistBaseCacheForTest(artistId: Int, baseId: Int?) {
        artistBaseCache[artistId] = baseId ?: -1
    }

    private fun getArtistBaseId(artistId: Int): Int? {
        artistBaseCache[artistId]?.let { cached -> return if (cached == -1) null else cached }
        val url = "$vocadbBaseUrl/api/artists/$artistId".toHttpUrl().newBuilder()
            .addQueryParameter("fields", "BaseVoicebank")
            .build()
        val req = Request.Builder().url(url).header("User-Agent", userAgent).get().build()
        val baseId: Int? = try {
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                val json = JSONObject(resp.body?.string() ?: "{}")
                val bv = json.optJSONObject("baseVoicebank")
                if (bv != null && !bv.isNull("id")) bv.optInt("id") else null
            }
        } catch (_: Exception) {
            return null
        }
        artistBaseCache[artistId] = baseId ?: -1
        return baseId
    }

    private fun getVoicebankSubtreeIds(baseId: Int): Set<Int> {
        voicebankSubtreeCache[baseId]?.let { return it }
        val subtree = mutableSetOf(baseId)
        val keyword = VOICEBANK_SEARCH_KEYWORDS[baseId] ?: SELECTABLE_VOICEBANK_MAP[baseId]
        if (keyword != null) {
            val discoveredParent = mutableMapOf<Int, Int?>()
            var start = 0
            while (start < 300) {
                val url = "$vocadbBaseUrl/api/artists".toHttpUrl().newBuilder()
                    .addQueryParameter("query", keyword)
                    .addQueryParameter("nameMatchMode", "Partial")
                    .addQueryParameter("fields", "BaseVoicebank")
                    .addQueryParameter("lang", "Japanese")
                    .addQueryParameter("maxResults", "100")
                    .addQueryParameter("start", start.toString())
                    .build()
                val req = Request.Builder().url(url).header("User-Agent", userAgent).get().build()
                val items: JSONArray = try {
                    client.newCall(req).execute().use { resp ->
                        if (!resp.isSuccessful) return@use null
                        JSONObject(resp.body?.string() ?: "{}").optJSONArray("items") ?: JSONArray()
                    }
                } catch (_: Exception) {
                    null
                } ?: break
                if (items.length() == 0) break
                for (i in 0 until items.length()) {
                    val item = items.optJSONObject(i) ?: continue
                    if (item.isNull("id")) continue
                    val aid = item.optInt("id")
                    val bv = item.optJSONObject("baseVoicebank")
                    val pid = if (bv != null && !bv.isNull("id")) bv.optInt("id") else null
                    discoveredParent[aid] = pid
                    artistBaseCache[aid] = pid ?: -1
                }
                if (items.length() < 100) break
                start += 100
            }

            for (aid in discoveredParent.keys) {
                var curr: Int? = aid
                val visited = mutableSetOf<Int>()
                while (curr != null && curr !in visited && visited.size < 8) {
                    visited.add(curr)
                    if (curr == baseId) {
                        subtree.add(aid)
                        break
                    }
                    curr = when {
                        discoveredParent.containsKey(curr) -> discoveredParent[curr]
                        artistBaseCache.containsKey(curr) -> artistBaseCache[curr]?.let { if (it == -1) null else it }
                        else -> null
                    }
                }
            }
        }
        val result = subtree.toSet()
        voicebankSubtreeCache[baseId] = result
        return result
    }

    private fun resolveVocalistAncestors(
        artistId: Int,
        precomputedSubtrees: Map<Int, Set<Int>>,
        lookupBudget: IntArray,
    ): Set<Int> {
        val ancestors = mutableSetOf(artistId)
        for ((baseId, subtree) in precomputedSubtrees) {
            if (artistId in subtree) ancestors.add(baseId)
        }
        var curr: Int? = artistId
        val visited = mutableSetOf<Int>()
        while (curr != null && curr !in visited && visited.size < 6) {
            visited.add(curr)
            val parentId = if (artistBaseCache.containsKey(curr)) {
                artistBaseCache[curr]?.let { if (it == -1) null else it }
            } else if (lookupBudget[0] > 0) {
                lookupBudget[0] -= 1
                getArtistBaseId(curr)
            } else {
                break
            }
            if (parentId == null) break
            ancestors.add(parentId)
            for ((baseId, subtree) in precomputedSubtrees) {
                if (parentId in subtree) ancestors.add(baseId)
            }
            curr = parentId
        }
        return ancestors
    }

    private fun classifyVocalistToken(
        ancestors: Set<Int>,
        selectedSet: Set<Int>,
        hasKotonohaPair: Boolean,
    ): Any? {
        if (KOTONOHA_AKANE_ID in ancestors) {
            return if (KOTONOHA_AKANE_ID in selectedSet) KOTONOHA_AKANE_ID else null
        }
        if (KOTONOHA_AOI_ID in ancestors) {
            return if (KOTONOHA_AOI_ID in selectedSet) KOTONOHA_AOI_ID else null
        }
        if (KOTONOHA_COMBINED_ID in ancestors) {
            return if (hasKotonohaPair) "kotonoha_combined" else null
        }
        for (baseId in selectedSet) {
            if (baseId in ancestors) return baseId
        }
        return null
    }

    internal fun songMatchesArtistRules(
        song: JSONObject,
        selectedIds: List<Int>,
        filterMode: String,
        matchMode: String,
        subtrees: Map<Int, Set<Int>>,
        lookupBudget: IntArray,
        singleGroupExactFastpath: Boolean = false,
    ): Boolean {
        val artists = song.optJSONArray("artists") ?: return false
        val vocalists = mutableListOf<JSONObject>()
        for (i in 0 until artists.length()) {
            val entry = artists.optJSONObject(i) ?: continue
            if (entry.optString("categories", "").contains("Vocalist")) {
                vocalists.add(entry)
            }
        }
        if (vocalists.isEmpty()) return false
        if (singleGroupExactFastpath && vocalists.size == 1) return true

        val selectedSet = selectedIds.toSet()
        val hasKotonohaPair = KOTONOHA_AKANE_ID in selectedSet && KOTONOHA_AOI_ID in selectedSet
        val matchedTokens = mutableSetOf<Any>()
        var hasOutsider = false

        for (entry in vocalists) {
            val artistObj = entry.optJSONObject("artist")
            if (artistObj == null || artistObj.isNull("id")) {
                hasOutsider = true
                if (matchMode == "exact") return false
                continue
            }
            val vid = artistObj.optInt("id")
            val atype = artistObj.optString("artistType", "")
            val quickAncestors = mutableSetOf(vid)
            for ((baseId, subtree) in subtrees) {
                if (vid in subtree) quickAncestors.add(baseId)
            }
            var token = classifyVocalistToken(quickAncestors, selectedSet, hasKotonohaPair)
            if (token == null) {
                if ((vid in SELECTABLE_VOICEBANK_MAP && vid !in selectedSet) ||
                    (atype.isNotEmpty() && atype !in VOICEBANK_ARTIST_TYPES)
                ) {
                    hasOutsider = true
                    if (matchMode == "exact") return false
                    continue
                }
                val fullAncestors = resolveVocalistAncestors(vid, subtrees, lookupBudget)
                token = classifyVocalistToken(fullAncestors, selectedSet, hasKotonohaPair)
            }
            if (token == null) {
                hasOutsider = true
                if (matchMode == "exact") return false
            } else {
                matchedTokens.add(token)
            }
        }

        if (matchMode == "exact" && hasOutsider) return false
        val covered = matchedTokens.filterIsInstance<Int>().toMutableSet()
        if ("kotonoha_combined" in matchedTokens) {
            covered.add(KOTONOHA_AKANE_ID)
            covered.add(KOTONOHA_AOI_ID)
        }
        return if (filterMode == "OR") {
            covered.any { it in selectedSet }
        } else {
            selectedSet.all { it in covered }
        }
    }

    private fun filterSongsByArtistRules(songs: List<JSONObject>, params: VocaDBSearchParams): List<JSONObject> {
        val selectedIds = params.artistId ?: return songs
        if (selectedIds.isEmpty()) return songs

        val hasKotonohaPair = KOTONOHA_AKANE_ID in selectedIds && KOTONOHA_AOI_ID in selectedIds
        val subtreeTargets = selectedIds.toMutableList()
        if (hasKotonohaPair && KOTONOHA_COMBINED_ID !in subtreeTargets) {
            subtreeTargets.add(KOTONOHA_COMBINED_ID)
        } else if (KOTONOHA_AKANE_ID in selectedIds || KOTONOHA_AOI_ID in selectedIds) {
            for (kid in listOf(KOTONOHA_AKANE_ID, KOTONOHA_AOI_ID, KOTONOHA_COMBINED_ID)) {
                if (kid !in subtreeTargets) subtreeTargets.add(kid)
            }
        }
        val subtrees = subtreeTargets.associateWith { getVoicebankSubtreeIds(it) }
        val fastpath = selectedIds.size == 1 && params.artistMatchMode == "exact"
        val budget = intArrayOf(25)
        return songs.filter {
            songMatchesArtistRules(it, selectedIds, params.artistFilterMode, params.artistMatchMode, subtrees, budget, fastpath)
        }
    }

    fun vocadbSearch(searchParams: VocaDBSearchParams = VocaDBSearchParams(), test: Boolean = false): Pair<List<JSONObject>, String?> {
        val songTypes = searchParams.songTypes?.takeIf { it.isNotEmpty() } ?: listOf("Original", "Remaster", "Remix")
        val onceFetchCount = if (test) 5 else 50
        val loopCount = 10

        val baseParams = mutableListOf(
            "songTypes" to songTypes.joinToString(","),
            "childVoicebanks" to "true",
            "onlyWithPvs" to "true",
            "sort" to "TagUsageCount",
            "fields" to "PVs,Artists,Tags,ReleaseEvent",
            "lang" to "Japanese",
            "getTotalCount" to "true",
        )
        searchParams.afterDate?.let { baseParams.add("afterDate" to it.toString()) }
        searchParams.beforeDate?.let {
            val effective = if (searchParams.beforeDateIsDateOnly) it.plusDays(1) else it
            baseParams.add("beforeDate" to effective.toString())
        }
        val effectiveExcludedTags = LinkedHashSet<Int>().apply {
            addAll(DEFAULT_EXCLUDED_TAG_IDS)
            searchParams.excludedTagIds?.let { addAll(it) }
        }
        if (effectiveExcludedTags.isNotEmpty()) {
            effectiveExcludedTags.forEachIndexed { idx, tid ->
                baseParams.add("excludedTagIds[$idx]" to tid.toString())
            }
            baseParams.add("childTags" to "true")
        }
        searchParams.releaseEventId?.let { baseParams.add("releaseEventId" to it.toString()) }

        val hasYt = hasViewFilter(searchParams, "Youtube")
        val hasNico = hasViewFilter(searchParams, "NicoNicoDouga")
        when {
            hasYt && !hasNico -> baseParams.add("pvServices" to "Youtube")
            hasNico && !hasYt -> baseParams.add("pvServices" to "NicoNicoDouga")
            hasYt && hasNico && searchParams.viewsFilterMode == "AND" -> baseParams.add("pvServices" to "Youtube")
        }

        val queryGroups = buildArtistQueryGroups(searchParams.artistId, searchParams.artistFilterMode)
        try {
            val activeGroups = mutableListOf<Pair<List<Int>, Int>>()
            for ((idx, group) in queryGroups.withIndex()) {
                val ub = "$vocadbBaseUrl/api/songs".toHttpUrl().newBuilder()
                for ((k, v) in baseParams) ub.addQueryParameter(k, v)
                ub.addQueryParameter("maxResults", "1")
                for (aid in group) ub.addQueryParameter("artistId[]", aid.toString())

                val req = Request.Builder().url(ub.build()).header("User-Agent", userAgent).get().build()
                val totalCount = client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) throw IOException("HTTP ${resp.code}")
                    JSONObject(resp.body?.string() ?: "{}").optInt("totalCount", 0)
                }
                if (totalCount > 0) activeGroups.add(group to totalCount)
                if (idx < queryGroups.size - 1) sleepMs(100)
            }

            if (activeGroups.isEmpty()) {
                return emptyList<JSONObject>() to "指定された条件に一致する楽曲が VocaDB に見つかりませんでした。"
            }

            val allocated = allocateFetchSlots(activeGroups, loopCount, onceFetchCount)
            val seenIds = HashSet<Int>()
            val merged = mutableListOf<JSONObject>()

            for ((group, totalCount, slots) in allocated) {
                var offsetFlag = false
                val offsets = if (totalCount >= slots * onceFetchCount) {
                    selectNonOverlappingNumbers(0, totalCount - onceFetchCount, slots, onceFetchCount, false)
                } else {
                    offsetFlag = true
                    emptyList()
                }
                for (i in 0 until slots) {
                    val offset = if (offsetFlag) {
                        val o = i * onceFetchCount
                        if (o >= totalCount) break
                        o
                    } else {
                        offsets[i]
                    }

                    val ub = "$vocadbBaseUrl/api/songs".toHttpUrl().newBuilder()
                    for ((k, v) in baseParams) ub.addQueryParameter(k, v)
                    ub.addQueryParameter("maxResults", onceFetchCount.toString())
                    ub.addQueryParameter("start", offset.toString())
                    for (aid in group) ub.addQueryParameter("artistId[]", aid.toString())

                    val req = Request.Builder().url(ub.build()).header("User-Agent", userAgent).get().build()
                    val items = client.newCall(req).execute().use { resp ->
                        if (!resp.isSuccessful) throw IOException("HTTP ${resp.code}")
                        JSONObject(resp.body?.string() ?: "{}").optJSONArray("items") ?: JSONArray()
                    }
                    if (items.length() == 0) break
                    for (j in 0 until items.length()) {
                        val item = items.optJSONObject(j) ?: continue
                        if (!item.isNull("id")) {
                            val sid = item.optInt("id")
                            if (!seenIds.add(sid)) continue
                        }
                        merged.add(item)
                    }
                    sleepMs(200)
                }
            }

            val hasKotonohaAnd = !searchParams.artistId.isNullOrEmpty() &&
                searchParams.artistFilterMode == "AND" &&
                KOTONOHA_AKANE_ID in searchParams.artistId &&
                KOTONOHA_AOI_ID in searchParams.artistId
            val needsPostFilter = !searchParams.artistId.isNullOrEmpty() &&
                (searchParams.artistMatchMode == "exact" || hasKotonohaAnd)

            val finalSongs = if (needsPostFilter) {
                val filtered = filterSongsByArtistRules(merged, searchParams)
                if (filtered.isEmpty()) {
                    return emptyList<JSONObject>() to "指定されたキャラクター条件に一致する楽曲が見つかりませんでした。"
                }
                filtered
            } else {
                merged
            }
            return finalSongs to null
        } catch (e: Exception) {
            return emptyList<JSONObject>() to "VocaDB API request failed: ${e.message}"
        }
    }

    data class YoutubeFilterResult(
        val data: Map<String, Int>,
        val notEmbedded: Map<String, Int?>,
        val error: String? = null,
    )

    fun filterYoutubeIds(
        videoIds: List<String>,
        minViews: Int? = null,
        maxViews: Int? = null,
    ): YoutubeFilterResult {
        if (videoIds.isEmpty()) return YoutubeFilterResult(emptyMap(), emptyMap(), null)
        val apiKey = apiKeyProvider()?.trim().takeIf { !it.isNullOrEmpty() }
            ?: return YoutubeFilterResult(
                emptyMap(),
                emptyMap(),
                "YOUTUBE_API_KEY が設定されていません。画面右上の「設定」から YouTube Data API キーを登録してください。",
            )

        val uniqueIds = LinkedHashSet(videoIds).toList()
        val data = LinkedHashMap<String, Int>()
        val notEmbedded = LinkedHashMap<String, Int?>()
        try {
            for (chunk in uniqueIds.chunked(50)) {
                val url = "$youtubeBaseUrl/youtube/v3/videos".toHttpUrl().newBuilder()
                    .addQueryParameter("part", "statistics,status")
                    .addQueryParameter("id", chunk.joinToString(","))
                    .addQueryParameter("key", apiKey)
                    .build()
                val req = Request.Builder().url(url).header("User-Agent", userAgent).get().build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string() ?: "{}"
                    if (!resp.isSuccessful) {
                        throw IOException("HTTP ${resp.code}: $bodyStr")
                    }
                    val items = JSONObject(bodyStr).optJSONArray("items") ?: JSONArray()
                    for (i in 0 until items.length()) {
                        val item = items.optJSONObject(i) ?: continue
                        val id = item.optString("id", "").takeIf { it.isNotEmpty() } ?: continue
                        val status = item.optJSONObject("status")
                        val stats = item.optJSONObject("statistics")
                        val views = stats?.optString("viewCount", "")?.toIntOrNull()
                        val embeddable = status?.optBoolean("embeddable", false) ?: false
                        if (!embeddable) {
                            notEmbedded[id] = views
                            continue
                        }
                        if (views == null) continue
                        if (minViews != null && views < minViews) continue
                        if (maxViews != null && views > maxViews) continue
                        data[id] = views
                    }
                }
            }
            return YoutubeFilterResult(data, notEmbedded, null)
        } catch (e: Exception) {
            return YoutubeFilterResult(data, notEmbedded, "YouTube API request failed: ${e.message}")
        }
    }

    data class NiconicoFilterResult(
        val data: Map<String, Int>,
        val error: String? = null,
    )

    fun filterNiconicoIds(
        videoIds: List<String>,
        minViews: Int? = null,
        maxViews: Int? = null,
    ): NiconicoFilterResult {
        if (videoIds.isEmpty()) return NiconicoFilterResult(emptyMap(), null)
        val uniqueIds = LinkedHashSet(videoIds).toList()
        val data = LinkedHashMap<String, Int>()
        try {
            for (chunk in uniqueIds.chunked(100)) {
                val ub = "$niconicoSnapshotBaseUrl/api/v2/snapshot/video/contents/search".toHttpUrl().newBuilder()
                    .addQueryParameter("q", "")
                    .addQueryParameter("fields", "contentId,viewCounter")
                    .addQueryParameter("_sort", "viewCounter")
                    .addQueryParameter("_context", "VocaDBRandomPlay")
                    .addQueryParameter("_limit", chunk.size.toString())
                if (minViews != null) ub.addQueryParameter("filters[viewCounter][gte]", minViews.toString())
                if (maxViews != null) ub.addQueryParameter("filters[viewCounter][lte]", maxViews.toString())
                for ((idx, vid) in chunk.withIndex()) {
                    ub.addQueryParameter("filters[contentId][$idx]", vid)
                }
                val req = Request.Builder().url(ub.build()).header("User-Agent", userAgent).get().build()
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) throw IOException("HTTP ${resp.code}")
                    val items = JSONObject(resp.body?.string() ?: "{}").optJSONArray("data") ?: JSONArray()
                    for (i in 0 until items.length()) {
                        val item = items.optJSONObject(i) ?: continue
                        val cid = item.optString("contentId", "").takeIf { it.isNotEmpty() } ?: continue
                        data[cid] = item.optInt("viewCounter", 0)
                    }
                }
            }
            return NiconicoFilterResult(data, null)
        } catch (e: Exception) {
            return NiconicoFilterResult(data, "ニコニコ動画APIリクエストに失敗しました: ${e.message}")
        }
    }

    fun isPlayableNicovideoEmbedHtml(videoId: String, isLink: Boolean, maxRetries: Int = 3): JSONObject {
        val cleanId = videoId.trim()
        val url = "$niconicoEmbedBaseUrl/watch/$cleanId"
        val req = Request.Builder().url(url).header("User-Agent", userAgent).get().build()

        var finalUrl = url
        var htmlBody = ""
        var httpStatus = 200

        var succeeded = false
        for (attempt in 0 until maxRetries) {
            try {
                client.newCall(req).execute().use { resp ->
                    httpStatus = resp.code
                    finalUrl = resp.request.url.toString()
                    if (httpStatus == 429 || httpStatus == 503) {
                        if (attempt < maxRetries - 1) {
                            sleepMs((attempt + 1) * 10_000L)
                            return@use
                        }
                    }
                    htmlBody = resp.body?.string() ?: ""
                    succeeded = true
                }
                if (succeeded) break
            } catch (e: IOException) {
                if (attempt < maxRetries - 1) {
                    sleepMs(5_000L)
                    continue
                }
                return JSONObject().apply {
                    put("isPlayable", false)
                    put("reason", "通信エラー: ${e.message}")
                    put("views", JSONObject.NULL)
                }
            } catch (e: Exception) {
                return JSONObject().apply {
                    put("isPlayable", false)
                    put("reason", "予期しない通信エラー: ${e.message}")
                    put("views", JSONObject.NULL)
                }
            }
        }
        if (!succeeded) {
            return JSONObject().apply {
                put("isPlayable", false)
                put("reason", "リトライ上限に達しました")
                put("views", JSONObject.NULL)
            }
        }
        return parseNicovideoEmbedHtml(htmlBody, finalUrl, httpStatus, isLink)
    }

    private fun songPvs(song: JSONObject): List<JSONObject> {
        val arr = song.optJSONArray("pvs") ?: return emptyList()
        return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
    }

    private fun collectPvIds(songs: List<JSONObject>, serviceName: String): List<String> {
        val ids = mutableListOf<String>()
        for (song in songs) {
            for (pv in songPvs(song)) {
                if (pv.optString("service") == serviceName &&
                    !pv.optBoolean("disabled", false) &&
                    pv.optString("pvType") == "Original"
                ) {
                    val pid = pv.optString("pvId", "")
                    if (pid.isNotEmpty()) ids.add(pid)
                }
            }
        }
        return ids
    }

    private fun findRecentNiconicoPv(song: JSONObject, cutoffUtc: Instant): JSONObject? {
        return songPvs(song).firstOrNull { pv ->
            pv.optString("service") == "NicoNicoDouga" &&
                !pv.optBoolean("disabled", false) &&
                pv.optString("pvType") == "Original" &&
                pv.optString("pvId", "").isNotEmpty() &&
                isRecentNiconicoPv(pv, song, cutoffUtc)
        }
    }

    private fun buildTrackObj(
        song: JSONObject,
        service: String,
        ytId: String?,
        ytViews: Int?,
        nicoId: String?,
        nicoViews: Int?,
        nicoNeedsViewFilter: Boolean = false,
    ): JSONObject = JSONObject().apply {
        put("songId", if (song.isNull("id")) JSONObject.NULL else song.optInt("id"))
        put("songType", if (song.isNull("songType")) JSONObject.NULL else song.optString("songType", ""))
        put("musicName", song.optString("name", "").ifBlank { "（不明のタイトル）" })
        put("artistName", song.optString("artistString", "").ifBlank { "（不明のアーティスト）" })
        put("service", service)
        put("youtube_videoId", ytId ?: JSONObject.NULL)
        put("youtube_views", ytViews ?: JSONObject.NULL)
        put("niconico_videoId", nicoId ?: JSONObject.NULL)
        put("niconico_views", nicoViews ?: JSONObject.NULL)
        put("niconico_views_is_realtime", false)
        if (nicoNeedsViewFilter) {
            put("niconico_needs_view_filter", true)
        }
    }

    fun createMusicPlaylist(searchParams: VocaDBSearchParams = VocaDBSearchParams(), test: Boolean = false): JSONObject {
        val (songs, searchErr) = vocadbSearch(searchParams, test)
        if (searchErr != null) {
            return JSONObject().apply {
                put("data", JSONArray())
                put("error", searchErr)
                put("warnings", JSONArray())
            }
        }

        val ytMin = searchParams.minViews["Youtube"]
        val ytMax = searchParams.maxViews["Youtube"]
        val nicoMin = searchParams.minViews["NicoNicoDouga"]
        val nicoMax = searchParams.maxViews["NicoNicoDouga"]

        val hasYt = hasViewFilter(searchParams, "Youtube")
        val hasNico = hasViewFilter(searchParams, "NicoNicoDouga")
        val ytOnly = hasYt && !hasNico
        val nicoOnly = hasNico && !hasYt
        val bothAnd = hasYt && hasNico && searchParams.viewsFilterMode == "AND"
        val snapshotCutoff = getNiconicoSnapshotCutoffUtc()

        val ytResult: YoutubeFilterResult
        val nicoResult: NiconicoFilterResult

        when {
            bothAnd -> {
                val dualPvSongs = songs.filter { song ->
                    val pvs = songPvs(song)
                    pvs.any { it.optString("service") == "Youtube" && !it.optBoolean("disabled", false) && it.optString("pvType") == "Original" && it.optString("pvId", "").isNotEmpty() } &&
                        pvs.any { it.optString("service") == "NicoNicoDouga" && !it.optBoolean("disabled", false) && it.optString("pvType") == "Original" && it.optString("pvId", "").isNotEmpty() }
                }
                nicoResult = filterNiconicoIds(collectPvIds(dualPvSongs, "NicoNicoDouga"), nicoMin, nicoMax)
                val candidates = dualPvSongs.filter { song ->
                    songPvs(song).any { it.optString("service") == "NicoNicoDouga" && it.optString("pvId") in nicoResult.data } ||
                        findRecentNiconicoPv(song, snapshotCutoff) != null
                }
                ytResult = filterYoutubeIds(collectPvIds(candidates, "Youtube"), ytMin, ytMax)
            }
            nicoOnly -> {
                nicoResult = filterNiconicoIds(collectPvIds(songs, "NicoNicoDouga"), nicoMin, nicoMax)
                val candidates = songs.filter { song ->
                    songPvs(song).any { it.optString("service") == "NicoNicoDouga" && it.optString("pvId") in nicoResult.data } ||
                        findRecentNiconicoPv(song, snapshotCutoff) != null
                }
                ytResult = filterYoutubeIds(collectPvIds(candidates, "Youtube"), ytMin, ytMax)
            }
            ytOnly -> {
                ytResult = filterYoutubeIds(collectPvIds(songs, "Youtube"), ytMin, ytMax)
                val candidates = songs.filter { song ->
                    songPvs(song).any { pv ->
                        pv.optString("service") == "Youtube" && (
                            pv.optString("pvId") in ytResult.data ||
                                (pv.optString("pvId") in ytResult.notEmbedded &&
                                    matchesViewRange(ytResult.notEmbedded[pv.optString("pvId")], ytMin, ytMax))
                            )
                    }
                }
                nicoResult = filterNiconicoIds(collectPvIds(candidates, "NicoNicoDouga"), nicoMin, nicoMax)
            }
            else -> {
                ytResult = filterYoutubeIds(collectPvIds(songs, "Youtube"), ytMin, ytMax)
                nicoResult = filterNiconicoIds(collectPvIds(songs, "NicoNicoDouga"), nicoMin, nicoMax)
            }
        }

        val ytPlayable = ytResult.data
        val ytNotEmbedded = ytResult.notEmbedded
        val nicoPlayable = nicoResult.data
        val apiErrors = listOfNotNull(ytResult.error, nicoResult.error)

        val tracks = mutableListOf<JSONObject>()
        for (song in songs) {
            val pvs = songPvs(song)
            val ytPv = pvs.firstOrNull { it.optString("service") == "Youtube" && it.optString("pvId") in ytPlayable }
            val nicoPv = pvs.firstOrNull { it.optString("service") == "NicoNicoDouga" && it.optString("pvId") in nicoPlayable }
            val notEmbYt = pvs.firstOrNull { it.optString("service") == "Youtube" && it.optString("pvId") in ytNotEmbedded }
            val recentNicoPv = if (nicoPv == null) findRecentNiconicoPv(song, snapshotCutoff) else null

            when {
                bothAnd -> {
                    val matchingNotEmb = notEmbYt?.takeIf {
                        matchesViewRange(ytNotEmbedded[it.optString("pvId")], ytMin, ytMax)
                    }
                    if ((ytPv == null && matchingNotEmb == null) || (nicoPv == null && recentNicoPv == null)) continue
                    val chosenNico = nicoPv ?: recentNicoPv!!
                    if (ytPv != null) {
                        tracks.add(
                            buildTrackObj(
                                song = song,
                                service = "Youtube",
                                ytId = ytPv.optString("pvId"),
                                ytViews = ytPlayable[ytPv.optString("pvId")],
                                nicoId = chosenNico.optString("pvId"),
                                nicoViews = if (nicoPv != null) nicoPlayable[nicoPv.optString("pvId")] else null,
                                nicoNeedsViewFilter = nicoPv == null,
                            )
                        )
                    } else if (matchingNotEmb != null) {
                        tracks.add(
                            buildTrackObj(
                                song = song,
                                service = "NicoNicoDouga",
                                ytId = matchingNotEmb.optString("pvId"),
                                ytViews = ytNotEmbedded[matchingNotEmb.optString("pvId")],
                                nicoId = chosenNico.optString("pvId"),
                                nicoViews = if (nicoPv != null) nicoPlayable[nicoPv.optString("pvId")] else null,
                                nicoNeedsViewFilter = nicoPv == null,
                            )
                        )
                    }
                }
                nicoOnly -> {
                    if (nicoPv == null && recentNicoPv == null) continue
                    val chosenNico = nicoPv ?: recentNicoPv!!
                    if (ytPv != null) {
                        tracks.add(
                            buildTrackObj(
                                song = song,
                                service = "Youtube",
                                ytId = ytPv.optString("pvId"),
                                ytViews = ytPlayable[ytPv.optString("pvId")],
                                nicoId = chosenNico.optString("pvId"),
                                nicoViews = if (nicoPv != null) nicoPlayable[nicoPv.optString("pvId")] else null,
                                nicoNeedsViewFilter = nicoPv == null,
                            )
                        )
                    } else {
                        tracks.add(
                            buildTrackObj(
                                song = song,
                                service = "NicoNicoDouga",
                                ytId = notEmbYt?.optString("pvId"),
                                ytViews = notEmbYt?.let { ytNotEmbedded[it.optString("pvId")] },
                                nicoId = chosenNico.optString("pvId"),
                                nicoViews = if (nicoPv != null) nicoPlayable[nicoPv.optString("pvId")] else null,
                                nicoNeedsViewFilter = nicoPv == null,
                            )
                        )
                    }
                }
                ytOnly -> {
                    val matchingNotEmb = notEmbYt?.takeIf {
                        matchesViewRange(ytNotEmbedded[it.optString("pvId")], ytMin, ytMax)
                    }
                    if (ytPv != null) {
                        val chosenNico = nicoPv ?: recentNicoPv
                        tracks.add(
                            buildTrackObj(
                                song = song,
                                service = "Youtube",
                                ytId = ytPv.optString("pvId"),
                                ytViews = ytPlayable[ytPv.optString("pvId")],
                                nicoId = chosenNico?.optString("pvId"),
                                nicoViews = nicoPv?.let { nicoPlayable[it.optString("pvId")] },
                            )
                        )
                    } else if (matchingNotEmb != null && (nicoPv != null || recentNicoPv != null)) {
                        val chosenNico = nicoPv ?: recentNicoPv!!
                        tracks.add(
                            buildTrackObj(
                                song = song,
                                service = "NicoNicoDouga",
                                ytId = matchingNotEmb.optString("pvId"),
                                ytViews = ytNotEmbedded[matchingNotEmb.optString("pvId")],
                                nicoId = chosenNico.optString("pvId"),
                                nicoViews = nicoPv?.let { nicoPlayable[it.optString("pvId")] },
                            )
                        )
                    }
                }
                else -> {
                    if (ytPv != null) {
                        val chosenNico = nicoPv ?: recentNicoPv
                        tracks.add(
                            buildTrackObj(
                                song = song,
                                service = "Youtube",
                                ytId = ytPv.optString("pvId"),
                                ytViews = ytPlayable[ytPv.optString("pvId")],
                                nicoId = chosenNico?.optString("pvId"),
                                nicoViews = nicoPv?.let { nicoPlayable[it.optString("pvId")] },
                            )
                        )
                    } else if (nicoPv != null || recentNicoPv != null) {
                        val chosenNico = nicoPv ?: recentNicoPv!!
                        tracks.add(
                            buildTrackObj(
                                song = song,
                                service = "NicoNicoDouga",
                                ytId = notEmbYt?.optString("pvId"),
                                ytViews = notEmbYt?.let { ytNotEmbedded[it.optString("pvId")] },
                                nicoId = chosenNico.optString("pvId"),
                                nicoViews = nicoPv?.let { nicoPlayable[it.optString("pvId")] },
                                nicoNeedsViewFilter = nicoPv == null && hasNico,
                            )
                        )
                    }
                }
            }
        }

        tracks.shuffle()
        val dataArr = JSONArray()
        for (t in tracks) dataArr.put(t)

        val warningsArr = JSONArray()
        for (w in apiErrors) warningsArr.put(w)

        val finalError: Any = if (apiErrors.isNotEmpty() && dataArr.length() == 0) {
            apiErrors.joinToString(" / ")
        } else {
            JSONObject.NULL
        }

        return JSONObject().apply {
            put("data", dataArr)
            put("error", finalError)
            put("warnings", warningsArr)
        }
    }
}
