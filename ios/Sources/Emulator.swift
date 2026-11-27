// The emulator for the page: the C host (core/sdhost.c) with the core of each system, its options and RAM regions –
// the desktop's server/lib/native.mjs NATIVE_CORES – plus save states (files with a thumbnail) and screenshots.
import Foundation
import UIKit

enum Paths {
    static let root: URL = {
        let u = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("souldew", isDirectory: true)
        for d in ["store", "roms", "saves", "states", "romcache", "system", "coredata"] {
            try? FileManager.default.createDirectory(at: u.appendingPathComponent(d), withIntermediateDirectories: true)
        }
        // (builds before 1.0 kept downloaded PokeAPI sprites here – the pictures now come from the player's ROMs)
        try? FileManager.default.removeItem(at: u.appendingPathComponent("sprites", isDirectory: true))
        var v = u
        var rv = URLResourceValues()
        rv.isExcludedFromBackup = false
        try? v.setResourceValues(rv)
        return u
    }()
    static func dir(_ name: String) -> URL { root.appendingPathComponent(name, isDirectory: true) }
    /** A path below the data folder from the page – no way out of it. */
    static func safe(_ rel: String) -> URL? {
        let parts = rel.split(separator: "/").map(String.init)
        guard !parts.isEmpty, !parts.contains(where: { $0 == ".." || $0 == "." || $0.isEmpty }) else { return nil }
        return parts.reduce(root) { $0.appendingPathComponent($1) }
    }
    static func romURL(_ id: String) -> URL? {
        let files = (try? FileManager.default.contentsOfDirectory(at: dir("roms"), includingPropertiesForKeys: nil)) ?? []
        return files.first { $0.deletingPathExtension().lastPathComponent == id }
    }
}

struct CoreDef {
    let lib: String
    let ram: [(UInt32, UInt32)]
    let options: [String]
}

final class Emulator {
    static let shared = Emulator()
    private(set) var running = false
    private(set) var system = ""
    private(set) var key = ""
    private(set) var info: [String: Any] = [:]
    let queue = DispatchQueue(label: "souldew.emu", qos: .userInitiated)

    // melonDS's 3D renderer on its own thread only while fast-forwarding ("turbo", core/sdhost.c): at 1× the second
    // thread cost more than it saved (measured on Platinum: the app 41.5 % CPU threaded, 36–37 % without, 60 fps
    // either way – the emulation thread waited on the renderer instead of doing less); fast-forward needs the throughput
    static let cores: [String: CoreDef] = [
        "nds": CoreDef(lib: "melondsds", ram: [(0x0200_0000, 0x40_0000)], options: [
            "melonds_console_mode=ds", "melonds_sysfile_mode=builtin", "melonds_boot_mode=direct", "melonds_jit_enable=disabled",
            "melonds_render_mode=software", "melonds_threaded_renderer=turbo", "melonds_touch_mode=touch", "melonds_show_cursor=disabled",
            "melonds_number_of_screen_layouts=1", "melonds_screen_layout1=top-bottom", "melonds_screen_gap=0", "melonds_show_current_layout=disabled",
            "melonds_show_bios_warnings=disabled", "melonds_network_mode=disabled", "melonds_mic_input=silence",
        ]),
        "gba": CoreDef(lib: "mgba", ram: [(0x0200_0000, 0x4_0000), (0x0300_0000, 0x8000)], options: [
            "mgba_skip_bios=ON", "mgba_use_bios=OFF", "mgba_idle_optimization=Remove Known",
        ]),
        // Game Boy / Game Boy Color: SameBoy, the desktop 3.0's fast player and link host emulator (same version) – a link
        // session starts from the running game's save state and hands the console back the same way (desktop
        // docs/MULTIPLAYER.md › "Seamless"); the options are the desktop's (server/lib/native.mjs NATIVE_CORES)
        "gb": CoreDef(lib: "sameboy", ram: [(0xC000, 0x2000)], options: [
            "sameboy_rtc=sync to system clock", "sameboy_border=never", "sameboy_color_correction_mode=emulate hardware", "sameboy_mono_palette=lime",
        ]),
    ]

