package com.vocadbrandomplay

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.security.SecureRandom
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

class LocalWebServer(
    private val assetReader: (String) -> ByteArray?,
    private val vocaDbApi: VocaDbApi,
    private val mylistStore: MylistStore,
    private val filterPresetStore: FilterPresetStore,
    private val settingsStore: SettingsStore,
    private val appVersion: String = "1.0.0",
) {
    private val serverSocket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val acceptExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private val workerExecutor: ExecutorService = Executors.newCachedThreadPool()

    @Volatile
    private var running = false

    val port: Int get() = serverSocket.localPort
    val bridgeToken: String = generateToken()

    companion object {
        private const val MAX_BODY_BYTES = 2 * 1024 * 1024

        private fun generateToken(): String {
            val bytes = ByteArray(32)
            SecureRandom().nextBytes(bytes)
            return bytes.joinToString("") { "%02x".format(it) }
        }

        private fun mimeTypeFor(path: String): String = when {
            path.endsWith(".html") -> "text/html; charset=utf-8"
            path.endsWith(".css") -> "text/css; charset=utf-8"
            path.endsWith(".js") -> "application/javascript; charset=utf-8"
            path.endsWith(".json") -> "application/json; charset=utf-8"
            path.endsWith(".svg") -> "image/svg+xml"
            path.endsWith(".png") -> "image/png"
            else -> "application/octet-stream"
        }
    }

    fun start() {
        if (running) return
        running = true
        acceptExecutor.submit {
            while (running && !serverSocket.isClosed) {
                try {
                    val socket = serverSocket.accept()
                    workerExecutor.submit { handleClient(socket) }
                } catch (_: SocketException) {
                    break
                } catch (_: Exception) {
                    if (!running) break
                }
            }
        }
    }

    fun stop() {
        running = false
        try {
            serverSocket.close()
        } catch (_: Exception) {
        }
        acceptExecutor.shutdownNow()
        workerExecutor.shutdownNow()
    }

    private fun readLineCrlf(input: InputStream): String? {
        val baos = ByteArrayOutputStream()
        var prev = -1
        while (true) {
            val b = input.read()
            if (b == -1) {
                return if (baos.size() == 0) null else baos.toString(Charsets.UTF_8.name())
            }
            if (b == '\n'.code) {
                val bytes = baos.toByteArray()
                val len = if (prev == '\r'.code && bytes.isNotEmpty()) bytes.size - 1 else bytes.size
                return String(bytes, 0, len, Charsets.UTF_8)
            }
            baos.write(b)
            prev = b
        }
    }

    private fun readExactBytes(input: InputStream, length: Int): ByteArray {
        val buf = ByteArray(length)
        var offset = 0
        while (offset < length) {
            val n = input.read(buf, offset, length - offset)
            if (n <= 0) break
            offset += n
        }
        return if (offset == length) buf else buf.copyOf(offset)
    }

    private fun writeResponse(
        output: OutputStream,
        statusCode: Int,
        statusText: String,
        contentType: String,
        body: ByteArray,
    ) {
        val headers = buildString {
            append("HTTP/1.1 $statusCode $statusText\r\n")
            append("Content-Type: $contentType\r\n")
            append("Content-Length: ${body.size}\r\n")
            append("Referrer-Policy: strict-origin-when-cross-origin\r\n")
            append("Cache-Control: no-store\r\n")
            append("Connection: close\r\n")
            append("\r\n")
        }
        output.write(headers.toByteArray(Charsets.ISO_8859_1))
        output.write(body)
        output.flush()
    }

    private fun writeJson(output: OutputStream, statusCode: Int, statusText: String, jsonText: String) {
        writeResponse(
            output,
            statusCode,
            statusText,
            "application/json; charset=utf-8",
            jsonText.toByteArray(Charsets.UTF_8),
        )
    }

    private fun handleClient(socket: Socket) {
        socket.use { s ->
            s.soTimeout = 30_000
            val input = BufferedInputStream(s.getInputStream())
            val output = s.getOutputStream()

            val requestLine = readLineCrlf(input) ?: return
            val parts = requestLine.split(" ")
            if (parts.size < 2) {
                writeJson(output, 400, "Bad Request", """{"error":"Bad Request"}""")
                return
            }
            val method = parts[0].uppercase()
            val rawPath = parts[1].substringBefore("?")

            val headers = mutableMapOf<String, String>()
            while (true) {
                val line = readLineCrlf(input) ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon > 0) {
                    val k = line.substring(0, colon).trim().lowercase()
                    val v = line.substring(colon + 1).trim()
                    headers[k] = v
                }
            }

            if (method == "GET") {
                handleStaticGet(rawPath, output)
                return
            }

            if (method == "POST" && rawPath.startsWith("/api/")) {
                val token = headers["x-vocadb-token"]
                if (token != bridgeToken) {
                    writeJson(output, 403, "Forbidden", """{"error":"Forbidden"}""")
                    return
                }
                val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
                if (contentLength < 0 || contentLength > MAX_BODY_BYTES) {
                    writeJson(output, 413, "Payload Too Large", """{"error":"Payload Too Large"}""")
                    return
                }
                val bodyText = if (contentLength > 0) {
                    String(readExactBytes(input, contentLength), Charsets.UTF_8)
                } else {
                    "{}"
                }
                val apiMethod = rawPath.removePrefix("/api/")
                handleApiPost(apiMethod, bodyText, output)
                return
            }

            writeJson(output, 405, "Method Not Allowed", """{"error":"Method Not Allowed"}""")
        }
    }

    private fun handleStaticGet(rawPath: String, output: OutputStream) {
        val rel = when (rawPath) {
            "/", "" -> "index.html"
            else -> rawPath.removePrefix("/")
        }
        if (rel.contains("..") || rel.contains("\\") || rel.startsWith("/")) {
            writeJson(output, 400, "Bad Request", """{"error":"Invalid path"}""")
            return
        }
        var bytes = assetReader("web/$rel")
        if (bytes == null) {
            writeResponse(output, 404, "Not Found", "text/plain; charset=utf-8", "Not Found".toByteArray(Charsets.UTF_8))
            return
        }
        if (rel == "index.html" && assetReader("web/nico_android_jsapi.js") != null) {
            val html = String(bytes, Charsets.UTF_8)
            val marker = """<script src="./script.js" defer></script>"""
            if (html.contains(marker) && !html.contains("nico_android_jsapi.js")) {
                val injected = html.replace(
                    marker,
                    """<script src="./nico_android_jsapi.js" defer></script>""" + "\n  " + marker,
                )
                bytes = injected.toByteArray(Charsets.UTF_8)
            }
        }
        writeResponse(output, 200, "OK", mimeTypeFor(rel), bytes)
    }

    private fun handleApiPost(apiMethod: String, bodyText: String, output: OutputStream) {
        try {
            val payload = if (bodyText.isBlank()) JSONObject() else JSONObject(bodyText)
            val resultJson: String = when (apiMethod) {
                "get_voicebanks" -> VocaDbApi.getSelectableVoicebanksJson().toString()
                "get_mylists" -> mylistStore.listMylists().toString()
                "create_mylist" -> {
                    val name = if (payload.isNull("name")) null else payload.optString("name", "")
                    mylistStore.createMylist(name).toString()
                }
                "rename_mylist" -> {
                    val id = payload.optString("mylistId", "")
                    val newName = if (payload.isNull("newName")) null else payload.optString("newName", "")
                    mylistStore.renameMylist(id, newName).toString()
                }
                "delete_mylist" -> {
                    val id = payload.optString("mylistId", "")
                    mylistStore.deleteMylist(id).toString()
                }
                "set_track_mylists" -> {
                    val track = payload.optJSONObject("track") ?: JSONObject()
                    val idsArr = payload.optJSONArray("mylistIds") ?: JSONArray()
                    val ids = (0 until idsArr.length()).mapNotNull { idsArr.optString(it, "").takeIf { s -> s.isNotEmpty() } }
                    mylistStore.setTrackMylists(track, ids).toString()
                }
                "remove_track_from_mylist" -> {
                    val id = payload.optString("mylistId", "")
                    val trackKey = payload.optString("trackKey", "")
                    mylistStore.removeTrack(id, trackKey).toString()
                }
                "get_filter_presets" -> filterPresetStore.listPresets().toString()
                "save_filter_preset" -> {
                    val name = if (payload.isNull("name")) null else payload.optString("name", "")
                    val params = if (payload.isNull("params")) null else payload.optJSONObject("params")
                    filterPresetStore.savePreset(name, params).toString()
                }
                "update_filter_preset" -> {
                    val id = payload.optString("presetId", "")
                    val name = if (!payload.has("name") || payload.isNull("name")) null else payload.optString("name", "")
                    val params = if (!payload.has("params") || payload.isNull("params")) null else payload.optJSONObject("params")
                    filterPresetStore.updatePreset(id, name, params).toString()
                }
                "delete_filter_preset" -> {
                    val id = payload.optString("presetId", "")
                    filterPresetStore.deletePreset(id).toString()
                }
                "get_api_key_status" -> settingsStore.getApiKeyStatus().toString()
                "save_youtube_api_key" -> {
                    val key = if (payload.isNull("apiKey")) null else payload.optString("apiKey", "")
                    settingsStore.setYoutubeApiKey(key).toString()
                }
                "clear_youtube_api_key" -> settingsStore.setYoutubeApiKey(null).toString()
                "get_app_version" -> JSONObject.quote(appVersion)
                "get_new_playlist" -> {
                    val apiKey = settingsStore.getYoutubeApiKey()
                    if (apiKey.isNullOrBlank()) {
                        JSONObject().apply {
                            put("data", JSONArray())
                            put("error", "YouTube Data API v3 キーが設定されていません。画面右上の「設定」から API キーを登録してください。")
                            put("warnings", JSONArray())
                        }.toString()
                    } else {
                        val rawParams = if (!payload.has("params") || payload.isNull("params")) null else payload.optJSONObject("params")
                        val searchParams = try {
                            VocaDBSearchParams.fromJson(rawParams)
                        } catch (e: Exception) {
                            return writeJson(
                                output,
                                200,
                                "OK",
                                JSONObject().apply {
                                    put("data", JSONArray())
                                    put("error", "検索パラメータが不正です: ${e.message}")
                                    put("warnings", JSONArray())
                                }.toString(),
                            )
                        }
                        vocaDbApi.createMusicPlaylist(searchParams).toString()
                    }
                }
                "check_niconico_playable" -> {
                    val videoId = payload.optString("videoId", "")
                    val isLink = payload.optBoolean("isLink", false)
                    vocaDbApi.isPlayableNicovideoEmbedHtml(videoId, isLink).toString()
                }
                else -> {
                    writeJson(output, 404, "Not Found", """{"error":"Unknown API method: $apiMethod"}""")
                    return
                }
            }
            writeJson(output, 200, "OK", resultJson)
        } catch (e: Exception) {
            val errObj = JSONObject().apply {
                put("error", e.message ?: "Internal server error")
            }
            writeJson(output, 500, "Internal Server Error", errObj.toString())
        }
    }
}
