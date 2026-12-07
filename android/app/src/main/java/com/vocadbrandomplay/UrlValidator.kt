package com.vocadbrandomplay

import java.net.URI

object UrlValidator {
    val ALLOWED_EXTERNAL_HOSTS: Set<String> = setOf(
        "youtu.be",
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "nico.ms",
        "nicovideo.jp",
        "www.nicovideo.jp",
        "vocadb.net",
        "www.vocadb.net",
    )

    fun isAllowedExternalUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        return try {
            val uri = URI(url.trim())
            val scheme = (uri.scheme ?: "").lowercase()
            val host = (uri.host ?: "").lowercase()
            (scheme == "https" || scheme == "http") && host in ALLOWED_EXTERNAL_HOSTS
        } catch (_: Exception) {
            false
        }
    }
}
