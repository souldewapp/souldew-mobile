// The native chrome around the page: a UITabBarController (Liquid Glass on iOS 26) with one navigation controller per
// tab – Läufe, Bibliothek, Erfolge, Mehr – whose bars show what the page asks for (lib/chrome.mjs → "chrome.set").
// There is one page and one game view for the whole app: they move into the page controller of the selected tab.
// The page keeps drawing the content; the shell draws the title, the bar buttons, the back button and the tabs.
import UIKit
import CoreText

enum Palette {
    static func hex(_ v: UInt32, _ a: CGFloat = 1) -> UIColor {
        UIColor(red: CGFloat((v >> 16) & 0xff) / 255, green: CGFloat((v >> 8) & 0xff) / 255, blue: CGFloat(v & 0xff) / 255, alpha: a)
    }
    /** "#rrggbb" → a colour (a souldew+ skin's tokens, lib/theme.mjs) */
    static func css(_ s: Any?) -> UIColor? {
        guard let s = s as? String, s.count == 7, s.hasPrefix("#"), let v = UInt32(s.dropFirst(), radix: 16) else { return nil }
        return hex(v)
    }
    // the classic look; a souldew+ colour skin replaces these (ShellViewController.applySkin – colours only)
    static var shell = hex(0x1b1a1f)
    static var shell3 = hex(0x2a2931)
    static var ink = hex(0xebe6da)
    static var ink2 = hex(0xa9a59b)
    static var crs = hex(0x7f9ddb) // the cross button's blue: the app's main accent (FAB, brand mark)
    static var crsInk = hex(0xaac0ee)
    static var lcd4 = hex(0xb9cb98)
    static var light = false
}

enum Fonts {
    /** Pixelify Sans (the page's heading face) for native titles – registered once from the page's own font files. */
    static let pixelifyName: String? = {
        guard let dir = Bundle.main.resourceURL?.appendingPathComponent("web/fonts") else { return nil }
        var name: String?
        for w in ["500", "600"] {
            let u = dir.appendingPathComponent("PixelifySans-\(w)-latin.woff2")
            guard let descs = CTFontManagerCreateFontDescriptorsFromURL(u as CFURL) as? [CTFontDescriptor], let d = descs.first else { continue }
            CTFontManagerRegisterFontURLs([u] as CFArray, .process, true, nil)
            if w == "600", let n = CTFontDescriptorCopyAttribute(d, kCTFontNameAttribute) as? String { name = n }
        }
        return name
    }()
    static func title(_ size: CGFloat) -> UIFont {
        if let n = pixelifyName, let f = UIFont(name: n, size: size) { return f }
        return .systemFont(ofSize: size, weight: .semibold)
    }
}

/** What the page wants the bars to show (lib/chrome.mjs). */
struct ChromeSpec: Equatable {
    struct Action: Equatable {
        let id: String
        let sf: String
        let label: String
        let prominent: Bool
        let text: Bool
    }
    var hidden = false
    var immersive = false
    var tab = "runs"
    var title = ""
    var subtitle = ""
    var large = false
    var back = false
    var actions: [Action] = []
    var modal = false
    var accessory: [String: String]? = nil

    init() {}
    init(_ d: [String: Any]) {
        hidden = d["hidden"] as? Bool ?? false
        immersive = d["immersive"] as? Bool ?? false
        tab = d["tab"] as? String ?? "runs"
        title = d["title"] as? String ?? ""
        subtitle = d["subtitle"] as? String ?? ""
        large = d["large"] as? Bool ?? false
        back = d["back"] as? Bool ?? false
        modal = d["modal"] as? Bool ?? false
        accessory = d["accessory"] as? [String: String]
        actions = (d["actions"] as? [[String: Any]] ?? []).map {
            Action(id: $0["id"] as? String ?? "", sf: $0["sf"] as? String ?? "", label: $0["label"] as? String ?? "", prominent: $0["prominent"] as? Bool ?? false, text: $0["text"] as? Bool ?? false)
        }
    }
}

