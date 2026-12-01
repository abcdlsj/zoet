import Foundation
import Libmpv
import QuartzCore
import UIKit

/// `CAMetalLayer` subclass with MoltenVK / iOS EDR guards recommended by MPVKit.
final class ZoetMetalLayer: CAMetalLayer {
    /// MoltenVK occasionally shrinks `drawableSize` to 1x1 to force presentation;
    /// ignoring degenerate sizes prevents black flashes on orientation/layout changes.
    override var drawableSize: CGSize {
        get { super.drawableSize }
        set {
            if Int(newValue.width) > 1 && Int(newValue.height) > 1 {
                super.drawableSize = newValue
            }
        }
    }

    /// EDR activation only takes effect when mutated on the main thread.
    /// Dispatch asynchronously when off-main to avoid deadlocking against `mpvQueue.sync`
    /// during app backgrounding.
    @available(iOS 16.0, *)
    override var wantsExtendedDynamicRangeContent: Bool {
        get { super.wantsExtendedDynamicRangeContent }
        set {
            if Thread.isMainThread {
                super.wantsExtendedDynamicRangeContent = newValue
            } else {
                DispatchQueue.main.async {
                    super.wantsExtendedDynamicRangeContent = newValue
                }
            }
        }
    }
}

/// UIKit container whose backing layer is `ZoetMetalLayer`, mounted beneath the transparent `WKWebView`.
final class MpvHostView: UIView {
    override class var layerClass: AnyClass { ZoetMetalLayer.self }
    var metalLayer: ZoetMetalLayer { layer as! ZoetMetalLayer }
    var onDrawableSizeChanged: ((CGSize) -> Void)?

    private var lastDrawableSize: CGSize = .zero

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        isUserInteractionEnabled = false
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        metalLayer.contentsScale = UIScreen.main.nativeScale
        metalLayer.framebufferOnly = true
        metalLayer.backgroundColor = UIColor.black.cgColor
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let scale = window?.screen.nativeScale ?? UIScreen.main.nativeScale
        let w = (bounds.width * scale).rounded()
        let h = (bounds.height * scale).rounded()
        guard w > 1 && h > 1 else { return }

        let newSize = CGSize(width: w, height: h)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        metalLayer.contentsScale = scale
        metalLayer.drawableSize = newSize
        CATransaction.commit()

        if abs(newSize.width - lastDrawableSize.width) > 1
            || abs(newSize.height - lastDrawableSize.height) > 1
        {
            lastDrawableSize = newSize
            onDrawableSizeChanged?(newSize)
        }
    }
}

struct MpvLoadRequest {
    let url: String
    let headers: [[String]]
    let title: String
    let startPosition: Double?
    let speed: Double?
    let audioTrackId: Int64?
    let subtitleTrackId: Int64?
}

private struct PendingExternalSub {
    let url: String
    let title: String
    let lang: String
    let select: Bool
}

/// Native iOS `libmpv` video engine backed by `MPVKit` (`vo=gpu-next` + MoltenVK/Metal + VideoToolbox).
///
/// Design invariants:
/// - Lazily initializes `mpv` on first video load so Browse Mode and audio-only Podcasts
///   incur zero Vulkan/MoltenVK memory overhead.
/// - Serializes all `mpv_*` FFI calls on `mpvQueue` so UIKit main thread never blocks.
/// - Disables video output (`vid=no`) while the app is backgrounded so iOS never kills
///   the process for submitting Metal work in the background.
final class ZoetMpvBackend {
    let hostView: MpvHostView

    var onEmitEvent: (([String: Any]) -> Void)?
    var onStateUpdated: (() -> Void)?

    private let mpvQueue = DispatchQueue(label: "dev.zoet.ios-mpv", qos: .userInitiated)
    private var mpv: OpaquePointer?
    private let wakeupLock = NSLock()
    private var drainScheduled: Bool = false

    // Playback state owned on `mpvQueue`.
    private var currentPath: String = ""
    private var currentTitle: String = ""
    private var currentPosition: Double = 0
    private var currentDuration: Double = 0
    private var currentCacheDuration: Double = 0
    private var currentPaused: Bool = false
    private var currentBuffering: Bool = false
    private var currentEof: Bool = false
    private var currentSpeed: Double = 1.0
    private var currentVolume: Double = 100.0
    private var currentMuted: Bool = false
    private var currentWidth: Int = 0
    private var currentHeight: Int = 0
    private var lastEmittedWidth: Int = 0
    private var lastEmittedHeight: Int = 0

    private var fileLoaded: Bool = false
    private var playbackRestarted: Bool = false
    private var voConfigured: Bool = false
    private var readyEmitted: Bool = false
    private var initialTimePos: Double?
    private var tlsVerify: Bool = true
    private var desiredGlslShaders: String = ""
    private var desiredDeband: Bool = false
    private var desiredFillMode: Bool = false
    private var pendingExternalSubs: [PendingExternalSub] = []
    private var lastErrorLogLine: String?
    private var lastProgressEmitTime: CFTimeInterval = 0

