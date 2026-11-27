// souldew+ on the phone – the native half of what the desktop's local server does (server/lib/accounts/enttoken.mjs,
// server/lib/accounts/index.mjs entitlements, server/lib/pluspack.mjs):
//
//  · the VERIFIED entitlement: GET /v1/entitlements, and every souldew+ decision only from its signed token (EdDSA,
//    the owner's entitlement key pinned here, `iss` = the service, `sub`/`sid` = this phone's own account and session).
//    The pack key goes to the page only for a verified souldew+ tier and only the key the token names. The last good
//    answer is kept in the Keychain (this device only) so the 7-day offline grace works like on the computer.
//  · the pack cache: the service's ENCRYPTED per-file envelopes (API.md §10), downloaded from the short-lived signed URLs
//    of the service itself only, kept in Caches (never backed up) and handed to the page, which verifies the signed
//    manifest and every file and decrypts in memory (lib/cosmetics/pack – the desktop's code). This side never decrypts
//    and never runs anything from a pack; it checks the manifest's signature BEFORE it downloads or stores a byte.
//
// A development key (a pack / entitlement signed by a throwaway key of a local accounts service) is accepted only in a
// simulator build AND while the service is this computer (Account.base on 127.0.0.1) – a phone can never be talked into it.
import Foundation
import CryptoKit
import Security

final class Plus {
    static let shared = Plus()

    /** The owner's keys (raw Ed25519 public keys, base64url) – the same values as the desktop's pinned ones. */
    static let entitlementKeys = ["mP7NpP8pV7QjDJITvGFUgPNLUBjObblQQtUHWMyJjsM"]
    static let packKeys = ["khqCiwWMljuxLJpQrP2ztv86UUjao5dflqyShHyl2h8"]
    static let graceSeconds: Double = 7 * 24 * 3600
    private static let skew: Double = 300
    private static let clockSlack: Double = 300
    private static let maxFile = 8 * 1024 * 1024 + 4096
    private static let maxPack = 64 * 1024 * 1024
    private static let tiers = ["none", "supporter", "plus", "patron"]
    private static let badgesOf: [String: [String]] = ["none": [], "supporter": ["supporter"], "plus": ["plus"], "patron": ["plus", "patron"]]

    private let dir: URL = {
        let d = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("souldew-plus", isDirectory: true)
        return d
    }()
    private var metaURL: URL { dir.appendingPathComponent("pack.json") }
    private var filesDir: URL { dir.appendingPathComponent("files", isDirectory: true) }
    private let io = DispatchQueue(label: "souldew.plus")

    // MARK: keys

    /** A test key from the launch arguments – Debug/SDTEST simulator builds talking to a service on this computer only. */
    private func devKey(_ name: String) -> String? {
        #if targetEnvironment(simulator) && (DEBUG || SDTEST)
        guard Account.shared.base.hasPrefix("http://127.0.0.1:"), let k = UserDefaults.standard.string(forKey: name), k.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil else { return nil }
        return k
        #else
        return nil
        #endif
    }
    var packDevKey: String? { devKey("sdPlusDevKey") }
    private func trusted(_ list: [String], dev: String?) -> [(kid: String, key: Curve25519.Signing.PublicKey)] {
        (list + (dev.map { [$0] } ?? [])).compactMap { s in
            guard let raw = Self.unb64url(s), raw.count == 32, let k = try? Curve25519.Signing.PublicKey(rawRepresentation: raw) else { return nil }
            return (String(Self.b64url(Data(SHA256.hash(data: raw))).prefix(12)), k)
        }
    }

    // MARK: the entitlement

    private struct Kept: Codable {
        var token: String
        var packKey: String?
        var packKeyId: String?
        var graceDays: Int
        var trialUntil: Double? // a trial-only souldew+ stays a trial offline
        var seen: Double // the latest time seen (seconds) – setting the clock back can't stretch the grace
    }
    private var kept: Kept? { get { KeychainItem.read("entitlement").flatMap { try? JSONDecoder().decode(Kept.self, from: $0) } } set { if let v = newValue, let d = try? JSONEncoder().encode(v) { KeychainItem.write("entitlement", d) } else { KeychainItem.clear("entitlement") } } }

