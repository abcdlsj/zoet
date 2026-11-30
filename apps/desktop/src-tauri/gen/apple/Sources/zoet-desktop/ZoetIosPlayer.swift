import AVFoundation
import AVKit
import Foundation
import MediaPlayer
import UIKit
import WebKit

@_silgen_name("zoet_ios_player_emit_event")
private func zoet_ios_player_emit_event(_ json: UnsafePointer<CChar>)

@_silgen_name("zoet_ios_register_vtable")
private func zoet_ios_register_vtable(_ vtable: UnsafeRawPointer)

private struct ZoetIosVTable {
    var attach_webview: @convention(c) (UnsafeMutableRawPointer?) -> Void
    var set_viewport: @convention(c) (Int32, Double, Double, Double, Double) -> Void
    var load: @convention(c) (UnsafePointer<CChar>?) -> Void
    var stop: @convention(c) () -> Void
    var set_paused: @convention(c) (Bool) -> Void
    var toggle_pause: @convention(c) () -> Void
    var seek_absolute: @convention(c) (Double) -> Void
    var seek_relative: @convention(c) (Double) -> Void
    var set_volume: @convention(c) (Double) -> Void
    var set_muted: @convention(c) (Bool) -> Void
    var set_speed: @convention(c) (Double) -> Void
    var set_audio_track: @convention(c) (Int64) -> Void
    var set_sub_track: @convention(c) (Int64) -> Void
    var set_sub_visibility: @convention(c) (Bool) -> Void
    var set_video_gravity: @convention(c) (UnsafePointer<CChar>?) -> Void
    var start_pip: @convention(c) () -> Void
    var show_airplay: @convention(c) () -> Void
    var set_orientation: @convention(c) (UnsafePointer<CChar>?) -> Void
    var set_brightness: @convention(c) (Double) -> Void
    var get_brightness: @convention(c) () -> Double
    var haptic: @convention(c) (UnsafePointer<CChar>?) -> Void
    var set_now_playing: @convention(c) (UnsafePointer<CChar>?, UnsafePointer<CChar>?, UnsafePointer<CChar>?) -> Void
    var set_upscale: @convention(c) (UnsafePointer<CChar>?, Bool) -> Void
}

private struct LoadPayload: Decodable {
    let url: String
    let headers: [[String]]
    let title: String
    let subtitle: String?
    let artworkUrl: String?
    let startPosition: Double?
    let speed: Double?
    let audioOnly: Bool
}

private final class PlayerHostView: UIView {
    override class var layerClass: AnyClass { AVPlayerLayer.self }
    var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
}

/// Invisible pass-through view pinned to the root container so UIKit notifies us on every
/// rotation and safe-area transition even while `PlayerHostView` is hidden in Browse Mode.
private final class SafeAreaObserverView: UIView {
    var onLayoutOrSafeAreaChange: (() -> Void)?

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        onLayoutOrSafeAreaChange?()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        onLayoutOrSafeAreaChange?()
    }
}

private final class ZoetIosPlayerController: NSObject, AVPictureInPictureControllerDelegate {
    static let shared = ZoetIosPlayerController()

    private let player = AVPlayer()
    private var hostView: PlayerHostView?
    private var safeAreaObserver: SafeAreaObserverView?
    private var metalUpscaler: ZoetMetalUpscaler?
    private weak var webView: WKWebView?
    private var webViewLoadingObservation: NSKeyValueObservation?
    private var lastSyncedSafeArea: UIEdgeInsets?
    private var pipController: AVPictureInPictureController?
    private var airplayPicker: AVRoutePickerView?

    private var timeObserver: Any?
    private var statusObservation: NSKeyValueObservation?
    private var rateObservation: NSKeyValueObservation?
    private var timeControlObservation: NSKeyValueObservation?
    private var externalPlaybackObservation: NSKeyValueObservation?
    private var endObserver: NSObjectProtocol?

    private var isPipActive: Bool = false
    private var isAirPlayActive: Bool = false
    private var isThermalThrottled: Bool = false
    private var lastReportedBypassReason: String?
    private var pendingUpscalePreset: ZoetMetalUpscaler.Preset = .off
    private var pendingUpscaleSplit: Bool = false

    private var currentPath: String = ""
    private var currentTitle: String = ""
    private var currentSubtitle: String = ""
    private var currentArtworkUrl: String = ""
    private var currentArtwork: MPMediaItemArtwork?
    private var currentAudioOnly: Bool = false
    private var desiredSpeed: Float = 1.0
    private var pendingStartPosition: Double?
    private var sentReadyForCurrentItem: Bool = false
    private var subVisible: Bool = true
    private var lastSelectedSubIndex: Int?

    private var audioGroup: AVMediaSelectionGroup?
    private var subGroup: AVMediaSelectionGroup?
    private var audioOptions: [AVMediaSelectionOption] = []
    private var subOptions: [AVMediaSelectionOption] = []