/** One tab's page controller: shows the shared page while its tab is selected. */
final class PageController: UIViewController {
    let tabId: String
    weak var shell: ShellViewController?
    init(tab: String) {
        self.tabId = tab
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }
    override func loadView() {
        let v = UIView()
        v.backgroundColor = Palette.shell
        view = v
    }
    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        if shell?.currentPage === self { shell?.pushInsets() }
    }
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if shell?.currentPage === self { shell?.pushInsets() }
    }
    @objc func backTapped() { shell?.emit("back") }
    @objc func actionTapped(_ item: UIBarButtonItem) {
        if let id = item.accessibilityIdentifier { shell?.emit("chrome", ["type": "action", "id": id]) }
    }
}

final class ChromeNav: UINavigationController {
    override var preferredStatusBarStyle: UIStatusBarStyle { Palette.light ? .darkContent : .lightContent }
    override var childForStatusBarStyle: UIViewController? { nil }
}

/** The mini card above the tabs (iOS 26 tab accessory): the run you play – tap to continue. */
final class ContinueAccessoryView: UIControl {
    private let title = UILabel()
    private let sub = UILabel()
    private let play = UIImageView(image: UIImage(systemName: "play.fill"))
    override init(frame: CGRect) {
        super.init(frame: frame)
        title.font = Fonts.title(15)
        title.textColor = Palette.ink
        sub.font = .systemFont(ofSize: 12, weight: .regular)
        sub.textColor = Palette.ink2
        play.tintColor = Palette.lcd4
        play.contentMode = .scaleAspectFit
        let badge = UIImageView(image: UIImage(systemName: "gamecontroller.fill"))
        badge.tintColor = Palette.crsInk
        badge.contentMode = .scaleAspectFit
        let texts = UIStackView(arrangedSubviews: [title, sub])
        texts.axis = .vertical
        texts.spacing = 0
        let row = UIStackView(arrangedSubviews: [badge, texts, play])
        row.spacing = 12
        row.alignment = .center
        row.isUserInteractionEnabled = false
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        NSLayoutConstraint.activate([
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 18), row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -18),
            row.topAnchor.constraint(equalTo: topAnchor), row.bottomAnchor.constraint(equalTo: bottomAnchor),
            badge.widthAnchor.constraint(equalToConstant: 22), play.widthAnchor.constraint(equalToConstant: 18),
        ])
        isAccessibilityElement = true
        accessibilityTraits = .button
    }
    required init?(coder: NSCoder) { fatalError() }
    func set(_ a: [String: String]) {
        title.text = a["title"]
        sub.text = a["subtitle"]
        accessibilityLabel = [a["label"], a["title"]].compactMap { $0 }.joined(separator: ": ")
    }
}

extension ShellViewController {
    static let tabs: [(id: String, sf: String, sfOn: String)] = [
        ("runs", "gamecontroller", "gamecontroller.fill"),
        ("library", "books.vertical", "books.vertical.fill"),
        ("trophies", "trophy", "trophy.fill"),
        ("more", "ellipsis.circle", "ellipsis.circle.fill"),
    ]