    // Surface resize coordination: upstream MPVKit's `context_moltenvk.m` only reads
    // `layer.drawableSize` inside `moltenvk_reconfig` and returns `VO_NOTIMPL` from
    // `moltenvk_control`, so orientation/bounds changes require nudging `vo_reconfig2`.
    private var pendingResizeWorkItem: DispatchWorkItem?
    private var pendingCropRestore: Bool = false
    private var latestDrawableSize: CGSize = .zero
    private var lastAppliedDrawableSize: CGSize = .zero

    // Background Metal safety state.
    private var vidDisabledForBackground: Bool = false
    private var backgroundObservers: [NSObjectProtocol] = []

    // Snapshot cache for synchronous Now Playing reads on main thread.
    private let metaLock = NSLock()
    private var cachedPosition: Double = 0
    private var cachedDuration: Double = 0
    private var cachedRate: Float = 0

    init(frame: CGRect) {
        self.hostView = MpvHostView(frame: frame)
        self.hostView.isHidden = true
        self.hostView.onDrawableSizeChanged = { [weak self] size in
            self?.scheduleSurfaceReconfig(for: size)
        }
        registerLifecycleObservers()
    }

    deinit {
        for obs in backgroundObservers {
            NotificationCenter.default.removeObserver(obs)
        }
        backgroundObservers.removeAll()
        if let handle = mpv {
            mpv_set_wakeup_callback(handle, nil, nil)
            mpv_terminate_destroy(handle)
            mpv = nil
        }
    }

    func nowPlayingSnapshot() -> (position: Double, duration: Double, rate: Float) {
        metaLock.lock()
        defer { metaLock.unlock() }
        return (cachedPosition, cachedDuration, cachedRate)
    }

    // MARK: - Playback Control

    func load(_ req: MpvLoadRequest) {
        // Ensure `drawableSize` matches current bounds before libmpv creates/reconfigs the surface.
        hostView.layoutIfNeeded()
        let initialDrawableSize = hostView.metalLayer.drawableSize
        // Capture metal layer pointer on main thread before dispatching to `mpvQueue`.
        let layerPtr = Unmanaged.passUnretained(hostView.metalLayer).toOpaque()
        let wid = Int64(Int(bitPattern: layerPtr))

        mpvQueue.async { [weak self] in
            guard let self else { return }
            guard self.ensureInitializedOnQueue(wid: wid) else {
                self.emitEvent([
                    "kind": "endFile",
                    "reason": "error",
                    "error": "Failed to initialize libmpv engine",
                ])
                return
            }

            self.pendingResizeWorkItem?.cancel()
            self.pendingResizeWorkItem = nil
            self.pendingCropRestore = false
            self.latestDrawableSize = initialDrawableSize
            self.lastAppliedDrawableSize = initialDrawableSize
            self.setStringOnQueue("video-crop", "")

            self.currentPath = req.url
            self.currentTitle = req.title
            self.currentPosition = max(0, req.startPosition ?? 0)
            self.currentDuration = 0
            self.currentCacheDuration = 0
            self.currentPaused = false
            self.currentBuffering = false
            self.currentEof = false
            self.currentWidth = 0
            self.currentHeight = 0
            self.lastEmittedWidth = 0
            self.lastEmittedHeight = 0
            self.fileLoaded = false
            self.playbackRestarted = false
            self.voConfigured = false
            self.readyEmitted = false
            self.initialTimePos = nil
            self.pendingExternalSubs.removeAll()
            self.lastErrorLogLine = nil
            self.vidDisabledForBackground = false
            self.updateMetaCache()

            self.setHttpHeadersOnQueue(req.headers)
            self.setFlagOnQueue("tls-verify", self.tlsVerify)
            self.setStringOnQueue("vid", "auto")

            if let start = req.startPosition, start > 0.5 {
                self.setStringOnQueue("start", String(format: "%.3f", start))
            } else {
                self.setStringOnQueue("start", "none")
            }

            let speed = max(0.25, min(4.0, req.speed ?? 1.0))
            self.currentSpeed = speed
            self.setDoubleOnQueue("speed", speed)

            if let aid = req.audioTrackId {
                self.setStringOnQueue("aid", aid > 0 ? String(aid) : "no")
            } else {
                self.setStringOnQueue("aid", "auto")
            }

            if let sid = req.subtitleTrackId {
                self.setStringOnQueue("sid", sid > 0 ? String(sid) : "no")
            } else {
                self.setStringOnQueue("sid", "auto")
            }

            self.setStringOnQueue("glsl-shaders", self.desiredGlslShaders)
            self.setFlagOnQueue("deband", self.desiredDeband)
            self.setDoubleOnQueue("panscan", self.desiredFillMode ? 1.0 : 0.0)
            self.setFlagOnQueue("pause", false)

            self.commandOnQueue(["loadfile", req.url, "replace"])
        }
    }

