import AVFoundation
import CoreVideo
import Metal
import MetalKit
import UIKit
#if canImport(MetalFX)
import MetalFX
#endif

/// Native iOS Metal + MetalFX real-time video super-resolution renderer mounted inside
/// `PlayerHostView` strictly above `AVPlayerLayer`.
///
/// Design invariants:
/// - Completely dormant when `preset == .off` or runtime-bypassed (PiP, AirPlay, thermal
///   throttling, audio-only, or Browse mode): `MTKView` stays hidden, `CADisplayLink` is
///   paused, and intermediate GPU textures / scalers are released so `AVPlayerLayer` runs
///   with zero extra battery overhead.
/// - Smart frame gating: only runs GPU passes when `AVPlayerItemVideoOutput` reports a new
///   decoded frame (e.g. 24 Hz for anime) or when the user changes preset / split-compare
///   while paused (re-rendering the last cached `CVPixelBuffer` instantaneously).
/// - Uses Apple MetalFX (`MTLFXSpatialScaler`) on iOS 16+ devices that support it, with a
///   16-tap Catmull-Rom bicubic Metal compute fallback on iOS 15 or Simulator.
final class ZoetMetalUpscaler: NSObject {
    enum Preset: String {
        case off = "off"
        case animeClean = "animeClean"
        case animeDenoise = "animeDenoise"
        case cinemaSharp = "cinemaSharp"

        init(wireValue: String) {
            self = Preset(rawValue: wireValue) ?? .off
        }
    }

    private struct PresentUniforms {
        var uvScale: SIMD2<Float>
        var uvOffset: SIMD2<Float>
        var sharpness: Float
        var splitCompare: UInt32
        var videoWidthPx: Float
        var _pad: Float
    }

    let view: MTKView

    private let device: MTLDevice
    private let commandQueue: MTLCommandQueue
    private let renderQueue = DispatchQueue(label: "dev.zoet.metal-upscaler", qos: .userInteractive)
    private let inFlightFrame = DispatchSemaphore(value: 1)
    private var textureCache: CVMetalTextureCache?

    private var animeCleanPSO: MTLComputePipelineState?
    private var animeDenoisePSO: MTLComputePipelineState?
    private var bicubicPSO: MTLComputePipelineState?
    private var presentPSO: MTLRenderPipelineState?
    private var pipelinesReady: Bool = false

    private var spatialScalerObj: AnyObject?
    private var spatialScalerKey: (Int, Int, Int, Int)?
    private var sourceEnhancedTex: MTLTexture?
    private var upscaledTex: MTLTexture?

    private var videoOutput: AVPlayerItemVideoOutput?
    private weak var attachedItem: AVPlayerItem?
    private var displayLink: CADisplayLink?
    private var lastPixelBuffer: CVPixelBuffer?
    private var memoryWarningObserver: NSObjectProtocol?

    private var preset: Preset = .off
    private var splitCompare: Bool = false
    private var runtimeBypassed: Bool = false
    private var viewportActive: Bool = false
    private var fillMode: Bool = false
    private var needsRedraw: Bool = false
    private var hasPresentedFirstFrame: Bool = false
    private var renderGeneration: UInt64 = 0

    private static let maxLongEdgePx: Int = 2560

    init?(frame: CGRect) {
        guard let dev = MTLCreateSystemDefaultDevice(),
              let queue = dev.makeCommandQueue()
        else {
            return nil
        }
        self.device = dev
        self.commandQueue = queue

        let mtk = MTKView(frame: frame, device: dev)
        mtk.backgroundColor = .black
        mtk.isOpaque = true
        mtk.isUserInteractionEnabled = false
        mtk.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        mtk.colorPixelFormat = .bgra8Unorm
        mtk.framebufferOnly = true
        mtk.isPaused = true
        mtk.enableSetNeedsDisplay = false
        mtk.autoResizeDrawable = true
        mtk.clearColor = MTLClearColorMake(0, 0, 0, 1)
        mtk.isHidden = true
        if let metalLayer = mtk.layer as? CAMetalLayer {
            metalLayer.presentsWithTransaction = false
            metalLayer.allowsNextDrawableTimeout = true
        }
        self.view = mtk

        super.init()

        var cache: CVMetalTextureCache?
        CVMetalTextureCacheCreate(kCFAllocatorDefault, nil, dev, nil, &cache)
        self.textureCache = cache

        memoryWarningObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.didReceiveMemoryWarningNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self else { return }
            if !self.isEffectivelyActive {
                self.renderQueue.async { [weak self] in
                    self?.releaseAllGpuResourcesOnRenderQueue()
                }
            }
        }

