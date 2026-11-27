// The game's picture under the (transparent) web view: one layer per screen – placed where the page's layout put the
// screen, showing its part of the core's picture (a DS's top or bottom half), pixels kept sharp.
// Power: the picture is presented when the core drew a new one (the host's frame notify), not polled at every display
// refresh – no CADisplayLink keeping the main thread and the display awake while the picture stands still (ProMotion
// panels can idle down then) – and it goes to Core Animation as an IOSurface: one copy straight into memory the
// compositor reads as a texture, no CGImage per frame for Core Animation to copy again.
import UIKit
import AVFoundation
import IOSurface

final class GameView: UIView {
    private var layers: [CALayer] = []
    private var active = false
    private var seq: UInt64 = 0
    private var last: Any?
    private var picSize = CGSize(width: 1, height: 1)
    private var surfaces: [IOSurface] = []
    private var useSurfaces = true
    /** Pictures handed to Core Animation since the start (tests: emu.stats "presented"). */
    private(set) var presented: UInt64 = 0
    /** Tests: notifications handled, and pictures skipped because every surface was still on screen. */
    private(set) var notified: UInt64 = 0
    private(set) var skipped: UInt64 = 0
    private static weak var current: GameView?
    static let lcdDark = UIColor(red: 0x0e / 255, green: 0x13 / 255, blue: 0x0f / 255, alpha: 1).cgColor

    override init(frame: CGRect) {
        super.init(frame: frame)
        // the page's own background (#1b1a1f): the screens' layers can glide between layouts without the page's
        // backdrop having to follow every frame of it; an empty screen shows the dark LCD (the layer's own colour)
        backgroundColor = Palette.shell
        isUserInteractionEnabled = false
    }
    required init?(coder: NSCoder) { fatalError() }

    func start() {
        GameView.current = self
        active = true
        sd_set_frame_notify { DispatchQueue.main.async { GameView.current?.present() } }
        present()
    }
    /** The game paused (menu, background) or runs again. Paused, no new picture comes – and nothing wakes up for it. */
    func setActive(_ on: Bool) {
        active = on
        if on { present() }
    }
    func stop() {
        sd_set_frame_notify(nil)
        active = false
        last = nil
        seq = 0
        surfaces = []
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for l in layers { l.contents = nil }
        CATransaction.commit()
    }

    /**
     * screens: [{ src: [x, y, w, h] picture pixels, dst: [x, y, w, h] points, r: corner radius }]; `anim` > 0 glides the
     * layers there over that many seconds (a screen keeps its layer: matched by what it shows).
     */
    func setScreens(_ screens: [[String: Any]], anim: Double = 0) {
        CATransaction.begin()
        if anim > 0 {
            CATransaction.setAnimationDuration(anim)
            CATransaction.setAnimationTimingFunction(CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1))
        } else {
            CATransaction.setDisableActions(true)
        }
        var want: [(src: [Double], dst: [Double], r: Double)] = []
        for s in screens {
            if let a = s["src"] as? [Double], let d = s["dst"] as? [Double], a.count == 4, d.count == 4 { want.append((a, d, (s["r"] as? Double) ?? 0)) }
        }
        while layers.count < want.count {
            let l = CALayer()
            l.magnificationFilter = .nearest
            l.minificationFilter = .linear
            l.masksToBounds = true
            l.contentsGravity = .resize
            l.backgroundColor = GameView.lcdDark
            l.isHidden = true
            layer.addSublayer(l)
            layers.append(l)
        }
        // each screen to the layer already showing the same part of the picture, so a layout change moves it
        var free = Array(layers.indices)
        var plan: [(Int, Int)] = []
        for (i, w) in want.enumerated() {
            if let j = free.firstIndex(where: { !layers[$0].isHidden && (layers[$0].value(forKey: "sdSrc") as? [Double]) == w.src }) {
                plan.append((i, free.remove(at: j)))
            }
        }
        for (i, _) in want.enumerated() where !plan.contains(where: { $0.0 == i }) {
            plan.append((i, free.removeFirst()))
        }
        for (i, li) in plan {
            let l = layers[li], w = want[i]
            let fresh = l.isHidden
            if fresh {
                // (a screen that wasn't there doesn't fly in from its old place)
                CATransaction.begin()
                CATransaction.setDisableActions(true)
            }
            l.isHidden = false
            l.frame = CGRect(x: w.dst[0], y: w.dst[1], width: w.dst[2], height: w.dst[3])
            l.cornerRadius = CGFloat(w.r)
            l.setValue(w.src, forKey: "sdSrc")
            l.contents = last
            apply(l)
            if fresh { CATransaction.commit() }
        }
        for li in free {
            layers[li].isHidden = true
            layers[li].setValue(nil, forKey: "sdSrc")
        }
        CATransaction.commit()
    }

    private func apply(_ l: CALayer) {
        guard let s = l.value(forKey: "sdSrc") as? [Double], picSize.width > 1 else { return }
        l.contentsRect = CGRect(x: s[0] / picSize.width, y: s[1] / picSize.height, width: s[2] / picSize.width, height: s[3] / picSize.height)
    }

    /** The newest picture to the screens (called when the host says there is one). */
    private func present() {
        sd_frame_rearm() // (first: a picture after this point notifies again)
        notified += 1
        guard Emulator.shared.running, let pic = takePicture() else { return }
        last = pic.contents
        presented += 1
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let changed = pic.size != picSize
        picSize = pic.size
        for l in layers where !l.isHidden {
            l.contents = pic.contents
            if changed { apply(l) }
        }
        CATransaction.commit()
    }

    private func takePicture() -> (contents: Any, size: CGSize)? {
        if useSurfaces {
            var w: Int32 = 0, h: Int32 = 0
            sd_video_size(&w, &h)
            guard w > 0, h > 0 else { return nil }
            if let s = freeSurface(Int(w), Int(h)) {
                s.lock(options: [], seed: nil)
                var cw: Int32 = 0, ch: Int32 = 0
                let ok = sd_video_copy_rows(s.baseAddress, s.bytesPerRow, Int32(s.width), Int32(s.height), &cw, &ch, &seq)
                s.unlock(options: [], seed: nil)
                // (a picture of another size raced in: the next notify brings it)
                guard ok == 1, Int(cw) == s.width, Int(ch) == s.height else { return nil }
                return (s, CGSize(width: s.width, height: s.height))
            }
            if !surfaces.isEmpty {
                // all still on screen (the compositor lets go a frame later): try again in a moment – a still
                // picture must not wait for the next change to show
                skipped += 1
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.006) { [weak self] in self?.present() }
                return nil
            }
            useSurfaces = false // no IOSurfaces here: CGImages as before
        }
        guard let img = Emulator.shared.image(onlyNew: true, lastSeq: &seq) else { return nil }
        return (img, CGSize(width: img.width, height: img.height))
    }

    /** A surface of this size the compositor isn't reading (three in turn – never the one on screen). */
    private func freeSurface(_ w: Int, _ h: Int) -> IOSurface? {
        surfaces.removeAll { $0.width != w || $0.height != h }
        let shown = last as AnyObject?
        if let s = surfaces.first(where: { $0 !== shown && !$0.isInUse }) { return s }
        guard surfaces.count < 3 else { return nil }
        let props: [IOSurfacePropertyKey: Any] = [.width: w, .height: h, .bytesPerElement: 4, .pixelFormat: UInt32(0x4247_5241) /* BGRA */]
        guard let s = IOSurface(properties: props) else { return nil }
        surfaces.append(s)
        return s
    }
}

