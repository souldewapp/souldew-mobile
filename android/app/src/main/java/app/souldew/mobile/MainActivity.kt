// The app: a full-screen WebView showing souldew's page (web/ from the APK's assets, served as
// https://appassets.androidplatform.net/), the game view under it and the bridge the page calls (web/lib/native.mjs).
// The same calls and endpoints as the iOS shell (ios/Sources/WebShell.swift, SchemeHandler.swift).
package app.souldew.mobile

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.graphics.RectF
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.OpenableColumns
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebChromeClient
import android.webkit.ConsoleMessage
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors
import java.util.zip.CRC32

class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var game: GameView
    private val emuThread = Executors.newSingleThreadExecutor()
    private val io = Executors.newFixedThreadPool(4)
    private var running = false
    private var system = ""
    private var key = ""
    private var pickId = -1
    private var muted = false
    private var testScript: String? = null
    private var importDir: String? = null
    private var imported = JSONArray()
    private var importJob: java.util.concurrent.Future<*>? = null
    private var insetsCss = "{}"
    private val host = "appassets.androidplatform.net"

    private val root by lazy { File(filesDir, "souldew").apply { listOf("store", "roms", "saves", "states", "romcache", "system", "coredata").forEach { File(this, it).mkdirs() } } }
    private val testDir by lazy { File(filesDir, "test").apply { mkdirs() } }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        muted = intent.getBooleanExtra("sdMute", false)
        testScript = intent.getStringExtra("sdTest")
        importDir = intent.getStringExtra("sdImport")
        val frame = FrameLayout(this)
        frame.setBackgroundColor(Color.rgb(0x1b, 0x1a, 0x1f))
        game = GameView(this)
        web = WebView(this)
        frame.addView(game, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        frame.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(frame)
        web.setBackgroundColor(Color.TRANSPARENT)
        web.isVerticalScrollBarEnabled = false
        web.overScrollMode = WebView.OVER_SCROLL_NEVER
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            setSupportZoom(false)
        }
        WebView.setWebContentsDebuggingEnabled(true)
        web.addJavascriptInterface(Bridge(), "SDAndroid")
        web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR || m.messageLevel() == ConsoleMessage.MessageLevel.WARNING) {
                    log("page: ${m.messageLevel()} ${m.message()} ${m.sourceId()}:${m.lineNumber()}")
                }
                return true
            }
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? {
                if (req.url.host != host) return null
                return serve(req.url)
            }
        }
        ViewCompat.setOnApplyWindowInsetsListener(frame) { _, ins ->
            val i = ins.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val d = resources.displayMetrics.density
            insetsCss = JSONObject().put("t", i.top / d).put("b", i.bottom / d).put("l", i.left / d).put("r", i.right / d).toString()
            pushInsets()
            ins
        }
        if (importDir != null) importJob = io.submit { importFolder(File(importDir!!)) }
        web.loadUrl("https://$host/index.html")
    }

    private fun pushInsets() {
        web.evaluateJavascript("(()=>{if(!document.documentElement)return;const i=$insetsCss,s=document.documentElement.style;s.setProperty('--sat',i.t+'px');s.setProperty('--sab',i.b+'px');s.setProperty('--sal',i.l+'px');s.setProperty('--sar',i.r+'px');window.dispatchEvent(new Event('sd-insets'))})()", null)
    }

    private fun emit(name: String, data: JSONObject) {
        val m = JSONObject().put("n", name).put("d", data).toString()
        runOnUiThread { web.evaluateJavascript("(()=>{const m=$m;window.sdNative&&window.sdNative.emit(m.n,m.d)})()", null) }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        emit("back", JSONObject())
    }

    override fun onPause() {
        super.onPause()
        emit("lifecycle", JSONObject().put("state", "background"))
        if (running) emuThread.execute { Native.speed(0f); Native.flush() }
    }

    override fun onResume() {
        super.onResume()
        emit("lifecycle", JSONObject().put("state", "foreground"))
    }

    // ---- the page's files and the shell's endpoints ----
    private fun serve(u: Uri): WebResourceResponse {
        val path = u.path ?: "/"
        return try {
            when {
                path == "/_n/ram" -> bytes(if (running) Native.ramDelta(u.getQueryParameter("full") == "1") else ByteArray(4), "application/octet-stream")
                path == "/_n/rom" -> {
                    val id = u.getQueryParameter("id") ?: ""
                    val rom = romFile(id) ?: return notFound()
                    var src = rom
                    if (rom.extension.lowercase() == "nds" && u.getQueryParameter("full") != "1") {
                        val slim = File(root, "romcache/$id.slim.nds")
                        if (!slim.exists()) Native.ndsSlim(rom.path, slim.path)
                        if (slim.exists()) src = slim
                    }
                    WebResourceResponse("application/octet-stream", null, 200, "OK", headers(src.length(), false), src.inputStream())
                }
                path == "/_n/file" -> {
                    val f = safe(u.getQueryParameter("p") ?: "") ?: return notFound()
                    if (!f.exists()) notFound() else WebResourceResponse(mime(f.extension), null, 200, "OK", headers(f.length(), false), f.inputStream())
                }
                // part of a ROM (the page decodes the Pokémon's pictures from the player's own DS ROM: lib/romsprites.mjs)
                path == "/_n/romrange" -> {
                    val rom = romFile(u.getQueryParameter("id") ?: "") ?: return notFound()
                    val off = u.getQueryParameter("off")?.toLongOrNull() ?: return notFound()
                    val len = u.getQueryParameter("len")?.toIntOrNull() ?: return notFound()
                    if (off < 0 || len <= 0 || len > (64 shl 20) || off >= rom.length()) return notFound()
                    val b = ByteArray(minOf(len.toLong(), rom.length() - off).toInt())
                    java.io.RandomAccessFile(rom, "r").use { it.seek(off); it.readFully(b) }
                    bytes(b, "application/octet-stream")
                }
                else -> {
                    val rel = if (path == "/") "index.html" else path.removePrefix("/")
                    if (rel.contains("..")) return notFound()
                    val s = assets.open("web/$rel")
                    WebResourceResponse(mime(rel.substringAfterLast('.', "")), "utf-8", 200, "OK", mapOf("Cache-Control" to "max-age=3600"), s)
                }
            }
        } catch (e: Exception) {
            notFound()
        }
    }

    private fun headers(len: Long, cache: Boolean) = mapOf("Content-Length" to "$len", "Cache-Control" to if (cache) "max-age=3600" else "no-store")
    private fun bytes(b: ByteArray, type: String) = WebResourceResponse(type, null, 200, "OK", headers(b.size.toLong(), false), ByteArrayInputStream(b))
    private fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    private fun mime(ext: String) = when (ext.lowercase()) {
        "html" -> "text/html"; "js", "mjs" -> "text/javascript"; "css" -> "text/css"; "json" -> "application/json"
        "png" -> "image/png"; "svg" -> "image/svg+xml"; "woff2" -> "font/woff2"; "ttf" -> "font/ttf"; "txt" -> "text/plain"
        else -> "application/octet-stream"
    }

    private fun safe(rel: String): File? {
        val parts = rel.split('/')
        if (parts.isEmpty() || parts.any { it.isEmpty() || it == ".." || it == "." }) return null
        return File(root, rel)
    }
    private fun romFile(id: String): File? = File(root, "roms").listFiles()?.firstOrNull { it.nameWithoutExtension == id }

    // ---- the bridge ----
    inner class Bridge {
        @JavascriptInterface
        fun input(b: Int, px: Int, py: Int, pressed: Int) = Native.input(b, px, py, pressed)

        @JavascriptInterface
        fun call(id: Int, cmd: String, json: String) {
            val a = try { JSONObject(json) } catch (e: Exception) { JSONObject() }
            val reply = { v: Any? -> answer(id, true, v) }
            val fail = { e: String -> answer(id, false, e) }
            try { handle(cmd, a, reply, fail) } catch (e: Exception) { fail(e.message ?: "$e") }
        }
    }

    private fun answer(id: Int, ok: Boolean, v: Any?) {
        val s = when (v) {
            null -> "null"
            is JSONObject, is JSONArray -> v.toString()
            is String -> JSONObject.quote(v)
            else -> v.toString()
        }
        runOnUiThread { web.evaluateJavascript("window.sdNative._reply($id,$ok,${JSONObject.quote(s)})", null) }
    }

    private fun handle(cmd: String, a: JSONObject, reply: (Any?) -> Unit, fail: (String) -> Unit) {
        when (cmd) {
            "info" -> reply(JSONObject().put("platform", "android").put("version", packageManager.getPackageInfo(packageName, 0).versionName)
                .put("cores", "Gambatte (libretro 77f2567) · melonDS DS 1.4.0 · mGBA 0.10.5").put("mute", muted))
            "app.ready" -> {
                runOnUiThread {
                    pushInsets()
                    testScript?.let { p -> File(p).takeIf { it.exists() }?.readText()?.let {
                        log("test script $p")
                        // as a module script of the page: import() inside it resolves against the page's URL
                        web.evaluateJavascript("(()=>{const s=document.createElement('script');s.type='module';s.textContent=${JSONObject.quote(it)};document.head.appendChild(s)})()", null)
                    } }
                }
                reply(true)
            }
            "app.exit" -> { runOnUiThread { moveTaskToBack(true) }; reply(true) }
            "app.orientation" -> {
                val land = a.optString("mode") == "landscape"
                runOnUiThread { requestedOrientation = if (land) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT }
                reply(true)
            }
            "haptic" -> {
                runOnUiThread {
                    web.performHapticFeedback(when (a.optString("kind")) { "success" -> HapticFeedbackConstants.CONFIRM; "error" -> HapticFeedbackConstants.REJECT; else -> HapticFeedbackConstants.VIRTUAL_KEY })
                }
                reply(true)
            }
            // Mehr › About: privacy policy, support, source code – the project's public pages only, in the browser
            "link.open" -> {
                val u = Uri.parse(a.optString("url"))
                val path = u.path ?: ""
                val ok = u.scheme == "https" && when (u.host?.lowercase()) {
                    "souldew.app", "www.apple.com" -> true
                    "github.com" -> path.startsWith("/souldewapp/")
                    "discord.gg" -> path == "/kvVDCyzdpQ"
                    else -> false
                }
                if (ok) runOnUiThread { try { startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, u)) } catch (e: Exception) { } }
                reply(ok)
            }
            "clipboard.set" -> {
                runOnUiThread {
                    val cm = getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                    cm.setPrimaryClip(android.content.ClipData.newPlainText("souldew", a.optString("text").take(20000)))
                }
                reply(true)
            }
            "store.get" -> reply(storeFile(a.optString("key"))?.takeIf { it.exists() }?.readText())
            "store.set" -> { storeFile(a.optString("key"))?.let { f -> f.parentFile?.mkdirs(); File(f.path + ".tmp").apply { writeText(a.optString("value")); renameTo(f) } }; reply(true) }
            "store.del" -> { storeFile(a.optString("key"))?.delete(); reply(true) }
            "store.list" -> {
                val base = File(root, "store")
                val out = JSONArray()
                base.walkTopDown().filter { it.isFile }.map { it.relativeTo(base).path }.filter { it.startsWith(a.optString("prefix")) }.forEach { out.put(it) }
                reply(out)
            }
            "rom.pending" -> io.execute {
                try { importJob?.get() } catch (_: Exception) {}
                val out = imported
                imported = JSONArray()
                reply(out)
            }
            "rom.pick" -> {
                pickId++
                pendingPick = reply
                val i = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
                runOnUiThread { startActivityForResult(i, 41) }
            }
            "patch.pick" -> {
                pendingPatch = true
                handle("rom.pick", a, reply, fail)
            }
            "rom.writeBegin" -> { File(root, "roms/upload.tmp").writeBytes(ByteArray(0)); reply(true) }
            "rom.writeChunk" -> { File(root, "roms/upload.tmp").appendBytes(Base64.decode(a.optString("data"), Base64.DEFAULT)); reply(true) }
            "rom.writeEnd" -> io.execute {
                val f = File(root, "roms/upload.tmp")
                val name = a.optString("name", "patched.gba").replace("/", "_")
                val r = importStream(name) { f.inputStream() }
                f.delete()
                reply(r)
            }
            "rom.delete" -> { val id = a.optString("id"); romFile(id)?.delete(); File(root, "romcache/$id.slim.nds").delete(); reply(true) }
            "run.delete" -> {
                val k = a.optString("key").replace("/", "")
                if (k.isNotEmpty()) {
                    File(root, "saves/$k.sav").delete(); File(root, "states/$k").deleteRecursively(); File(root, "coredata/$k").deleteRecursively()
                }
                reply(true)
            }
            "emu.start" -> emuThread.execute {
                try { reply(startEmu(a.optString("romId"), a.optString("system"), a.optString("key"), a.optBoolean("paused"), a.optString("gbLook", "dmg"))) } catch (e: Exception) { fail(e.message ?: "start failed") }
            }
            "emu.stop" -> {
                runOnUiThread { game.stop() }
                Native.audioStop()
                emuThread.execute { if (running) { running = false; Native.stop() }; reply(true) }
            }
            "emu.speed" -> { Native.speed(a.optDouble("value", 1.0).toFloat()); reply(true) }
            "emu.reset" -> { Native.reset(); reply(true) }
            "emu.step" -> emuThread.execute { reply(JSONObject().put("frame", Native.step(a.optInt("n", 1).coerceIn(1, 100000)))) }
            "emu.stats" -> { val s = Native.stats(); reply(JSONObject().put("fps", s[0]).put("speed", s[1]).put("frame", s[2].toLong()).put("sramSeq", s[3].toLong())) }
            "emu.write" -> { val b = Base64.decode(a.optString("data"), Base64.DEFAULT); reply(b.isNotEmpty() && Native.ramWrite(a.optLong("addr").toInt(), b)) }
            "emu.stateSave" -> emuThread.execute { reply(saveState(a.optString("key", key), slot(a))) }
            "emu.stateLoad" -> emuThread.execute {
                val f = File(stateDir(a.optString("key", key)), "${slot(a)}.state")
                reply(JSONObject().put("ok", running && f.exists() && Native.stateLoad(f.readBytes())))
            }
            "emu.stateList" -> {
                val out = JSONArray()
                stateDir(a.optString("key", key)).listFiles()?.filter { it.extension == "state" }?.forEach { out.put(JSONObject().put("slot", it.nameWithoutExtension).put("at", it.lastModified()).put("size", it.length())) }
                reply(out)
            }
            "emu.flush" -> emuThread.execute { if (running) Native.flush(); reply(true) }
            "emu.layout" -> {
                val d = resources.displayMetrics.density
                val arr = a.optJSONArray("screens") ?: JSONArray()
                val list = (0 until arr.length()).mapNotNull { i ->
                    val s = arr.getJSONObject(i)
                    val src = s.optJSONArray("src") ?: return@mapNotNull null
                    val dst = s.optJSONArray("dst") ?: return@mapNotNull null
                    GameView.Screen(Rect(src.getInt(0), src.getInt(1), src.getInt(0) + src.getInt(2), src.getInt(1) + src.getInt(3)),
                        RectF((dst.getDouble(0) * d).toFloat(), (dst.getDouble(1) * d).toFloat(), ((dst.getDouble(0) + dst.getDouble(2)) * d).toFloat(), ((dst.getDouble(1) + dst.getDouble(3)) * d).toFloat()),
                        (s.optDouble("r", 0.0) * d).toFloat())
                }
                runOnUiThread { game.setScreens(list) }
                reply(true)
            }
            "emu.screenshot" -> emuThread.execute { reply(JSONObject().put("png", png(4096)?.let { Base64.encodeToString(it, Base64.NO_WRAP) } ?: "")) }
            "emu.audio" -> {
                val on = a.optBoolean("on", true) && !muted
                if (on && running) Native.audioStart(a.optDouble("volume", 0.8).toFloat()) else Native.audioStop()
                reply(true)
            }
            "emu.volume" -> { Native.audioVolume(a.optDouble("value", 0.8).toFloat()); reply(true) }
            "test.log" -> { log(a.optString("line")); reply(true) }
            "test.shot" -> reply(true)
            else -> fail("unknown call $cmd")
        }
    }

    private var pendingPick: ((Any?) -> Unit)? = null
    private var pendingPatch = false
    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != 41) return
        val reply = pendingPick ?: return
        pendingPick = null
        val uris = mutableListOf<Uri>()
        data?.clipData?.let { c -> for (i in 0 until c.itemCount) uris.add(c.getItemAt(i).uri) } ?: data?.data?.let { uris.add(it) }
        val patch = pendingPatch
        pendingPatch = false
        io.execute {
            val out = JSONArray()
            for (u in uris) out.put(if (patch) importPatch(u) else importUri(u))
            reply(out)
        }
    }

    private fun displayName(u: Uri): String {
        contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) return c.getString(0) }
        return u.lastPathSegment ?: "rom"
    }

    /** Copies a ROM into the library folder (named by its CRC32) → what the page needs to identify it. */
    private fun importStream(name: String, open: () -> java.io.InputStream): JSONObject {
        val ext = name.substringAfterLast('.', "").lowercase()
        if (ext !in listOf("gb", "gbc", "gba", "nds")) return JSONObject().put("error", "$name: only .gb, .gbc, .gba and .nds files").put("name", name)
        val tmp = File(root, "roms/import.tmp")
        val crc = CRC32()
        var size = 0L
        val head = ByteArrayOutputStream()
        open().use { input ->
            FileOutputStream(tmp).use { out ->
                val buf = ByteArray(1 shl 16)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    crc.update(buf, 0, n)
                    if (head.size() < 0x200) head.write(buf, 0, minOf(n, 0x200 - head.size()))
                    out.write(buf, 0, n)
                    size += n
                }
            }
        }
        if (size <= 0x200) { tmp.delete(); return JSONObject().put("error", "$name: not readable").put("name", name) }
        val id = "%08x".format(crc.value)
        val dst = File(root, "roms/$id.$ext")
        if (dst.exists()) tmp.delete() else tmp.renameTo(dst)
        return JSONObject().put("id", id).put("name", name).put("ext", ext).put("size", size).put("crc", "%08X".format(crc.value))
            .put("head", Base64.encodeToString(head.toByteArray(), Base64.NO_WRAP))
    }
    private fun importPatch(u: Uri): JSONObject = try {
        val name = displayName(u).replace("/", "_")
        val d = File(root, "patches").apply { mkdirs() }
        contentResolver.openInputStream(u)!!.use { i -> FileOutputStream(File(d, name)).use { o -> i.copyTo(o) } }
        JSONObject().put("name", name).put("path", "patches/$name")
    } catch (e: Exception) { JSONObject().put("error", e.message ?: "import failed") }
    private fun importUri(u: Uri): JSONObject = try {
        importStream(displayName(u)) { contentResolver.openInputStream(u)!! }
    } catch (e: Exception) { JSONObject().put("error", e.message ?: "import failed") }
    private fun importFolder(dir: File) {
        val out = JSONArray()
        dir.listFiles()?.filter { it.extension.lowercase() in listOf("gb", "gbc", "gba", "nds") }?.forEach { f -> out.put(importStream(f.name) { f.inputStream() }) }
        imported = out
    }

    private fun storeFile(key: String): File? = safe("store/$key")

    // ---- the emulator ----
    private data class Core(val lib: String, val ram: IntArray, val options: Array<String>)
    private val cores = mapOf(
        "nds" to Core("melondsds", intArrayOf(0x02000000, 0x400000), arrayOf(
            "melonds_console_mode=ds", "melonds_sysfile_mode=builtin", "melonds_boot_mode=direct", "melonds_jit_enable=enabled",
            "melonds_render_mode=software", "melonds_threaded_renderer=enabled", "melonds_touch_mode=touch", "melonds_show_cursor=disabled",
            "melonds_number_of_screen_layouts=1", "melonds_screen_layout1=top-bottom", "melonds_screen_gap=0", "melonds_show_current_layout=disabled",
            "melonds_show_bios_warnings=disabled", "melonds_network_mode=disabled", "melonds_mic_input=silence")),
        "gba" to Core("mgba", intArrayOf(0x02000000, 0x40000, 0x03000000, 0x8000), arrayOf("mgba_skip_bios=ON", "mgba_use_bios=OFF", "mgba_idle_optimization=Remove Known")),
        "gb" to Core("gambatte", intArrayOf(0xC000, 0x2000), arrayOf()),
    )

    // desktop 3.0's "Game Boy look" (Gambatte's palettes): the original Game Boy's green screen, or Game Boy Color colours
    private fun gbLookOptions(look: String) = if (look == "gbc") arrayOf("gambatte_gb_colorization=GBC") else arrayOf("gambatte_gb_colorization=internal", "gambatte_gb_internal_palette=GB - DMG")

    private fun startEmu(romId: String, sys: String, k: String, paused: Boolean, gbLook: String = "dmg"): Any {
        if (running) { running = false; Native.stop() }
        val c = cores[if (sys == "gbc") "gb" else sys] ?: throw Exception("No core for $sys")
        val lib = File(applicationInfo.nativeLibraryDir, "lib${c.lib}.so")
        if (!lib.exists()) throw Exception("Core ${c.lib} missing in the app")
        val rom = romFile(romId) ?: throw Exception("ROM missing")
        val save = File(root, "coredata/$k").apply { mkdirs() }
        val opts = if (c.lib == "gambatte") c.options + gbLookOptions(gbLook) else c.options
        val r = Native.start(lib.path, rom.path, File(root, "system").path, save.path, File(root, "saves/$k.sav").path, opts, c.ram, paused)
        if (r.startsWith("!")) throw Exception(r.substring(1))
        running = true
        system = sys
        key = k
        runOnUiThread { game.start() }
        if (muted) Native.audioEnable(false)
        return JSONObject(r)
    }

    private fun stateDir(k: String) = File(root, "states/$k").apply { mkdirs() }
    private fun slot(a: JSONObject) = a.opt("slot").toString().filter { it.isLetterOrDigit() }

    private fun frameBitmap(): Bitmap? {
        val buf = java.nio.ByteBuffer.allocateDirect(256 * 384 * 4).order(java.nio.ByteOrder.nativeOrder())
        val wh = IntArray(2)
        val seq = LongArray(1) { -1 }
        if (!Native.video(buf, wh, seq) || wh[0] <= 0) return null
        val b = Bitmap.createBitmap(wh[0], wh[1], Bitmap.Config.ARGB_8888)
        buf.position(0); buf.limit(wh[0] * wh[1] * 4)
        b.copyPixelsFromBuffer(buf)
        return b
    }
    private fun png(maxW: Int, topOnly: Boolean = false): ByteArray? {
        var b = frameBitmap() ?: return null
        if (topOnly && system == "nds") b = Bitmap.createBitmap(b, 0, 0, b.width, b.height / 2)
        if (b.width > maxW) b = Bitmap.createScaledBitmap(b, maxW, b.height * maxW / b.width, false)
        val out = ByteArrayOutputStream()
        b.compress(Bitmap.CompressFormat.PNG, 100, out)
        return out.toByteArray()
    }
    private fun saveState(k: String, slot: String): JSONObject {
        if (!running) return JSONObject().put("ok", false).put("error", "not running")
        val data = Native.stateSave() ?: return JSONObject().put("ok", false).put("error", "the core couldn't save")
        val d = stateDir(k)
        File(d, "$slot.state.tmp").apply { writeBytes(data); renameTo(File(d, "$slot.state")) }
        png(256, true)?.let { File(d, "$slot.png").writeBytes(it) }
        return JSONObject().put("ok", true).put("at", System.currentTimeMillis()).put("size", data.size)
    }

    private fun log(line: String) {
        android.util.Log.i("souldew", line)
        try { File(testDir, "test.log").appendText("${System.currentTimeMillis() / 1000.0} $line\n") } catch (_: Exception) {}
    }
}
