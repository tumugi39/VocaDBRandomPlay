package com.vocadbrandomplay

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.UUID

class MylistStore(private val file: File) {
    private val lock = Any()

    companion object {
        const val MAX_MYLIST_NAME_LENGTH = 80
        private val JST: ZoneOffset = ZoneOffset.ofHours(9)

        private fun nowIso(): String =
            OffsetDateTime.now(JST).truncatedTo(ChronoUnit.SECONDS).toString()

        private fun normalizeName(name: String?): String {
            if (name == null) throw IllegalArgumentException("マイリスト名は文字列で指定してください。")
            val cleaned = name.trim()
            if (cleaned.isEmpty()) throw IllegalArgumentException("マイリスト名を入力してください。")
            if (cleaned.length > MAX_MYLIST_NAME_LENGTH) {
                throw IllegalArgumentException("マイリスト名は $MAX_MYLIST_NAME_LENGTH 文字以内で入力してください。")
            }
            return cleaned
        }

        private fun normalizeOptionalInt(obj: JSONObject, key: String): Int? {
            if (!obj.has(key) || obj.isNull(key)) return null
            val raw = obj.opt(key)
            if (raw is Boolean) return null
            return when (raw) {
                is Number -> raw.toInt()
                is String -> raw.trim().takeIf { it.isNotEmpty() }?.toIntOrNull()
                else -> null
            }
        }

        private fun normalizeOptionalString(obj: JSONObject, key: String): String? {
            if (!obj.has(key) || obj.isNull(key)) return null
            return obj.optString(key, "").trim().takeIf { it.isNotEmpty() }
        }

        fun makeTrackKey(track: JSONObject): String {
            val songId = normalizeOptionalInt(track, "songId")
            if (songId != null) return "song:$songId"
            val ytId = normalizeOptionalString(track, "youtube_videoId")
            if (ytId != null) return "yt:$ytId"
            val nicoId = normalizeOptionalString(track, "niconico_videoId")
            if (nicoId != null) return "nico:$nicoId"
            throw IllegalArgumentException("楽曲を識別できるIDがありません。")
        }

        private fun normalizeTrack(track: JSONObject, addedAt: String? = null): JSONObject {
            val trackKey = makeTrackKey(track)
            val ytId = normalizeOptionalString(track, "youtube_videoId")
            val nicoId = normalizeOptionalString(track, "niconico_videoId")

            val rawService = normalizeOptionalString(track, "service")
            val service = when {
                rawService == "Youtube" || rawService == "NicoNicoDouga" -> rawService
                ytId != null -> "Youtube"
                nicoId != null -> "NicoNicoDouga"
                else -> "Youtube"
            }

            val resolvedAddedAt = addedAt ?: normalizeOptionalString(track, "addedAt") ?: nowIso()
            return JSONObject().apply {
                put("trackKey", trackKey)
                put("songId", normalizeOptionalInt(track, "songId") ?: JSONObject.NULL)
                put("songType", normalizeOptionalString(track, "songType") ?: JSONObject.NULL)
                put("musicName", normalizeOptionalString(track, "musicName") ?: "（不明のタイトル）")
                put("artistName", normalizeOptionalString(track, "artistName") ?: "（不明のアーティスト）")
                put("service", service)
                put("youtube_videoId", ytId ?: JSONObject.NULL)
                put("youtube_views", normalizeOptionalInt(track, "youtube_views") ?: JSONObject.NULL)
                put("niconico_videoId", nicoId ?: JSONObject.NULL)
                put("niconico_views", normalizeOptionalInt(track, "niconico_views") ?: JSONObject.NULL)
                put("niconico_views_is_realtime", track.optBoolean("niconico_views_is_realtime", false))
                put("addedAt", resolvedAddedAt)
            }
        }
    }

    private fun emptyData(): JSONObject = JSONObject().apply {
        put("version", 1)
        put("mylists", JSONArray())
    }

