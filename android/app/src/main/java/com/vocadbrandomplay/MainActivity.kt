package com.vocadbrandomplay

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.InputDevice
import android.view.MotionEvent
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import java.io.File

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var localWebServer: LocalWebServer

    companion object {
        private const val TAG = "VocaDBRandomPlay"
    }

    inner class AndroidJsBridge {
        @JavascriptInterface
        fun getBridgeToken(): String = localWebServer.bridgeToken

        @JavascriptInterface
        fun debugPrint(message: String?) {
            Log.d(TAG, "[JS] ${message.orEmpty()}")
        }

        @JavascriptInterface
        fun openUrl(url: String?): Boolean {
            if (!UrlValidator.isAllowedExternalUrl(url)) {
                Log.w(TAG, "Blocked external URL: $url")
                return false
            }
            val safeUrl = url!!.trim()
            runOnUiThread {
                try {
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl))
                    startActivity(intent)
                } catch (e: Exception) {
                    Log.e(TAG, "Failed to open URL: $safeUrl", e)
                }
            }
            return true
        }

        @JavascriptInterface
        fun triggerNicoTap(cssX: Double, cssY: Double): Boolean {
            runOnUiThread {
                try {
                    val scale = resources.displayMetrics.density
                    val x = (cssX * scale).toFloat()
                    val y = (cssY * scale).toFloat()
                    Log.d(TAG, "Dispatching synthetic tap at css=($cssX, $cssY) px=($x, $y) scale=$scale")
                    val downTime = SystemClock.uptimeMillis()
                    val downEvent = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, x, y, 0)
                    downEvent.source = InputDevice.SOURCE_TOUCHSCREEN
                    webView.dispatchTouchEvent(downEvent)
                    downEvent.recycle()

                    webView.postDelayed({
                        val upTime = SystemClock.uptimeMillis()
                        val upEvent = MotionEvent.obtain(downTime, upTime, MotionEvent.ACTION_UP, x, y, 0)
                        upEvent.source = InputDevice.SOURCE_TOUCHSCREEN
                        webView.dispatchTouchEvent(upEvent)
                        upEvent.recycle()
                    }, 50L)
                } catch (e: Exception) {
                    Log.e(TAG, "Failed to dispatch synthetic tap", e)
                }
            }
            return true
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val settingsStore = SettingsStore(File(filesDir, "settings.json"))
        val mylistStore = MylistStore(File(filesDir, "mylists.json"))
        val filterPresetStore = FilterPresetStore(File(filesDir, "filter_presets.json"))
        val vocaDbApi = VocaDbApi(
            apiKeyProvider = { settingsStore.getYoutubeApiKey() },
            userAgent = "VocaDBRandomPlay/${BuildConfig.VERSION_NAME} (https://github.com/tumugi39/VocaDBRandomPlay)",
        )

        localWebServer = LocalWebServer(
            assetReader = { assetPath ->
                try {
                    assets.open(assetPath).use { it.readBytes() }
                } catch (_: Exception) {
                    null
                }
            },
            vocaDbApi = vocaDbApi,
            mylistStore = mylistStore,
            filterPresetStore = filterPresetStore,
            settingsStore = settingsStore,
            appVersion = BuildConfig.VERSION_NAME,
        )
        localWebServer.start()

        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setBackgroundColor(Color.parseColor("#111318"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                mediaPlaybackRequiresUserGesture = false
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                allowFileAccess = false
                allowContentAccess = false
                userAgentString = userAgentString.replace("; wv", "")
            }

            val cookieManager = CookieManager.getInstance()
            cookieManager.setAcceptCookie(true)
            cookieManager.setAcceptThirdPartyCookies(this, true)

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    if (request != null && !request.isForMainFrame) {
                        return false
                    }
                    val uri = request?.url ?: return false
                    if (uri.host == "localhost" && uri.port == localWebServer.port) {
                        return false
                    }
                    val urlStr = uri.toString()
                    if (UrlValidator.isAllowedExternalUrl(urlStr)) {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, uri))
                        } catch (e: Exception) {
                            Log.e(TAG, "Failed to open external URL: $urlStr", e)
                        }
                    } else {
                        Log.w(TAG, "Blocked navigation to: $urlStr")
                    }
                    return true
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                    if (consoleMessage != null) {
                        Log.d(TAG, "[WebView:${consoleMessage.lineNumber()}] ${consoleMessage.message()}")
                    }
                    return true
                }
            }

            addJavascriptInterface(AndroidJsBridge(), "VocaDBAndroid")
        }

        setContentView(webView)
        webView.loadUrl("http://localhost:${localWebServer.port}/")

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    webView.evaluateJavascript("window.handleAndroidBack ? window.handleAndroidBack() : false") { result ->
                        if (result != "true") {
                            isEnabled = false
                            onBackPressedDispatcher.onBackPressed()
                            isEnabled = true
                        }
                    }
                }
            },
        )
    }

    override fun onDestroy() {
        try {
            webView.stopLoading()
            webView.removeJavascriptInterface("VocaDBAndroid")
            webView.destroy()
        } catch (_: Exception) {
        }
        try {
            localWebServer.stop()
        } catch (_: Exception) {
        }
        super.onDestroy()
    }
}
