package com.vocadbrandomplay

import org.json.JSONObject
import java.io.File

class SettingsStore(private val file: File) {
    private val lock = Any()

    companion object {
        val API_KEY_PATTERN = Regex("^[A-Za-z0-9_\\-]{10,128}$")

        fun maskApiKey(key: String?): String {
            if (key.isNullOrBlank()) return ""
            val s = key.trim()
            if (s.isEmpty()) return ""
            if (s.length <= 8) return "*".repeat(s.length)
            return "${s.substring(0, 4)}${"*".repeat(s.length - 8)}${s.substring(s.length - 4)}"
        }
    }

    private fun emptyData(): JSONObject = JSONObject().apply {
        put("version", 1)
        put("youtube_api_key", JSONObject.NULL)
    }

    private fun loadUnlocked(): JSONObject {
        if (!file.exists()) return emptyData()
        return try {
            val raw = JSONObject(file.readText(Charsets.UTF_8))
            val rawKey = if (raw.isNull("youtube_api_key")) null else raw.optString("youtube_api_key", "").trim()
            val cleanKey = rawKey?.takeIf { it.isNotEmpty() }
            JSONObject().apply {
                put("version", 1)
                put("youtube_api_key", cleanKey ?: JSONObject.NULL)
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

    fun getYoutubeApiKey(): String? = synchronized(lock) {
        val data = loadUnlocked()
        if (data.isNull("youtube_api_key")) null else data.optString("youtube_api_key", "").trim().takeIf { it.isNotEmpty() }
    }

    fun getApiKeyStatus(): JSONObject = synchronized(lock) {
        val saved = getYoutubeApiKey()
        JSONObject().apply {
            put("configured", saved != null)
            put("source", if (saved != null) "settings" else "none")
            put("masked", maskApiKey(saved))
            put("hasSavedKey", saved != null)
        }
    }

    fun setYoutubeApiKey(apiKey: String?): JSONObject = synchronized(lock) {
        val data = loadUnlocked()
        if (apiKey == null || apiKey.trim().isEmpty()) {
            data.put("youtube_api_key", JSONObject.NULL)
            saveUnlocked(data)
            return@synchronized JSONObject().apply {
                put("ok", true)
                put("status", JSONObject().apply {
                    put("configured", false)
                    put("source", "none")
                    put("masked", "")
                    put("hasSavedKey", false)
                })
                put("error", JSONObject.NULL)
            }
        }

        val cleaned = apiKey.trim()
        if (!API_KEY_PATTERN.matches(cleaned)) {
            return@synchronized JSONObject().apply {
                put("ok", false)
                put("status", JSONObject.NULL)
                put("error", "API キーの形式が不正です（10〜128文字の英数字・ハイフン・アンダースコアで入力してください）。")
            }
        }

        data.put("youtube_api_key", cleaned)
        saveUnlocked(data)
        JSONObject().apply {
            put("ok", true)
            put("status", JSONObject().apply {
                put("configured", true)
                put("source", "settings")
                put("masked", maskApiKey(cleaned))
                put("hasSavedKey", true)
            })
            put("error", JSONObject.NULL)
        }
    }
}
