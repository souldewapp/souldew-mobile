// souldew://app/… – the page's files from the app bundle, and the shell's endpoints under /_n/:
//   /_n/ram[?full=1]     what changed in the game's RAM (core/sdhost.h sd_ram_delta)
//   /_n/rom?id=…         a ROM for the page's ROM readers (a DS ROM without its big files: sd_nds_slim, cached)
//   /_n/romrange?id=…&off=…&len=…  part of a ROM (the randomizer's worker reads the original this way)
//   /_n/file?p=…         a file below the data folder (save-state thumbnails)
//   /_n/plus/file?path=  one cached souldew+ envelope (encrypted; Plus.swift)
// /cosmetics-sandbox.html (the sandboxed frame that runs a souldew+ pack's frame recipes) gets the desktop's own CSP.
import Foundation
import WebKit

final class SchemeHandler: NSObject, WKURLSchemeHandler {
    private var live = Set<ObjectIdentifier>()
    private let lock = NSLock()
    private let io = DispatchQueue(label: "souldew.scheme", qos: .userInitiated, attributes: .concurrent)
    private lazy var webRoot = Bundle.main.resourceURL!.appendingPathComponent("web")

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let id = ObjectIdentifier(task)
        lock.lock(); live.insert(id); lock.unlock()
        guard let url = task.request.url else { return }
        let path = url.path
        let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let param = { (n: String) in q.first { $0.name == n }?.value }
        io.async {
            if path == "/_n/frame" {
                // Shared World: the watched bytes of every frame since the last pull, then the newest picture
                self.respond(task, Emulator.shared.framePull(seq: UInt64(param("seq") ?? "") ?? 0, wseq: UInt64(param("wseq") ?? "") ?? 0, rows: Int(param("rows") ?? "") ?? 0), "application/octet-stream")
            } else if path == "/_n/ram" {
                self.respond(task, Emulator.shared.ramDelta(full: param("full") == "1"), "application/octet-stream")
            } else if path == "/_n/rom", let rid = param("id"), let rom = Paths.romURL(rid) {
                var src = rom
                if rom.pathExtension.lowercased() == "nds" && param("full") != "1" {
                    // (Shared World needs the overworld sprites' archives too – bigger files: a slim copy of its own)
                    let world = param("world") == "1"
                    let slim = Paths.dir("romcache").appendingPathComponent("\(rid)\(world ? ".world" : "").slim.nds")
                    if !FileManager.default.fileExists(atPath: slim.path) { _ = sd_nds_slim(rom.path, slim.path, world ? 8 * 1024 * 1024 : 512 * 1024) }
                    if FileManager.default.fileExists(atPath: slim.path) { src = slim }
                }
                self.respond(task, try? Data(contentsOf: src, options: .mappedIfSafe), "application/octet-stream")
            } else if path == "/_n/romrange", let rid = param("id"), let off = UInt64(param("off") ?? ""), let len = Int(param("len") ?? "") {
                self.respond(task, RandoWriter.range(id: rid, off: off, len: len), "application/octet-stream")
            } else if path == "/_n/file", let p = param("p"), let f = Paths.safe(p) {
                self.respond(task, try? Data(contentsOf: f), Self.mime(f.pathExtension))
            } else if path == "/_n/plus/file", let p = param("path") {
                // one cached souldew+ envelope (still encrypted – the page decrypts it in memory)
                self.respond(task, Plus.shared.file(p), "application/octet-stream")
            } else {
                let rel = path == "/" ? "index.html" : String(path.dropFirst())
                let f = self.webRoot.appendingPathComponent(rel).standardizedFileURL
                let ok = f.path.hasPrefix(self.webRoot.standardizedFileURL.path) && !rel.contains("..")
                self.respond(task, ok ? try? Data(contentsOf: f) : nil, Self.mime(f.pathExtension), extra: rel == "cosmetics-sandbox.html" ? Self.sandboxHeaders : [:])
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        lock.lock(); live.remove(ObjectIdentifier(task)); lock.unlock()
    }

    /** The desktop's SANDBOX_CSP (server/lib/csp.mjs): its one script, a data: module worker importing the public engine
     *  modules – no network, no images, styles, fonts, frames or forms. */
    static let sandboxHeaders = ["Content-Security-Policy": "default-src 'none'; script-src 'self' souldew://app; worker-src 'self' data:; connect-src 'none'; img-src 'none'; style-src 'none'; font-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"]

    private func respond(_ task: WKURLSchemeTask, _ data: Data?, _ type: String, cache: Bool = false, extra: [String: String] = [:]) {
        DispatchQueue.main.async {
            self.lock.lock()
            let alive = self.live.contains(ObjectIdentifier(task))
            self.live.remove(ObjectIdentifier(task))
            self.lock.unlock()
            guard alive, let url = task.request.url else { return }
            let status = data == nil ? 404 : 200
            let headers = ["Content-Type": data == nil ? "text/plain" : type, "Content-Length": "\(data?.count ?? 0)", "Cache-Control": cache ? "max-age=3600" : "no-store", "Access-Control-Allow-Origin": "*"].merging(extra) { $1 }
            let res = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
            task.didReceive(res)
            task.didReceive(data ?? Data())
            task.didFinish()
        }
    }

    static func mime(_ ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "png": return "image/png"
        case "svg": return "image/svg+xml"
        case "woff2": return "font/woff2"
        case "ttf": return "font/ttf"
        case "txt": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }
}
