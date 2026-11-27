// The souldew account on the phone (desktop 3.0's server/lib/accounts, the native half): signing in with Discord
// through the accounts service (its docs/API.md §1), the session's tokens in the iOS Keychain, and every
// request to the service with the bearer added here – the page never holds a token (lib/account.mjs asks through
// `account.request`).
//
// Sign-in: the service only hands a sign-in back to a loopback address (API.md §1.2: exactly
// http://127.0.0.1:<port>/auth/done). So the app listens on 127.0.0.1 itself (NWListener, a random port, only
// GET /auth/done, for 10 minutes), opens the start page in an ASWebAuthenticationSession (Safari's sheet inside the app:
// Discord → the service's "Sign in to souldew as …?" → the loopback), and once the loopback got the code with our state
// it closes the sheet itself (the sheet's own callback never fires for an http address) and trades the one-time code
// plus the PKCE verifier for the session (POST /auth/token).
import UIKit
import Network
import CryptoKit
import Security
import AuthenticationServices

final class Account: NSObject, ASWebAuthenticationPresentationContextProviding, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    static let shared = Account()

    /** The service. Tests may point it at a local `wrangler dev` (launch argument -sdAccountsBase http://127.0.0.1:8788) –
     *  only in Debug and SDTEST builds; a store build always talks to accounts.souldew.app. */
    let base: String = {
        #if DEBUG || SDTEST
        if let b = UserDefaults.standard.string(forKey: "sdAccountsBase"), b.hasPrefix("http://127.0.0.1:") || b.hasPrefix("http://localhost:") || b.hasPrefix("https://") {
            return b.hasSuffix("/") ? String(b.dropLast()) : b
        }
        #endif
        return "https://accounts.souldew.app"
    }()
    /** Shown in the account's device list: the kind of device, never its own name (often the owner's name). */
    private let deviceName = UIDevice.current.userInterfaceIdiom == .pad ? "souldew on iPad" : "souldew on iPhone"
    private static let loginTTL: TimeInterval = 10 * 60

    /** Events to the page: ["kind": "signed-in" | "signed-out" | "sign-in-failed" | "sign-in-cancelled" | "pending", …]. */
    var emit: (([String: Any]) -> Void)?
    weak var anchor: UIWindow?

    // ---- the session (in memory once read; the Keychain behind it) ----
    private struct Saved: Codable {
        var access: String
        var accessExp: Double // seconds since 1970
        var refresh: String
        var sid: String
    }
    private var saved: Saved?
    private var loaded = false
    private var condition: String? // 'expired' (the session ended elsewhere) – said once on the account screen

    // ---- a sign-in in progress ----
    private struct Pending {
        let state: String
        let verifier: String
        let port: UInt16
        let at: Date
        var bad = 0
        var linking = false // Discord is being linked to the signed-in account: the new session replaces this one
    }
    private var pending: Pending?
    private var listener: NWListener?
    private var session: ASWebAuthenticationSession?
    private let q = DispatchQueue(label: "souldew.account")

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { anchor ?? ASPresentationAnchor() }

    // MARK: state

    /** What the page may know: signed in or not, a sign-in waiting, why the last session ended – never a token. */
    func publicState() -> [String: Any] {
        load()
        var s: [String: Any] = ["signedIn": saved != nil, "pending": pending.map { Date().timeIntervalSince($0.at) < Self.loginTTL } ?? false, "service": base]
        if let c = condition { s["condition"] = c }
        // (tests: is anything left in the Keychain after signing out?)
        if TestHooks.enabled && UserDefaults.standard.string(forKey: "sdTest") != nil { s["stored"] = Keychain.read() != nil || KeychainItem.read("entitlement") != nil }
        return s
    }

    private func load() {
        if loaded { return }
        loaded = true
        if let d = Keychain.read(), let s = try? JSONDecoder().decode(Saved.self, from: d) { saved = s }
    }

    /** This session's account and session id (the access token's `sub`, the session id) – what an entitlement token must name. */
    func ids() -> (sub: String, sid: String)? {
        load()
        guard let s = saved else { return nil }
        let parts = s.access.split(separator: ".")
        guard parts.count == 3, let d = Plus.unb64url(String(parts[1])), let c = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any], let sub = c["sub"] as? String else { return nil }
        return (sub, (c["sid"] as? String) ?? s.sid)
    }

    private func keep(_ s: Saved?) {
        if s == nil { Plus.shared.forget() } // signed out: no souldew+ key, no pack cache left behind
        saved = s
        if let s = s, let d = try? JSONEncoder().encode(s) { Keychain.write(d) } else { Keychain.clear() }
    }

    // MARK: sign-in

    /**
     * Starts a sign-in: the loopback listener, then the start page in the in-app browser sheet. `noBrowser` (tests):
     * only the listener – the start URL goes back to the caller, which plays the browser's part itself.
     * → ["url": start URL] or ["error": code]
     */
    func signIn(noBrowser: Bool, ephemeral: Bool, link: String? = nil, done: @escaping ([String: Any]) -> Void) {
        load()
        // (linking Discord to the signed-in Apple account runs the same flow with the service's link token – API.md §15.3)
        if saved != nil && link == nil { return done(["error": "signedIn"]) }
        cancelSignIn(silent: true)
        let verifier = Self.random(48)
        let state = Self.random(24)
        startListener { [weak self] port in
            guard let self = self else { return }
            guard let port = port else { return done(["error": "browser"]) }
            self.pending = Pending(state: state, verifier: verifier, port: port, at: Date(), linking: link != nil)
            let challenge = Self.b64url(Data(SHA256.hash(data: Data(verifier.utf8))))
            var c = URLComponents(string: "\(self.base)/auth/discord/start")!
            c.queryItems = [
                URLQueryItem(name: "code_challenge", value: challenge),
                URLQueryItem(name: "code_challenge_method", value: "S256"),
                URLQueryItem(name: "state", value: state),
                URLQueryItem(name: "redirect_uri", value: self.redirectUri(port)),
            ] + (link.map { [URLQueryItem(name: "link", value: $0)] } ?? [])
            let url = c.url!
            // a sign-in nobody finished: the listener goes after 10 minutes
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.loginTTL) { [weak self] in
                if self?.pending?.state == state { self?.cancelSignIn(silent: false) }
            }
            if TestHooks.enabled && (noBrowser || UserDefaults.standard.string(forKey: "sdTest") != nil) { TestHooks.log("ACCOUNT START \(url.absoluteString)") }
            if noBrowser { return done(["url": url.absoluteString]) }
            let s = ASWebAuthenticationSession(url: url, callbackURLScheme: "souldew-signin") { [weak self] _, err in
                // the sheet closed: by us once the loopback had the code (nothing to do), or by the player
                guard let self = self, self.pending?.state == state else { return }
                if let e = err as? ASWebAuthenticationSessionError, e.code == .canceledLogin {
                    self.cancelSignIn(silent: true)
                    self.emit?(["kind": "sign-in-cancelled"])
                }
            }
            s.presentationContextProvider = self
            // tests: no "souldew wants to sign in with …" question first (and no shared Safari cookies)
            s.prefersEphemeralWebBrowserSession = ephemeral
            self.session = s
            if !s.start() {
                self.cancelSignIn(silent: true)
                return done(["error": "browser"])
            }
            done(["url": url.absoluteString])
        }
    }

    func cancelSignIn(silent: Bool) {
        let was = pending != nil
        pending = nil
        listener?.cancel()
        listener = nil
        session?.cancel()
        session = nil
        if was && !silent { emit?(["kind": "sign-in-cancelled"]) }
    }

    private func redirectUri(_ port: UInt16) -> String { "http://127.0.0.1:\(port)/auth/done" }

    /** A listener on 127.0.0.1 at a random free port (1024–65535) → its port, or nil. */
    private func startListener(_ ready: @escaping (UInt16?) -> Void, tries: Int = 0) {
        guard tries < 12 else { return ready(nil) }
        let port = UInt16.random(in: 20000...60999)
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!)
        params.allowLocalEndpointReuse = false
        guard let l = try? NWListener(using: params) else { return startListener(ready, tries: tries + 1) }
        var answered = false
        l.stateUpdateHandler = { [weak self] st in
            switch st {
            case .ready:
                if !answered { answered = true; DispatchQueue.main.async { ready(port) } }
            case .failed:
                l.cancel()
                if !answered { answered = true; DispatchQueue.main.async { self?.startListener(ready, tries: tries + 1) } }
            default: break
            }
        }
        l.newConnectionHandler = { [weak self] conn in self?.serve(conn) }
        listener = l
        l.start(queue: q)
    }

    /** One request to the loopback: only GET /auth/done?code|error&state – anything else is a plain 404. */
    private func serve(_ conn: NWConnection) {
        conn.start(queue: q)
        conn.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, _, _ in
            guard let self = self else { return conn.cancel() }
            let head = data.flatMap { String(data: $0, encoding: .utf8) }?.components(separatedBy: "\r\n").first ?? ""
            let parts = head.split(separator: " ")
            guard parts.count >= 2, parts[0] == "GET", let comps = URLComponents(string: String(parts[1])), comps.path == "/auth/done" else {
                return self.respond(conn, status: "404 Not Found", body: Self.page(title: "souldew", text: "Nothing here."))
            }
            let items = Dictionary((comps.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
            DispatchQueue.main.async {
                let outcome = self.handOff(state: items["state"] ?? "", code: items["code"], error: items["error"])
                let lang = Locale.preferredLanguages.first?.prefix(2) ?? "en"
                let (title, text) = Self.doneText(outcome, lang: String(lang))
                self.q.async { self.respond(conn, status: outcome == "mismatch" ? "400 Bad Request" : "200 OK", body: Self.page(title: title, text: text)) }
            }
        }
    }

    /**
     * The browser came back to the loopback. → 'ok', 'cancelled', 'error', 'mismatch' (not our state – ignored, the
     * sign-in keeps waiting), 'none' (no sign-in waiting / expired).
     */
    private func handOff(state: String, code: String?, error: String?) -> String {
        guard var p = pending, Date().timeIntervalSince(p.at) < Self.loginTTL else { return "none" }
        // constant time: a web page navigating here with a guessed state must learn nothing
        guard Self.same(state, p.state) else {
            p.bad += 1
            pending = p
            return "mismatch"
        }
        pending = nil // single use
        session?.cancel()
        session = nil
        let l = listener
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { l?.cancel() } // (after the page above went out)
        listener = nil
        if let error = error {
            let known = ["discord_in_use", "discord_already_linked"].contains(error) ? error : "other"
            emit?(["kind": error == "access_denied" ? "sign-in-cancelled" : "sign-in-failed", "error": error == "account_suspended" ? "suspended" : error == "access_denied" ? "cancelled" : known])
            return error == "access_denied" ? "cancelled" : "error"
        }
        guard let code = code, !code.isEmpty else {
            emit?(["kind": "sign-in-failed", "error": "other"])
            return "error"
        }
        emit?(["kind": "pending", "step": "token"])
        let body: [String: Any] = ["grant_type": "login_code", "code": code, "code_verifier": p.verifier, "redirect_uri": redirectUri(p.port), "device_name": deviceName]
        raw("POST", "/auth/token", body: body, bearer: nil) { [weak self] status, json in
            guard let self = self else { return }
            if status == 200, let s = Self.session(from: json) {
                self.condition = nil
                // linking ends with a new session of the same account (API.md §15.3): the old one is signed out, not left as a stray device
                let old = p.linking ? self.saved : nil
                self.keep(s)
                if let old = old, old.sid != s.sid { self.raw("POST", "/auth/logout", body: ["refresh_token": old.refresh], bearer: nil) { _, _ in } }
                TestHooks.log(p.linking ? "ACCOUNT discord linked" : "ACCOUNT signed in")
                self.emit?(["kind": p.linking ? "linked" : "signed-in", "account": json["account"] ?? NSNull()])
            } else {
                TestHooks.log("ACCOUNT token exchange failed \(status) \(Self.errCode(json) ?? "")")
                self.emit?(["kind": "sign-in-failed", "error": status == 0 ? "offline" : Self.errCode(json) ?? "other"])
            }
        }
        return "ok"
    }

    private static func session(from j: [String: Any]) -> Saved? {
        guard let a = j["access_token"] as? String, let r = j["refresh_token"] as? String, let sid = j["session_id"] as? String else { return nil }
        let exp = (j["expires_in"] as? Double) ?? Double(j["expires_in"] as? Int ?? 900)
        return Saved(access: a, accessExp: Date().timeIntervalSince1970 + exp, refresh: r, sid: sid)
    }

    // MARK: requests

    private var refreshing: [(Bool) -> Void]? // waiters while a refresh is out (refreshes are serialized, API.md §1.4)

    /** A request to the service as the signed-in player → (HTTP status – 0: no answer, JSON body). */
    func request(_ method: String, _ path: String, body: Any?, done: @escaping (Int, [String: Any]) -> Void) {
        load()
        guard path.hasPrefix("/v1/") || path == "/auth/logout-all" || path == "/iap/apple/transactions" else { return done(400, ["error": ["code": "invalid_field"]]) }
        // (catalog and avatars need no account)
        guard let s = saved else { return path == "/v1/catalog" ? raw(method, path, body: body, bearer: nil, done: done) : done(401, ["error": ["code": "signed_out"]]) }
        let go = { (retry: Bool) in
            guard let s = self.saved else { return done(401, ["error": ["code": "signed_out"]]) }
            self.raw(method, path, body: body, bearer: s.access) { status, json in
                let code = Self.errCode(json)
                if status == 401 && code == "session_revoked" { self.ended("expired"); return done(status, json) }
                if status == 401 && retry && (code == "token_expired" || code == "unauthorized") {
                    // expired (or a rotated signing key): refresh once, then try again
                    return self.refresh { ok in ok ? self.request(method, path, body: body, done: done) : done(401, ["error": ["code": "signed_out"]]) }
                }
                done(status, json)
            }
        }
        if s.accessExp - Date().timeIntervalSince1970 < 30 {
            refresh { ok in ok ? go(false) : done(401, ["error": ["code": "signed_out"]]) }
        } else { go(true) }
    }

    private func refresh(_ done: @escaping (Bool) -> Void) {
        if refreshing != nil { refreshing!.append(done); return }
        guard let s = saved else { return done(false) }
        refreshing = [done]
        raw("POST", "/auth/token", body: ["grant_type": "refresh_token", "refresh_token": s.refresh], bearer: nil) { status, json in
            var ok = false
            if status == 200, let n = Self.session(from: json) {
                self.keep(n) // stored before the new access token is used
                ok = true
            } else if status == 400 || status == 401 {
                // refresh_reused / invalid_grant: the session is gone
                self.ended("expired")
            }
            let waiters = self.refreshing ?? []
            self.refreshing = nil
            waiters.forEach { $0(ok) }
        }
    }

    private func ended(_ why: String) {
        guard saved != nil else { return }
        keep(nil)
        condition = why
        emit?(["kind": "signed-out", "why": why])
    }

    /** Sign out here: the service ends this session (also when the access token expired already), the Keychain forgets it. */
    func signOut(done: @escaping (Bool) -> Void) {
        load()
        guard let s = saved else { return done(true) }
        keep(nil)
        condition = nil
        raw("POST", "/auth/logout", body: ["refresh_token": s.refresh], bearer: nil) { status, _ in
            self.emit?(["kind": "signed-out"])
            done(status == 200)
        }
    }

    // MARK: Sign in with Apple

    private var appleNonce: String?
    private var appleDone: (([String: Any]) -> Void)?
    private var appleLink = false // true: add Apple to the signed-in account (POST /v1/me/apple), not a sign-in

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { anchor ?? ASPresentationAnchor() }

    /**
     * Sign in with Apple (App Store 4.8 – the equivalent of the Discord sign-in): Apple's own sheet, no browser. Nothing is
     * asked for (no name, no email); a fresh nonce is sent hashed to Apple and plain to the service, which checks the
     * identity token against Apple's keys (aud = this app, the nonce) and answers like POST /auth/token.
     * POST /auth/apple { identityToken, authorizationCode, nonce }. → ["ok": true] or ["error": code]; the outcome also
     * goes out as the usual events (signed-in / sign-in-failed / sign-in-cancelled).
     */
    func signInWithApple(link: Bool = false, done: @escaping ([String: Any]) -> Void) {
        load()
        if saved != nil && !link { return done(["error": "signedIn"]) }
        if saved == nil && link { return done(["error": "signed_out"]) }
        appleLink = link
        let nonce = Self.random(32)
        appleNonce = nonce
        #if targetEnvironment(simulator) && (DEBUG || SDTEST)
        if UserDefaults.standard.bool(forKey: "sdAppleStub") {
            // tests (Debug/SDTEST simulator builds only, no Apple ID in the simulator; never compiled into a store build): an unsigned stand-in token the local stub service reads
            let enc = { (o: [String: Any]) in Self.b64url(try! JSONSerialization.data(withJSONObject: o)) }
            let hashed = SHA256.hash(data: Data(nonce.utf8)).map { String(format: "%02x", $0) }.joined()
            let claims: [String: Any] = ["iss": "https://appleid.apple.com", "aud": "app.souldew.mobile", "sub": UserDefaults.standard.string(forKey: "sdAppleStubSub") ?? "000999.parity.apple", "nonce": hashed, "iat": Int(Date().timeIntervalSince1970), "exp": Int(Date().timeIntervalSince1970) + 600]
            return finishApple(token: "\(enc(["alg": "RS256", "kid": "stub"])).\(enc(claims)).c3R1Yg", code: "stand-in.authorization-code", done: done)
        }
        #endif
        let req = ASAuthorizationAppleIDProvider().createRequest()
        req.requestedScopes = []
        req.nonce = SHA256.hash(data: Data(nonce.utf8)).map { String(format: "%02x", $0) }.joined()
        let c = ASAuthorizationController(authorizationRequests: [req])
        c.delegate = self
        c.presentationContextProvider = self
        appleDone = done
        emit?(["kind": "pending", "step": "apple"])
        c.performRequests()
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        guard let cred = authorization.credential as? ASAuthorizationAppleIDCredential, let t = cred.identityToken.flatMap({ String(data: $0, encoding: .utf8) }),
              let code = cred.authorizationCode.flatMap({ String(data: $0, encoding: .utf8) }) else {
            emit?(["kind": "sign-in-failed", "error": "other"])
            appleDone?(["error": "other"])
            appleDone = nil
            return
        }
        let done = appleDone ?? { _ in }
        appleDone = nil
        finishApple(token: t, code: code, done: done)
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        let cancelled = (error as? ASAuthorizationError)?.code == .canceled
        emit?(["kind": cancelled ? "sign-in-cancelled" : "sign-in-failed", "error": cancelled ? "cancelled" : "other"])
        appleDone?(["error": cancelled ? "cancelled" : "other"])
        appleDone = nil
    }

    private func finishApple(token: String, code: String, done: @escaping ([String: Any]) -> Void) {
        guard let nonce = appleNonce else { return done(["error": "other"]) }
        appleNonce = nil
        if appleLink {
            // add Apple to this account (API.md §15.2) → Me, or apple_in_use / apple_already_linked
            appleLink = false
            return request("POST", "/v1/me/apple", body: ["identityToken": token, "authorizationCode": code, "nonce": nonce]) { status, json in
                TestHooks.log("ACCOUNT apple link \(status) \(Self.errCode(json) ?? "")")
                done(status == 200 ? ["ok": true] : ["error": status == 0 ? "offline" : Self.errCode(json) ?? "other"])
            }
        }
        emit?(["kind": "pending", "step": "token"])
        raw("POST", "/auth/apple", body: ["identityToken": token, "authorizationCode": code, "nonce": nonce, "device_name": deviceName, "platform": "ios"], bearer: nil) { [weak self] status, json in
            guard let self = self else { return }
            if status == 200, let s = Self.session(from: json) {
                self.condition = nil
                self.keep(s)
                TestHooks.log("ACCOUNT signed in with Apple")
                self.emit?(["kind": "signed-in", "account": json["account"] ?? NSNull()])
                done(["ok": true])
            } else {
                let err = status == 0 ? "offline" : Self.errCode(json) ?? "other"
                TestHooks.log("ACCOUNT apple sign-in failed \(status) \(err)")
                self.emit?(["kind": "sign-in-failed", "error": err])
                done(["error": err])
            }
        }
    }

    /**
     * Deletes the account (API.md §2.7 DELETE /v1/me, `confirm` = the current handle): the service deletes it at once;
     * this phone forgets the session, the kept entitlement and the pack cache. → (HTTP status, body)
     */
    func deleteAccount(handle: String, done: @escaping (Int, [String: Any]) -> Void) {
        request("DELETE", "/v1/me", body: ["confirm": handle]) { status, json in
            if status == 200 {
                self.keep(nil)
                self.condition = nil
                TestHooks.log("ACCOUNT deleted")
                self.emit?(["kind": "signed-out", "why": "deleted"])
            }
            done(status, json)
        }
    }

    private func raw(_ method: String, _ path: String, body: Any?, bearer: String?, done: @escaping (Int, [String: Any]) -> Void) {
        guard let url = URL(string: base + path) else { return done(400, [:]) }
        var r = URLRequest(url: url, timeoutInterval: 15)
        r.httpMethod = method
        r.setValue("application/json", forHTTPHeaderField: "Accept")
        if let b = bearer { r.setValue("Bearer \(b)", forHTTPHeaderField: "Authorization") }
        if let body = body, !(body is NSNull), method != "GET" {
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        URLSession.shared.dataTask(with: r) { data, resp, _ in
            let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
            var json: [String: Any] = [:]
            if let d = data, let o = try? JSONSerialization.jsonObject(with: d) {
                if let dict = o as? [String: Any] { json = dict } else { json = ["value": o] }
            }
            DispatchQueue.main.async { done(status, json) }
        }.resume()
    }

    private static func errCode(_ j: [String: Any]) -> String? { (j["error"] as? [String: Any])?["code"] as? String }

    // MARK: helpers

    private static func random(_ n: Int) -> String {
        var b = [UInt8](repeating: 0, count: n)
        _ = SecRandomCopyBytes(kSecRandomDefault, n, &b)
        return b64url(Data(b))
    }
    private static func b64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    private static func same(_ a: String, _ b: String) -> Bool {
        let x = Array(a.utf8), y = Array(b.utf8)
        var diff = UInt8(x.count == y.count ? 0 : 1)
        for i in 0..<max(x.count, y.count) { diff |= (i < x.count ? x[i] : 0) ^ (i < y.count ? y[i] : 0) }
        return diff == 0
    }

    private func respond(_ conn: NWConnection, status: String, body: String) {
        let b = Data(body.utf8)
        let head = "HTTP/1.1 \(status)\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(b.count)\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nConnection: close\r\n\r\n"
        conn.send(content: Data(head.utf8) + b, completion: .contentProcessed { _ in conn.cancel() })
    }

    private static func doneText(_ outcome: String, lang: String) -> (String, String) {
        let t: [String: [String: (String, String)]] = [
            "ok": ["en": ("Almost done", "Go back to souldew – it finishes signing you in. This page closes by itself."), "de": ("Fast geschafft", "Zurück zu souldew – dort wird die Anmeldung abgeschlossen. Diese Seite schließt sich von selbst."),
                   "fr": ("Presque fini", "Retourne dans souldew – la connexion s’y termine. Cette page se ferme toute seule."), "es": ("Casi listo", "Vuelve a souldew: allí se completa el inicio de sesión. Esta página se cierra sola."),
                   "it": ("Quasi fatto", "Torna a souldew – l’accesso si completa lì. Questa pagina si chiude da sola.")],
            "cancelled": ["en": ("Not signed in", "You cancelled – go back to souldew."), "de": ("Nicht angemeldet", "Abgebrochen – zurück zu souldew."),
                          "fr": ("Pas connecté", "Annulé – retourne dans souldew."), "es": ("Sin iniciar sesión", "Cancelado: vuelve a souldew."), "it": ("Accesso non effettuato", "Annullato – torna a souldew.")],
        ]
        let row = t[outcome] ?? ["en": ("souldew", "This sign-in link isn’t valid any more. Start again in souldew."), "de": ("souldew", "Dieser Anmelde-Link gilt nicht mehr. Starte neu in souldew."),
                                 "fr": ("souldew", "Ce lien de connexion n’est plus valable. Recommence dans souldew."), "es": ("souldew", "Este enlace ya no es válido. Empieza de nuevo en souldew."),
                                 "it": ("souldew", "Questo link non è più valido. Ricomincia in souldew.")]
        return row[lang] ?? row["en"]!
    }

    private static func page(title: String, text: String) -> String {
        func esc(_ s: String) -> String { s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;") }
        return """
        <!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>\(esc(title))</title>
        <style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1b1a1f;color:#ebe6da;font:17px/1.5 -apple-system,system-ui,sans-serif}
        main{max-width:22rem;padding:24px;text-align:center}h1{font-size:22px;margin:0 0 8px}p{color:#a9a59b;margin:0}
        @media (prefers-color-scheme: light){body{background:#f3efe6;color:#1b1a1f}p{color:#5a574f}}</style>
        <main><h1>\(esc(title))</h1><p>\(esc(text))</p></main></html>
        """
    }
}

/** The session in the iOS Keychain: one generic password of this app, this device only, readable after the first unlock. */
enum Keychain {
    private static let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "app.souldew.mobile.account", kSecAttrAccount as String: "session"]
    static func read() -> Data? {
        var q = base
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }
    static func write(_ d: Data) {
        let st = SecItemUpdate(base as CFDictionary, [kSecValueData as String: d] as CFDictionary)
        if st == errSecItemNotFound {
            var q = base
            q[kSecValueData as String] = d
            q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            let s2 = SecItemAdd(q as CFDictionary, nil)
            if s2 != errSecSuccess { TestHooks.log("ACCOUNT keychain add failed \(s2)") }
        } else if st != errSecSuccess { TestHooks.log("ACCOUNT keychain update failed \(st)") }
    }
    static func clear() { SecItemDelete(base as CFDictionary) }
}