    /** Verifies an entitlement token → its normalised claims, or the reason it isn't accepted. */
    private func verify(_ token: String, sub: String, sid: String, now: Double, offline: Bool) -> (claims: [String: Any]?, reason: String?) {
        let parts = token.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        guard token.count < 4096, parts.count == 3, let hd = Self.unb64url(parts[0]), let pd = Self.unb64url(parts[1]), let sig = Self.unb64url(parts[2]),
              let h = (try? JSONSerialization.jsonObject(with: hd)) as? [String: Any], let c = (try? JSONSerialization.jsonObject(with: pd)) as? [String: Any] else { return (nil, "format") }
        guard h["alg"] as? String == "EdDSA", h["typ"] as? String == "souldew-ent+jwt", let kid = h["kid"] as? String else { return (nil, "header") }
        guard let key = trusted(Self.entitlementKeys, dev: devKey("sdEntDevKey")).first(where: { $0.kid == kid })?.key else { return (nil, "key") }
        guard key.isValidSignature(sig, for: Data("\(parts[0]).\(parts[1])".utf8)) else { return (nil, "signature") }
        guard c["aud"] as? String == "souldew-entitlement" else { return (nil, "aud") }
        guard c["iss"] as? String == Account.shared.base else { return (nil, "iss") }
        guard c["sub"] as? String == sub else { return (nil, "sub") }
        guard c["sid"] as? String == sid else { return (nil, "sid") }
        guard let tier = c["tier"] as? String, Self.tiers.contains(tier) else { return (nil, "tier") }
        let num = { (k: String) -> Double? in (c[k] as? NSNumber).map { $0.doubleValue } }
        guard let iat = num("iat"), let exp = num("exp"), let grace = num("grace_until"), exp >= iat else { return (nil, "claims") }
        let untilNull = c["until"] is NSNull || c["until"] == nil
        let until = num("until")
        if !untilNull && until == nil { return (nil, "claims") }
        if iat > now + Self.skew { return (nil, "future") }
        if offline { if now > grace + Self.skew { return (nil, "grace") } } else if now > exp + Self.skew { return (nil, "expired") }
        let given = c["badges"] as? [String]
        let badges = (Self.badgesOf[tier] ?? []).filter { given == nil || given!.contains($0) }
        var out: [String: Any] = ["tier": tier, "badges": badges, "graceUntil": grace * 1000, "until": until.map { $0 * 1000 as Any } ?? NSNull()]
        if let p = c["pack_key_id"] as? String, p.range(of: "^[A-Za-z0-9_-]{1,32}$", options: .regularExpression) != nil { out["packKeyId"] = p }
        return (out, nil)
    }