    func corePath(_ lib: String) -> String? {
        guard let fw = Bundle.main.privateFrameworksPath else { return nil }
        let p = "\(fw)/\(lib).framework/\(lib)"
        return FileManager.default.fileExists(atPath: p) ? p : nil
    }

    func coreVersions() -> String {
        ["melondsds": "melonDS DS 1.4.0", "mgba": "mGBA d58ea8a", "sameboy": "SameBoy 1.0.5"].map { $0.value }.sorted().joined(separator: " · ")
    }

    /// Desktop 3.0's "Game Boy look" (server/lib/native.mjs gbModel): Red, Blue, Yellow run on the original Game Boy
    /// ("dmg", the default – SameBoy's DMG-B with the lime palette) or on a Game Boy Color ("gbc"); Game Boy Color games
    /// always on a Game Boy Color. A save state only loads into the model that made it (the desktop's core ids
    /// sameboy-dmg-native / sameboy-native), and a link session runs every seat on its own player's model.
    static func gbModel(system: String, look: String) -> String { system == "gbc" ? "cgb" : (look == "gbc" ? "cgb" : "dmg") }
    static func gbLookOptions(system: String, look: String) -> [String] {
        ["sameboy_model=\(gbModel(system: system, look: look) == "dmg" ? "Game Boy" : "Game Boy Color")"]
    }
    private(set) var model: String? = nil

    func start(romId: String, system sys: String, key k: String, paused: Bool, gbLook: String = "dmg") throws -> [String: Any] {
        stop()
        let core = Emulator.cores[sys == "gbc" ? "gb" : sys]
        guard let def = core else { throw err("No core for \(sys)") }
        guard let lib = corePath(def.lib) else { throw err("Core \(def.lib) missing in the app") }
        guard let rom = Paths.romURL(romId) else { throw err("ROM missing") }
        let saveDir = Paths.dir("coredata").appendingPathComponent(k)
        try? FileManager.default.createDirectory(at: saveDir, withIntermediateDirectories: true)
        let sram = Paths.dir("saves").appendingPathComponent("\(k).sav")
        var ram: [UInt32] = []
        for r in def.ram { ram += [r.0, r.1] }
        let options = def.lib == "sameboy" ? def.options + Emulator.gbLookOptions(system: sys, look: gbLook) : def.options
        var cstrs = options.map { strdup($0) }
        cstrs.append(nil)
        defer { cstrs.forEach { free($0) } }
        var errbuf = [CChar](repeating: 0, count: 512)
        let rc: Int32 = lib.withCString { cp in rom.path.withCString { rp in Paths.dir("system").path.withCString { sp in saveDir.path.withCString { dp in sram.path.withCString { srp in
            cstrs.withUnsafeBufferPointer { optp -> Int32 in
                ram.withUnsafeBufferPointer { ramp -> Int32 in
                    let opts = UnsafeRawPointer(optp.baseAddress!).assumingMemoryBound(to: UnsafePointer<CChar>?.self)
                    var cfg = sd_config(core_path: cp, rom_path: rp, system_dir: sp, save_dir: dp, sram_path: srp, options: opts, ram: ramp.baseAddress, ram_n: Int32(def.ram.count), rgba: 0)
                    return sd_start(&cfg, paused ? 1 : 0, &errbuf, errbuf.count)
                }
            }
        } } } } }
        if rc != 0 { throw err(String(cString: errbuf)) }
        running = true
        system = sys
        key = k
        model = def.lib == "sameboy" ? Emulator.gbModel(system: sys, look: gbLook) : nil
        let js = String(cString: sd_info_json())
        info = (try? JSONSerialization.jsonObject(with: Data(js.utf8))) as? [String: Any] ?? [:]
        return info
    }

    func stop() {
        guard running else { return }
        running = false
        sd_stop()
    }

    func ramDelta(full: Bool) -> Data {
        guard running else { return Data([0, 0, 0, 0]) }
        let cap = sd_ram_delta_cap()
        var d = Data(count: cap)
        let n = d.withUnsafeMutableBytes { sd_ram_delta($0.baseAddress!.assumingMemoryBound(to: UInt8.self), cap, full ? 1 : 0) }
        d.count = max(4, n)
        if n == 0 { d = Data([0, 0, 0, 0]) }
        return d
    }