    func stop() {
        mpvQueue.async { [weak self] in
            guard let self else { return }
            self.fileLoaded = false
            self.readyEmitted = false
            self.pendingExternalSubs.removeAll()
            self.currentPath = ""
            self.currentPaused = false
            self.currentPosition = 0
            self.currentDuration = 0
            self.updateMetaCache()
            if self.mpv != nil {
                self.commandOnQueue(["stop"])
            }
        }
    }

    func setPaused(_ paused: Bool) {
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil else { return }
            self.setFlagOnQueue("pause", paused)
        }
    }

    func togglePause() {
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil else { return }
            if self.currentEof && self.currentPaused {
                self.commandOnQueue(["seek", "0", "absolute", "exact"])
                self.setFlagOnQueue("pause", false)
                return
            }
            self.setFlagOnQueue("pause", !self.currentPaused)
        }
    }

    func seekAbsolute(_ seconds: Double) {
        let clamped = max(0, seconds)
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil else { return }
            self.commandOnQueue(["seek", String(format: "%.3f", clamped), "absolute"])
        }
    }

    func seekRelative(_ delta: Double) {
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil else { return }
            self.commandOnQueue(["seek", String(format: "%.3f", delta), "relative"])
        }
    }

    func setVolume(_ volume: Double) {
        let clamped = max(0, min(200, volume))
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil else { return }
            self.setDoubleOnQueue("volume", clamped)
        }
    }

    func setMuted(_ muted: Bool) {
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil else { return }
            self.setFlagOnQueue("mute", muted)
        }
    }

    func setSpeed(_ speed: Double) {
        let clamped = max(0.25, min(4.0, speed))
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil else { return }
            self.currentSpeed = clamped
            self.setDoubleOnQueue("speed", clamped)
        }
    }

    func setAudioTrack(_ trackId: Int64) {
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil else { return }
            self.setStringOnQueue("aid", trackId > 0 ? String(trackId) : "no")
        }
    }

    func setSubTrack(_ trackId: Int64) {
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil else { return }
            self.setStringOnQueue("sid", trackId > 0 ? String(trackId) : "no")
        }
    }

    func setSubVisibility(_ visible: Bool) {
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil else { return }
            self.setFlagOnQueue("sub-visibility", visible)
        }
    }

    func setSubDelay(_ seconds: Double) {
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil else { return }
            self.setDoubleOnQueue("sub-delay", seconds)
        }
    }

    func setAudioDelay(_ seconds: Double) {
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil else { return }
            self.setDoubleOnQueue("audio-delay", seconds)
        }
    }

    func addExternalSub(url: String, title: String, lang: String, select: Bool) {
        mpvQueue.async { [weak self] in
            guard let self else { return }
            let sub = PendingExternalSub(url: url, title: title, lang: lang, select: select)
            if self.fileLoaded && self.mpv != nil {
                self.applyExternalSubOnQueue(sub)
            } else {
                self.pendingExternalSubs.append(sub)
            }
        }
    }

    func setVideoGravity(_ mode: String) {
        let fill = (mode == "fill")
        mpvQueue.async { [weak self] in
            guard let self else { return }
            self.desiredFillMode = fill
            if self.mpv != nil {
                self.setDoubleOnQueue("panscan", fill ? 1.0 : 0.0)
            }
        }
    }

    func setGlslShaders(_ colonSeparatedPaths: String) {
        mpvQueue.async { [weak self] in
            guard let self else { return }
            self.desiredGlslShaders = colonSeparatedPaths
            if self.mpv != nil {
                self.setStringOnQueue("glsl-shaders", colonSeparatedPaths)
            }
        }
    }

    func setDeband(_ enabled: Bool) {
        mpvQueue.async { [weak self] in
            guard let self else { return }
            self.desiredDeband = enabled
            if self.mpv != nil {
                self.setFlagOnQueue("deband", enabled)
            }
        }
    }

    func setTlsVerify(_ verify: Bool) {
        mpvQueue.async { [weak self] in
            guard let self else { return }
            self.tlsVerify = verify
            if self.mpv != nil {
                self.setFlagOnQueue("tls-verify", verify)
            }
        }
    }

    // MARK: - Initialization & Lifecycle

    private func ensureInitializedOnQueue(wid: Int64) -> Bool {
        if mpv != nil {
            return true
        }
        guard let handle = mpv_create() else {
            return false
        }

        var widValue = wid
        mpv_set_option(handle, "wid", MPV_FORMAT_INT64, &widValue)

        // Core video & audio pipeline for iOS Metal/MoltenVK + VideoToolbox.
        mpv_set_option_string(handle, "vo", "gpu-next")
        mpv_set_option_string(handle, "gpu-api", "vulkan")
        mpv_set_option_string(handle, "gpu-context", "moltenvk")
        mpv_set_option_string(handle, "hwdec", "videotoolbox")
        mpv_set_option_string(handle, "hwdec-codecs", "all")
        mpv_set_option_string(handle, "ao", "audiounit")
        mpv_set_option_string(handle, "video-sync", "audio")
        mpv_set_option_string(handle, "target-colorspace-hint", "yes")
        mpv_set_option_string(handle, "video-rotate", "no")

        // Streaming & memory discipline for iOS.
        mpv_set_option_string(handle, "keep-open", "yes")
        mpv_set_option_string(handle, "idle", "yes")
        mpv_set_option_string(handle, "cache", "yes")
        mpv_set_option_string(handle, "demuxer-max-bytes", "128MiB")
        mpv_set_option_string(handle, "demuxer-max-back-bytes", "32MiB")
        mpv_set_option_string(handle, "demuxer-readahead-secs", "20")
        mpv_set_option_string(handle, "network-timeout", "30")

        // Subtitles & clean headless UI.
        mpv_set_option_string(handle, "subs-match-os-language", "yes")
        mpv_set_option_string(handle, "subs-fallback", "yes")
        mpv_set_option_string(handle, "sub-auto", "fuzzy")
        mpv_set_option_string(handle, "osc", "no")
        mpv_set_option_string(handle, "osd-level", "0")
        mpv_set_option_string(handle, "input-default-bindings", "no")
        mpv_set_option_string(handle, "input-vo-keyboard", "no")
        mpv_set_option_string(handle, "user-agent", "Zoet/0.5.5")

        mpv_request_log_messages(handle, "warn")

        let initStatus = mpv_initialize(handle)
        if initStatus < 0 {
            mpv_terminate_destroy(handle)
            return false
        }

        mpv = handle

        // Observe playback properties driving Rust/HUD state.
        mpv_observe_property(handle, 1, "time-pos", MPV_FORMAT_DOUBLE)
        mpv_observe_property(handle, 2, "duration", MPV_FORMAT_DOUBLE)
        mpv_observe_property(handle, 3, "demuxer-cache-duration", MPV_FORMAT_DOUBLE)
        mpv_observe_property(handle, 4, "pause", MPV_FORMAT_FLAG)
        mpv_observe_property(handle, 5, "paused-for-cache", MPV_FORMAT_FLAG)
        mpv_observe_property(handle, 6, "eof-reached", MPV_FORMAT_FLAG)
        mpv_observe_property(handle, 7, "speed", MPV_FORMAT_DOUBLE)
        mpv_observe_property(handle, 8, "volume", MPV_FORMAT_DOUBLE)
        mpv_observe_property(handle, 9, "mute", MPV_FORMAT_FLAG)
        mpv_observe_property(handle, 10, "dwidth", MPV_FORMAT_INT64)
        mpv_observe_property(handle, 11, "dheight", MPV_FORMAT_INT64)
        mpv_observe_property(handle, 12, "vo-configured", MPV_FORMAT_FLAG)
        mpv_observe_property(handle, 13, "track-list", MPV_FORMAT_STRING)
        mpv_observe_property(handle, 14, "aid", MPV_FORMAT_STRING)
        mpv_observe_property(handle, 15, "sid", MPV_FORMAT_STRING)

        let ctx = Unmanaged.passUnretained(self).toOpaque()
        mpv_set_wakeup_callback(handle, { rawCtx in
            guard let rawCtx else { return }
            let backend = Unmanaged<ZoetMpvBackend>.fromOpaque(rawCtx).takeUnretainedValue()
            backend.scheduleDrain()
        }, ctx)

        return true
    }

    private func registerLifecycleObservers() {
        let resign = NotificationCenter.default.addObserver(
            forName: UIApplication.willResignActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.handleEnterBackground()
        }
        let bg = NotificationCenter.default.addObserver(
            forName: UIApplication.didEnterBackgroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.handleEnterBackground()
        }
        let active = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.handleBecomeActive()
        }
        backgroundObservers = [resign, bg, active]
    }

    private func handleEnterBackground() {
        // Synchronously pause and disable video output so MoltenVK stops encoding Metal
        // command buffers before iOS suspends GPU execution in the background.
        mpvQueue.sync {
            guard mpv != nil, !currentPath.isEmpty, !vidDisabledForBackground else { return }
            vidDisabledForBackground = true
            setFlagOnQueue("pause", true)
            setStringOnQueue("vid", "no")
        }
    }

    private func handleBecomeActive() {
        mpvQueue.async { [weak self] in
            guard let self, self.mpv != nil, self.vidDisabledForBackground else { return }
            self.vidDisabledForBackground = false
            if !self.currentPath.isEmpty {
                self.setStringOnQueue("vid", "auto")
            }
        }
    }

    private func scheduleSurfaceReconfig(for size: CGSize) {
        mpvQueue.async { [weak self] in
            guard let self else { return }
            self.latestDrawableSize = size
            self.pendingResizeWorkItem?.cancel()
            let item = DispatchWorkItem { [weak self] in
                self?.triggerSurfaceReconfigOnQueue()
            }
            self.pendingResizeWorkItem = item
            // Coalesce intermediate bounds steps during iOS rotation animations.
            self.mpvQueue.asyncAfter(deadline: .now() + 0.06, execute: item)
        }
    }

    /// Triggers `vo_reconfig2` -> `moltenvk_reconfig` -> `ra_vk_ctx_resize` without resetting
    /// the hardware decoder by pulsing `video-crop` by 1px (`(w-1)x(h)+0+0`) and restoring `""`
    /// as soon as `MPV_EVENT_VIDEO_RECONFIG` fires. `mp_image_from_av_frame` initializes
    /// `params.crop` to `{0, 0, w, h}`, so subtracting 1px guarantees
    /// `mp_image_params_static_equal` returns `false` and updates `vo->dwidth`/`dheight`,
    /// `p->dst`, and `p->osd_res` to the new `CAMetalLayer.drawableSize`.
    private func triggerSurfaceReconfigOnQueue() {
        guard mpv != nil, fileLoaded, voConfigured, !vidDisabledForBackground else { return }
        guard abs(latestDrawableSize.width - lastAppliedDrawableSize.width) > 1
            || abs(latestDrawableSize.height - lastAppliedDrawableSize.height) > 1
        else { return }

        let w = Int(getInt64OnQueue("width") ?? Int64(currentWidth))
        let h = Int(getInt64OnQueue("height") ?? Int64(currentHeight))
        guard w > 2, h > 2 else { return }

        lastAppliedDrawableSize = latestDrawableSize
        pendingCropRestore = true
        setStringOnQueue("video-crop", "\(w - 1)x\(h)+0+0")
        if currentPaused && !currentEof {
            // While paused, push the current frame through `write_video` so the reconfigured
            // landscape/portrait output renders immediately instead of waiting for resume.
            commandOnQueue(["seek", "0", "relative", "exact"])
        }
    }

    private func syncStreamPropertiesOnQueue() {
        if let dur = getDoubleOnQueue("duration"), dur.isFinite, dur > 0 {
            currentDuration = dur
        }
        if getFlagOnQueue("vo-configured") {
            voConfigured = true
        }
        if !pendingCropRestore {
            if let dw = getInt64OnQueue("dwidth"), dw > 0 {
                currentWidth = Int(dw)
            }
            if let dh = getInt64OnQueue("dheight"), dh > 0 {
                currentHeight = Int(dh)
            }
            maybeEmitDimensionsOnQueue()
        }
    }

    // MARK: - Event Loop

    private func scheduleDrain() {
        wakeupLock.lock()
        let alreadyScheduled = drainScheduled
        drainScheduled = true
        wakeupLock.unlock()
        if alreadyScheduled {
            return
        }
        mpvQueue.async { [weak self] in
            self?.drainEventsOnQueue()
        }
    }

    private func drainEventsOnQueue() {
        while true {
            wakeupLock.lock()
            drainScheduled = false
            wakeupLock.unlock()

            guard let handle = mpv else { return }
            while let evPtr = mpv_wait_event(handle, 0) {
                let ev = evPtr.pointee
                if ev.event_id == MPV_EVENT_NONE {
                    break
                }
                handleEventOnQueue(ev)
                if mpv == nil {
                    return
                }
            }

            wakeupLock.lock()
            let needAnotherPass = drainScheduled
            wakeupLock.unlock()
            if !needAnotherPass {
                return
            }
        }
    }

    private func handleEventOnQueue(_ ev: mpv_event) {
        switch ev.event_id {
        case MPV_EVENT_FILE_LOADED:
            fileLoaded = true
            emitEvent([
                "kind": "fileLoaded",
                "path": currentPath,
                "title": currentTitle,
            ])
            if !pendingExternalSubs.isEmpty {
                let subs = pendingExternalSubs
                pendingExternalSubs.removeAll()
                for sub in subs {
                    applyExternalSubOnQueue(sub)
                }
            }
            syncStreamPropertiesOnQueue()
            emitTrackListOnQueue()
            triggerSurfaceReconfigOnQueue()
            maybeEmitPlaybackReadyOnQueue()

        case MPV_EVENT_VIDEO_RECONFIG:
            if pendingCropRestore {
                pendingCropRestore = false
                setStringOnQueue("video-crop", "")
                if currentPaused && !currentEof {
                    commandOnQueue(["seek", "0", "relative", "exact"])
                }
            } else {
                syncStreamPropertiesOnQueue()
                triggerSurfaceReconfigOnQueue()
                maybeEmitPlaybackReadyOnQueue()
            }

        case MPV_EVENT_PLAYBACK_RESTART:
            playbackRestarted = true
            syncStreamPropertiesOnQueue()
            emitEvent(["kind": "seekCompleted", "position": max(0, currentPosition)])
            triggerSurfaceReconfigOnQueue()
            maybeEmitPlaybackReadyOnQueue()
            emitStateOnQueue()

        case MPV_EVENT_END_FILE:
            guard let data = ev.data else { return }
            let endFile = data.assumingMemoryBound(to: mpv_event_end_file.self).pointee
            let reason = endFile.reason
            fileLoaded = false
            playbackRestarted = false
            readyEmitted = false
            currentBuffering = false

            if reason == MPV_END_FILE_REASON_EOF {
                currentEof = true
                updateMetaCache()
                setIdleTimerDisabled(false)
                emitEvent(["kind": "endFile", "reason": "eof"])
            } else if reason == MPV_END_FILE_REASON_ERROR {
                setIdleTimerDisabled(false)
                let codeMsg = mpv_error_string(endFile.error).map { String(cString: $0) } ?? "Playback error"
                let detail: String
                if let logLine = lastErrorLogLine, !logLine.isEmpty, !logLine.contains(codeMsg) {
                    detail = "\(codeMsg) — \(logLine)"
                } else {
                    detail = lastErrorLogLine ?? codeMsg
                }
                emitEvent([
                    "kind": "endFile",
                    "reason": "error",
                    "error": detail,
                ])
            }

        case MPV_EVENT_PROPERTY_CHANGE:
            guard let data = ev.data else { return }
            let prop = data.assumingMemoryBound(to: mpv_event_property.self).pointee
            guard let namePtr = prop.name else { return }
            let name = String(cString: namePtr)
            handlePropertyChangeOnQueue(name: name, prop: prop)

        case MPV_EVENT_LOG_MESSAGE:
            guard let data = ev.data else { return }
            let msg = data.assumingMemoryBound(to: mpv_event_log_message.self).pointee
            if msg.log_level.rawValue <= MPV_LOG_LEVEL_ERROR.rawValue,
               let textPtr = msg.text
            {
                let text = String(cString: textPtr).trimmingCharacters(in: .whitespacesAndNewlines)
                if !text.isEmpty {
                    lastErrorLogLine = text
                }
            }

        case MPV_EVENT_SHUTDOWN:
            if let handle = mpv {
                mpv_set_wakeup_callback(handle, nil, nil)
                mpv_terminate_destroy(handle)
                mpv = nil
            }

        default:
            break
        }
    }

    private func handlePropertyChangeOnQueue(name: String, prop: mpv_event_property) {
        switch name {
        case "time-pos":
            guard prop.format == MPV_FORMAT_DOUBLE, let ptr = prop.data else { return }
            let pos = ptr.assumingMemoryBound(to: Double.self).pointee
            guard pos.isFinite else { return }
            currentPosition = max(0, pos)
            if fileLoaded && !readyEmitted && !currentBuffering {
                if let first = initialTimePos {
                    if abs(currentPosition - first) > 0.01 {
                        playbackRestarted = true
                        maybeEmitPlaybackReadyOnQueue()
                    }
                } else {
                    initialTimePos = currentPosition
                }
            }
            updateMetaCache()
            emitProgressThrottledOnQueue()

        case "duration":
            guard prop.format == MPV_FORMAT_DOUBLE, let ptr = prop.data else { return }
            let dur = ptr.assumingMemoryBound(to: Double.self).pointee
            if dur.isFinite && dur > 0 {
                currentDuration = dur
                updateMetaCache()
                emitStateOnQueue()
            }

        case "demuxer-cache-duration":
            guard prop.format == MPV_FORMAT_DOUBLE, let ptr = prop.data else { return }
            let cacheDur = ptr.assumingMemoryBound(to: Double.self).pointee
            if cacheDur.isFinite {
                currentCacheDuration = max(0, cacheDur)
                emitProgressThrottledOnQueue()
            }

        case "pause":
            guard prop.format == MPV_FORMAT_FLAG, let ptr = prop.data else { return }
            currentPaused = ptr.assumingMemoryBound(to: Int32.self).pointee != 0
            updateMetaCache()
            setIdleTimerDisabled(!currentPaused && !currentPath.isEmpty)
            emitStateOnQueue()

        case "paused-for-cache":
            guard prop.format == MPV_FORMAT_FLAG, let ptr = prop.data else { return }
            currentBuffering = ptr.assumingMemoryBound(to: Int32.self).pointee != 0
            maybeEmitPlaybackReadyOnQueue()
            emitStateOnQueue()

        case "eof-reached":
            guard prop.format == MPV_FORMAT_FLAG, let ptr = prop.data else { return }
            currentEof = ptr.assumingMemoryBound(to: Int32.self).pointee != 0
            updateMetaCache()
            emitStateOnQueue()

        case "speed":
            guard prop.format == MPV_FORMAT_DOUBLE, let ptr = prop.data else { return }
            let spd = ptr.assumingMemoryBound(to: Double.self).pointee
            if spd.isFinite && spd > 0 {
                currentSpeed = spd
                updateMetaCache()
                emitStateOnQueue()
            }

        case "volume":
            guard prop.format == MPV_FORMAT_DOUBLE, let ptr = prop.data else { return }
            let vol = ptr.assumingMemoryBound(to: Double.self).pointee
            if vol.isFinite {
                currentVolume = max(0, min(200, vol))
                emitStateOnQueue()
            }

        case "mute":
            guard prop.format == MPV_FORMAT_FLAG, let ptr = prop.data else { return }
            currentMuted = ptr.assumingMemoryBound(to: Int32.self).pointee != 0
            emitStateOnQueue()

        case "dwidth":
            guard prop.format == MPV_FORMAT_INT64, let ptr = prop.data else { return }
            currentWidth = Int(max(0, ptr.assumingMemoryBound(to: Int64.self).pointee))
            maybeEmitDimensionsOnQueue()

        case "dheight":
            guard prop.format == MPV_FORMAT_INT64, let ptr = prop.data else { return }
            currentHeight = Int(max(0, ptr.assumingMemoryBound(to: Int64.self).pointee))
            maybeEmitDimensionsOnQueue()

        case "vo-configured":
            guard prop.format == MPV_FORMAT_FLAG, let ptr = prop.data else { return }
            voConfigured = ptr.assumingMemoryBound(to: Int32.self).pointee != 0
            if voConfigured {
                triggerSurfaceReconfigOnQueue()
            }
            maybeEmitPlaybackReadyOnQueue()

        case "track-list", "aid", "sid":
            emitTrackListOnQueue()

        default:
            break
        }
    }

    private func maybeEmitDimensionsOnQueue() {
        guard !pendingCropRestore else { return }
        guard currentWidth > 0, currentHeight > 0 else { return }
        guard currentWidth != lastEmittedWidth || currentHeight != lastEmittedHeight else { return }
        lastEmittedWidth = currentWidth
        lastEmittedHeight = currentHeight
        emitEvent([
            "kind": "dimensions",
            "width": currentWidth,
            "height": currentHeight,
        ])
    }

    private func maybeEmitPlaybackReadyOnQueue() {
        guard !readyEmitted, fileLoaded, playbackRestarted, !currentBuffering, voConfigured else {
            return
        }
        readyEmitted = true
        setIdleTimerDisabled(!currentPaused && !currentPath.isEmpty)
        emitEvent(["kind": "playbackReady"])
        emitStateOnQueue()
    }

    private func emitProgressThrottledOnQueue() {
        let now = CACurrentMediaTime()
        if now - lastProgressEmitTime < 0.08 {
            return
        }
        lastProgressEmitTime = now
        emitEvent([
            "kind": "progress",
            "position": currentPosition,
            "duration": currentDuration,
            "cacheTime": currentPosition + currentCacheDuration,
            "paused": currentPaused,
            "buffering": currentBuffering,
        ])
    }

    private func emitStateOnQueue() {
        var ev: [String: Any] = [
            "kind": "state",
            "paused": currentPaused,
            "buffering": currentBuffering,
            "eofReached": currentEof,
            "speed": currentSpeed,
            "volume": currentVolume,
            "muted": currentMuted,
            "position": currentPosition,
        ]
        if currentDuration > 0 {
            ev["duration"] = currentDuration
        }
        emitEvent(ev)
        onStateUpdated?()
    }

    private func emitTrackListOnQueue() {
        guard let jsonStr = getStringOnQueue("track-list"),
              let data = jsonStr.data(using: .utf8),
              let rawList = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]]
        else { return }

        var tracks: [[String: Any]] = []
        var activeAudioId: Int?
        var activeSubId: Int?

        for entry in rawList {
            guard let id = entry["id"] as? Int,
                  let rawType = entry["type"] as? String
            else { continue }
            let trackType: String
            switch rawType {
            case "video": trackType = "video"
            case "audio": trackType = "audio"
            case "sub": trackType = "sub"
            default: continue
            }
            let selected = (entry["selected"] as? Bool) ?? false
            let isDefault = (entry["default"] as? Bool) ?? false
            let isExternal = (entry["external"] as? Bool) ?? false
            if selected && trackType == "audio" {
                activeAudioId = id
            } else if selected && trackType == "sub" {
                activeSubId = id
            }
            tracks.append([
                "id": id,
                "trackType": trackType,
                "title": entry["title"] as? String ?? NSNull(),
                "lang": entry["lang"] as? String ?? NSNull(),
                "codec": entry["codec"] as? String ?? NSNull(),
                "selected": selected,
                "default": isDefault,
                "external": isExternal,
            ])
        }

        var ev: [String: Any] = [
            "kind": "tracks",
            "tracks": tracks,
        ]
        ev["activeAudioId"] = activeAudioId ?? NSNull()
        ev["activeSubId"] = activeSubId ?? NSNull()
        emitEvent(ev)
    }

    private func applyExternalSubOnQueue(_ sub: PendingExternalSub) {
        let mode = sub.select ? "select" : "auto"
        var args = ["sub-add", sub.url, mode]
        if !sub.title.isEmpty {
            args.append(sub.title)
            if !sub.lang.isEmpty {
                args.append(sub.lang)
            }
        }
        commandOnQueue(args)
    }

    // MARK: - Low-Level libmpv Helpers (mpvQueue only)

    /// Passes HTTP headers as `MPV_FORMAT_NODE_ARRAY` so commas inside values
    /// (such as Emby's `X-Emby-Authorization` header) are preserved intact.
    private func setHttpHeadersOnQueue(_ headers: [[String]]) {
        guard let handle = mpv else { return }
        let formatted: [String] = headers.compactMap { pair in
            guard pair.count == 2 else { return nil }
            return "\(pair[0]): \(pair[1])"
        }
        if formatted.isEmpty {
            setStringOnQueue("http-header-fields", "")
            return
        }

        let cStrings: [UnsafeMutablePointer<CChar>?] = formatted.map { strdup($0) }
        defer {
            for ptr in cStrings {
                if let ptr { free(ptr) }
            }
        }

        var nodes: [mpv_node] = cStrings.compactMap { ptr in
            guard let ptr else { return nil }
            var node = mpv_node()
            node.format = MPV_FORMAT_STRING
            node.u.string = ptr
            return node
        }

        nodes.withUnsafeMutableBufferPointer { buf in
            var list = mpv_node_list(
                num: Int32(buf.count),
                values: buf.baseAddress,
                keys: nil
            )
            withUnsafeMutablePointer(to: &list) { listPtr in
                var root = mpv_node()
                root.format = MPV_FORMAT_NODE_ARRAY
                root.u.list = listPtr
                _ = mpv_set_property(handle, "http-header-fields", MPV_FORMAT_NODE, &root)
            }
        }
    }

    private func setStringOnQueue(_ name: String, _ value: String) {
        guard let handle = mpv else { return }
        value.withCString { cVal in
            _ = mpv_set_property_string(handle, name, cVal)
        }
    }

    private func getStringOnQueue(_ name: String) -> String? {
        guard let handle = mpv, let ptr = mpv_get_property_string(handle, name) else { return nil }
        defer { mpv_free(ptr) }
        return String(cString: ptr)
    }

    private func getFlagOnQueue(_ name: String) -> Bool {
        guard let handle = mpv else { return false }
        var flag: Int32 = 0
        guard mpv_get_property(handle, name, MPV_FORMAT_FLAG, &flag) >= 0 else { return false }
        return flag != 0
    }

    private func getInt64OnQueue(_ name: String) -> Int64? {
        guard let handle = mpv else { return nil }
        var val: Int64 = 0
        guard mpv_get_property(handle, name, MPV_FORMAT_INT64, &val) >= 0 else { return nil }
        return val
    }

    private func getDoubleOnQueue(_ name: String) -> Double? {
        guard let handle = mpv else { return nil }
        var val: Double = 0
        guard mpv_get_property(handle, name, MPV_FORMAT_DOUBLE, &val) >= 0 else { return nil }
        return val
    }

    private func setFlagOnQueue(_ name: String, _ value: Bool) {
        guard let handle = mpv else { return }
        var flag: Int32 = value ? 1 : 0
        _ = mpv_set_property(handle, name, MPV_FORMAT_FLAG, &flag)
    }

    private func setDoubleOnQueue(_ name: String, _ value: Double) {
        guard let handle = mpv else { return }
        var val = value
        _ = mpv_set_property(handle, name, MPV_FORMAT_DOUBLE, &val)
    }

    private func commandOnQueue(_ args: [String]) {
        guard let handle = mpv else { return }
        var cArgs: [UnsafePointer<CChar>?] = args.map { UnsafePointer(strdup($0)) }
        cArgs.append(nil)
        defer {
            for ptr in cArgs where ptr != nil {
                free(UnsafeMutablePointer(mutating: ptr!))
            }
        }
        _ = mpv_command(handle, &cArgs)
    }

    private func updateMetaCache() {
        metaLock.lock()
        cachedPosition = currentPosition
        cachedDuration = currentDuration
        cachedRate = (currentPaused || currentPath.isEmpty) ? 0 : Float(currentSpeed)
        metaLock.unlock()
    }

    private func setIdleTimerDisabled(_ disabled: Bool) {
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = disabled
        }
    }

    private func emitEvent(_ dict: [String: Any]) {
        onEmitEvent?(dict)
    }
}