    private lazy var lightHaptic = UIImpactFeedbackGenerator(style: .light)
    private lazy var mediumHaptic = UIImpactFeedbackGenerator(style: .medium)
    private lazy var selectionHaptic = UISelectionFeedbackGenerator()

    private override init() {
        super.init()
        player.allowsExternalPlayback = true
        player.usesExternalPlaybackWhileExternalScreenIsActive = true
        configureAudioNotifications()
        configureThermalNotifications()
        configureRemoteCommands()
        observePlayer()
    }

    // MARK: - View Attachment & Viewport

    func attachWebView(_ rawPtr: UnsafeMutableRawPointer) {
        let wv = Unmanaged<WKWebView>.fromOpaque(rawPtr).takeUnretainedValue()
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.webView = wv
            wv.isOpaque = false
            wv.backgroundColor = .clear
            wv.scrollView.backgroundColor = .clear
            wv.scrollView.contentInsetAdjustmentBehavior = .never
            wv.scrollView.bounces = false

            guard let superview = wv.superview else { return }
            superview.backgroundColor = .black

            if self.safeAreaObserver == nil {
                let observer = SafeAreaObserverView(frame: superview.bounds)
                observer.backgroundColor = .clear
                observer.isUserInteractionEnabled = false
                observer.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                observer.onLayoutOrSafeAreaChange = { [weak self] in
                    self?.syncWebViewLayoutAndSafeArea(force: false)
                }
                superview.insertSubview(observer, belowSubview: wv)
                self.safeAreaObserver = observer
            }

            self.webViewLoadingObservation = wv.observe(\.isLoading, options: [.new]) { [weak self] view, _ in
                if !view.isLoading {
                    DispatchQueue.main.async {
                        self?.syncWebViewLayoutAndSafeArea(force: true)
                    }
                }
            }

            if self.hostView == nil {
                let pv = PlayerHostView(frame: superview.bounds)
                pv.backgroundColor = .black
                pv.isUserInteractionEnabled = false
                pv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                pv.isHidden = true
                pv.playerLayer.player = self.player
                pv.playerLayer.videoGravity = .resizeAspect
                if let upscaler = ZoetMetalUpscaler(frame: pv.bounds) {
                    pv.addSubview(upscaler.view)
                    upscaler.setPreset(self.pendingUpscalePreset, splitCompare: self.pendingUpscaleSplit)
                    upscaler.setRuntimeBypassed(self.currentUpscaleBypassReason() != nil)
                    if let currentItem = self.player.currentItem {
                        upscaler.attach(to: currentItem)
                    }
                    self.metalUpscaler = upscaler
                }
                superview.insertSubview(pv, belowSubview: wv)
                self.hostView = pv

                if AVPictureInPictureController.isPictureInPictureSupported() {
                    let pip = AVPictureInPictureController(playerLayer: pv.playerLayer)
                    pip?.delegate = self
                    if #available(iOS 14.2, *) {
                        pip?.canStartPictureInPictureAutomaticallyFromInline = true
                    }
                    self.pipController = pip
                }
            }