    /** Shared World: u64 seq, u64 wseq, then sd_frame_pull's bytes (watched bytes of each frame, the newest picture). */
    func framePull(seq: UInt64, wseq: UInt64, rows: Int) -> Data {
        var s = seq, w = wseq
        let cap = 16 + 4 + 16 * 520 + 8 + 256 * 384 * 4
        var d = Data(count: cap)
        let n = d.withUnsafeMutableBytes { p -> Int in
            let b = p.baseAddress!.assumingMemoryBound(to: UInt8.self)
            guard running else { return 0 }
            return sd_frame_pull(b + 16, cap - 16, &s, &w, Int32(rows))
        }
        withUnsafeBytes(of: s.littleEndian) { d.replaceSubrange(0..<8, with: $0) }
        withUnsafeBytes(of: w.littleEndian) { d.replaceSubrange(8..<16, with: $0) }
        d.count = 16 + n
        return d
    }

    // ---- pictures ----
    private static let picCap = 256 * 384 * 4 // the biggest picture (a DS, both screens)
    /** The current picture as a CGImage (nil before the first one, or with `onlyNew` when there's nothing new). */
    func image(onlyNew: Bool, lastSeq: inout UInt64) -> CGImage? {
        // nothing new: no allocation, no copy (the display link asks 60× a second)
        if onlyNew && sd_video_seq() == lastSeq { return nil }
        // copied once, straight into a pooled buffer the CGImage keeps (back to the pool when Core Animation lets go of
        // it) – no second copy into a Data, no 400 KB allocation per frame
        let mem = Emulator.takeBuffer()
        var w: Int32 = 0, h: Int32 = 0
        var s = onlyNew ? lastSeq : UInt64.max
        guard sd_video_copy(mem, Emulator.picCap, &w, &h, &s) == 1, w > 0, h > 0 else {
            Emulator.giveBack(mem)
            return nil
        }
        guard let provider = CGDataProvider(dataInfo: nil, data: mem, size: Int(w) * Int(h) * 4, releaseData: { _, data, _ in
            Emulator.giveBack(UnsafeMutableRawPointer(mutating: data))
        }) else {
            Emulator.giveBack(mem)
            return nil
        }
        lastSeq = s
        return CGImage(width: Int(w), height: Int(h), bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: Int(w) * 4, space: Emulator.rgb,
                       bitmapInfo: CGBitmapInfo(rawValue: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }
    private static let rgb = CGColorSpaceCreateDeviceRGB()
    private static var pool: [UnsafeMutableRawPointer] = []
    private static let poolLock = NSLock()
    private static func takeBuffer() -> UnsafeMutableRawPointer {
        poolLock.lock()
        defer { poolLock.unlock() }
        return pool.popLast() ?? UnsafeMutableRawPointer.allocate(byteCount: picCap, alignment: 16)
    }
    static func giveBack(_ p: UnsafeMutableRawPointer) {
        poolLock.lock()
        defer { poolLock.unlock() }
        if pool.count < 6 { pool.append(p) } else { p.deallocate() }
    }
    func png(maxWidth: Int = 4096) -> Data? {
        var s: UInt64 = 0
        guard let img = image(onlyNew: false, lastSeq: &s) else { return nil }
        let scale = min(1, CGFloat(maxWidth) / CGFloat(img.width))
        if scale >= 1 { return UIImage(cgImage: img).pngData() }
        let size = CGSize(width: CGFloat(img.width) * scale, height: CGFloat(img.height) * scale)
        let r = UIGraphicsImageRenderer(size: size, format: { let f = UIGraphicsImageRendererFormat(); f.scale = 1; return f }())
        return r.pngData { ctx in
            ctx.cgContext.interpolationQuality = .none
            UIImage(cgImage: img).draw(in: CGRect(origin: .zero, size: size))
        }
    }

    // ---- save states ----
    /// The emulator a state belongs to (the desktop's core ids): a state only loads into the core – and Game Boy model –
    /// that made it. States without the tag were made before it: a Game Boy one by the Gambatte player the app had
    /// before SameBoy (can't load), a GBA one by mGBA 0.10.5 (loads in the newer mGBA), a DS one by melonDS DS.
    var coreId: String {
        switch system {
        case "gb", "gbc": return model == "dmg" ? "sameboy-dmg-native" : "sameboy-native"
        case "gba": return "mgba-native"
        default: return "melonds-native"
        }
    }
    private func stateCore(_ k: String, _ slot: String) -> String {
        if let s = try? String(contentsOf: stateDir(k).appendingPathComponent("\(slot).core"), encoding: .utf8) { return s.trimmingCharacters(in: .whitespacesAndNewlines) }
        return system == "gb" || system == "gbc" ? "gambatte-native" : coreId
    }
    func stateDir(_ k: String) -> URL {
        let d = Paths.dir("states").appendingPathComponent(k)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }
    func saveState(key k: String, slot: String) -> [String: Any] {
        guard running else { return ["ok": false, "error": "not running"] }
        var p: UnsafeMutablePointer<UInt8>?
        var n: Int = 0
        guard sd_state_save(&p, &n) == 0, let ptr = p, n > 0 else { return ["ok": false, "error": "the core couldn't save"] }
        let data = Data(bytes: ptr, count: n)
        sd_free(ptr)
        let d = stateDir(k)
        do {
            try data.write(to: d.appendingPathComponent("\(slot).state"), options: .atomic)
            try? coreId.write(to: d.appendingPathComponent("\(slot).core"), atomically: true, encoding: .utf8)
            // the thumbnail: the top screen of a DS (the touch screen says little)
            if var shot = png(maxWidth: 256) {
                if system == "nds", let img = UIImage(data: shot)?.cgImage, let top = img.cropping(to: CGRect(x: 0, y: 0, width: img.width, height: img.height / 2)) {
                    shot = UIImage(cgImage: top).pngData() ?? shot
                }
                try? shot.write(to: d.appendingPathComponent("\(slot).png"), options: .atomic)
            }
        } catch { return ["ok": false, "error": error.localizedDescription] }
        return ["ok": true, "at": Int(Date().timeIntervalSince1970 * 1000), "size": n]
    }
    /** The running game's save state, as bytes (a link session starts from it – the fast player's format). */
    func stateData() -> Data? {
        guard running else { return nil }
        var p: UnsafeMutablePointer<UInt8>?
        var n: Int = 0
        guard sd_state_save(&p, &n) == 0, let ptr = p, n > 0 else { return nil }
        defer { sd_free(ptr) }
        return Data(bytes: ptr, count: n)
    }
    func loadStateData(_ data: Data) -> Bool {
        guard running, !data.isEmpty else { return false }
        return data.withUnsafeBytes { sd_state_load($0.baseAddress!.assumingMemoryBound(to: UInt8.self), data.count) } == 0
    }
    func loadState(key k: String, slot: String) -> [String: Any] {
        guard running, let data = try? Data(contentsOf: stateDir(k).appendingPathComponent("\(slot).state")) else { return ["ok": false] }
        let core = stateCore(k, slot)
        if core != coreId { return ["ok": false, "error": core == "gambatte-native" ? "stateOlderCore" : "stateOtherLook", "core": core] }
        let rc = data.withUnsafeBytes { sd_state_load($0.baseAddress!.assumingMemoryBound(to: UInt8.self), data.count) }
        return ["ok": rc == 0]
    }
    func listStates(key k: String) -> [[String: Any]] {
        let d = stateDir(k)
        let files = (try? FileManager.default.contentsOfDirectory(at: d, includingPropertiesForKeys: [.contentModificationDateKey, .fileSizeKey])) ?? []
        return files.filter { $0.pathExtension == "state" }.map { f in
            let v = try? f.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
            let slot = f.deletingPathExtension().lastPathComponent
            return ["slot": slot, "at": Int((v?.contentModificationDate ?? Date()).timeIntervalSince1970 * 1000), "size": v?.fileSize ?? 0, "core": stateCore(k, slot)]
        }
    }

    private func err(_ s: String) -> NSError { NSError(domain: "souldew", code: 1, userInfo: [NSLocalizedDescriptionKey: s]) }
}
