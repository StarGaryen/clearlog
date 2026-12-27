package app.clearlog.tracker

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowInsetsControllerCompat
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewAssetLoader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.json.JSONObject

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var pageReady = false
    private var pendingQuickAction: String? = null

    private val hcPermissionLauncher: ActivityResultLauncher<Set<String>> =
        registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { granted ->
            val ok = granted.containsAll(HealthConnectManager.REQUIRED_PERMISSIONS)
            dispatchJs("window.__clearlogOnHcPermissionResult && window.__clearlogOnHcPermissionResult($ok)")
        }

    private val fileChooserLauncher: ActivityResultLauncher<Intent> =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val cb = fileUploadCallback
            fileUploadCallback = null
            if (cb == null) return@registerForActivityResult
            if (result.resultCode == RESULT_OK) {
                val data = result.data
                val uris = when {
                    data?.clipData != null -> {
                        val list = ArrayList<Uri>()
                        for (i in 0 until data.clipData!!.itemCount) {
                            list.add(data.clipData!!.getItemAt(i).uri)
                        }
                        list.toTypedArray()
                    }
                    data?.data != null -> arrayOf(data.data!!)
                    else -> null
                }
                cb.onReceiveValue(uris)
            } else {
                cb.onReceiveValue(null)
            }
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        pendingQuickAction = intent?.getStringExtra("quick")

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0F1419"))
            overScrollMode = WebView.OVER_SCROLL_NEVER
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = false
                allowContentAccess = true
                mediaPlaybackRequiresUserGesture = false
                cacheMode = WebSettings.LOAD_DEFAULT
            }

            addJavascriptInterface(HealthConnectBridge(), "ClearLogHC")

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest,
                ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

                override fun onPageFinished(view: WebView, url: String) {
                    pageReady = true
                    pendingQuickAction?.let { action ->
                        pendingQuickAction = null
                        dispatchQuickAction(action)
                    }
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    view: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?,
                ): Boolean {
                    fileUploadCallback?.onReceiveValue(null)
                    fileUploadCallback = filePathCallback
                    return try {
                        val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            type = "*/*"
                            addCategory(Intent.CATEGORY_OPENABLE)
                        }
                        fileChooserLauncher.launch(intent)
                        true
                    } catch (_: Exception) {
                        fileUploadCallback = null
                        false
                    }
                }
            }
        }

        setContentView(webView)
        applySystemBars(isLight = false)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })

        webView.loadUrl("https://appassets.androidplatform.net/assets/web/index.html")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val action = intent.getStringExtra("quick") ?: return
        if (pageReady) dispatchQuickAction(action) else pendingQuickAction = action
    }

    override fun onResume() {
        super.onResume()
        if (pageReady) {
            lifecycleScope.launch {
                val hasPerm = withContext(Dispatchers.IO) {
                    runCatching { HealthConnectManager.hasAllPermissions(this@MainActivity) }.getOrDefault(false)
                }
                if (hasPerm) performSync(days = 30, silent = true)
            }
        }
    }

    private fun dispatchQuickAction(type: String) {
        if (type == "craving" || type == "smoke") {
            dispatchJs("window.__clearlogQuickAction && window.__clearlogQuickAction('$type')")
        }
    }

    private fun applySystemBars(isLight: Boolean) {
        val bg = Color.parseColor(if (isLight) "#F5F3EE" else "#0F1419")
        window.statusBarColor = bg
        window.navigationBarColor = bg
        webView.setBackgroundColor(bg)
        val ctrl = WindowInsetsControllerCompat(window, window.decorView)
        ctrl.isAppearanceLightStatusBars = isLight
        ctrl.isAppearanceLightNavigationBars = isLight
    }

    private fun performSync(days: Int, silent: Boolean) {
        lifecycleScope.launch {
            val payload = withContext(Dispatchers.IO) {
                try {
                    HealthConnectManager.readHeartRatePayload(this@MainActivity, days, silent)
                } catch (e: Exception) {
                    JSONObject().put("error", e.message ?: "Failed to read Health Connect data.")
                }
            }
            val escaped = JSONObject.quote(payload.toString())
            dispatchJs("window.__clearlogOnHcSyncResult && window.__clearlogOnHcSyncResult($escaped)")
        }
    }

    private fun dispatchJs(script: String) {
        runOnUiThread {
            if (::webView.isInitialized) {
                webView.evaluateJavascript(script, null)
            }
        }
    }

    inner class HealthConnectBridge {

        @JavascriptInterface
        fun isAvailable(): Boolean = HealthConnectManager.isAvailable(this@MainActivity)

        @JavascriptInterface
        fun getSdkStatusName(): String = HealthConnectManager.getSdkStatusName(this@MainActivity)

        @JavascriptInterface
        fun hasPermission(): Boolean = runBlocking(Dispatchers.IO) {
            runCatching { HealthConnectManager.hasAllPermissions(this@MainActivity) }.getOrDefault(false)
        }

        @JavascriptInterface
        fun requestPermission() {
            runOnUiThread {
                try {
                    hcPermissionLauncher.launch(HealthConnectManager.REQUIRED_PERMISSIONS)
                } catch (e: Exception) {
                    val escaped = JSONObject.quote(
                        JSONObject().put("error", e.message ?: "Unable to launch permission dialog.").toString()
                    )
                    dispatchJs("window.__clearlogOnHcSyncResult && window.__clearlogOnHcSyncResult($escaped)")
                }
            }
        }

        @JavascriptInterface
        fun syncHeartRate(days: Int) {
            performSync(days, silent = false)
        }

        @JavascriptInterface
        fun syncHeartRateSilent(days: Int) {
            performSync(days, silent = true)
        }

        @JavascriptInterface
        fun setTheme(theme: String) {
            runOnUiThread { applySystemBars(isLight = theme == "light") }
        }

        @JavascriptInterface
        fun openHealthConnectSettings() {
            runOnUiThread {
                try {
                    val intent = Intent("androidx.health.ACTION_HEALTH_CONNECT_SETTINGS")
                    startActivity(intent)
                } catch (_: ActivityNotFoundException) {
                    try {
                        startActivity(
                            Intent(
                                Intent.ACTION_VIEW,
                                Uri.parse("market://details?id=com.google.android.apps.healthdata")
                            )
                        )
                    } catch (_: Exception) {
                        // ignore
                    }
                }
            }
        }
    }
}