            self.syncWebViewLayoutAndSafeArea(force: true)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
                self?.syncWebViewLayoutAndSafeArea(force: true)
            }
        }
    }

    /// Keeps `WKWebView` pinned to root bounds with zero scroll drift and pushes UIKit's
    /// authoritative `safeAreaInsets` into `--safe-*` CSS variables so WebKit never leaves
    /// stale portrait/landscape insets after rotation.
    private func syncWebViewLayoutAndSafeArea(force: Bool = false) {
        guard let wv = self.webView, let superview = wv.superview else { return }
        if wv.frame != superview.bounds {
            wv.frame = superview.bounds
        }
        if wv.scrollView.contentOffset != .zero {
            wv.scrollView.setContentOffset(.zero, animated: false)
        }
        if let pv = self.hostView, !pv.isHidden, pv.frame != superview.bounds {
            pv.frame = superview.bounds
        }
        let insets = superview.safeAreaInsets
        let rounded = UIEdgeInsets(
            top: (insets.top * 2).rounded() / 2,
            left: (insets.left * 2).rounded() / 2,
            bottom: (insets.bottom * 2).rounded() / 2,
            right: (insets.right * 2).rounded() / 2
        )
        if !force, let prev = self.lastSyncedSafeArea, prev == rounded {
            return
        }
        self.lastSyncedSafeArea = rounded
        let posix = Locale(identifier: "en_US_POSIX")
        let top = String(format: "%.1f", locale: posix, rounded.top)
        let right = String(format: "%.1f", locale: posix, rounded.right)
        let bottom = String(format: "%.1f", locale: posix, rounded.bottom)
        let left = String(format: "%.1f", locale: posix, rounded.left)
        let js = "(function(){var r=document.documentElement.style;r.setProperty('--safe-top','\(top)px');r.setProperty('--safe-right','\(right)px');r.setProperty('--safe-bottom','\(bottom)px');r.setProperty('--safe-left','\(left)px');})();"
        wv.evaluateJavaScript(js, completionHandler: nil)
    }

    func setViewport(mode: Int32, rect: CGRect) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let pv = self.hostView, let superview = pv.superview else { return }
            switch mode {
            case 1: // Play
                pv.frame = superview.bounds
                pv.layer.cornerRadius = 0
                pv.layer.masksToBounds = false
                pv.isHidden = false
                self.metalUpscaler?.setViewportActive(!self.currentAudioOnly)
            case 2: // MiniPlayer
                pv.frame = rect.width > 1 && rect.height > 1 ? rect : superview.bounds
                pv.layer.cornerRadius = 12
                pv.layer.masksToBounds = true
                pv.isHidden = false
                self.metalUpscaler?.setViewportActive(!self.currentAudioOnly)
            default: // Browse
                pv.isHidden = true
                self.metalUpscaler?.setViewportActive(false)
            }
            self.syncWebViewLayoutAndSafeArea(force: true)
        }
    }

    // MARK: - Media Lifecycle

    func load(json: String) {
        guard let data = json.data(using: .utf8),
              let payload = try? JSONDecoder().decode(LoadPayload.self, from: data)
        else { return }

        DispatchQueue.main.async { [weak self] in
            self?.loadOnMain(payload)
        }
    }

    private func loadOnMain(_ payload: LoadPayload) {
        cleanupItemObservers()

        let url: URL
        if payload.url.hasPrefix("/") {
            url = URL(fileURLWithPath: payload.url)
        } else if let parsed = URL(string: payload.url) {
            url = parsed
        } else {
            emitEvent(["kind": "endFile", "reason": "error", "error": "Invalid media URL"])
            return
        }

        currentPath = payload.url
        currentTitle = payload.title
        currentSubtitle = payload.subtitle ?? ""
        currentAudioOnly = payload.audioOnly
        desiredSpeed = Float(max(0.25, min(4.0, payload.speed ?? 1.0)))
        pendingStartPosition = (payload.startPosition ?? 0) > 0.5 ? payload.startPosition : nil
        sentReadyForCurrentItem = false
        audioGroup = nil
        subGroup = nil
        audioOptions = []
        subOptions = []

        activateAudioSession(audioOnly: payload.audioOnly)

        var headerMap: [String: String] = [:]
        for pair in payload.headers where pair.count == 2 {
            headerMap[pair[0]] = pair[1]
        }

        let assetOptions: [String: Any]? = headerMap.isEmpty
            ? nil
            : ["AVURLAssetHTTPHeaderFieldsKey": headerMap]
        let asset = AVURLAsset(url: url, options: assetOptions)
        let item = AVPlayerItem(asset: asset)

        statusObservation = item.observe(\.status, options: [.new, .initial]) { [weak self] observed, _ in
            DispatchQueue.main.async {
                self?.handleItemStatus(observed)
            }
        }

        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak self] _ in
            guard let self else { return }
            UIApplication.shared.isIdleTimerDisabled = false
            self.emitEvent(["kind": "endFile", "reason": "eof"])
        }

        player.replaceCurrentItem(with: item)
        if !payload.audioOnly {
            metalUpscaler?.attach(to: item)
            hostView?.isHidden = false
            metalUpscaler?.setViewportActive(true)
        } else {
            metalUpscaler?.stop()
            metalUpscaler?.setViewportActive(false)
        }
        if #available(iOS 16.0, *) {
            player.defaultRate = desiredSpeed
        }
        updateNowPlayingMetadata(
            title: payload.title,
            subtitle: payload.subtitle ?? "",
            artworkUrl: payload.artworkUrl ?? ""
        )
        player.playImmediately(atRate: desiredSpeed)
    }

    private func handleItemStatus(_ item: AVPlayerItem) {
        switch item.status {
        case .readyToPlay:
            guard !sentReadyForCurrentItem else { return }
            sentReadyForCurrentItem = true

            emitEvent([
                "kind": "fileLoaded",
                "path": currentPath,
                "title": currentTitle,
            ])

            let size = item.presentationSize
            if size.width > 0 && size.height > 0 {
                emitEvent([
                    "kind": "dimensions",
                    "width": Int(size.width.rounded()),
                    "height": Int(size.height.rounded()),
                ])
            }

            inspectTracks(for: item)

            if let start = pendingStartPosition, start > 0 {
                pendingStartPosition = nil
                let target = CMTime(seconds: start, preferredTimescale: 600)
                player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
                    guard let self else { return }
                    self.player.playImmediately(atRate: self.desiredSpeed)
                    self.emitEvent(["kind": "playbackReady"])
                    self.pushStateSnapshot()
                }
            } else {
                player.playImmediately(atRate: desiredSpeed)
                emitEvent(["kind": "playbackReady"])
                pushStateSnapshot()
            }

        case .failed:
            let message = item.error?.localizedDescription ?? "AVPlayer failed to load stream"
            UIApplication.shared.isIdleTimerDisabled = false
            emitEvent([
                "kind": "endFile",
                "reason": "error",
                "error": message,
            ])
        default:
            break
        }
    }

    private func inspectTracks(for item: AVPlayerItem) {
        let asset = item.asset
        var trackPayloads: [[String: Any]] = []
        var activeAudioId: Int?
        var activeSubId: Int?

        if let group = audioGroup ?? asset.mediaSelectionGroup(forMediaCharacteristic: .audible) {
            audioGroup = group
            audioOptions = group.options
            let selected = item.currentMediaSelection.selectedMediaOption(in: group)
            for (idx, opt) in audioOptions.enumerated() {
                let id = idx + 1
                let isSel = (opt == selected)
                if isSel { activeAudioId = id }
                trackPayloads.append([
                    "id": id,
                    "trackType": "audio",
                    "title": opt.displayName,
                    "lang": opt.extendedLanguageTag ?? NSNull(),
                    "codec": NSNull(),
                    "selected": isSel,
                    "default": idx == 0,
                    "external": false,
                ])
            }
        }

        if let group = subGroup ?? asset.mediaSelectionGroup(forMediaCharacteristic: .legible) {
            subGroup = group
            subOptions = group.options
            let selected = item.currentMediaSelection.selectedMediaOption(in: group)
            for (idx, opt) in subOptions.enumerated() {
                let id = idx + 1
                let isSel = (opt == selected)
                if isSel {
                    activeSubId = id
                    lastSelectedSubIndex = id
                }
                trackPayloads.append([
                    "id": id,
                    "trackType": "sub",
                    "title": opt.displayName,
                    "lang": opt.extendedLanguageTag ?? NSNull(),
                    "codec": NSNull(),
                    "selected": isSel,
                    "default": false,
                    "external": false,
                ])
            }
        }

        var ev: [String: Any] = [
            "kind": "tracks",
            "tracks": trackPayloads,
        ]
        ev["activeAudioId"] = activeAudioId ?? NSNull()
        ev["activeSubId"] = activeSubId ?? NSNull()
        emitEvent(ev)
    }

    func stop() {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.cleanupItemObservers()
            self.metalUpscaler?.stop()
            self.player.pause()
            self.player.replaceCurrentItem(with: nil)
            self.hostView?.isHidden = true
            UIApplication.shared.isIdleTimerDisabled = false
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        }
    }

    func setPaused(_ paused: Bool) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if paused {
                self.player.pause()
            } else {
                self.player.playImmediately(atRate: self.desiredSpeed)
            }
            self.pushStateSnapshot()
        }
    }

    func togglePause() {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if self.player.timeControlStatus == .paused {
                if let item = self.player.currentItem {
                    let dur = item.duration.seconds
                    let pos = self.player.currentTime().seconds
                    if dur.isFinite && dur > 0 && pos >= dur - 0.5 {
                        self.player.seek(to: .zero)
                    }
                }
                self.player.playImmediately(atRate: self.desiredSpeed)
            } else {
                self.player.pause()
            }
            self.pushStateSnapshot()
        }
    }

    func seekAbsolute(_ seconds: Double) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let clamped = max(0, seconds)
            let target = CMTime(seconds: clamped, preferredTimescale: 600)
            self.player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
                guard let self else { return }
                self.emitEvent(["kind": "seekCompleted", "position": clamped])
                self.refreshNowPlayingInfo()
            }
        }
    }

    func seekRelative(_ delta: Double) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let cur = self.player.currentTime().seconds
            let base = cur.isFinite ? cur : 0
            let dur = self.player.currentItem?.duration.seconds ?? .infinity
            let target = max(0, min(dur.isFinite ? dur : .greatestFiniteMagnitude, base + delta))
            self.seekAbsolute(target)
        }
    }

    func setVolume(_ volume: Double) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.player.volume = Float(max(0, min(1, volume / 100.0)))
            self.pushStateSnapshot()
        }
    }

    func setMuted(_ muted: Bool) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.player.isMuted = muted
            self.pushStateSnapshot()
        }
    }

    func setSpeed(_ speed: Double) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.desiredSpeed = Float(max(0.25, min(4.0, speed)))
            if #available(iOS 16.0, *) {
                self.player.defaultRate = self.desiredSpeed
            }
            if self.player.timeControlStatus != .paused && self.player.rate > 0 {
                self.player.rate = self.desiredSpeed
            }
            self.pushStateSnapshot()
        }
    }

    func setAudioTrack(_ trackId: Int64) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let item = self.player.currentItem,
                  let group = self.audioGroup ?? item.asset.mediaSelectionGroup(forMediaCharacteristic: .audible)
            else { return }
            self.audioGroup = group
            if trackId > 0 && Int(trackId) <= self.audioOptions.count {
                item.select(self.audioOptions[Int(trackId) - 1], in: group)
            } else {
                item.select(nil, in: group)
            }
            self.inspectTracks(for: item)
        }
    }

    func setSubTrack(_ trackId: Int64) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let item = self.player.currentItem,
                  let group = self.subGroup ?? item.asset.mediaSelectionGroup(forMediaCharacteristic: .legible)
            else { return }
            self.subGroup = group
            if trackId > 0 && Int(trackId) <= self.subOptions.count {
                self.lastSelectedSubIndex = Int(trackId)
                if self.subVisible {
                    item.select(self.subOptions[Int(trackId) - 1], in: group)
                }
            } else {
                self.lastSelectedSubIndex = nil
                item.select(nil, in: group)
            }
            self.inspectTracks(for: item)
        }
    }

    func setSubVisibility(_ visible: Bool) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.subVisible = visible
            guard let item = self.player.currentItem,
                  let group = self.subGroup ?? item.asset.mediaSelectionGroup(forMediaCharacteristic: .legible)
            else { return }
            self.subGroup = group
            if visible, let idx = self.lastSelectedSubIndex, idx > 0, idx <= self.subOptions.count {
                item.select(self.subOptions[idx - 1], in: group)
            } else {
                item.select(nil, in: group)
            }
        }
    }

    func setVideoGravity(_ mode: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let pv = self.hostView else { return }
            let fill = (mode == "fill")
            pv.playerLayer.videoGravity = fill ? .resizeAspectFill : .resizeAspect
            self.metalUpscaler?.setFillMode(fill)
        }
    }

    func setUpscale(presetName: String, splitCompare: Bool) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let preset = ZoetMetalUpscaler.Preset(wireValue: presetName)
            self.pendingUpscalePreset = preset
            self.pendingUpscaleSplit = splitCompare
            self.metalUpscaler?.setPreset(preset, splitCompare: splitCompare)
            self.syncUpscaleRuntimeBypass()
        }
    }

    private func currentUpscaleBypassReason() -> String? {
        if isPipActive {
            return "Paused during Picture in Picture"
        }
        if isAirPlayActive {
            return "Paused during AirPlay"
        }
        if isThermalThrottled {
            return "Paused for thermal protection"
        }
        return nil
    }

    private func syncUpscaleRuntimeBypass() {
        let reason = currentUpscaleBypassReason()
        metalUpscaler?.setRuntimeBypassed(reason != nil)
        if reason != lastReportedBypassReason {
            lastReportedBypassReason = reason
            var payload: [String: Any] = ["kind": "upscaleBypass"]
            payload["reason"] = reason ?? NSNull()
            emitEvent(payload)
        }
    }

    private func configureThermalNotifications() {
        let state = ProcessInfo.processInfo.thermalState
        isThermalThrottled = (state == .serious || state == .critical)
        NotificationCenter.default.addObserver(
            forName: ProcessInfo.thermalStateDidChangeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self else { return }
            let s = ProcessInfo.processInfo.thermalState
            self.isThermalThrottled = (s == .serious || s == .critical)
            self.syncUpscaleRuntimeBypass()
        }
    }

    // MARK: - PiP, AirPlay, Orientation, Brightness & Haptics

    func startPip() {
        DispatchQueue.main.async { [weak self] in
            guard let pip = self?.pipController else { return }
            if pip.isPictureInPictureActive {
                pip.stopPictureInPicture()
            } else if pip.isPictureInPicturePossible {
                pip.startPictureInPicture()
            }
        }
    }

    func showAirplay() {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if self.airplayPicker == nil {
                let picker = AVRoutePickerView(frame: .zero)
                picker.isHidden = true
                self.webView?.superview?.addSubview(picker)
                self.airplayPicker = picker
            }
            if let btn = self.airplayPicker?.subviews.compactMap({ $0 as? UIButton }).first {
                btn.sendActions(for: .touchUpInside)
            }
        }
    }

    func setOrientation(_ mode: String) {
        DispatchQueue.main.async { [weak self] in
            let mask: UIInterfaceOrientationMask
            switch mode {
            case "landscape": mask = .landscape
            case "portrait": mask = .portrait
            default: mask = .allButUpsideDown
            }
            if #available(iOS 16.0, *) {
                for scene in UIApplication.shared.connectedScenes {
                    if let ws = scene as? UIWindowScene {
                        ws.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { _ in }
                    }
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
                self?.syncWebViewLayoutAndSafeArea(force: true)
            }
        }
    }

    func setBrightness(_ value: Double) {
        DispatchQueue.main.async {
            UIScreen.main.brightness = CGFloat(max(0.0, min(1.0, value)))
        }
    }

    func getBrightness() -> Double {
        if Thread.isMainThread {
            return Double(UIScreen.main.brightness)
        }
        var result: Double = 0.5
        DispatchQueue.main.sync {
            result = Double(UIScreen.main.brightness)
        }
        return result
    }

    func haptic(_ style: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            switch style {
            case "medium":
                self.mediumHaptic.impactOccurred()
                self.mediumHaptic.prepare()
            case "selection":
                self.selectionHaptic.selectionChanged()
                self.selectionHaptic.prepare()
            default:
                self.lightHaptic.impactOccurred()
                self.lightHaptic.prepare()
            }
        }
    }

    // MARK: - Now Playing & Remote Commands

    func updateNowPlayingMetadata(title: String, subtitle: String, artworkUrl: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if !title.isEmpty { self.currentTitle = title }
            self.currentSubtitle = subtitle

            if artworkUrl != self.currentArtworkUrl {
                self.currentArtworkUrl = artworkUrl
                self.currentArtwork = nil
                if !artworkUrl.isEmpty, let url = URL(string: artworkUrl) {
                    let expectedUrl = artworkUrl
                    URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
                        guard let self, let data, let img = UIImage(data: data) else { return }
                        let art = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
                        DispatchQueue.main.async {
                            guard self.currentArtworkUrl == expectedUrl else { return }
                            self.currentArtwork = art
                            self.refreshNowPlayingInfo()
                        }
                    }.resume()
                }
            }
            self.refreshNowPlayingInfo()
        }
    }

    private func refreshNowPlayingInfo() {
        var displayTitle = currentTitle
        if !currentSubtitle.isEmpty {
            let suffix = " · \(currentSubtitle)"
            if displayTitle.hasSuffix(suffix) {
                displayTitle.removeLast(suffix.count)
            }
        }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: displayTitle,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: max(0, player.currentTime().seconds.isFinite ? player.currentTime().seconds : 0),
            MPNowPlayingInfoPropertyPlaybackRate: player.rate,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: desiredSpeed,
        ]
        if !currentSubtitle.isEmpty {
            info[MPMediaItemPropertyArtist] = currentSubtitle
        }
        if let dur = player.currentItem?.duration.seconds, dur.isFinite, dur > 0 {
            info[MPMediaItemPropertyPlaybackDuration] = dur
        }
        if let art = currentArtwork {
            info[MPMediaItemPropertyArtwork] = art
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func configureRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.isEnabled = true
        center.playCommand.addTarget { [weak self] _ in
            self?.setPaused(false)
            return .success
        }
        center.pauseCommand.isEnabled = true
        center.pauseCommand.addTarget { [weak self] _ in
            self?.setPaused(true)
            return .success
        }
        center.togglePlayPauseCommand.isEnabled = true
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.togglePause()
            return .success
        }
        center.changePlaybackPositionCommand.isEnabled = true
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let ev = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            self?.seekAbsolute(ev.positionTime)
            return .success
        }
        center.skipBackwardCommand.isEnabled = true
        center.skipBackwardCommand.preferredIntervals = [15]
        center.skipBackwardCommand.addTarget { [weak self] event in
            let interval = (event as? MPSkipIntervalCommandEvent)?.interval ?? 15
            self?.seekRelative(-interval)
            return .success
        }
        center.skipForwardCommand.isEnabled = true
        center.skipForwardCommand.preferredIntervals = [30]
        center.skipForwardCommand.addTarget { [weak self] event in
            let interval = (event as? MPSkipIntervalCommandEvent)?.interval ?? 30
            self?.seekRelative(interval)
            return .success
        }
        center.nextTrackCommand.isEnabled = true
        center.nextTrackCommand.addTarget { [weak self] _ in
            self?.emitEvent(["kind": "remoteCommand", "command": "next"])
            return .success
        }
        center.previousTrackCommand.isEnabled = true
        center.previousTrackCommand.addTarget { [weak self] _ in
            self?.emitEvent(["kind": "remoteCommand", "command": "prev"])
            return .success
        }
    }

    private func activateAudioSession(audioOnly: Bool) {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(
                .playback,
                mode: audioOnly ? .spokenAudio : .moviePlayback,
                options: [.allowAirPlay, .allowBluetoothA2DP]
            )
            try session.setActive(true)
        } catch {
            // Non-fatal in Simulator environments without full audio hardware.
        }
    }

    private func configureAudioNotifications() {
        NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: nil,
            queue: .main
        ) { [weak self] note in
            guard let reasonVal = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  let reason = AVAudioSession.RouteChangeReason(rawValue: reasonVal),
                  reason == .oldDeviceUnavailable
            else { return }
            self?.setPaused(true)
        }

        NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: nil,
            queue: .main
        ) { [weak self] note in
            guard let typeVal = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: typeVal)
            else { return }
            if type == .began {
                self?.setPaused(true)
            } else if type == .ended,
                      let optsVal = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt,
                      AVAudioSession.InterruptionOptions(rawValue: optsVal).contains(.shouldResume)
            {
                self?.setPaused(false)
            }
        }
    }

    // MARK: - Player Observations

    private func observePlayer() {
        let interval = CMTime(seconds: 0.1, preferredTimescale: 600)
        timeObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
            guard let self, let item = self.player.currentItem else { return }
            let pos = time.seconds.isFinite ? max(0, time.seconds) : 0
            let dur = item.duration.seconds.isFinite ? max(0, item.duration.seconds) : 0
            var cacheEnd = pos
            if let lastRange = item.loadedTimeRanges.last?.timeRangeValue {
                let end = (lastRange.start + lastRange.duration).seconds
                if end.isFinite { cacheEnd = max(pos, end) }
            }
            let paused = self.player.timeControlStatus == .paused
            let buffering = self.player.timeControlStatus == .waitingToPlayAtSpecifiedRate
            self.emitEvent([
                "kind": "progress",
                "position": pos,
                "duration": dur,
                "cacheTime": cacheEnd,
                "paused": paused,
                "buffering": buffering,
            ])
        }

        rateObservation = player.observe(\.rate, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async { self?.pushStateSnapshot() }
        }
        timeControlObservation = player.observe(\.timeControlStatus, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async { self?.pushStateSnapshot() }
        }
        externalPlaybackObservation = player.observe(\.isExternalPlaybackActive, options: [.new, .initial]) { [weak self] observed, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                self.isAirPlayActive = observed.isExternalPlaybackActive
                self.syncUpscaleRuntimeBypass()
            }
        }
    }

    private func pushStateSnapshot() {
        let buffering = player.timeControlStatus == .waitingToPlayAtSpecifiedRate
        let paused = player.timeControlStatus == .paused
        UIApplication.shared.isIdleTimerDisabled = (!currentAudioOnly && !paused && player.currentItem != nil)
        let pos = player.currentTime().seconds
        let dur = player.currentItem?.duration.seconds ?? 0
        var ev: [String: Any] = [
            "kind": "state",
            "paused": paused,
            "buffering": buffering,
            "eofReached": false,
            "speed": Double(desiredSpeed),
            "volume": Double(player.volume * 100.0),
            "muted": player.isMuted,
        ]
        if pos.isFinite { ev["position"] = max(0, pos) }
        if dur.isFinite && dur > 0 { ev["duration"] = dur }
        emitEvent(ev)
        refreshNowPlayingInfo()
    }

    private func cleanupItemObservers() {
        statusObservation?.invalidate()
        statusObservation = nil
        if let obs = endObserver {
            NotificationCenter.default.removeObserver(obs)
            endObserver = nil
        }
    }

    // MARK: - AVPictureInPictureControllerDelegate

    func pictureInPictureControllerWillStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        isPipActive = true
        syncUpscaleRuntimeBypass()
    }

    func pictureInPictureControllerDidStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        isPipActive = true
        syncUpscaleRuntimeBypass()
        emitEvent(["kind": "pipChanged", "active": true])
    }

    func pictureInPictureControllerDidStopPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
        isPipActive = false
        syncUpscaleRuntimeBypass()
        emitEvent(["kind": "pipChanged", "active": false])
    }

    // MARK: - Event Serialization to Rust

    private func emitEvent(_ dict: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: dict),
              let str = String(data: data, encoding: .utf8)
        else { return }
        str.withCString { cStr in
            zoet_ios_player_emit_event(cStr)
        }
    }
}

