// Link sessions for the page (desktop docs/MULTIPLAYER.md): what the desktop's server does for its link session – the
// seats' files, the link host's arguments (server/lib/native.mjs linkArgs), its commands and messages, the run save
// before the session (a session that falls out of step goes back to it) – here for the link host in the app
// (core/sdlink.c). The page's half is the desktop's web/lib/linksession.mjs over web/lib/link.mjs.
import Foundation
import CommonCrypto

final class LinkShell {
    static let shared = LinkShell()
    weak var shell: ShellViewController?
    private let queue = DispatchQueue(label: "souldew.link", qos: .userInitiated)
    private(set) var sessionId = ""
    private var preLink: Data?
    private var preLinkKey = ""
    private var draining = false

    private var dir: URL {
        let d = Paths.dir("coredata").appendingPathComponent("link", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }
    private func clearFiles() {
        for f in (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [] { try? FileManager.default.removeItem(at: f) }
    }

    init() {
        sdl_set_notify { DispatchQueue.main.async { LinkShell.shared.drain() } }
    }

    /// The link host's messages → the page, in batches (one script call per run of the main loop).
    func drain() {
        guard !draining else { return }
        draining = true
        defer { draining = false }
        var out: [[String: Any]] = []
        var size = 0
        while true {
            var p: UnsafeMutablePointer<UInt8>?
            var n = 0
            let type = sdl_poll(&p, &n)
            if type == 0 { break }
            let data = p.map { Data(bytes: $0, count: n) } ?? Data()
            sdl_free(p)
            if type == 7, let s = String(data: data, encoding: .utf8) { out.append(["t": 7, "j": s]) } // EVENT: JSON as is
            else if type == 6, let s = String(data: data, encoding: .utf8) { out.append(["t": 6, "j": s]) } // LOG
            else { out.append(["t": Int(type), "b": data.base64EncodedString()]) }
            size += n
            if out.count >= 256 || size > 4 << 20 { shell?.emit("link", ["id": sessionId, "m": out]); out = []; size = 0 }
        }
        if !out.isEmpty { shell?.emit("link", ["id": sessionId, "m": out]) }
    }

    /// A ROM's SHA-1 (how the players name every seat's game; cached next to it – ROMs never change in place).
    static func sha1(romId: String) -> String? {
        guard let url = Paths.romURL(romId) else { return nil }
        let cache = Paths.dir("romcache").appendingPathComponent("\(romId).sha1")
        if let s = try? String(contentsOf: cache, encoding: .utf8), s.count == 40 { return s }
        guard let h = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? h.close() }
        var ctx = CC_SHA1_CTX()
        CC_SHA1_Init(&ctx)
        while let chunk = try? h.read(upToCount: 4 << 20), !chunk.isEmpty {
            chunk.withUnsafeBytes { _ = CC_SHA1_Update(&ctx, $0.baseAddress, CC_LONG(chunk.count)) }
        }
        var d = [UInt8](repeating: 0, count: Int(CC_SHA1_DIGEST_LENGTH))
        CC_SHA1_Final(&d, &ctx)
        let s = d.map { String(format: "%02x", $0) }.joined()
        try? s.write(to: cache, atomically: true, encoding: .utf8)
        return s
    }

    /**
     * link.start: { system, key (this player's run save), local, delay, rtc, seats: [{ romId, save (b64 | null – the
     * partners'), state (b64 | null – a running game's state, inflated), model }], session (b64 | null – a rejoin's
     * whole-session state, inflated) } → { id, local, seats }.
     */
    func start(_ a: [String: Any], reply: @escaping (Any?) -> Void, fail: @escaping (String) -> Void) {
        let system = a["system"] as? String ?? ""
        guard let def = Emulator.cores[system == "gbc" ? "gb" : system] else { return fail("linkSystem") }
        guard let seats = a["seats"] as? [[String: Any]], seats.count >= 2, seats.count <= 4 else { return fail("linkSeats") }
        let local = a["local"] as? Int ?? -1
        guard local >= 0, local < seats.count else { return fail("linkSeats") }
        let key = (a["key"] as? String ?? "").filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
        guard !key.isEmpty else { return fail("linkSeats") }
        let delay = max(1, min(60, a["delay"] as? Int ?? 4))
        let rtc = (a["rtc"] as? NSNumber)?.int64Value ?? Int64(Date().timeIntervalSince1970 * 1000)
        queue.async {
            sdl_stop()
            self.clearFiles()
            let savePath = Paths.dir("saves").appendingPathComponent("\(key).sav")
            var args: [String] = []
            for (i, s) in seats.enumerated() {
                guard let rom = Paths.romURL(s["romId"] as? String ?? "") else { return fail("linkRomMissing") }
                var save = "-", state = "-"
                if i == local {
                    // our own save: from disk, never from the page (the desktop's server does the same)
                    if FileManager.default.fileExists(atPath: savePath.path) { save = savePath.path }
                } else if let b = s["save"] as? String, let d = Data(base64Encoded: b), !d.isEmpty {
                    let f = self.dir.appendingPathComponent("seat\(i).sav")
                    try? d.write(to: f)
                    save = f.path
                }
                if let b = s["state"] as? String, let d = Data(base64Encoded: b), !d.isEmpty {
                    let f = self.dir.appendingPathComponent("seat\(i).state")
                    try? d.write(to: f)
                    state = f.path
                }
                args += ["--rom", rom.path, "--sram", save, "--state", state]
                if system == "gb" || system == "gbc" { args += ["--model", (s["model"] as? String) == "dmg" ? "dmg" : "cgb"] }
            }
            args += ["--local", "\(local)", "--net", "--delay", "\(delay)", "--rtc", "\(rtc)"]
            for r in def.ram { args += ["--ram", String(format: "0x%x:0x%x", r.0, r.1)] }
            let rejoin = (a["session"] as? String).flatMap { Data(base64Encoded: $0) }
            if let d = rejoin, !d.isEmpty {
                let f = self.dir.appendingPathComponent("session.state")
                try? d.write(to: f)
                args += ["--load", f.path]
            }
            // the save before the session (a session that falls out of step puts it back) – a rejoin keeps the first one's
            if rejoin == nil || self.preLinkKey != key {
                self.preLink = try? Data(contentsOf: savePath)
                self.preLinkKey = key
            }
            var err = [CChar](repeating: 0, count: 512)
            let cargs = args.map { strdup($0) }
            defer { cargs.forEach { free($0) } }
            let rc: Int32 = cargs.withUnsafeBufferPointer { bp in
                let pp = UnsafeRawPointer(bp.baseAddress!).assumingMemoryBound(to: UnsafePointer<CChar>?.self)
                return savePath.path.withCString { sdl_start(Int32(cargs.count), pp, $0, &err, err.count) }
            }
            if rc != 0 { return fail(String(cString: err).isEmpty ? "linkStart" : String(cString: err)) }
            self.sessionId = "link-\(UInt64(Date().timeIntervalSince1970 * 1000))"
            DispatchQueue.main.async {
                self.shell?.game.setActive(true) // (the core under it stands paused; the link host's pictures come)
                reply(["id": self.sessionId, "local": local, "seats": seats.count, "system": system])
            }
        }
    }

    /// What this phone can link (the page asks once). DS link sessions run every console on melonDS's interpreter (iOS
    /// allows no JIT, and every peer must compute the same): two DS consoles at once need a phone whose single core is
    /// at least an A15's (measured during development). Game Boy and GBA links run everywhere.
    static func caps() -> [String: Any] {
        var sys = utsname()
        uname(&sys)
        let model = withUnsafeBytes(of: &sys.machine) { String(decoding: $0.prefix(while: { $0 != 0 }), as: UTF8.self) }
        let sim = model.hasPrefix("arm64") || model.hasPrefix("x86") || ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] != nil
        // "iPhone14,2" = iPhone 13 Pro (A15) … the major number goes up with each chip generation
        let major = Int(model.replacingOccurrences(of: "iPhone", with: "").split(separator: ",").first ?? "") ?? 0
        let ds = sim || (model.hasPrefix("iPhone") && major >= 14)
        return ["ds": ds, "model": model, "cores": ProcessInfo.processInfo.activeProcessorCount, "memGB": Int(ProcessInfo.processInfo.physicalMemory >> 30)]
    }

