// The project's public pages the app links to (privacy policy, support, source code, licenses' homes) – opened in
// Safari, never in the app: souldew has no browser of its own (age rating: no unrestricted web access). Only these
// addresses; the page can't open anything else.
import UIKit

enum Links {
    /** https only, and only the project's own pages and its public channels. */
    static func allowed(_ u: URL) -> Bool {
        guard u.scheme == "https", let host = u.host?.lowercased() else { return false }
        switch host {
        case "souldew.app", "www.apple.com": return true
        case "github.com": return u.path.hasPrefix("/souldewapp/")
        case "discord.gg": return u.path == "/kvVDCyzdpQ"
        default: return false
        }
    }
    static func open(_ s: String) -> Bool {
        guard let u = URL(string: s), allowed(u) else { return false }
        UIApplication.shared.open(u)
        return true
    }
}