    /**
     * The page's entitlement (the desktop's /api/account/entitlements): from the verified token only. Wipes the pack cache
     * when the key went away or changed. → [verified, tier, badges, until, graceUntil, packKey?, packKeyId?, sources,
     * trial, preview, offline]
     */
    func entitlements(done: @escaping ([String: Any]) -> Void) {
        guard let ids = Account.shared.ids() else { forget(); return done(Self.none(offline: false)) }
        Account.shared.request("GET", "/v1/entitlements", body: nil) { status, j in
            let now = Date().timeIntervalSince1970
            if status == 200, let token = j["token"] as? String {
                let v = self.verify(token, sub: ids.sub, sid: ids.sid, now: now, offline: false)
                guard var c = v.claims else {
                    TestHooks.log("PLUS entitlement token not accepted – \(v.reason ?? "?")")
                    self.dropKey()
                    self.kept = nil
                    return done(Self.none(offline: false).merging(["verified": false, "reason": v.reason ?? "?"]) { $1 })
                }
                let tier = c["tier"] as? String ?? "none"
                let plus = tier == "plus" || tier == "patron"
                let pk = j["pack_key"] as? String
                let pkid = j["pack_key_id"] as? String
                let packKey = plus && pk?.count == 43 && pkid != nil && pkid == c["packKeyId"] as? String ? pk : nil
                let trial = j["trial"] as? [String: Any]
                let sources = (j["sources"] as? [[String: Any]]) ?? []
                let paid = sources.contains { ($0["kind"] as? String) != "trial" && ["plus", "patron"].contains($0["tier"] as? String ?? "") }
                let trialOnly = plus && (trial?["state"] as? String) == "running" && !paid
                var trialOut: [String: Any]? = trial
                trialOut?["only"] = trialOnly
                let old = self.kept
                if let o = old, o.packKey != nil, packKey == nil || o.packKeyId != pkid { self.wipe() }
                let grace = (j["offline_grace_days"] as? NSNumber)?.intValue ?? 7
                let trialUntil = trialOnly ? (trial?["until"] as? String).flatMap(Self.iso) : nil
                self.kept = Kept(token: token, packKey: packKey, packKeyId: pkid, graceDays: grace, trialUntil: trialUntil, seen: max(now, old?.seen ?? 0))
                c["verified"] = true
                c["packKey"] = packKey ?? NSNull()
                if let pkid = pkid { c["packKeyId"] = pkid }
                c["sources"] = sources
                c["trial"] = trialOut ?? NSNull()
                c["preview"] = j["preview"] ?? NSNull()
                c["offline"] = false
                return done(c)
            }
            if status == 0, let k = self.kept {
                // offline: the kept token, checked again without the service – its 1-hour `exp` doesn't count, `grace_until` does
                let seen = max(now, k.seen)
                if now + Self.clockSlack < k.seen { self.forget(); return done(Self.none(offline: true)) } // the clock went back
                let v = self.verify(k.token, sub: ids.sub, sid: ids.sid, now: seen, offline: true)
                if var c = v.claims {
                    var kk = k
                    kk.seen = seen
                    self.kept = kk
                    c["verified"] = true
                    c["packKey"] = k.packKey ?? NSNull()
                    if let p = k.packKeyId { c["packKeyId"] = p }
                    c["sources"] = []
                    if let tu = k.trialUntil, tu > now {
                        c["trial"] = ["state": "running", "until": ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: tu)), "only": true] as [String: Any]
                    } else { c["trial"] = NSNull() }
                    c["preview"] = NSNull()
                    c["offline"] = true
                    return done(c)
                }
                self.forget()
                return done(Self.none(offline: true))
            }
            if status == 401 { self.forget() }
            done(Self.none(offline: status == 0).merging(["error": status], uniquingKeysWith: { $1 }))
        }
    }

    private static func none(offline: Bool) -> [String: Any] {
        ["verified": false, "tier": "none", "badges": [], "until": NSNull(), "graceUntil": NSNull(), "packKey": NSNull(), "sources": [], "trial": NSNull(), "preview": NSNull(), "offline": offline]
    }
    private func dropKey() {
        if kept?.packKey != nil { wipe() }
    }
    /** Signed out (or the session ended): the kept entitlement and the encrypted cache go. */
    func forget() {
        kept = nil
        wipe()
    }

    // MARK: the pack cache (server/lib/pluspack.mjs)

    private func readMeta() -> [String: Any]? {
        guard let d = try? Data(contentsOf: metaURL) else { return nil }
        return (try? JSONSerialization.jsonObject(with: d)) as? [String: Any]
    }
    private func writeMeta(_ m: [String: Any]) {
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        if let d = try? JSONSerialization.data(withJSONObject: m) { try? d.write(to: metaURL, options: .atomic) }
    }
    @discardableResult func wipe() -> [String: Any] {
        io.sync {
            try? FileManager.default.removeItem(at: metaURL)
            try? FileManager.default.removeItem(at: filesDir)
        }
        return ["wiped": true]
    }
    private func fileName(_ path: String, _ sha: String, _ kid: String) -> String { Self.hex(Data(SHA256.hash(data: Data("\(path)\n\(sha)\n\(kid)".utf8)))) + ".sdp" }

    /** The meta of a usable cache, or nil (and the cache is gone): offline too long, a clock set back, past the end. */
    private func current() -> [String: Any]? {
        guard var m = readMeta(), let files = m["files"] as? [String: [String: String]],
              files.values.allSatisfy({ FileManager.default.fileExists(atPath: filesDir.appendingPathComponent($0["file"] ?? "-").path) }) else {
            if FileManager.default.fileExists(atPath: dir.path) { wipe() }
            return nil
        }
        let now = Date().timeIntervalSince1970
        let last = Self.iso(m["lastOnline"] as? String ?? m["fetchedAt"] as? String ?? "") ?? -1
        let seen = Self.iso(m["seen"] as? String ?? "") ?? 0
        let until = Self.iso(m["until"] as? String ?? "")
        if last < 0 || now - last > Self.graceSeconds || last - now > Self.clockSlack || now < seen - Self.clockSlack || (until != nil && now > until! + Self.clockSlack) {
            wipe()
            return nil
        }
        if now > seen + 60 {
            m["seen"] = ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: now))
            writeMeta(m)
        }
        return m
    }

    func meta() -> [String: Any] {
        guard var m = current() else { return ["none": true] }
        let paths = Array((m["files"] as? [String: Any] ?? [:]).keys)
        m.removeValue(forKey: "files")
        m["paths"] = paths
        return m
    }

    /** One cached envelope (the scheme handler's /_n/plus/file?path=). */
    func file(_ path: String) -> Data? {
        guard Self.validPath(path), let m = current(), let f = (m["files"] as? [String: [String: String]])?[path]?["file"] else { return nil }
        return try? Data(contentsOf: filesDir.appendingPathComponent(f))
    }

    /** May a pack file come from here? Only the accounts service itself (same origin), no credentials. */
    private func allowed(_ raw: String) -> Bool {
        guard let u = URLComponents(string: raw), u.user == nil, u.password == nil, let b = URLComponents(string: Account.shared.base) else { return false }
        return u.scheme == b.scheme && u.host == b.host && (u.port ?? (u.scheme == "https" ? 443 : 80)) == (b.port ?? (b.scheme == "https" ? 443 : 80))
    }

    /** The manifest's Ed25519 signature against the pinned pack keys – checked before a single file is downloaded. */
    func manifestSigned(_ manifest: String, _ signature: String) -> Bool {
        guard let bytes = Self.unb64url(manifest), let sig = Self.unb64url(signature), sig.count == 64 else { return false }
        return trusted(Self.packKeys, dev: packDevKey).contains { $0.key.isValidSignature(sig, for: bytes) }
    }

    private func download(_ url: String, _ done: @escaping (Data?, String?) -> Void) {
        guard allowed(url), let u = URL(string: url) else { return done(nil, "plusUrl") }
        var r = URLRequest(url: u, timeoutInterval: 30)
        r.setValue("application/octet-stream", forHTTPHeaderField: "Accept")
        let task = Self.session.dataTask(with: r) { data, resp, _ in
            let st = (resp as? HTTPURLResponse)?.statusCode ?? 0
            guard st == 200, let d = data else { return done(nil, "plusDownload") }
            guard d.count <= Self.maxFile else { return done(nil, "plusTooLarge") }
            guard d.count >= 22, d.prefix(4) == Data("SDP1".utf8) else { return done(nil, "plusFormat") }
            done(d, nil)
        }
        task.resume()
    }
    /** No redirects: a signed URL must answer itself. */
    private static let session: URLSession = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    }

    /** The service's download answer (the page's shape) → the files not cached yet are downloaded; → meta(). */
    func fetch(_ b: [String: Any], done: @escaping ([String: Any]?, String?) -> Void) {
        guard let packId = b["packId"] as? String, packId.range(of: "^[a-z0-9][a-z0-9-]{1,47}$", options: .regularExpression) != nil,
              let version = b["version"] as? String, version.range(of: "^\\d{1,4}\\.\\d{1,4}\\.\\d{1,4}$", options: .regularExpression) != nil,
              let keyId = b["keyId"] as? String, keyId.range(of: "^\\d{1,9}(_[A-Za-z0-9_-]{16})?$", options: .regularExpression) != nil,
              let manifest = b["manifest"] as? String, manifest.count <= 2 * 1024 * 1024, let signature = b["signature"] as? String, signature.count <= 200 else { return done(nil, "plusAnswer") }
        guard manifestSigned(manifest, signature) else { return done(nil, "plusSignature") }
        guard let md = Self.unb64url(manifest), let mj = (try? JSONSerialization.jsonObject(with: md)) as? [String: Any], mj["id"] as? String == packId, mj["version"] as? String == version else { return done(nil, "plusAnswer") }
        var hashes: [String: String] = [:]
        for f in (mj["files"] as? [[String: Any]] ?? []).prefix(2000) {
            if let p = f["path"] as? String, Self.validPath(p), let s = f["sha256"] as? String, s.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil { hashes[p] = s }
        }
        let files = (b["files"] as? [[String: Any]] ?? []).prefix(2000).compactMap { f -> (String, String)? in
            guard let p = f["path"] as? String, hashes[p] != nil, let u = f["url"] as? String else { return nil }
            return (p, u)
        }
        guard !hashes.isEmpty, files.count == hashes.count else { return done(nil, "plusAnswer") }
        guard files.allSatisfy({ allowed($0.1) }) else { return done(nil, "plusUrl") }
        let watermark = b["watermark"] as? String
        let until = (b["until"] as? String).flatMap { Self.iso($0) != nil ? $0 : nil }
        try? FileManager.default.createDirectory(at: filesDir, withIntermediateDirectories: true)
        var out: [String: [String: String]] = [:]
        var total = 0
        var downloaded = 0
        var queue = files
        func next() {
            guard !queue.isEmpty else { return finish() }
            let (path, url) = queue.removeFirst()
            let name = fileName(path, hashes[path]!, keyId)
            let target = filesDir.appendingPathComponent(name)
            out[path] = ["file": name]
            if FileManager.default.fileExists(atPath: target.path) { return next() } // unchanged file, same key: kept
            download(url) { data, err in
                guard let d = data else { return DispatchQueue.main.async { done(nil, err) } }
                total += d.count
                downloaded += 1
                if total > Self.maxPack { return DispatchQueue.main.async { done(nil, "plusTooLarge") } }
                try? d.write(to: target, options: .atomic)
                next()
            }
        }
        func finish() {
            let at = ISO8601DateFormatter().string(from: Date())
            var m: [String: Any] = ["packId": packId, "version": version, "keyId": keyId, "manifest": manifest, "signature": signature, "files": out, "fetchedAt": at, "lastOnline": at, "downloaded": downloaded]
            if let w = watermark { m["watermark"] = w }
            if let u = until { m["until"] = u }
            writeMeta(m)
            // envelopes of an older version or another key: gone
            let keep = Set(out.values.compactMap { $0["file"] })
            for n in (try? FileManager.default.contentsOfDirectory(atPath: filesDir.path)) ?? [] where !keep.contains(n) && n.hasSuffix(".sdp") {
                try? FileManager.default.removeItem(at: filesDir.appendingPathComponent(n))
            }
            TestHooks.log("PLUS pack \(packId) \(version): \(out.count) files, \(downloaded) downloaded")
            DispatchQueue.main.async { done(self.meta(), nil) }
        }
        io.async { next() }
    }

    /** The page confirmed the membership online: lastOnline only forward and never past this phone's clock. */
    func touch(_ b: [String: Any]) -> [String: Any] {
        guard var m = current() else { return ["none": true] }
        let now = Date().timeIntervalSince1970
        if let lo = b["lastOnline"] as? String, let t = Self.iso(lo), t > (Self.iso(m["lastOnline"] as? String ?? "") ?? 0), t <= now + 60 { m["lastOnline"] = lo }
        if b.keys.contains("until") { m["until"] = (b["until"] as? String).flatMap { Self.iso($0) != nil ? $0 : nil } ?? NSNull() }
        writeMeta(m)
        return meta()
    }

    /** One envelope for the live theme preview: downloaded, handed over, never written. */
    func fetchOne(_ url: String, done: @escaping (Data?, String?) -> Void) {
        download(url) { d, e in DispatchQueue.main.async { done(d, e) } }
    }

    // MARK: helpers

    static func validPath(_ p: String) -> Bool {
        p.count <= 200 && p.range(of: "^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)*$", options: .regularExpression) != nil && !p.split(separator: "/").contains { $0 == "." || $0 == ".." }
    }
    static func iso(_ s: String) -> Double? {
        let f = ISO8601DateFormatter()
        if let d = f.date(from: s) { return d.timeIntervalSince1970 }
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s)?.timeIntervalSince1970
    }
    static func b64url(_ d: Data) -> String { d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "") }
    static func unb64url(_ s: String) -> Data? {
        guard s.range(of: "^[A-Za-z0-9_-]*$", options: .regularExpression) != nil else { return nil }
        return unb64any(s)
    }
    static func unb64any(_ s: String) -> Data? {
        var t = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/").replacingOccurrences(of: "=", with: "")
        while t.count % 4 != 0 { t += "=" }
        return Data(base64Encoded: t)
    }
    static func hex(_ d: Data) -> String { d.map { String(format: "%02x", $0) }.joined() }
}

/** Small items of this app in the Keychain (this device only, readable after the first unlock). */
enum KeychainItem {
    private static func base(_ name: String) -> [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "app.souldew.mobile.account", kSecAttrAccount as String: name] }
    static func read(_ name: String) -> Data? {
        var q = base(name)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }
    static func write(_ name: String, _ d: Data) {
        let st = SecItemUpdate(base(name) as CFDictionary, [kSecValueData as String: d] as CFDictionary)
        if st == errSecItemNotFound {
            var q = base(name)
            q[kSecValueData as String] = d
            q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(q as CFDictionary, nil)
        }
    }
    static func clear(_ name: String) { SecItemDelete(base(name) as CFDictionary) }
}