/** The game's sound: an AVAudioEngine source node draining the host's ring buffer at the core's sample rate. */
final class AudioOut {
    static let shared = AudioOut()
    private var engine: AVAudioEngine?
    private var tmp = [Int16](repeating: 0, count: 8192)
    var volume: Float = 0.8 { didSet { engine?.mainMixerNode.outputVolume = silent ? 0 : volume } }
    /** Tests: `-sdMute YES` – no sound at all. */
    let muted = UserDefaults.standard.bool(forKey: "sdMute")
    /** Tests: `-sdSilent YES` – the whole sound path runs (engine, ring, callback), only at volume 0. */
    let silent = UserDefaults.standard.bool(forKey: "sdSilent")

    func start() {
        guard engine == nil, !muted else { return }
        try? AVAudioSession.sharedInstance().setCategory(.ambient, mode: .default, options: [.mixWithOthers])
        // ~20 ms per render callback instead of the default ~5–10 ms: fewer wake-ups of the audio thread (power); the
        // host's ring holds up to 150 ms, so the sound stays as smooth
        try? AVAudioSession.sharedInstance().setPreferredIOBufferDuration(0.02)
        try? AVAudioSession.sharedInstance().setActive(true)
        let rate = sd_sample_rate()
        guard let fmt = AVAudioFormat(standardFormatWithSampleRate: rate > 1000 ? rate : 32768, channels: 2) else { return }
        let e = AVAudioEngine()
        let node = AVAudioSourceNode(format: fmt) { [weak self] _, _, frameCount, abl -> OSStatus in
            guard let self = self else { return noErr }
            let n = Int(frameCount)
            if self.tmp.count < n * 2 { self.tmp = [Int16](repeating: 0, count: n * 2) }
            self.tmp.withUnsafeMutableBufferPointer { _ = sd_audio_read($0.baseAddress, n) }
            let bufs = UnsafeMutableAudioBufferListPointer(abl)
            guard bufs.count >= 2, let l = bufs[0].mData?.assumingMemoryBound(to: Float.self), let r = bufs[1].mData?.assumingMemoryBound(to: Float.self) else { return noErr }
            for i in 0..<n {
                l[i] = Float(self.tmp[i * 2]) / 32768
                r[i] = Float(self.tmp[i * 2 + 1]) / 32768
            }
            return noErr
        }
        e.attach(node)
        e.connect(node, to: e.mainMixerNode, format: fmt)
        e.mainMixerNode.outputVolume = silent ? 0 : volume
        do {
            try e.start()
            engine = e
            sd_audio_enable(1)
        } catch {
            NSLog("souldew audio: \(error)")
        }
    }
    func stop() {
        sd_audio_enable(0)
        engine?.stop()
        engine = nil
    }
}
