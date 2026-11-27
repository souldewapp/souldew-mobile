// The randomizer's file side. Universal Pokemon Randomizer ZX runs as JavaScript in a Web Worker (web/rando/:
// TeaVM-compiled UPR 4.6.1 + the souldew bridge). It reads the original ROM in ranges (/_n/romrange, synchronous from
// the worker) and hands the new ROM back as a list of segments – bytes it wrote, or "this range of the original" –
// which the page passes here in order (rando.begin / rando.write / rando.end). A 512 MB DS ROM is never held in
// JavaScript: the shell copies the unchanged parts file to file. The result goes into roms/ under its own id
// (rnd-<run>-<slot>) and is played like any other ROM.
import Foundation
import CommonCrypto

final class RandoWriter {
    static var current: RandoWriter?

    let out: URL
    private let tmp: URL
    private let base: FileHandle
    private let file: FileHandle
    private let size: UInt64

    init(baseId: String, outId: String, ext: String, size: UInt64) throws {
        guard outId.range(of: "^rnd-[a-z0-9-]{1,40}$", options: .regularExpression) != nil, ["gb", "gbc", "gba", "nds"].contains(ext) else {
            throw NSError(domain: "souldew", code: 1, userInfo: [NSLocalizedDescriptionKey: "bad randomizer output"])
        }
        guard let src = Paths.romURL(baseId) else { throw NSError(domain: "souldew", code: 2, userInfo: [NSLocalizedDescriptionKey: "base ROM missing"]) }
        out = Paths.dir("roms").appendingPathComponent("\(outId).\(ext)")
        tmp = Paths.dir("roms").appendingPathComponent("\(outId).part")
        try? FileManager.default.removeItem(at: tmp)
        FileManager.default.createFile(atPath: tmp.path, contents: nil)
        base = try FileHandle(forReadingFrom: src)
        file = try FileHandle(forWritingTo: tmp)
        self.size = size
        // the gaps UPR never writes (alignment between DS files) are zeros, as in the desktop's freshly created file
        try file.truncate(atOffset: size)
    }

    /** Applies segments in order: {dst, data(base64)} or {dst, src, len}. */
    func write(_ ops: [[String: Any]]) throws {
        for op in ops {
            guard let dst = (op["dst"] as? NSNumber)?.uint64Value else { continue }
            if let b64 = op["data"] as? String {
                guard let d = Data(base64Encoded: b64) else { throw NSError(domain: "souldew", code: 3, userInfo: [NSLocalizedDescriptionKey: "bad segment"]) }
                try file.seek(toOffset: dst)
                try file.write(contentsOf: d)
            } else if let src = (op["src"] as? NSNumber)?.uint64Value, var len = (op["len"] as? NSNumber)?.uint64Value {
                try base.seek(toOffset: src)
                try file.seek(toOffset: dst)
                while len > 0 {
                    let n = Int(min(len, 4 << 20))
                    guard let chunk = try base.read(upToCount: n), chunk.count == n else {
                        throw NSError(domain: "souldew", code: 4, userInfo: [NSLocalizedDescriptionKey: "original ROM ended early"])
                    }
                    try file.write(contentsOf: chunk)
                    len -= UInt64(n)
                }
            }
        }
    }

    /** Closes the file, moves it into place → its SHA-1 (what SoulLink partners compare), CRC32 and size. */
    func finish() throws -> [String: Any] {
        try file.close()
        try base.close()
        try? FileManager.default.removeItem(at: out)
        try FileManager.default.moveItem(at: tmp, to: out)
        var ctx = CC_SHA1_CTX()
        CC_SHA1_Init(&ctx)
        let h = try FileHandle(forReadingFrom: out)
        while let chunk = try h.read(upToCount: 4 << 20), !chunk.isEmpty {
            chunk.withUnsafeBytes { _ = CC_SHA1_Update(&ctx, $0.baseAddress, CC_LONG(chunk.count)) }
        }
        try h.close()
        var digest = [UInt8](repeating: 0, count: Int(CC_SHA1_DIGEST_LENGTH))
        CC_SHA1_Final(&digest, &ctx)
        var crc: UInt32 = 0
        var sz: UInt64 = 0
        _ = sd_file_crc32(out.path, &crc, &sz)
        return ["sha1": digest.map { String(format: "%02x", $0) }.joined(), "crc": String(format: "%08X", crc), "size": sz, "path": out.lastPathComponent]
    }

    func abort() {
        try? file.close()
        try? base.close()
        try? FileManager.default.removeItem(at: tmp)
    }

    /** /_n/romrange: len bytes of a ROM from off (the worker's synchronous reads). */
    static func range(id: String, off: UInt64, len: Int) -> Data? {
        guard len > 0, len <= 64 << 20, let u = Paths.romURL(id), let h = try? FileHandle(forReadingFrom: u) else { return nil }
        defer { try? h.close() }
        guard (try? h.seek(toOffset: off)) != nil, let d = try? h.read(upToCount: len) else { return nil }
        return d
    }
}
