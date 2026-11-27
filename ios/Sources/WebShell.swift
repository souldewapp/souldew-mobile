// The app: a full-screen WKWebView showing souldew's page (web/, served from the app bundle as souldew://app/), the
// game view underneath it, and the bridge the page calls (lib/native.mjs): storage, ROM import, the emulator.
import UIKit
import WebKit
import UniformTypeIdentifiers

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        TestHooks.ignoreLaunchArgumentsInRelease()
        let w = UIWindow(frame: UIScreen.main.bounds)
        w.overrideUserInterfaceStyle = .dark
        w.rootViewController = ShellViewController()
        w.makeKeyAndVisible()
        window = w
        return true
    }
    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        ShellViewController.orientations
    }
}

final class ShellViewController: UITabBarController, WKScriptMessageHandlerWithReply, WKScriptMessageHandler, UIDocumentPickerDelegate, WKNavigationDelegate {
    static var orientations: UIInterfaceOrientationMask = .portrait
    var web: WKWebView!
    let game = GameView(frame: .zero)
    // the native chrome (Chrome.swift)
    var pages: [String: PageController] = [:]
    var chrome = ChromeSpec()
    var chromeLang: String?
    var chromeLangPending: String?
    var accessoryId: String?
    var lastInsets = ""
    private var pickReply: (([Any]) -> Void)?
    /** The buttons the page sent last (tests: did a tap reach the emulator?) */
    private var lastButtons: UInt32 = 0
    /** The stylus the page sent last: x, y (-0x7fff…0x7fff over both screens), down (tests). */
    private var lastTouch = [0, 0, 0]
    private let haptics = UIImpactFeedbackGenerator(style: .light)
    private let notify = UINotificationFeedbackGenerator()