// MARK: - C FFI Exports called by Rust `ios_player.rs`

@_cdecl("zoet_ios_attach_webview")
public func zoet_ios_attach_webview(_ webviewPtr: UnsafeMutableRawPointer?) {
    guard let ptr = webviewPtr else { return }
    ZoetIosPlayerController.shared.attachWebView(ptr)
}

@_cdecl("zoet_ios_set_viewport")
public func zoet_ios_set_viewport(_ mode: Int32, _ x: Double, _ y: Double, _ width: Double, _ height: Double) {
    ZoetIosPlayerController.shared.setViewport(mode: mode, rect: CGRect(x: x, y: y, width: width, height: height))
}

@_cdecl("zoet_ios_player_load")
public func zoet_ios_player_load(_ jsonPtr: UnsafePointer<CChar>?) {
    guard let ptr = jsonPtr else { return }
    ZoetIosPlayerController.shared.load(json: String(cString: ptr))
}

@_cdecl("zoet_ios_player_stop")
public func zoet_ios_player_stop() {
    ZoetIosPlayerController.shared.stop()
}

@_cdecl("zoet_ios_player_set_paused")
public func zoet_ios_player_set_paused(_ paused: Bool) {
    ZoetIosPlayerController.shared.setPaused(paused)
}

@_cdecl("zoet_ios_player_toggle_pause")
public func zoet_ios_player_toggle_pause() {
    ZoetIosPlayerController.shared.togglePause()
}

