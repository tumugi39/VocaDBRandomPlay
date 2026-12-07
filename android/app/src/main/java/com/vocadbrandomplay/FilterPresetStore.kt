package com.vocadbrandomplay

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.UUID

class FilterPresetStore(private val file: File) {
    private val lock = Any()

    companion object {
        const val MAX_PRESET_NAME_LENGTH = 80
        private val JST: ZoneOffset = ZoneOffset.ofHours(9)

        private fun nowIso(): String =
            OffsetDateTime.now(JST).truncatedTo(ChronoUnit.SECONDS).toString()

        private fun normalizePresetName(name: String?): String {
            if (name == null) throw IllegalArgumentException("条件名は文字列で指定してください。")
            val cleaned = name.trim()
            if (cleaned.isEmpty()) throw IllegalArgumentException("条件名を入力してください。")
            if (cleaned.length > MAX_PRESET_NAME_LENGTH) {
                throw IllegalArgumentException("条件名は $MAX_PRESET_NAME_LENGTH 文字以内で入力してください。")
            }
            return cleaned
        }

        private fun formatDate(dt: LocalDateTime?, dateOnly: Boolean): Any {
            if (dt == null) return JSONObject.NULL
            return if (dateOnly) dt.toLocalDate().toString() else dt.toString()
        }

        private fun normalizePresetParams(params: JSONObject?): JSONObject {
            val sp = VocaDBSearchParams.fromJson(params)
            val songTypes = sp.songTypes ?: listOf("Original", "Remaster", "Remix")
            return JSONObject().apply {
                put("songTypes", JSONArray(songTypes))
                put("artistId", if (sp.artistId != null) JSONArray(sp.artistId) else JSONObject.NULL)
                put("artistFilterMode", sp.artistFilterMode)
                put("artistMatchMode", sp.artistMatchMode)
                put("afterDate", formatDate(sp.afterDate, sp.afterDateIsDateOnly))
                put("beforeDate", formatDate(sp.beforeDate, sp.beforeDateIsDateOnly))
                put("min_views", JSONObject().apply {
                    put("Youtube", sp.minViews["Youtube"] ?: JSONObject.NULL)
                    put("NicoNicoDouga", sp.minViews["NicoNicoDouga"] ?: JSONObject.NULL)
                })
                put("max_views", JSONObject().apply {
                    put("Youtube", sp.maxViews["Youtube"] ?: JSONObject.NULL)
                    put("NicoNicoDouga", sp.maxViews["NicoNicoDouga"] ?: JSONObject.NULL)
                })
                put("viewsFilterMode", sp.viewsFilterMode)
                put("excludedTagIds", if (sp.excludedTagIds != null) JSONArray(sp.excludedTagIds) else JSONObject.NULL)
                put("releaseEventId", sp.releaseEventId ?: JSONObject.NULL)
            }
        }
    }

    private fun emptyData(): JSONObject = JSONObject().apply {
        put("version", 1)
        put("presets", JSONArray())
    }