    private fun loadUnlocked(): JSONObject {
        if (!file.exists()) return emptyData()
        return try {
            val raw = JSONObject(file.readText(Charsets.UTF_8))
            val rawList = raw.optJSONArray("mylists") ?: return emptyData()
            val cleanLists = JSONArray()
            for (i in 0 until rawList.length()) {
                val item = rawList.optJSONObject(i) ?: continue
                val id = item.optString("id", "").trim()
                val name = item.optString("name", "").trim()
                if (id.isEmpty() || name.isEmpty()) continue
                val rawTracks = item.optJSONArray("tracks")
                val tracks = JSONArray()
                val seenKeys = mutableSetOf<String>()
                if (rawTracks != null) {
                    for (j in 0 until rawTracks.length()) {
                        val tr = rawTracks.optJSONObject(j) ?: continue
                        val norm = try {
                            normalizeTrack(tr)
                        } catch (_: IllegalArgumentException) {
                            continue
                        }
                        val key = norm.getString("trackKey")
                        if (seenKeys.add(key)) {
                            tracks.put(norm)
                        }
                    }
                }
                cleanLists.put(JSONObject().apply {
                    put("id", id)
                    put("name", name)
                    put("createdAt", item.optString("createdAt", "").ifBlank { nowIso() })
                    put("updatedAt", item.optString("updatedAt", "").ifBlank { nowIso() })
                    put("tracks", tracks)
                })
            }
            JSONObject().apply {
                put("version", 1)
                put("mylists", cleanLists)
            }
        } catch (_: Exception) {
            emptyData()
        }
    }

    private fun saveUnlocked(data: JSONObject) {
        file.parentFile?.mkdirs()
        val tmp = File(file.parentFile, "${file.name}.tmp")
        tmp.writeText(data.toString(2), Charsets.UTF_8)
        if (!tmp.renameTo(file)) {
            tmp.copyTo(file, overwrite = true)
            tmp.delete()
        }
    }

    private fun cloneArray(arr: JSONArray): JSONArray = JSONArray(arr.toString())
    private fun cloneObj(obj: JSONObject): JSONObject = JSONObject(obj.toString())

    fun listMylists(): JSONArray = synchronized(lock) {
        cloneArray(loadUnlocked().getJSONArray("mylists"))
    }

    fun createMylist(name: String?): JSONObject = synchronized(lock) {
        val data = loadUnlocked()
        val mylists = data.getJSONArray("mylists")
        val cleanName = try {
            normalizeName(name)
        } catch (e: IllegalArgumentException) {
            return@synchronized JSONObject().apply {
                put("ok", false)
                put("mylist", JSONObject.NULL)
                put("mylists", cloneArray(mylists))
                put("error", e.message)
            }
        }

        for (i in 0 until mylists.length()) {
            if (mylists.getJSONObject(i).getString("name") == cleanName) {
                return@synchronized JSONObject().apply {
                    put("ok", false)
                    put("mylist", JSONObject.NULL)
                    put("mylists", cloneArray(mylists))
                    put("error", "同じ名前のマイリスト「$cleanName」が既に存在します。")
                }
            }
        }

        val now = nowIso()
        val newMl = JSONObject().apply {
            put("id", "ml_${UUID.randomUUID().toString().replace("-", "").substring(0, 12)}")
            put("name", cleanName)
            put("createdAt", now)
            put("updatedAt", now)
            put("tracks", JSONArray())
        }
        mylists.put(newMl)
        saveUnlocked(data)
        JSONObject().apply {
            put("ok", true)
            put("mylist", cloneObj(newMl))
            put("mylists", cloneArray(mylists))
            put("error", JSONObject.NULL)
        }
    }

    fun renameMylist(mylistId: String, newName: String?): JSONObject = synchronized(lock) {
        val data = loadUnlocked()
        val mylists = data.getJSONArray("mylists")
        val cleanName = try {
            normalizeName(newName)
        } catch (e: IllegalArgumentException) {
            return@synchronized JSONObject().apply {
                put("ok", false)
                put("mylist", JSONObject.NULL)
                put("mylists", cloneArray(mylists))
                put("error", e.message)
            }
        }

        var target: JSONObject? = null
        for (i in 0 until mylists.length()) {
            val ml = mylists.getJSONObject(i)
            if (ml.getString("id") == mylistId) {
                target = ml
            } else if (ml.getString("name") == cleanName) {
                return@synchronized JSONObject().apply {
                    put("ok", false)
                    put("mylist", JSONObject.NULL)
                    put("mylists", cloneArray(mylists))
                    put("error", "同じ名前のマイリスト「$cleanName」が既に存在します。")
                }
            }
        }
        if (target == null) {
            return@synchronized JSONObject().apply {
                put("ok", false)
                put("mylist", JSONObject.NULL)
                put("mylists", cloneArray(mylists))
                put("error", "指定されたマイリストが見つかりません。")
            }
        }

        target.put("name", cleanName)
        target.put("updatedAt", nowIso())
        saveUnlocked(data)
        JSONObject().apply {
            put("ok", true)
            put("mylist", cloneObj(target))
            put("mylists", cloneArray(mylists))
            put("error", JSONObject.NULL)
        }
    }