@_cdecl("zoet_ios_player_seek_absolute")
public func zoet_ios_player_seek_absolute(_ seconds: Double) {
    ZoetIosPlayerController.shared.seekAbsolute(seconds)
}

@_cdecl("zoet_ios_player_seek_relative")
public func zoet_ios_player_seek_relative(_ delta: Double) {
    ZoetIosPlayerController.shared.seekRelative(delta)
}

@_cdecl("zoet_ios_player_set_volume")
public func zoet_ios_player_set_volume(_ volume: Double) {
    ZoetIosPlayerController.shared.setVolume(volume)
}

@_cdecl("zoet_ios_player_set_muted")
public func zoet_ios_player_set_muted(_ muted: Bool) {
    ZoetIosPlayerController.shared.setMuted(muted)
}

@_cdecl("zoet_ios_player_set_speed")
public func zoet_ios_player_set_speed(_ speed: Double) {
    ZoetIosPlayerController.shared.setSpeed(speed)
}

@_cdecl("zoet_ios_player_set_audio_track")
public func zoet_ios_player_set_audio_track(_ trackId: Int64) {
    ZoetIosPlayerController.shared.setAudioTrack(trackId)
}

@_cdecl("zoet_ios_player_set_sub_track")
public func zoet_ios_player_set_sub_track(_ trackId: Int64) {
    ZoetIosPlayerController.shared.setSubTrack(trackId)
}