    private fun loadUnlocked(): JSONObject {
        if (!file.exists()) return emptyData()
        return try {
            val raw = JSONObject(file.readText(Charsets.UTF_8))
            val rawPresets = raw.optJSONArray("presets") ?: return emptyData()
            val cleanPresets = JSONArray()
            for (i in 0 until rawPresets.length()) {
                val item = rawPresets.optJSONObject(i) ?: continue
                val id = item.optString("id", "").trim()
                val name = item.optString("name", "").trim()
                if (id.isEmpty() || name.isEmpty()) continue
                val cleanParams = try {
                    normalizePresetParams(item.optJSONObject("params"))
                } catch (_: Exception) {
                    continue
                }
                cleanPresets.put(JSONObject().apply {
                    put("id", id)
                    put("name", name)
                    put("params", cleanParams)
                    put("createdAt", item.optString("createdAt", "").ifBlank { nowIso() })
                    put("updatedAt", item.optString("updatedAt", "").ifBlank { nowIso() })
                })
            }
            JSONObject().apply {
                put("version", 1)
                put("presets", cleanPresets)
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

    fun listPresets(): JSONArray = synchronized(lock) {
        cloneArray(loadUnlocked().getJSONArray("presets"))
    }

    fun savePreset(name: String?, params: JSONObject?): JSONObject = synchronized(lock) {
        val data = loadUnlocked()
        val presets = data.getJSONArray("presets")
        val cleanName: String
        val cleanParams: JSONObject
        try {
            cleanName = normalizePresetName(name)
            cleanParams = normalizePresetParams(params)
        } catch (e: Exception) {
            return@synchronized JSONObject().apply {
                put("ok", false)
                put("preset", JSONObject.NULL)
                put("presets", cloneArray(presets))
                put("error", e.message)
            }
        }

        for (i in 0 until presets.length()) {
            if (presets.getJSONObject(i).getString("name") == cleanName) {
                return@synchronized JSONObject().apply {
                    put("ok", false)
                    put("preset", JSONObject.NULL)
                    put("presets", cloneArray(presets))
                    put("error", "同じ名前の条件「$cleanName」が既に存在します。")
                }
            }
        }

        val now = nowIso()
        val newPreset = JSONObject().apply {
            put("id", "fp_${UUID.randomUUID().toString().replace("-", "").substring(0, 12)}")
            put("name", cleanName)
            put("params", cleanParams)
            put("createdAt", now)
            put("updatedAt", now)
        }
        presets.put(newPreset)
        saveUnlocked(data)
        JSONObject().apply {
            put("ok", true)
            put("preset", cloneObj(newPreset))
            put("presets", cloneArray(presets))
            put("error", JSONObject.NULL)
        }
    }

    fun updatePreset(presetId: String, name: String? = null, params: JSONObject? = null): JSONObject = synchronized(lock) {
        val data = loadUnlocked()
        val presets = data.getJSONArray("presets")
        var target: JSONObject? = null
        for (i in 0 until presets.length()) {
            val p = presets.getJSONObject(i)
            if (p.getString("id") == presetId) {
                target = p
                break
            }
        }
        if (target == null) {
            return@synchronized JSONObject().apply {
                put("ok", false)
                put("preset", JSONObject.NULL)
                put("presets", cloneArray(presets))
                put("error", "指定された保存済み条件が見つかりません。")
            }
        }

        try {
            if (name != null) {
                val cleanName = normalizePresetName(name)
                for (i in 0 until presets.length()) {
                    val p = presets.getJSONObject(i)
                    if (p.getString("id") != presetId && p.getString("name") == cleanName) {
                        return@synchronized JSONObject().apply {
                            put("ok", false)
                            put("preset", JSONObject.NULL)
                            put("presets", cloneArray(presets))
                            put("error", "同じ名前の条件「$cleanName」が既に存在します。")
                        }
                    }
                }
                target.put("name", cleanName)
            }
            if (params != null) {
                target.put("params", normalizePresetParams(params))
            }
        } catch (e: Exception) {
            return@synchronized JSONObject().apply {
                put("ok", false)
                put("preset", JSONObject.NULL)
                put("presets", cloneArray(presets))
                put("error", e.message)
            }
        }

        target.put("updatedAt", nowIso())
        saveUnlocked(data)
        JSONObject().apply {
            put("ok", true)
            put("preset", cloneObj(target))
            put("presets", cloneArray(presets))
            put("error", JSONObject.NULL)
        }
    }

    fun deletePreset(presetId: String): JSONObject = synchronized(lock) {
        val data = loadUnlocked()
        val presets = data.getJSONArray("presets")
        val kept = JSONArray()
        var removed = false
        for (i in 0 until presets.length()) {
            val p = presets.getJSONObject(i)
            if (p.getString("id") == presetId) {
                removed = true
            } else {
                kept.put(p)
            }
        }
        if (!removed) {
            return@synchronized JSONObject().apply {
                put("ok", false)
                put("presets", cloneArray(presets))
                put("error", "指定された保存済み条件が見つかりません。")
            }
        }
        data.put("presets", kept)
        saveUnlocked(data)
        JSONObject().apply {
            put("ok", true)
            put("presets", cloneArray(kept))
            put("error", JSONObject.NULL)
        }
    }
}