    fun deleteMylist(mylistId: String): JSONObject = synchronized(lock) {
        val data = loadUnlocked()
        val mylists = data.getJSONArray("mylists")
        val kept = JSONArray()
        var removed = false
        for (i in 0 until mylists.length()) {
            val ml = mylists.getJSONObject(i)
            if (ml.getString("id") == mylistId) {
                removed = true
            } else {
                kept.put(ml)
            }
        }
        if (!removed) {
            return@synchronized JSONObject().apply {
                put("ok", false)
                put("mylists", cloneArray(mylists))
                put("error", "指定されたマイリストが見つかりません。")
            }
        }
        data.put("mylists", kept)
        saveUnlocked(data)
        JSONObject().apply {
            put("ok", true)
            put("mylists", cloneArray(kept))
            put("error", JSONObject.NULL)
        }
    }

    fun setTrackMylists(track: JSONObject, mylistIds: List<String>): JSONObject = synchronized(lock) {
        val data = loadUnlocked()
        val mylists = data.getJSONArray("mylists")
        val baseTrack = try {
            normalizeTrack(track)
        } catch (e: IllegalArgumentException) {
            return@synchronized JSONObject().apply {
                put("ok", false)
                put("trackKey", JSONObject.NULL)
                put("mylists", cloneArray(mylists))
                put("error", e.message)
            }
        }

        val trackKey = baseTrack.getString("trackKey")
        val targetIdSet = mylistIds.filter { it.isNotEmpty() }.toSet()
        val now = nowIso()

        for (i in 0 until mylists.length()) {
            val ml = mylists.getJSONObject(i)
            val tracks = ml.getJSONArray("tracks")
            var existingIdx = -1
            for (j in 0 until tracks.length()) {
                if (tracks.getJSONObject(j).optString("trackKey") == trackKey) {
                    existingIdx = j
                    break
                }
            }
            if (ml.getString("id") in targetIdSet) {
                if (existingIdx >= 0) {
                    val preserved = tracks.getJSONObject(existingIdx).optString("addedAt", "").ifBlank { now }
                    tracks.put(existingIdx, normalizeTrack(track, addedAt = preserved))
                } else {
                    tracks.put(normalizeTrack(track, addedAt = now))
                }
                ml.put("updatedAt", now)
            } else if (existingIdx >= 0) {
                val rebuilt = JSONArray()
                for (j in 0 until tracks.length()) {
                    if (j != existingIdx) rebuilt.put(tracks.getJSONObject(j))
                }
                ml.put("tracks", rebuilt)
                ml.put("updatedAt", now)
            }
        }

        saveUnlocked(data)
        JSONObject().apply {
            put("ok", true)
            put("trackKey", trackKey)
            put("mylists", cloneArray(mylists))
            put("error", JSONObject.NULL)
        }
    }

    fun removeTrack(mylistId: String, trackKey: String): JSONObject = synchronized(lock) {
        val data = loadUnlocked()
        val mylists = data.getJSONArray("mylists")
        var target: JSONObject? = null
        for (i in 0 until mylists.length()) {
            val ml = mylists.getJSONObject(i)
            if (ml.getString("id") == mylistId) {
                target = ml
                break
            }
        }
        if (target == null) {
            return@synchronized JSONObject().apply {
                put("ok", false)
                put("mylists", cloneArray(mylists))
                put("error", "指定されたマイリストが見つかりません。")
            }
        }
        val tracks = target.getJSONArray("tracks")
        val rebuilt = JSONArray()
        var changed = false
        for (j in 0 until tracks.length()) {
            val tr = tracks.getJSONObject(j)
            if (tr.optString("trackKey") == trackKey) {
                changed = true
            } else {
                rebuilt.put(tr)
            }
        }
        if (changed) {
            target.put("tracks", rebuilt)
            target.put("updatedAt", nowIso())
            saveUnlocked(data)
        }
        JSONObject().apply {
            put("ok", true)
            put("mylists", cloneArray(mylists))
            put("error", JSONObject.NULL)
        }
    }
}