@_cdecl("zoet_ios_player_set_sub_visibility")
public func zoet_ios_player_set_sub_visibility(_ visible: Bool) {
    ZoetIosPlayerController.shared.setSubVisibility(visible)
}

@_cdecl("zoet_ios_player_set_video_gravity")
public func zoet_ios_player_set_video_gravity(_ gravityPtr: UnsafePointer<CChar>?) {
    let mode = gravityPtr.map { String(cString: $0) } ?? "fit"
    ZoetIosPlayerController.shared.setVideoGravity(mode)
}

@_cdecl("zoet_ios_player_start_pip")
public func zoet_ios_player_start_pip() {
    ZoetIosPlayerController.shared.startPip()
}

@_cdecl("zoet_ios_player_show_airplay")
public func zoet_ios_player_show_airplay() {
    ZoetIosPlayerController.shared.showAirplay()
}

@_cdecl("zoet_ios_player_set_orientation")
public func zoet_ios_player_set_orientation(_ modePtr: UnsafePointer<CChar>?) {
    let mode = modePtr.map { String(cString: $0) } ?? "auto"
    ZoetIosPlayerController.shared.setOrientation(mode)
}

@_cdecl("zoet_ios_player_set_brightness")
public func zoet_ios_player_set_brightness(_ value: Double) {
    ZoetIosPlayerController.shared.setBrightness(value)
}