        // Compile inline Metal shaders off the main thread so app startup and first tap never hitch.
        renderQueue.async { [weak self] in
            self?.compilePipelinesOnRenderQueue()
        }
    }

    deinit {
        if let obs = memoryWarningObserver {
            NotificationCenter.default.removeObserver(obs)
        }
        stopDisplayLink()
        detachVideoOutput()
    }

    var isEffectivelyActive: Bool {
        preset != .off && !runtimeBypassed && viewportActive && attachedItem != nil
    }

    func setPreset(_ nextPreset: Preset, splitCompare nextSplit: Bool) {
        let changed = (preset != nextPreset) || (splitCompare != nextSplit)
        preset = nextPreset
        splitCompare = nextSplit
        if changed {
            needsRedraw = true
        }
        syncLifecycle()
    }

    func setRuntimeBypassed(_ bypassed: Bool) {
        guard runtimeBypassed != bypassed else { return }
        runtimeBypassed = bypassed
        if !bypassed {
            needsRedraw = true
        }
        syncLifecycle()
    }

    func setViewportActive(_ active: Bool) {
        guard viewportActive != active else { return }
        viewportActive = active
        if active {
            needsRedraw = true
        }
        syncLifecycle()
    }

    func setFillMode(_ fill: Bool) {
        guard fillMode != fill else { return }
        fillMode = fill
        needsRedraw = true
        if isEffectivelyActive {
            scheduleRenderTick()
        }
    }

    func attach(to item: AVPlayerItem?) {
        detachVideoOutput()
        attachedItem = item
        renderGeneration &+= 1
        hasPresentedFirstFrame = false
        view.isHidden = true
        needsRedraw = true
        renderQueue.async { [weak self] in
            self?.lastPixelBuffer = nil
        }
        syncLifecycle()
    }

    func stop() {
        detachVideoOutput()
        attachedItem = nil
        viewportActive = false
        renderGeneration &+= 1
        hasPresentedFirstFrame = false
        view.isHidden = true
        stopDisplayLink()
        renderQueue.async { [weak self] in
            self?.lastPixelBuffer = nil
            self?.releaseAllGpuResourcesOnRenderQueue()
        }
    }

    // MARK: - Lifecycle & Output Attachment

    private func syncLifecycle() {
        renderGeneration &+= 1
        if isEffectivelyActive {
            ensureVideoOutputAttached()
            startDisplayLink()
            if needsRedraw {
                scheduleRenderTick()
            }
        } else {
            stopDisplayLink()
            view.isHidden = true
            hasPresentedFirstFrame = false
            // Keep the compiled MetalFX spatial scaler warm across quick Off/On toggles
            // within the same playback session; release only transient textures immediately.
            renderQueue.async { [weak self] in
                self?.releaseTransientTexturesOnRenderQueue()
            }
            if attachedItem == nil {
                detachVideoOutput()
            }
        }
    }

    private func ensureVideoOutputAttached() {
        guard let item = attachedItem else { return }
        if videoOutput != nil {
            return
        }
        let attrs: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA),
            kCVPixelBufferMetalCompatibilityKey as String: true,
        ]
        let output = AVPlayerItemVideoOutput(pixelBufferAttributes: attrs)
        output.suppressesPlayerRendering = false
        item.add(output)
        self.videoOutput = output
    }

    private func detachVideoOutput() {
        if let output = videoOutput, let item = attachedItem {
            item.remove(output)
        }
        videoOutput = nil
    }

    private func releaseTransientTexturesOnRenderQueue() {
        sourceEnhancedTex = nil
        upscaledTex = nil
        if let cache = textureCache {
            CVMetalTextureCacheFlush(cache, 0)
        }
    }

    private func releaseAllGpuResourcesOnRenderQueue() {
        releaseTransientTexturesOnRenderQueue()
        spatialScalerObj = nil
        spatialScalerKey = nil
    }

    private func startDisplayLink() {
        if let link = displayLink {
            link.isPaused = false
            return
        }
        let link = CADisplayLink(target: self, selector: #selector(handleDisplayLink))
        if #available(iOS 15.0, *) {
            link.preferredFrameRateRange = CAFrameRateRange(minimum: 24, maximum: 120, preferred: 60)
        }
        link.add(to: .main, forMode: .common)
        displayLink = link
    }

    private func stopDisplayLink() {
        displayLink?.invalidate()
        displayLink = nil
    }

    @objc private func handleDisplayLink() {
        scheduleRenderTick()
    }

    // MARK: - Frame Pull & Off-Main-Thread Metal Rendering

    private func scheduleRenderTick() {
        guard isEffectivelyActive,
              let output = videoOutput,
              let metalLayer = view.layer as? CAMetalLayer
        else { return }

        // Drop tick if the previous GPU frame is still encoding so UI touches never stall.
        guard inFlightFrame.wait(timeout: .now()) == .success else { return }

        let drawableSize = view.drawableSize
        let dstW = Int(drawableSize.width.rounded())
        let dstH = Int(drawableSize.height.rounded())
        guard dstW >= 16, dstH >= 16 else {
            inFlightFrame.signal()
            return
        }

        let currentPreset = preset
        let currentSplit = splitCompare
        let currentFill = fillMode
        let forceRedraw = needsRedraw
        let gen = renderGeneration
        let hostTime = CACurrentMediaTime()
        needsRedraw = false

        renderQueue.async { [weak self] in
            guard let self else { return }
            defer { self.inFlightFrame.signal() }
            self.renderFrameOnRenderQueue(
                output: output,
                metalLayer: metalLayer,
                hostTime: hostTime,
                dstW: dstW,
                dstH: dstH,
                preset: currentPreset,
                splitCompare: currentSplit,
                fillMode: currentFill,
                forceRedraw: forceRedraw,
                generation: gen
            )
        }
    }

    private func renderFrameOnRenderQueue(
        output: AVPlayerItemVideoOutput,
        metalLayer: CAMetalLayer,
        hostTime: CFTimeInterval,
        dstW: Int,
        dstH: Int,
        preset: Preset,
        splitCompare: Bool,
        fillMode: Bool,
        forceRedraw: Bool,
        generation: UInt64
    ) {
        guard pipelinesReady, let presentPSO else { return }

        let itemTime = output.itemTime(forHostTime: hostTime)
        var pixelBuffer: CVPixelBuffer?
        if itemTime.isValid && output.hasNewPixelBuffer(forItemTime: itemTime) {
            if let fresh = output.copyPixelBuffer(forItemTime: itemTime, itemTimeForDisplay: nil) {
                lastPixelBuffer = fresh
                pixelBuffer = fresh
            }
        } else if forceRedraw {
            pixelBuffer = lastPixelBuffer
        }

        guard let buffer = pixelBuffer else { return }
        guard let srcTex = makeMetalTexture(from: buffer) else { return }
        let srcW = srcTex.width
        let srcH = srcTex.height
        guard srcW >= 16, srcH >= 16 else { return }

        let (targetW, targetH) = computeUpscaleDimensions(
            srcW: srcW,
            srcH: srcH,
            dstW: dstW,
            dstH: dstH,
            fill: fillMode
        )

        guard let commandBuffer = commandQueue.makeCommandBuffer() else { return }

        // Stage 1: Optional source-space enhancement (Anime Clean / Anime Denoise + Deband).
        let inputForScale: MTLTexture
        if preset == .animeClean || preset == .animeDenoise,
           let prePSO = (preset == .animeClean ? animeCleanPSO : animeDenoisePSO),
           let enhanced = ensureIntermediateTexture(&sourceEnhancedTex, width: srcW, height: srcH),
           let enc = commandBuffer.makeComputeCommandEncoder()
        {
            enc.setComputePipelineState(prePSO)
            enc.setTexture(srcTex, index: 0)
            enc.setTexture(enhanced, index: 1)
            dispatch2D(encoder: enc, pso: prePSO, width: srcW, height: srcH)
            enc.endEncoding()
            inputForScale = enhanced
        } else {
            inputForScale = srcTex
        }

        // Stage 2: Spatial super-resolution (MetalFX Spatial Scaler on iOS 16+, Catmull-Rom fallback).
        let upscaledResult: MTLTexture
        if let scaledTex = ensureIntermediateTexture(&upscaledTex, width: targetW, height: targetH) {
            if encodeMetalFXSpatialScale(
                commandBuffer: commandBuffer,
                input: inputForScale,
                output: scaledTex
            ) {
                upscaledResult = scaledTex
            } else if let bicubicPSO,
                      let enc = commandBuffer.makeComputeCommandEncoder()
            {
                enc.setComputePipelineState(bicubicPSO)
                enc.setTexture(inputForScale, index: 0)
                enc.setTexture(scaledTex, index: 1)
                dispatch2D(encoder: enc, pso: bicubicPSO, width: targetW, height: targetH)
                enc.endEncoding()
                upscaledResult = scaledTex
            } else {
                upscaledResult = inputForScale
            }
        } else {
            upscaledResult = inputForScale
        }

        // Stage 3: Aspect-matched presentation + output-space CAS + optional live A/B split compare.
        guard let drawable = metalLayer.nextDrawable() else { return }
        let renderPass = MTLRenderPassDescriptor()
        renderPass.colorAttachments[0].texture = drawable.texture
        renderPass.colorAttachments[0].loadAction = .clear
        renderPass.colorAttachments[0].storeAction = .store
        renderPass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 1)

        guard let renderEnc = commandBuffer.makeRenderCommandEncoder(descriptor: renderPass) else {
            return
        }

        let (uvScale, uvOffset, videoWidthPx) = computeAspectTransform(
            srcW: Float(srcW),
            srcH: Float(srcH),
            dstW: Float(drawable.texture.width),
            dstH: Float(drawable.texture.height),
            fill: fillMode
        )

        let sharpness: Float
        switch preset {
        case .cinemaSharp: sharpness = 0.62
        case .animeClean: sharpness = 0.42
        case .animeDenoise: sharpness = 0.24
        case .off: sharpness = 0.0
        }

        var uniforms = PresentUniforms(
            uvScale: uvScale,
            uvOffset: uvOffset,
            sharpness: sharpness,
            splitCompare: splitCompare ? 1 : 0,
            videoWidthPx: videoWidthPx,
            _pad: 0
        )

        renderEnc.setRenderPipelineState(presentPSO)
        renderEnc.setFragmentTexture(srcTex, index: 0)
        renderEnc.setFragmentTexture(upscaledResult, index: 1)
        renderEnc.setFragmentBytes(&uniforms, length: MemoryLayout<PresentUniforms>.stride, index: 0)
        renderEnc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        renderEnc.endEncoding()

        commandBuffer.present(drawable)
        commandBuffer.commit()

        DispatchQueue.main.async { [weak self] in
            guard let self, self.renderGeneration == generation, self.isEffectivelyActive else {
                return
            }
            if !self.hasPresentedFirstFrame {
                self.hasPresentedFirstFrame = true
                self.view.isHidden = false
            }
        }
    }

    // MARK: - MetalFX & Texture Helpers

    private func encodeMetalFXSpatialScale(
        commandBuffer: MTLCommandBuffer,
        input: MTLTexture,
        output: MTLTexture
    ) -> Bool {
        #if canImport(MetalFX)
        if #available(iOS 16.0, *) {
            guard MTLFXSpatialScalerDescriptor.supportsDevice(device) else {
                return false
            }
            let key = (input.width, input.height, output.width, output.height)
            let scaler: MTLFXSpatialScaler
            if let existing = spatialScalerObj as? MTLFXSpatialScaler,
               let existingKey = spatialScalerKey,
               existingKey == key
            {
                scaler = existing
            } else {
                let desc = MTLFXSpatialScalerDescriptor()
                desc.inputWidth = input.width
                desc.inputHeight = input.height
                desc.outputWidth = output.width
                desc.outputHeight = output.height
                desc.colorTextureFormat = .bgra8Unorm
                desc.outputTextureFormat = .bgra8Unorm
                desc.colorProcessingMode = .perceptual
                guard let created = desc.makeSpatialScaler(device: device) else {
                    return false
                }
                spatialScalerObj = created
                spatialScalerKey = key
                scaler = created
            }
            scaler.colorTexture = input
            scaler.outputTexture = output
            scaler.encode(commandBuffer: commandBuffer)
            return true
        }
        #endif
        return false
    }

    private func makeMetalTexture(from pixelBuffer: CVPixelBuffer) -> MTLTexture? {
        guard let cache = textureCache else { return nil }
        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        var cvTex: CVMetalTexture?
        let status = CVMetalTextureCacheCreateTextureFromImage(
            kCFAllocatorDefault,
            cache,
            pixelBuffer,
            nil,
            .bgra8Unorm,
            width,
            height,
            0,
            &cvTex
        )
        guard status == kCVReturnSuccess, let cvTex else { return nil }
        return CVMetalTextureGetTexture(cvTex)
    }

    private func ensureIntermediateTexture(
        _ slot: inout MTLTexture?,
        width: Int,
        height: Int
    ) -> MTLTexture? {
        if let existing = slot, existing.width == width, existing.height == height {
            return existing
        }
        let desc = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .bgra8Unorm,
            width: width,
            height: height,
            mipmapped: false
        )
        desc.usage = [.shaderRead, .shaderWrite, .renderTarget]
        desc.storageMode = .private
        let created = device.makeTexture(descriptor: desc)
        slot = created
        return created
    }

    private func computeUpscaleDimensions(
        srcW: Int,
        srcH: Int,
        dstW: Int,
        dstH: Int,
        fill: Bool
    ) -> (Int, Int) {
        let srcAspect = Double(srcW) / Double(max(1, srcH))
        let dstAspect = Double(dstW) / Double(max(1, dstH))
        var outW: Double
        var outH: Double
        if fill {
            if srcAspect > dstAspect {
                outH = Double(dstH)
                outW = outH * srcAspect
            } else {
                outW = Double(dstW)
                outH = outW / srcAspect
            }
        } else {
            if srcAspect > dstAspect {
                outW = Double(dstW)
                outH = outW / srcAspect
            } else {
                outH = Double(dstH)
                outW = outH * srcAspect
            }
        }

        // Keep scaled size at least source resolution and capped to preserve battery & thermals.
        let minScale = max(1.0, max(outW / Double(srcW), outH / Double(srcH)))
        var w = Int((Double(srcW) * minScale).rounded())
        var h = Int((Double(srcH) * minScale).rounded())
        let longEdge = max(w, h)
        if longEdge > Self.maxLongEdgePx {
            let ratio = Double(Self.maxLongEdgePx) / Double(longEdge)
            w = max(srcW, Int((Double(w) * ratio).rounded()))
            h = max(srcH, Int((Double(h) * ratio).rounded()))
        }
        // Align to even pixel dimensions for MetalFX compatibility.
        w = max(16, (w + 1) & ~1)
        h = max(16, (h + 1) & ~1)
        return (w, h)
    }

    private func computeAspectTransform(
        srcW: Float,
        srcH: Float,
        dstW: Float,
        dstH: Float,
        fill: Bool
    ) -> (SIMD2<Float>, SIMD2<Float>, Float) {
        let srcAspect = srcW / max(1, srcH)
        let dstAspect = dstW / max(1, dstH)
        var scaleX: Float = 1
        var scaleY: Float = 1
        if fill {
            if srcAspect > dstAspect {
                scaleX = dstAspect / srcAspect
            } else {
                scaleY = srcAspect / dstAspect
            }
        } else {
            if srcAspect > dstAspect {
                scaleY = srcAspect / dstAspect
            } else {
                scaleX = dstAspect / srcAspect
            }
        }
        let offset = SIMD2<Float>((1.0 - scaleX) * 0.5, (1.0 - scaleY) * 0.5)
        let videoWidthPx = dstW / max(0.01, scaleX)
        return (SIMD2<Float>(scaleX, scaleY), offset, videoWidthPx)
    }

    private func dispatch2D(
        encoder: MTLComputeCommandEncoder,
        pso: MTLComputePipelineState,
        width: Int,
        height: Int
    ) {
        let tw = max(1, min(16, pso.threadExecutionWidth))
        let th = max(1, min(16, pso.maxTotalThreadsPerThreadgroup / tw))
        let tg = MTLSize(width: tw, height: th, depth: 1)
        let grid = MTLSize(width: (width + tw - 1) / tw, height: (height + th - 1) / th, depth: 1)
        encoder.dispatchThreadgroups(grid, threadsPerThreadgroup: tg)
    }

    // MARK: - Inline Metal Shader Compilation (Off-Main-Thread)

    private func compilePipelinesOnRenderQueue() {
        let options = MTLCompileOptions()
        options.fastMathEnabled = true
        guard let lib = try? device.makeLibrary(source: Self.metalShaderSource, options: options) else {
            return
        }
        if let fn = lib.makeFunction(name: "zoet_prepass_anime_clean") {
            animeCleanPSO = try? device.makeComputePipelineState(function: fn)
        }
        if let fn = lib.makeFunction(name: "zoet_prepass_anime_denoise") {
            animeDenoisePSO = try? device.makeComputePipelineState(function: fn)
        }
        if let fn = lib.makeFunction(name: "zoet_upscale_bicubic") {
            bicubicPSO = try? device.makeComputePipelineState(function: fn)
        }
        if let vfn = lib.makeFunction(name: "zoet_present_vertex"),
           let ffn = lib.makeFunction(name: "zoet_present_fragment")
        {
            let desc = MTLRenderPipelineDescriptor()
            desc.vertexFunction = vfn
            desc.fragmentFunction = ffn
            desc.colorAttachments[0].pixelFormat = .bgra8Unorm
            presentPSO = try? device.makeRenderPipelineState(descriptor: desc)
        }
        pipelinesReady = (presentPSO != nil)
        if pipelinesReady {
            DispatchQueue.main.async { [weak self] in
                guard let self, self.isEffectivelyActive else { return }
                self.needsRedraw = true
                self.scheduleRenderTick()
            }
        }
    }

    private static let metalShaderSource = """
    #include <metal_stdlib>
    using namespace metal;

    static inline float luma(float3 c) {
        return dot(c, float3(0.2126, 0.7152, 0.0722));
    }

    // Preset: Anime Clean — edge-preserving micro-clean + Sobel thin-line darkening & crisp restoration.
    kernel void zoet_prepass_anime_clean(
        texture2d<float, access::read> inTex [[texture(0)]],
        texture2d<float, access::write> outTex [[texture(1)]],
        uint2 gid [[thread_position_in_grid]]
    ) {
        uint w = inTex.get_width();
        uint h = inTex.get_height();
        if (gid.x >= w || gid.y >= h) return;

        int2 p = int2(gid);
        int2 maxP = int2(int(w) - 1, int(h) - 1);

        float3 c  = inTex.read(uint2(p)).rgb;
        float3 tl = inTex.read(uint2(clamp(p + int2(-1, -1), int2(0), maxP))).rgb;
        float3 tc = inTex.read(uint2(clamp(p + int2( 0, -1), int2(0), maxP))).rgb;
        float3 tr = inTex.read(uint2(clamp(p + int2( 1, -1), int2(0), maxP))).rgb;
        float3 ml = inTex.read(uint2(clamp(p + int2(-1,  0), int2(0), maxP))).rgb;
        float3 mr = inTex.read(uint2(clamp(p + int2( 1,  0), int2(0), maxP))).rgb;
        float3 bl = inTex.read(uint2(clamp(p + int2(-1,  1), int2(0), maxP))).rgb;
        float3 bc = inTex.read(uint2(clamp(p + int2( 0,  1), int2(0), maxP))).rgb;
        float3 br = inTex.read(uint2(clamp(p + int2( 1,  1), int2(0), maxP))).rgb;

        float ltl = luma(tl), ltc = luma(tc), ltr = luma(tr);
        float lml = luma(ml), lc  = luma(c),  lmr = luma(mr);
        float lbl = luma(bl), lbc = luma(bc), lbr = luma(br);

        float gx = -ltl - 2.0 * lml - lbl + ltr + 2.0 * lmr + lbr;
        float gy = -ltl - 2.0 * ltc - ltr + lbl + 2.0 * lbc + lbr;
        float grad = sqrt(gx * gx + gy * gy);

        float3 avgCross = (tc + bc + ml + mr) * 0.25;
        float3 localMin = min(c, min(min(tc, bc), min(ml, mr)));
        float3 localMax = max(c, max(max(tc, bc), max(ml, mr)));

        // Subtle anime line darkening where strong edge transitions meet dark outlines.
        float lineMask = smoothstep(0.08, 0.34, grad) * (1.0 - smoothstep(0.18, 0.55, lc));
        float3 sharpened = c + (c - avgCross) * (0.34 * smoothstep(0.05, 0.25, grad));
        sharpened = mix(sharpened, sharpened * 0.88, lineMask * 0.42);
        float3 result = clamp(sharpened, localMin, localMax);
        outTex.write(float4(saturate(result), 1.0), gid);
    }

    // Preset: Anime Denoise — edge-preserving bilateral denoise + gradient debanding + gentle line restore.
    kernel void zoet_prepass_anime_denoise(
        texture2d<float, access::read> inTex [[texture(0)]],
        texture2d<float, access::write> outTex [[texture(1)]],
        uint2 gid [[thread_position_in_grid]]
    ) {
        uint w = inTex.get_width();
        uint h = inTex.get_height();
        if (gid.x >= w || gid.y >= h) return;

        int2 p = int2(gid);
        int2 maxP = int2(int(w) - 1, int(h) - 1);
        float3 center = inTex.read(uint2(p)).rgb;

        // 3x3 edge-preserving bilateral filter tuned for compressed 8-bit anime streams.
        float3 sum = center * 2.0;
        float weightSum = 2.0;
        for (int dy = -1; dy <= 1; dy++) {
            for (int dx = -1; dx <= 1; dx++) {
                if (dx == 0 && dy == 0) continue;
                float3 s = inTex.read(uint2(clamp(p + int2(dx, dy), int2(0), maxP))).rgb;
                float3 diff = s - center;
                float dist2 = dot(diff, diff);
                float spatial = (dx == 0 || dy == 0) ? 1.0 : 0.65;
                float wColor = exp(-dist2 * 115.0);
                float wt = spatial * wColor;
                sum += s * wt;
                weightSum += wt;
            }
        }
        float3 denoised = sum / weightSum;

        // Lightweight 4-tap spatial debanding on low-gradient flat regions (e.g. dark anime skies).
        int2 r = int2(6, 4);
        float3 d1 = inTex.read(uint2(clamp(p + int2( r.x,  r.y), int2(0), maxP))).rgb;
        float3 d2 = inTex.read(uint2(clamp(p + int2(-r.x, -r.y), int2(0), maxP))).rgb;
        float3 d3 = inTex.read(uint2(clamp(p + int2(-r.y,  r.x), int2(0), maxP))).rgb;
        float3 d4 = inTex.read(uint2(clamp(p + int2( r.y, -r.x), int2(0), maxP))).rgb;
        float3 bandAvg = (d1 + d2 + d3 + d4) * 0.25;
        float maxDiff = max(max(length(d1 - denoised), length(d2 - denoised)),
                            max(length(d3 - denoised), length(d4 - denoised)));
        float debandMix = 1.0 - smoothstep(0.025, 0.065, maxDiff);
        float3 debanded = mix(denoised, bandAvg, debandMix * 0.55);

        // Gentle edge restoration so anime linework stays crisp after denoising.
        float3 tc = inTex.read(uint2(clamp(p + int2(0, -1), int2(0), maxP))).rgb;
        float3 bc = inTex.read(uint2(clamp(p + int2(0,  1), int2(0), maxP))).rgb;
        float3 ml = inTex.read(uint2(clamp(p + int2(-1, 0), int2(0), maxP))).rgb;
        float3 mr = inTex.read(uint2(clamp(p + int2( 1, 0), int2(0), maxP))).rgb;
        float3 localMin = min(debanded, min(min(tc, bc), min(ml, mr)));
        float3 localMax = max(debanded, max(max(tc, bc), max(ml, mr)));
        float edge = length((tc - bc)) + length((ml - mr));
        float3 restored = debanded + (debanded - (tc + bc + ml + mr) * 0.25) * (0.22 * smoothstep(0.08, 0.30, edge));

        outTex.write(float4(saturate(clamp(restored, localMin, localMax)), 1.0), gid);
    }

    static inline float4 catmullRomWeights(float t) {
        float t2 = t * t;
        float t3 = t2 * t;
        return float4(
            -0.5 * t + t2 - 0.5 * t3,
             1.0 - 2.5 * t2 + 1.5 * t3,
             0.5 * t + 2.0 * t2 - 1.5 * t3,
            -0.5 * t2 + 0.5 * t3
        );
    }

    // Fallback spatial upscaler (iOS 15 / Simulator): 16-tap Catmull-Rom bicubic with anti-ringing clamp.
    kernel void zoet_upscale_bicubic(
        texture2d<float, access::read> inTex [[texture(0)]],
        texture2d<float, access::write> outTex [[texture(1)]],
        uint2 gid [[thread_position_in_grid]]
    ) {
        uint outW = outTex.get_width();
        uint outH = outTex.get_height();
        if (gid.x >= outW || gid.y >= outH) return;

        int inW = int(inTex.get_width());
        int inH = int(inTex.get_height());
        float2 srcPos = (float2(gid) + 0.5) * float2(float(inW) / float(outW), float(inH) / float(outH)) - 0.5;
        int2 base = int2(floor(srcPos));
        float2 f = srcPos - float2(base);

        float4 wx = catmullRomWeights(f.x);
        float4 wy = catmullRomWeights(f.y);
        int2 maxP = int2(inW - 1, inH - 1);

        float3 color = float3(0.0);
        float3 minC = float3(1.0);
        float3 maxC = float3(0.0);
        for (int j = -1; j <= 2; j++) {
            float3 row = float3(0.0);
            for (int i = -1; i <= 2; i++) {
                float3 s = inTex.read(uint2(clamp(base + int2(i, j), int2(0), maxP))).rgb;
                if (i >= 0 && i <= 1 && j >= 0 && j <= 1) {
                    minC = min(minC, s);
                    maxC = max(maxC, s);
                }
                row += s * wx[i + 1];
            }
            color += row * wy[j + 1];
        }
        // Anti-ringing blend keeps cubic crispness while preventing dark/bright halos.
        float3 clamped = clamp(color, minC, maxC);
        float3 finalC = mix(color, clamped, 0.72);
        outTex.write(float4(saturate(finalC), 1.0), gid);
    }

    struct PresentUniforms {
        float2 uvScale;
        float2 uvOffset;
        float sharpness;
        uint splitCompare;
        float videoWidthPx;
        float _pad;
    };

    struct VertexOut {
        float4 position [[position]];
        float2 uv;
    };

    vertex VertexOut zoet_present_vertex(uint vid [[vertex_id]]) {
        float2 pos[3] = {
            float2(-1.0, -1.0),
            float2( 3.0, -1.0),
            float2(-1.0,  3.0)
        };
        float2 uv[3] = {
            float2(0.0, 1.0),
            float2(2.0, 1.0),
            float2(0.0, -1.0)
        };
        VertexOut out;
        out.position = float4(pos[vid], 0.0, 1.0);
        out.uv = uv[vid];
        return out;
    }

    // FidelityFX-inspired Contrast-Adaptive Sharpening (CAS) in output space.
    static inline float3 applyCAS(texture2d<float> tex, sampler smp, float2 uv, float sharpness) {
        float2 texel = 1.0 / float2(tex.get_width(), tex.get_height());
        float3 b = tex.sample(smp, uv + float2(0.0, -texel.y)).rgb;
        float3 d = tex.sample(smp, uv + float2(-texel.x, 0.0)).rgb;
        float3 e = tex.sample(smp, uv).rgb;
        float3 f = tex.sample(smp, uv + float2(texel.x, 0.0)).rgb;
        float3 h = tex.sample(smp, uv + float2(0.0, texel.y)).rgb;

        float3 mnRGB = min(min(min(d, e), min(f, b)), h);
        float3 mxRGB = max(max(max(d, e), max(f, b)), h);
        float3 rcpMx = 1.0 / max(mxRGB, float3(1e-4));
        float3 amp = saturate(min(mnRGB, 1.0 - mxRGB) * rcpMx);
        amp = sqrt(amp);

        float peak = -1.0 / mix(8.0, 5.0, saturate(sharpness));
        float3 w = amp * peak;
        float3 rcpW = 1.0 / (1.0 + 4.0 * w);
        return saturate((b * w + d * w + f * w + h * w + e) * rcpW);
    }

    fragment float4 zoet_present_fragment(
        VertexOut in [[stage_in]],
        texture2d<float> origTex [[texture(0)]],
        texture2d<float> upscaledTex [[texture(1)]],
        constant PresentUniforms &u [[buffer(0)]]
    ) {
        constexpr sampler linearSmp(mag_filter::linear, min_filter::linear, address::clamp_to_edge);
        float2 videoUV = (in.uv - u.uvOffset) / u.uvScale;

        if (videoUV.x < 0.0 || videoUV.x > 1.0 || videoUV.y < 0.0 || videoUV.y > 1.0) {
            return float4(0.0, 0.0, 0.0, 1.0);
        }

        if (u.splitCompare != 0) {
            float halfDividerUV = 1.25 / max(1.0, u.videoWidthPx);
            if (abs(videoUV.x - 0.5) <= halfDividerUV) {
                return float4(0.96, 0.98, 1.0, 1.0);
            }
            if (videoUV.x < 0.5) {
                return float4(origTex.sample(linearSmp, videoUV).rgb, 1.0);
            }
        }

        float3 color = u.sharpness > 0.01
            ? applyCAS(upscaledTex, linearSmp, videoUV, u.sharpness)
            : upscaledTex.sample(linearSmp, videoUV).rgb;
        return float4(color, 1.0);
    }
    """
}