    override var preferredStatusBarStyle: UIStatusBarStyle { Palette.light ? .darkContent : .lightContent }
    // in the game (chrome "immersive"): no status bar – the space beside the Dynamic Island holds the game's two
    // floating buttons – and the home indicator fades out while you play
    override var prefersStatusBarHidden: Bool { chrome.immersive }
    override var childForStatusBarHidden: UIViewController? { nil }
    override var preferredStatusBarUpdateAnimation: UIStatusBarAnimation { .fade }
    override var prefersHomeIndicatorAutoHidden: Bool { chrome.immersive }
    override var childForHomeIndicatorAutoHidden: UIViewController? { nil }
    // …and the screen edges are the game's first: a thumb sliding off Start or the D-pad near the bottom (or a finger on
    // the floating buttons by the island) doesn't leave the game or pull down Control Center – a second swipe does
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { chrome.immersive ? [.bottom, .top] : [] }
    override var childForScreenEdgesDeferringSystemGestures: UIViewController? { nil }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { ShellViewController.orientations }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Palette.shell
        setUpChrome()
        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(SchemeHandler(), forURLScheme: "souldew")
        let uc = WKUserContentController()
        uc.addScriptMessageHandler(self, contentWorld: .page, name: "sd")
        uc.add(self, name: "sdInput")
        uc.add(self, name: "sdLog")
        // the page's errors and warnings into the device log (and the test log)
        uc.addUserScript(WKUserScript(source: """
        (()=>{const f=(k)=>(...a)=>{try{window.webkit.messageHandlers.sdLog.postMessage(k+' '+a.map(x=>x&&x.stack?x.stack:typeof x==='object'?JSON.stringify(x):String(x)).join(' '))}catch(e){}};
        const oe=console.error,ow=console.warn;console.error=(...a)=>{f('error')(...a);oe(...a)};console.warn=(...a)=>{f('warn')(...a);ow(...a)};
        addEventListener('error',e=>f('onerror')(e.message,e.filename+':'+e.lineno));addEventListener('unhandledrejection',e=>f('rejection')(e.reason))})()
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        cfg.userContentController = uc
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        web = WKWebView(frame: view.bounds, configuration: cfg)
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        web.scrollView.bounces = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsLinkPreview = false
        #if DEBUG || SDTEST
        if #available(iOS 16.4, *) { web.isInspectable = true } // (Safari's Web Inspector – never in a store build)
        #endif
        web.navigationDelegate = self
        adoptContent()
        web.load(URLRequest(url: URL(string: "souldew://app/index.html")!))
        NotificationCenter.default.addObserver(self, selector: #selector(background), name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(foreground), name: UIApplication.willEnterForegroundNotification, object: nil)
        TestHooks.importRoms()
        Account.shared.emit = { [weak self] e in self?.emit("account", e) }
        PlusStore.shared.emit = { [weak self] e in self?.emit("store", e) }
        PlusStore.shared.start()
        if TestHooks.enabled && UserDefaults.standard.bool(forKey: "sdProbe") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 6) {
                self.web.evaluateJavaScript("document.readyState+' '+location.href+' '+document.getElementById('app').innerHTML.length+' '+typeof window.sdNative") { r, e in TestHooks.log("probe: \(String(describing: r)) \(String(describing: e))") }
            }
        }
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        pushInsets()
    }

    /** The page's process ended (memory pressure): save the game, then load the page again – never a dead screen. */
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        TestHooks.log("web content process ended – reloading")
        game.stop()
        AudioOut.shared.stop()
        Emulator.shared.queue.async {
            Emulator.shared.stop()
            DispatchQueue.main.async {
                self.lastInsets = ""
                webView.reload()
            }
        }
    }

    func emit(_ name: String, _ data: Any = [String: Any]()) {
        guard let d = try? JSONSerialization.data(withJSONObject: ["n": name, "d": data]), let s = String(data: d, encoding: .utf8) else { return }
        web.evaluateJavaScript("(()=>{const m=\(s);window.sdNative&&window.sdNative.emit(m.n,m.d)})()")
    }

    @objc private func background() {
        emit("lifecycle", ["state": "background"])
        // friends see this player go offline right away (the page may be suspended before its own call goes out)
        if Account.shared.publicState()["signedIn"] as? Bool == true {
            let task = UIApplication.shared.beginBackgroundTask()
            Account.shared.request("DELETE", "/v1/presence", body: nil) { _, _ in UIApplication.shared.endBackgroundTask(task) }
        }
        if Emulator.shared.running {
            // the page may be suspended right after: the battery save goes to disk from here as well
            let task = UIApplication.shared.beginBackgroundTask()
            Emulator.shared.queue.async {
                sd_speed(0)
                sd_sram_flush()
                DispatchQueue.main.async { UIApplication.shared.endBackgroundTask(task) }
            }
        }
    }
    @objc private func foreground() { emit("lifecycle", ["state": "foreground"]) }

    // ---- input: no answer, as fast as possible ----
    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "sdLog" {
            let line = "\(message.body)"
            NSLog("souldew page: %@", line)
            TestHooks.log("page: \(line)")
            return
        }
        guard message.name == "sdInput", let a = message.body as? [NSNumber], a.count >= 4 else { return }
        sd_input(a[0].uint32Value, a[1].int16Value, a[2].int16Value, a[3].int32Value)
        lastButtons = a[0].uint32Value
        lastTouch = [a[1].intValue, a[2].intValue, a[3].intValue]
    }

    // ---- calls with an answer ----
    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return replyHandler(nil, "bad call") }
        let args = body["args"] as? [String: Any] ?? [:]
        let reply: (Any?) -> Void = { v in DispatchQueue.main.async { replyHandler(v ?? NSNull(), nil) } }
        let fail: (String) -> Void = { e in DispatchQueue.main.async { replyHandler(["__error": e], nil) } }
        let emu = Emulator.shared
        switch cmd {
        case "info":
            reply(["platform": "ios", "version": Bundle.main.infoDictionary?["CFBundleShortVersionString"] ?? "", "cores": emu.coreVersions(), "mute": AudioOut.shared.muted, "rando": true])
        case "app.ready":
            lastInsets = ""
            pushInsets()
            TestHooks.runScript(in: web)
            reply(true)
        case "app.exit":
            reply(true)
        case "chrome.set":
            if let l = args["lang"] as? String, l != chromeLang { chromeLangPending = l }
            applyChrome(ChromeSpec(args))
            reply(true)
        case "app.orientation":
            let land = (args["mode"] as? String) == "landscape"
            ShellViewController.orientations = land ? .landscape : .portrait
            if #available(iOS 16.0, *) {
                setNeedsUpdateOfSupportedInterfaceOrientations()
                view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: land ? .landscapeRight : .portrait)) { _ in }
            } else {
                UIDevice.current.setValue((land ? UIInterfaceOrientation.landscapeRight : .portrait).rawValue, forKey: "orientation")
                UIViewController.attemptRotationToDeviceOrientation()
            }
            reply(true)
        case "haptic":
            switch args["kind"] as? String {
            case "success": notify.notificationOccurred(.success)
            case "error": notify.notificationOccurred(.error)
            default: haptics.impactOccurred(intensity: 0.6)
            }
            reply(true)
        case "clipboard.set":
            // ("Copy for damage calc": the Showdown set onto the system clipboard)
            UIPasteboard.general.string = String((args["text"] as? String ?? "").prefix(20_000))
            reply(true)
        case "link.open":
            // Mehr › About and the souldew+ screen: privacy policy, support, source code, Apple's terms of use
            // (Links.swift – those pages only, in Safari)
            reply(Links.open(args["url"] as? String ?? ""))
        case "store.get":
            reply(Store.get(args["key"] as? String ?? ""))
        case "store.set":
            Store.set(args["key"] as? String ?? "", args["value"] as? String ?? "")
            reply(true)
        case "store.del":
            Store.del(args["key"] as? String ?? "")
            reply(true)
        case "store.list":
            reply(Store.list(args["prefix"] as? String ?? ""))
        case "rom.pending":
            // ROMs put into the app's Documents folder (Files app › souldew) and the test import
            DispatchQueue.global(qos: .userInitiated).async { reply(TestHooks.pending()) }
        case "rom.pick":
            pickRoms { reply($0) }
        case "patch.pick":
            pickPatch = true
            pickRoms { reply($0) }
        case "rom.writeBegin":
            let u = Paths.dir("roms").appendingPathComponent("upload.tmp")
            try? FileManager.default.removeItem(at: u)
            FileManager.default.createFile(atPath: u.path, contents: nil)
            reply(true)
        case "rom.writeChunk":
            let u = Paths.dir("roms").appendingPathComponent("upload.tmp")
            if let d = Data(base64Encoded: args["data"] as? String ?? ""), let h = try? FileHandle(forWritingTo: u) {
                h.seekToEndOfFile(); h.write(d); h.closeFile(); reply(true)
            } else { fail("write failed") }
        case "rom.writeEnd":
            let u = Paths.dir("roms").appendingPathComponent("upload.tmp")
            let name = (args["name"] as? String ?? "patched.gba").replacingOccurrences(of: "/", with: "_")
            let named = Paths.dir("roms").appendingPathComponent("upload-\(name)")
            try? FileManager.default.removeItem(at: named)
            try? FileManager.default.moveItem(at: u, to: named)
            DispatchQueue.global(qos: .userInitiated).async {
                let r = RomImport.importFile(named)
                try? FileManager.default.removeItem(at: named)
                reply(r)
            }
        case "rando.begin":
            // the randomizer's new ROM (Randomizer.swift): created empty at its final size, filled by rando.write
            RandoWriter.current?.abort()
            do {
                RandoWriter.current = try RandoWriter(baseId: args["base"] as? String ?? "", outId: args["out"] as? String ?? "", ext: args["ext"] as? String ?? "", size: (args["size"] as? NSNumber)?.uint64Value ?? 0)
                reply(true)
            } catch { fail(error.localizedDescription) }
        case "rando.write":
            guard let w = RandoWriter.current else { return fail("no randomizer output open") }
            let ops = args["ops"] as? [[String: Any]] ?? []
            DispatchQueue.global(qos: .userInitiated).async {
                do { try w.write(ops); reply(true) } catch { fail(error.localizedDescription) }
            }
        case "rando.end":
            guard let w = RandoWriter.current else { return fail("no randomizer output open") }
            RandoWriter.current = nil
            DispatchQueue.global(qos: .userInitiated).async {
                do { reply(try w.finish()) } catch { w.abort(); fail(error.localizedDescription) }
            }
        case "rando.abort":
            RandoWriter.current?.abort()
            RandoWriter.current = nil
            reply(true)
        case "rom.delete":
            let id = args["id"] as? String ?? ""
            if let u = Paths.romURL(id) { try? FileManager.default.removeItem(at: u) }
            try? FileManager.default.removeItem(at: Paths.dir("romcache").appendingPathComponent("\(id).slim.nds"))
            reply(true)
        case "run.delete":
            let k = (args["key"] as? String ?? "").replacingOccurrences(of: "/", with: "")
            guard !k.isEmpty else { return reply(false) }
            try? FileManager.default.removeItem(at: Paths.dir("saves").appendingPathComponent("\(k).sav"))
            try? FileManager.default.removeItem(at: Paths.dir("states").appendingPathComponent(k))
            try? FileManager.default.removeItem(at: Paths.dir("coredata").appendingPathComponent(k))
            reply(true)
        case "emu.start":
            emu.queue.async {
                do {
                    let info = try emu.start(romId: args["romId"] as? String ?? "", system: args["system"] as? String ?? "", key: args["key"] as? String ?? "", paused: args["paused"] as? Bool ?? false, gbLook: args["gbLook"] as? String ?? "dmg")
                    DispatchQueue.main.async {
                        self.game.start()
                        AudioOut.shared.start()
                        if AudioOut.shared.muted { sd_audio_enable(0) }
                        reply(info)
                    }
                } catch { fail(error.localizedDescription) }
            }
        case "emu.stop":
            game.stop()
            AudioOut.shared.stop()
            emu.queue.async { emu.stop(); reply(true) }
        case "emu.speed":
            let v = Float(args["value"] as? Double ?? 1)
            sd_speed(v)
            game.setActive(v > 0 || sdl_active() != 0) // (a link session's pictures keep coming while the game under it stands)
            reply(true)
        case "emu.reset":
            sd_reset()
            reply(true)
        case "emu.step":
            let n = UInt32(max(1, min(100_000, args["n"] as? Int ?? 1)))
            emu.queue.async { reply(["frame": sd_step(n)]) }
        case "emu.stats":
            var fps = 0.0, spd = 0.0
            sd_stats(&fps, &spd)
            var res: [String: Any] = ["fps": fps, "speed": spd, "frame": sd_frame_no(), "sramSeq": sd_sram_seq(), "buttons": lastButtons, "touch": lastTouch, "presented": game.presented, "notified": game.notified, "skipped": game.skipped]
            if args["audio"] as? Bool == true {
                var looping: Int32 = 0
                res["audioLevel"] = sd_audio_level(&looping)
                res["turboMusic"] = looping != 0
            }
            reply(res)
        case "emu.write":
            if let addr = args["addr"] as? Int, let b = Data(base64Encoded: args["data"] as? String ?? ""), !b.isEmpty {
                let ok = b.withUnsafeBytes { sd_ram_write(UInt32(truncatingIfNeeded: addr), $0.baseAddress!.assumingMemoryBound(to: UInt8.self), UInt32(b.count)) }
                reply(ok == 1)
            } else { reply(false) }
        case "emu.stateSave":
            emu.queue.async { reply(emu.saveState(key: args["key"] as? String ?? emu.key, slot: Self.slot(args))) }
        case "emu.stateLoad":
            emu.queue.async { reply(emu.loadState(key: args["key"] as? String ?? emu.key, slot: Self.slot(args))) }
        case "emu.stateList":
            reply(emu.listStates(key: args["key"] as? String ?? emu.key))
        case "emu.flush":
            emu.queue.async { sd_sram_flush(); reply(true) }
        case "emu.layout":
            game.setScreens(args["screens"] as? [[String: Any]] ?? [], anim: args["anim"] as? Double ?? 0)
            reply(true)
        case "emu.screenshot":
            emu.queue.async { reply(["png": emu.png()?.base64EncodedString() ?? ""]) }
        case "emu.audio":
            AudioOut.shared.volume = Float(args["volume"] as? Double ?? Double(AudioOut.shared.volume))
            if (args["on"] as? Bool) == false || AudioOut.shared.muted { AudioOut.shared.stop() } else if emu.running { AudioOut.shared.start() }
            reply(true)
        case "emu.turboAudio":
            sd_turbo_audio(["original": 1, "mute": 2][args["mode"] as? String ?? ""] ?? 0)
            reply(true)
        case "emu.volume":
            AudioOut.shared.volume = Float(args["value"] as? Double ?? 0.8)
            reply(true)
        // the souldew account (Account.swift): the page never sees a token – it asks the shell for everything
        case "chrome.skin":
            applySkin(args)
            reply(true)
        case "account.state":
            reply(Account.shared.publicState())
        case "account.signIn":
            Account.shared.anchor = view.window
            let d = UserDefaults.standard
            Account.shared.signIn(noBrowser: TestHooks.enabled && d.bool(forKey: "sdAccountsNoBrowser"), ephemeral: TestHooks.enabled && d.bool(forKey: "sdAccountsEphemeral"), link: args["link"] as? String) { reply($0) }
        case "account.cancel":
            Account.shared.cancelSignIn(silent: false)
            reply(true)
        case "account.request":
            Account.shared.request(args["method"] as? String ?? "GET", args["path"] as? String ?? "", body: args["body"]) { status, body in reply(["status": status, "body": body]) }
        case "account.signOut":
            Account.shared.signOut { reply($0) }
        case "account.delete":
            Account.shared.deleteAccount(handle: args["handle"] as? String ?? "") { status, body in reply(["status": status, "body": body]) }
        // souldew+ (Plus.swift): the verified entitlement and the encrypted pack cache – the page decrypts and checks
        case "plus.entitlements":
            Plus.shared.entitlements { reply($0) }
        case "plus.meta":
            reply(Plus.shared.meta())
        case "plus.fetch":
            Plus.shared.fetch(args) { meta, err in if let m = meta { reply(m) } else { fail(err ?? "plusDownload") } }
        case "plus.touch":
            reply(Plus.shared.touch(args))
        case "plus.wipe":
            reply(Plus.shared.wipe())
        case "plus.fetchOne":
            Plus.shared.fetchOne(args["url"] as? String ?? "") { d, err in if let d = d { reply(["b64": d.base64EncodedString()]) } else { fail(err ?? "plusDownload") } }
        case "plus.devKey":
            if let k = Plus.shared.packDevKey { reply(["publicKey": k]) } else { fail("plusNoDev") }
        case "account.signInApple":
            Account.shared.anchor = view.window
            Account.shared.signInWithApple(link: args["link"] as? Bool ?? false) { reply($0) }
        // souldew+ as an in-app purchase (Store.swift)
        case "store.products":
            Task { reply(await PlusStore.shared.products()) }
        case "store.purchase":
            let scene = view.window?.windowScene
            Task { reply(await PlusStore.shared.purchase(args["id"] as? String ?? "", scene: scene)) }
        case "store.restore":
            Task { reply(await PlusStore.shared.restore()) }
        case "store.manage":
            let scene = view.window?.windowScene
            Task { reply(await PlusStore.shared.manage(scene: scene)) }
        // ---- link sessions (LinkShell.swift, core/sdlink.c): trades and battles with the run's partners ----
        case "emu.stateData":
            // the running game's save state as bytes – a link session starts from it (the game stands paused then)
            emu.queue.async { reply(emu.stateData()?.base64EncodedString()) }
        case "emu.stateLoadData":
            let d = Data(base64Encoded: args["data"] as? String ?? "") ?? Data()
            emu.queue.async { reply(emu.loadStateData(d)) }
        case "emu.info":
            reply(["running": emu.running, "system": emu.system, "key": emu.key, "model": emu.model as Any, "core": emu.running ? emu.coreId : NSNull(), "linked": sdl_active() != 0])
        case "emu.watch":
            // Shared World: [[addr, len]…] – their bytes with every frame (sd_watch); [] = off
            let r = (args["ranges"] as? [[NSNumber]] ?? []).prefix(16).flatMap { $0.count == 2 ? [$0[0].uint32Value, $0[1].uint32Value] : [] }
            r.withUnsafeBufferPointer { sd_watch($0.baseAddress, Int32(r.count / 2)) }
            reply(true)
        case "rom.sha1":
            let id = args["id"] as? String ?? ""
            DispatchQueue.global(qos: .userInitiated).async { reply(LinkShell.sha1(romId: id)) }
        case "link.start":
            LinkShell.shared.shell = self
            LinkShell.shared.start(args, reply: reply, fail: fail)
        case "link.caps":
            reply(LinkShell.caps())
        case "link.cmd":
            reply(LinkShell.shared.cmd(args["data"] as? String ?? ""))
        case "link.stop":
            LinkShell.shared.stop { reply(true) }
        case "link.restore":
            reply(LinkShell.shared.restore(key: args["key"] as? String ?? ""))
        case "test.log":
            TestHooks.log(args["line"] as? String ?? "")
            reply(true)
        case "test.shot":
            // a screenshot of the whole app window into the test folder (the page, the game view and the bars)
            TestHooks.shot(view, name: args["name"] as? String ?? "shot")
            reply(true)
        default:
            fail("unknown call \(cmd)")
        }
    }
    private static func slot(_ a: [String: Any]) -> String {
        let s = (a["slot"] as? String) ?? "\(a["slot"] ?? "1")"
        return s.filter { $0.isLetter || $0.isNumber }
    }

    // ---- ROM import (the system's file picker; copies, never moves) ----
    private var pickPatch = false
    private func pickRoms(_ done: @escaping ([Any]) -> Void) {
        let types = ["gb", "gbc", "gba", "nds", "ips", "ups", "bps", "xdelta"].compactMap { UTType(filenameExtension: $0) } + [.data]
        let p = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
        p.allowsMultipleSelection = true
        p.delegate = self
        pickReply = done
        present(p, animated: true)
    }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        let done = pickReply
        pickReply = nil
        let patch = pickPatch
        pickPatch = false
        DispatchQueue.global(qos: .userInitiated).async {
            let out = urls.map { patch ? RomImport.importPatch($0) : RomImport.importFile($0) }
            DispatchQueue.main.async { done?(out) }
        }
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        pickPatch = false
        pickReply?([])
        pickReply = nil
    }
}

enum RomImport {
    /** A patch file into patches/ → its path for the page (which applies it with shared/patchers.mjs). */
    static func importPatch(_ src: URL) -> [String: Any] {
        let name = src.lastPathComponent.replacingOccurrences(of: "/", with: "_")
        let access = src.startAccessingSecurityScopedResource()
        defer { if access { src.stopAccessingSecurityScopedResource() } }
        let d = Paths.dir("patches")
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        let dst = d.appendingPathComponent(name)
        try? FileManager.default.removeItem(at: dst)
        do { try FileManager.default.copyItem(at: src, to: dst) } catch { return ["error": error.localizedDescription, "name": name] }
        return ["name": name, "path": "patches/\(name)"]
    }
    /** Copies a ROM into the library folder (named by its CRC32) → what the page needs to identify it. */
    static func importFile(_ src: URL) -> [String: Any] {
        let ext = src.pathExtension.lowercased()
        let name = src.lastPathComponent
        guard ["gb", "gbc", "gba", "nds"].contains(ext) else { return ["error": "\(name): only .gb, .gbc, .gba and .nds files", "name": name] }
        let access = src.startAccessingSecurityScopedResource()
        defer { if access { src.stopAccessingSecurityScopedResource() } }
        var crc: UInt32 = 0
        var size: UInt64 = 0
        guard sd_file_crc32(src.path, &crc, &size) == 0, size > 0x200 else { return ["error": "\(name): not readable", "name": name] }
        let id = String(format: "%08x", crc)
        let dst = Paths.dir("roms").appendingPathComponent("\(id).\(ext)")
        if !FileManager.default.fileExists(atPath: dst.path) {
            do { try FileManager.default.copyItem(at: src, to: dst) } catch { return ["error": "\(name): \(error.localizedDescription)", "name": name] }
        }
        var head = Data()
        if let h = FileHandle(forReadingAtPath: dst.path) {
            head = h.readData(ofLength: 0x200)
            h.closeFile()
        }
        return ["id": id, "name": name, "ext": ext, "size": size, "crc": String(format: "%08X", crc), "head": head.base64EncodedString()]
    }
}

enum Store {
    private static func url(_ key: String) -> URL? {
        guard let u = Paths.safe("store/\(key)") else { return nil }
        try? FileManager.default.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true)
        return u
    }
    static func get(_ key: String) -> String? { url(key).flatMap { try? String(contentsOf: $0, encoding: .utf8) } }
    static func set(_ key: String, _ value: String) { if let u = url(key) { try? value.write(to: u, atomically: true, encoding: .utf8) } }
    static func del(_ key: String) { if let u = url(key) { try? FileManager.default.removeItem(at: u) } }
    static func list(_ prefix: String) -> [String] {
        let base = Paths.dir("store")
        guard let e = FileManager.default.enumerator(at: base, includingPropertiesForKeys: nil) else { return [] }
        return e.compactMap { ($0 as? URL)?.path.replacingOccurrences(of: base.path + "/", with: "") }.filter { $0.hasPrefix(prefix) }
    }
}

/**
 * Test hooks (launch arguments; the app ignores them otherwise): -sdImport <folder>, -sdTest <script.js>, -sdMute YES,
 * -sdProbe YES, -sdAccountsBase <url>, -sdAccountsNoBrowser/-sdAccountsEphemeral, and the Simulator stand-ins
 * -sdAppleStub, -sdStoreStub and the souldew+ dev keys (those are compiled out of a store build altogether). Only in Debug builds and in test builds of Release (xcodebuild …
 * SWIFT_ACTIVE_COMPILATION_CONDITIONS=SDTEST, see tests/run-ios.sh): a store build has no script runner, no test log,
 * no Web Inspector, and ignores every launch argument. ROMs dropped into Documents (Files › souldew) are imported in
 * every build – that is a feature, not a hook.
 */
enum TestHooks {
    #if DEBUG || SDTEST
    static let enabled = true
    #else
    static let enabled = false
    #endif
    static let dir: URL = {
        let d = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("test", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()
    /** A store build: the launch arguments (-sdTest, -sdAccountsBase, …) are dropped before anything reads them. */
    static func ignoreLaunchArgumentsInRelease() {
        // (removeVolatileDomain doesn't drop the argument domain; replacing it with an empty one does)
        if !enabled { UserDefaults.standard.setVolatileDomain([:], forName: UserDefaults.argumentDomain) }
    }
    private static var imported: [[String: Any]] = []
    static func importRoms() {
        #if DEBUG || SDTEST
        guard let folder = UserDefaults.standard.string(forKey: "sdImport") else { return }
        let files = (try? FileManager.default.contentsOfDirectory(at: URL(fileURLWithPath: folder), includingPropertiesForKeys: nil)) ?? []
        imported = files.filter { ["gb", "gbc", "gba", "nds"].contains($0.pathExtension.lowercased()) }.map { RomImport.importFile($0) }
        #endif
    }
    /** The test import plus ROM files dropped into Documents (moved into the library). */
    static func pending() -> [[String: Any]] {
        var out = imported
        imported = []
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let files = (try? FileManager.default.contentsOfDirectory(at: docs, includingPropertiesForKeys: nil)) ?? []
        for f in files where ["gb", "gbc", "gba", "nds"].contains(f.pathExtension.lowercased()) {
            let r = RomImport.importFile(f)
            if r["error"] == nil { try? FileManager.default.removeItem(at: f) }
            out.append(r)
        }
        return out
    }
    static func runScript(in web: WKWebView) {
        #if DEBUG || SDTEST
        // an absolute path (Simulator) or one relative to the app's Documents folder (a real device, where the test
        // runner copies the script into the app's container and doesn't know its absolute path)
        guard var path = UserDefaults.standard.string(forKey: "sdTest") else { return }
        if !path.hasPrefix("/") { path = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent(path).path }
        guard let js = try? String(contentsOfFile: path, encoding: .utf8) else { log("test script not found: \(path)"); return }
        log("test script \(path)")
        web.evaluateJavaScript(js) { _, e in if let e = e { log("script error: \(e)") } }
        #endif
    }
    /** A screenshot of the whole app window into the test folder (the page, the game view and the bars). */
    static func shot(_ view: UIView, name: String) {
        #if DEBUG || SDTEST
        let r = UIGraphicsImageRenderer(bounds: view.bounds)
        let png = r.pngData { _ in view.drawHierarchy(in: view.bounds, afterScreenUpdates: true) }
        try? png.write(to: dir.appendingPathComponent("\(name.replacingOccurrences(of: "/", with: "")).png"))
        #endif
    }
    static func log(_ line: String) {
        #if DEBUG || SDTEST
        let f = dir.appendingPathComponent("test.log")
        let s = "\(Date().timeIntervalSince1970) \(line)\n"
        if let h = try? FileHandle(forWritingTo: f) {
            h.seekToEndOfFile()
            h.write(Data(s.utf8))
            h.closeFile()
        } else { try? s.write(to: f, atomically: true, encoding: .utf8) }
        #endif
    }
}