    func setUpChrome() {
        overrideUserInterfaceStyle = .dark
        delegate = self
        var navs: [UIViewController] = []
        for t in Self.tabs {
            let page = PageController(tab: t.id)
            page.shell = self
            let nav = ChromeNav(rootViewController: page)
            nav.navigationBar.prefersLargeTitles = true
            styleNavBar(nav.navigationBar)
            nav.tabBarItem = UITabBarItem(title: tabTitle(t.id), image: UIImage(systemName: t.sf), selectedImage: UIImage(systemName: t.sfOn))
            nav.tabBarItem.accessibilityIdentifier = "tab-\(t.id)"
            pages[t.id] = page
            navs.append(nav)
        }
        viewControllers = navs
        tabBar.tintColor = Palette.crsInk
        tabBar.unselectedItemTintColor = Palette.ink2
        if #available(iOS 26.0, *) {
            // the glass keeps its own material; only the selected tab carries souldew's accent
        } else {
            let a = UITabBarAppearance()
            a.configureWithDefaultBackground()
            a.backgroundColor = Palette.shell.withAlphaComponent(0.92)
            tabBar.standardAppearance = a
            tabBar.scrollEdgeAppearance = a
        }
        if #available(iOS 26.0, *) { tabBarMinimizeBehavior = .never }
        selectedIndex = 0
    }

    /**
     * A souldew+ colour skin (the page's lib/theme.mjs after lib/cosmetics/skins.mjs changed its tokens): the bars, the
     * area behind the page and the status bar take its colours – colours only, nothing moves. Classic: the page sends
     * classic's tokens, which are exactly the defaults above.
     */
    func applySkin(_ d: [String: Any]) {
        Palette.shell = Palette.css(d["shell"]) ?? Palette.hex(0x1b1a1f)
        Palette.ink = Palette.css(d["ink"]) ?? Palette.hex(0xebe6da)
        Palette.ink2 = Palette.css(d["ink3"]) ?? Palette.hex(0xa9a59b)
        let accent = Palette.css(d["accent"])
        Palette.crsInk = accent ?? Palette.hex(0xaac0ee)
        Palette.light = d["light"] as? Bool ?? false
        let style: UIUserInterfaceStyle = Palette.light ? .light : .dark
        overrideUserInterfaceStyle = style
        view.window?.overrideUserInterfaceStyle = style
        view.backgroundColor = Palette.shell
        // the game view sits behind the transparent page and carries the page's colour (its own bars' fade samples it)
        game.backgroundColor = Palette.shell
        for page in pages.values {
            page.view.backgroundColor = Palette.shell
            if let bar = page.navigationController?.navigationBar { styleNavBar(bar) }
        }
        tabBar.tintColor = Palette.crsInk
        tabBar.unselectedItemTintColor = Palette.ink2
        if #unavailable(iOS 26.0) {
            let a = UITabBarAppearance()
            a.configureWithDefaultBackground()
            a.backgroundColor = Palette.shell.withAlphaComponent(0.92)
            tabBar.standardAppearance = a
            tabBar.scrollEdgeAppearance = a
        }
        setNeedsStatusBarAppearanceUpdate()
        for c in viewControllers ?? [] { c.setNeedsStatusBarAppearanceUpdate() }
    }

    private func styleNavBar(_ bar: UINavigationBar) {
        let a = UINavigationBarAppearance()
        a.configureWithOpaqueBackground()
        a.backgroundColor = Palette.shell
        a.shadowColor = .clear
        a.titleTextAttributes = [.font: Fonts.title(18), .foregroundColor: Palette.ink]
        a.largeTitleTextAttributes = [.font: Fonts.title(33), .foregroundColor: Palette.ink]
        bar.standardAppearance = a
        bar.scrollEdgeAppearance = a
        bar.compactAppearance = a
        bar.tintColor = Palette.ink
    }

    func tabTitle(_ id: String) -> String {
        let de = (chromeLang ?? Locale.preferredLanguages.first ?? "en").hasPrefix("de")
        switch id {
        case "runs": return de ? "Läufe" : "Runs"
        case "library": return de ? "Bibliothek" : "Library"
        case "trophies": return de ? "Erfolge" : "Trophies"
        default: return de ? "Mehr" : "More"
        }
    }

    var currentPage: PageController? { (selectedViewController as? UINavigationController)?.viewControllers.first as? PageController }

    /** Puts the page and the game view into the selected tab's page controller. */
    func adoptContent() {
        guard let page = currentPage, isViewLoaded else { return }
        for v in [game, web as UIView] where v.superview !== page.view {
            v.removeFromSuperview()
            v.frame = page.view.bounds
            v.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            page.view.addSubview(v)
        }
        page.view.sendSubviewToBack(game)
        pushInsets()
    }

    /** Applies what the page asked for. */
    func applyChrome(_ s: ChromeSpec) {
        let old = chrome
        chrome = s
        if let lang = chromeLangPending {
            chromeLang = lang
            chromeLangPending = nil
            for (i, t) in Self.tabs.enumerated() { viewControllers?[i].tabBarItem.title = tabTitle(t.id) }
        }
        if let i = Self.tabs.firstIndex(where: { $0.id == s.tab }), i != selectedIndex, !s.hidden {
            selectedIndex = i
            adoptContent()
        }
        if old.immersive != s.immersive {
            UIView.animate(withDuration: 0.25) { self.setNeedsStatusBarAppearanceUpdate() }
            setNeedsUpdateOfHomeIndicatorAutoHidden()
            setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
        }
        guard let page = currentPage, let nav = page.navigationController else { return }
        let barsHidden = s.hidden || s.modal
        let animated = old.hidden == s.hidden && view.window != nil
        if nav.isNavigationBarHidden != barsHidden { nav.setNavigationBarHidden(barsHidden, animated: animated && !s.hidden) }
        setTabsHidden(barsHidden, animated: animated)
        let item = page.navigationItem
        item.largeTitleDisplayMode = s.large ? .always : .never
        if item.title != s.title { item.title = s.title }
        if #available(iOS 26.0, *) { item.subtitle = s.subtitle.isEmpty ? nil : s.subtitle }
        if s.back {
            if item.leftBarButtonItem == nil {
                let b = UIBarButtonItem(image: UIImage(systemName: "chevron.backward"), style: .plain, target: page, action: #selector(PageController.backTapped))
                b.accessibilityLabel = (chromeLang ?? "en").hasPrefix("de") ? "Zurück" : "Back"
                item.leftBarButtonItem = b
            }
        } else if item.leftBarButtonItem != nil { item.leftBarButtonItem = nil }
        if old.actions != s.actions || item.rightBarButtonItems == nil {
            item.rightBarButtonItems = s.actions.reversed().map { a in
                let b: UIBarButtonItem
                if a.text || a.sf.isEmpty {
                    b = UIBarButtonItem(title: a.label, style: .plain, target: page, action: #selector(PageController.actionTapped(_:)))
                } else {
                    b = UIBarButtonItem(image: UIImage(systemName: a.sf), style: .plain, target: page, action: #selector(PageController.actionTapped(_:)))
                }
                b.accessibilityIdentifier = a.id
                b.accessibilityLabel = a.label
                if a.prominent {
                    if #available(iOS 26.0, *) {
                        b.style = .prominent
                        b.tintColor = Palette.crs
                    } else { b.tintColor = Palette.crsInk }
                }
                return b
            }
        }
        if #available(iOS 26.0, *) {
            if let a = s.accessory, !barsHidden {
                let v = (bottomAccessory?.contentView as? ContinueAccessoryView) ?? {
                    let v = ContinueAccessoryView()
                    v.addTarget(self, action: #selector(accessoryTapped), for: .touchUpInside)
                    return v
                }()
                v.set(a)
                accessoryId = a["id"]
                if bottomAccessory?.contentView !== v { setBottomAccessory(UITabAccessory(contentView: v), animated: animated) }
            } else if bottomAccessory != nil {
                setBottomAccessory(nil, animated: animated)
            }
        }
        pushInsets()
        DispatchQueue.main.async { self.pushInsets() }
    }

    private func setTabsHidden(_ hidden: Bool, animated: Bool) {
        if #available(iOS 18.0, *) {
            if isTabBarHidden != hidden { setTabBarHidden(hidden, animated: animated) }
        } else {
            tabBar.isHidden = hidden
        }
    }

    @objc func accessoryTapped() {
        UISelectionFeedbackGenerator().selectionChanged()
        if let id = accessoryId { emit("chrome", ["type": "action", "id": id]) }
    }

    /** Safe areas for the page: the device's (--sat …, used by the game screen) and the bars' (--navh, --tabh). */
    func pushInsets() {
        guard let page = currentPage, web != nil else { return }
        let dev = view.window?.safeAreaInsets ?? view.safeAreaInsets
        let s = page.view.safeAreaInsets
        let key = "\(dev)|\(s)"
        if key == lastInsets { return }
        lastInsets = key
        web.evaluateJavaScript("(()=>{const s=document.documentElement.style;s.setProperty('--sat','\(dev.top)px');s.setProperty('--sab','\(dev.bottom)px');s.setProperty('--sal','\(dev.left)px');s.setProperty('--sar','\(dev.right)px');s.setProperty('--navh','\(s.top)px');s.setProperty('--tabh','\(s.bottom)px');window.dispatchEvent(new Event('sd-insets'))})()")
    }
}

extension ShellViewController: UITabBarControllerDelegate {
    func tabBarController(_ tabBarController: UITabBarController, didSelect viewController: UIViewController) {
        adoptContent()
        UISelectionFeedbackGenerator().selectionChanged()
        if let page = currentPage { emit("chrome", ["type": "tab", "name": page.tabId]) }
    }
}