@_cdecl("zoet_ios_player_get_brightness")
public func zoet_ios_player_get_brightness() -> Double {
    ZoetIosPlayerController.shared.getBrightness()
}

@_cdecl("zoet_ios_player_haptic")
public func zoet_ios_player_haptic(_ stylePtr: UnsafePointer<CChar>?) {
    let style = stylePtr.map { String(cString: $0) } ?? "light"
    ZoetIosPlayerController.shared.haptic(style)
}

@_cdecl("zoet_ios_player_set_now_playing")
public func zoet_ios_player_set_now_playing(
    _ titlePtr: UnsafePointer<CChar>?,
    _ subtitlePtr: UnsafePointer<CChar>?,
    _ artworkPtr: UnsafePointer<CChar>?
) {
    let title = titlePtr.map { String(cString: $0) } ?? ""
    let subtitle = subtitlePtr.map { String(cString: $0) } ?? ""
    let artwork = artworkPtr.map { String(cString: $0) } ?? ""
    ZoetIosPlayerController.shared.updateNowPlayingMetadata(
        title: title,
        subtitle: subtitle,
        artworkUrl: artwork
    )
}

@_cdecl("zoet_ios_player_set_upscale")
public func zoet_ios_player_set_upscale(_ presetPtr: UnsafePointer<CChar>?, _ splitCompare: Bool) {
    let preset = presetPtr.map { String(cString: $0) } ?? "off"
    ZoetIosPlayerController.shared.setUpscale(presetName: preset, splitCompare: splitCompare)
}