    func cmd(_ b64: String) -> Bool {
        guard let d = Data(base64Encoded: b64), !d.isEmpty else { return false }
        return d.withUnsafeBytes { sdl_cmd($0.baseAddress!.assumingMemoryBound(to: UInt8.self), d.count) } > 0
    }

    func stop(_ done: @escaping () -> Void) {
        queue.async {
            sdl_stop()
            DispatchQueue.main.async { self.drain(); done() }
        }
    }

    /// Out of step: the run's save goes back to the one from before the session; the session's last one is kept beside it.
    func restore(key: String) -> [String: Any] {
        let k = key.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
        guard k == preLinkKey else { return ["ok": false] }
        let p = Paths.dir("saves").appendingPathComponent("\(k).sav")
        var backup: String? = nil
        if let cur = try? Data(contentsOf: p) {
            let stamp = ISO8601DateFormatter().string(from: Date()).replacingOccurrences(of: ":", with: "-")
            let b = Paths.dir("saves").appendingPathComponent("\(k).link-\(stamp).sav")
            try? cur.write(to: b, options: .atomic)
            backup = b.lastPathComponent
        }
        let restored = preLink != nil
        if let pre = preLink { try? pre.write(to: p, options: .atomic) }
        preLink = nil
        return ["ok": true, "restored": restored, "backup": backup as Any]
    }
}