@_cdecl("zoet_ios_bootstrap")
public func zoet_ios_bootstrap() {
    _ = ZoetIosPlayerController.shared
    var table = ZoetIosVTable(
        attach_webview: zoet_ios_attach_webview,
        set_viewport: zoet_ios_set_viewport,
        load: zoet_ios_player_load,
        stop: zoet_ios_player_stop,
        set_paused: zoet_ios_player_set_paused,
        toggle_pause: zoet_ios_player_toggle_pause,
        seek_absolute: zoet_ios_player_seek_absolute,
        seek_relative: zoet_ios_player_seek_relative,
        set_volume: zoet_ios_player_set_volume,
        set_muted: zoet_ios_player_set_muted,
        set_speed: zoet_ios_player_set_speed,
        set_audio_track: zoet_ios_player_set_audio_track,
        set_sub_track: zoet_ios_player_set_sub_track,
        set_sub_visibility: zoet_ios_player_set_sub_visibility,
        set_video_gravity: zoet_ios_player_set_video_gravity,
        start_pip: zoet_ios_player_start_pip,
        show_airplay: zoet_ios_player_show_airplay,
        set_orientation: zoet_ios_player_set_orientation,
        set_brightness: zoet_ios_player_set_brightness,
        get_brightness: zoet_ios_player_get_brightness,
        haptic: zoet_ios_player_haptic,
        set_now_playing: zoet_ios_player_set_now_playing,
        set_upscale: zoet_ios_player_set_upscale
    )
    withUnsafePointer(to: &table) { ptr in
        zoet_ios_register_vtable(ptr)
    }
}
