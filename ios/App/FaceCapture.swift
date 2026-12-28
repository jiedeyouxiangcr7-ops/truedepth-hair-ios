import ARKit
import AVFoundation
import CoreImage
import CoreVideo
import simd
import SwiftUI
import UIKit
import Vision
import ImageIO

struct FaceScan: Identifiable {
    let id = UUID()
    let vertices: [Float]
    let triangles: [Int]
    let depthViews: Int
    let baseVertexCount: Int
    let baseTriangleCount: Int
    let hairlineCenter: SIMD3<Float>?
    let faceTexture: String?
    let faceUVs: [Float]?
    let skinTone: [Float]?
    let opticalMetrics: [String: Float]

    init(
        vertices: [Float],
        triangles: [Int],
        depthViews: Int,
        baseVertexCount: Int,
        baseTriangleCount: Int,
        hairlineCenter: SIMD3<Float>?,
        faceTexture: String? = nil,
        faceUVs: [Float]? = nil,
        skinTone: [Float]? = nil,
        opticalMetrics: [String: Float] = [:]
    ) {
        self.vertices = vertices
        self.triangles = triangles
        self.depthViews = depthViews
        self.baseVertexCount = baseVertexCount
        self.baseTriangleCount = baseTriangleCount
        self.hairlineCenter = hairlineCenter
        self.faceTexture = faceTexture
        self.faceUVs = faceUVs
        self.skinTone = skinTone
        self.opticalMetrics = opticalMetrics
    }

    var supportsForeheadRescan: Bool {
        baseVertexCount == 1220 && baseTriangleCount == 2304 &&
            vertices.count >= baseVertexCount * 3 && triangles.count >= baseTriangleCount * 3
    }

    func supplementForehead(from view: ForeheadCapture, matching mesh: [SIMD3<Float>]) -> FaceScan? {
        guard supportsForeheadRescan, mesh.count == baseVertexCount, let center = view.center else { return nil }
        // ARKit gives both scans the same face-local axes. Check shared upper-face
        // vertices and translate the new patch to the original scan's surface.
        let offsets = [36, 131, 352, 20, 783, 580].map { index in
            let i = index * 3
            return SIMD3(vertices[i], vertices[i + 1], vertices[i + 2]) - mesh[index]
        }
        let offset = offsets.reduce(.zero, +) / Float(offsets.count)
        guard simd_length(offset) < 0.018,
              offsets.allSatisfy({ simd_distance($0, offset) < 0.009 }) else { return nil }
        var newVertices = Array(vertices.prefix(baseVertexCount * 3))
        var newTriangles = Array(triangles.prefix(baseTriangleCount * 3))
        view.append(to: &newVertices, triangles: &newTriangles, offset: offset)
        if newVertices.count == baseVertexCount * 3 {
            newVertices = vertices
            newTriangles = triangles
        }
        return FaceScan(
            vertices: newVertices, triangles: newTriangles, depthViews: depthViews,
            baseVertexCount: baseVertexCount, baseTriangleCount: baseTriangleCount,
            hairlineCenter: center + offset,
            faceTexture: faceTexture,
            faceUVs: faceUVs,
            skinTone: skinTone, opticalMetrics: opticalMetrics
        )
    }

    var payload: [String: Any] {
        var data: [String: Any] = [
            "vertices": vertices, "triangles": triangles, "depthViews": depthViews,
            "baseVertexCount": baseVertexCount, "baseTriangleCount": baseTriangleCount
        ]
        if !opticalMetrics.isEmpty { data["opticalMetrics"] = opticalMetrics }
        if let hairlineCenter {
            data["hairlineCenter"] = [hairlineCenter.x, hairlineCenter.y, hairlineCenter.z]
        }
        if let faceTexture {
            data["faceTexture"] = faceTexture
        }
        if let faceUVs {
            data["faceUVs"] = faceUVs
        }
        if let skinTone {
            data["skinTone"] = skinTone
        }
        return data
    }
}

private let scanTint = Color(red: 0.37, green: 0.78, blue: 1)

struct FaceCaptureView: View {
    let onScan: (FaceScan) -> Void

    @Environment(\.dismiss) private var dismiss
    @StateObject private var capture: FaceCapture
    @State private var cameraAllowed = false
    @State private var hasSubmitted = false
    @State private var autoConfirmTask: Task<Void, Never>?

    init(reference: FaceScan? = nil, onScan: @escaping (FaceScan) -> Void) {
        self.onScan = onScan
        _capture = StateObject(wrappedValue: FaceCapture(reference: reference))
    }

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var permissionDenied = false
    @State private var unavailable = false

    var body: some View {
        VStack(spacing: 0) {
            if cameraAllowed {
                VStack(spacing: 10) {
                    if !capture.foreheadOnly {
                        HStack(spacing: 5) {
                            ForEach(0..<ScanPose.allCases.count, id: \.self) { index in
                                Capsule().fill(index < capture.completed ? scanTint : .white.opacity(0.22))
                                    .frame(height: 4)
                            }
                        }
                        .frame(width: 146)
                        .animation(reduceMotion ? nil : .easeOut(duration: 0.26), value: capture.completed)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(hx("扫描进度", "Scan progress"))
                        .accessibilityValue(hx("已完成 \(capture.completed) 个角度，共 5 个", "\(capture.completed) of 5 angles captured"))
                    }
                    Text(capture.heading)
                        .font(.title3.bold())
                        .multilineTextAlignment(.center)
                        .contentTransition(.opacity)
                        .animation(reduceMotion ? nil : .smooth(duration: 0.28), value: capture.heading)
                        .accessibilityAddTraits(.isHeader)
                    Text(hx("拨开刘海，让头发和额头的交界完整露出。", "Sweep your hair back to show the full hairline."))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                .padding(.horizontal).padding(.vertical, 12)
                ZStack {
                    FaceCameraPreview(capture: capture)
                    FaceGuideOverlay(
                        foreheadOnly: capture.foreheadOnly,
                        completedCount: capture.completed,
                        poseCompletedFlags: capture.poseCompletedFlags,
                        currentPoseTarget: capture.currentPoseTarget,
                        holdProgress: capture.holdProgress,
                        isComplete: capture.result != nil
                    )
                    .transaction { if reduceMotion { $0.animation = nil; $0.disablesAnimations = true } }
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .clipShape(RoundedRectangle(cornerRadius: 36, style: .continuous))
                .padding(.horizontal, 10)
                VStack(spacing: 10) {
                    if capture.result == nil {
                        Text(capture.instruction).font(.headline)
                            .accessibilityIdentifier("scan-status")
                        Text(capture.angleFeedback)
                            .font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                    } else {
                        Button {
                            if let scan = capture.result { submitScan(scan) }
                        } label: {
                            Label(confirmButtonTitle, systemImage: "checkmark")
                                .font(.headline).frame(maxWidth: .infinity, minHeight: 28)
                        }
                        .primaryAction()
                        .transition(reduceMotion ? .identity : .opacity.combined(with: .move(edge: .bottom)))
                    }
                }
                .padding(.horizontal, 20)
                .frame(minHeight: 96)
                .animation(reduceMotion ? nil : .spring(duration: 0.32), value: capture.result != nil)
            } else if unavailable || permissionDenied {
                ContentUnavailableView {
                    Label(permissionDenied ? hx("需要相机权限", "Camera access needed") : hx("无法使用面部扫描", "Face scanning unavailable"),
                          systemImage: permissionDenied ? "camera" : "faceid")
                } description: {
                    Text(capture.instruction).accessibilityIdentifier("scan-status")
                } actions: {
                    if permissionDenied {
                        Button(hx("打开设置", "Open Settings")) {
                            if let url = URL(string: UIApplication.openSettingsURLString) {
                                UIApplication.shared.open(url)
                            }
                        }
                        .primaryAction()
                    }
                }
            } else {
                ProgressView(hx("正在准备相机…", "Starting camera…")).frame(maxHeight: .infinity)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.black.ignoresSafeArea())
        .navigationTitle(capture.foreheadOnly ? hx("补扫额头", "Rescan Forehead") : hx("面部扫描", "Face Scan"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button {
                    hasSubmitted = true
                    autoConfirmTask?.cancel()
                    autoConfirmTask = nil
                    capture.setAutoConfirmCountdown(nil)
                    dismiss()
                } label: { Label(hx("取消扫描", "Cancel Scan"), systemImage: "xmark") }
            }
        }
        .environment(\.colorScheme, .dark)
        .toolbarColorScheme(.dark, for: .navigationBar, .tabBar)
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
            if permissionDenied && AVCaptureDevice.authorizationStatus(for: .video) == .authorized {
                permissionDenied = false
                cameraAllowed = true
            }
        }
        .onChange(of: capture.result?.id) { _, newID in
            autoConfirmTask?.cancel()
            autoConfirmTask = nil
            guard newID != nil, let scan = capture.result, !hasSubmitted else {
                capture.setAutoConfirmCountdown(nil)
                return
            }
            capture.setAutoConfirmCountdown(0.8)
            autoConfirmTask = Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(800))
                guard !Task.isCancelled else { return }
                submitScan(scan)
            }
        }
        .onDisappear {
            autoConfirmTask?.cancel()
            autoConfirmTask = nil
        }
        .task {
            #if targetEnvironment(simulator)
            // XCUITest can exercise the real scan -> report transition without camera hardware.
            if let data = ProcessInfo.processInfo.environment["HAIRX_UI_MESH"]?.data(using: .utf8),
               let grid = try? JSONDecoder().decode([[Int]].self, from: data),
               grid.count == 2, grid[0].count == 3660, grid[1].count == 6912 {
                try? await Task.sleep(for: .milliseconds(750))
                guard !Task.isCancelled else { return }
                submitScan(FaceScan(vertices: grid[0].map { Float($0) / 100_000 },
                                    triangles: grid[1], depthViews: 5,
                                    baseVertexCount: 1220, baseTriangleCount: 2304,
                                    hairlineCenter: SIMD3(0, 0.09, 0.021)))
                return
            }
            #endif
            guard ARFaceTrackingConfiguration.isSupported,
                  ARFaceTrackingConfiguration.supportedVideoFormats.contains(where: {
                      $0.captureDeviceType == .builtInTrueDepthCamera
                  })
            else {
                unavailable = true
                capture.setStatus(hx("这台设备未提供 TrueDepth。你仍可在「我的」中导入 PLY 文件。", "This device has no TrueDepth camera. You can import a PLY file from Profile."))
                return
            }
            let allowed = await AVCaptureDevice.requestAccess(for: .video)
            guard !Task.isCancelled else { return }
            cameraAllowed = allowed
            if !allowed {
                permissionDenied = true
                capture.setStatus(hx("相机权限未开启。可在 iPhone 设置里给本 App 开启相机权限。", "Allow Hair X to use the camera in iPhone Settings."))
            }
        }
    }

    private var confirmButtonTitle: String {
        if capture.result != nil, capture.autoConfirmCountdown != nil {
            return capture.foreheadOnly ? hx("补扫完成，即将使用…", "Forehead captured. Loading…") : hx("扫描完成，即将使用…", "Scan complete. Loading…")
        }
        return capture.foreheadOnly ? hx("使用补扫结果", "Use Forehead Scan") : hx("使用这次扫描", "Use Scan")
    }

    private func submitScan(_ scan: FaceScan) {
        guard !hasSubmitted else { return }
        hasSubmitted = true
        autoConfirmTask?.cancel()
        autoConfirmTask = nil
        capture.setAutoConfirmCountdown(nil)
        onScan(scan)
    }
}

private struct FaceGuideOverlay: View {
    let foreheadOnly: Bool
    let completedCount: Int
    let poseCompletedFlags: [ScanPose: Bool]
    let currentPoseTarget: ScanPose?
    let holdProgress: Double
    let isComplete: Bool

    var body: some View {
        GeometryReader { proxy in
            let diameter = min(proxy.size.width, proxy.size.height) * 0.68
            let innerDiameter = diameter - 22
            let clampedProgress = max(0, min(1, holdProgress))

            ZStack {
                if foreheadOnly {
                    Circle()
                        .stroke(
                            isComplete ? scanTint : Color.white.opacity(0.45),
                            style: StrokeStyle(lineWidth: 5, lineCap: .round)
                        )
                        .frame(width: diameter, height: diameter)
                        .animation(.easeInOut(duration: 0.25), value: isComplete)
                } else {
                    // Inner ring for front pose
                    let frontDone = poseCompletedFlags[.front] == true
                    Circle()
                        .stroke(
                            frontDone ? scanTint.opacity(0.9) : Color.white.opacity(0.32),
                            style: StrokeStyle(lineWidth: frontDone ? 3.5 : 2.5, lineCap: .round)
                        )
                        .frame(width: innerDiameter, height: innerDiameter)
                        .animation(.easeInOut(duration: 0.25), value: frontDone)

                    if currentPoseTarget == .front, clampedProgress > 0, !frontDone {
                        Circle()
                            .trim(from: 0, to: clampedProgress)
                            .stroke(scanTint, style: StrokeStyle(lineWidth: 4.5, lineCap: .round))
                            .rotationEffect(.degrees(-90))
                            .frame(width: innerDiameter, height: innerDiameter)
                            .animation(.linear(duration: 0.08), value: clampedProgress)
                    }

                    // 4 directional outer arc segments (up, right, down, left)
                    ForEach(Self.directionalSegments) { segment in
                        let done = poseCompletedFlags[segment.pose] == true
                        let isActive = currentPoseTarget == segment.pose
                        let isCandidate = completedCount == 1 && currentPoseTarget == nil &&
                            (segment.pose == .left || segment.pose == .right)

                        ArcSegment(startAngle: segment.start, endAngle: segment.end)
                            .stroke(
                                done
                                    ? scanTint
                                    : (isActive || isCandidate ? Color.white.opacity(0.75) : Color.white.opacity(0.28)),
                                style: StrokeStyle(lineWidth: done ? 6 : 5, lineCap: .round)
                            )
                            .frame(width: diameter, height: diameter)
                            .animation(.easeInOut(duration: 0.25), value: done)

                        if isActive, clampedProgress > 0, !done {
                            let span = segment.end.degrees - segment.start.degrees
                            ArcSegment(
                                startAngle: segment.start,
                                endAngle: .degrees(segment.start.degrees + span * clampedProgress)
                            )
                            .stroke(scanTint, style: StrokeStyle(lineWidth: 6.5, lineCap: .round))
                            .frame(width: diameter, height: diameter)
                            .animation(.linear(duration: 0.08), value: clampedProgress)
                        }
                    }

                    // Directional arrow indicators for next pose
                    if !isComplete {
                        directionArrows(diameter: diameter)
                    }
                }

                if isComplete {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 54, weight: .semibold))
                        .foregroundStyle(scanTint)
                        .background(Circle().fill(Color.black.opacity(0.35)).padding(4))
                        .transition(.scale.combined(with: .opacity))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .animation(.spring(response: 0.3, dampingFraction: 0.8), value: isComplete)
        }
    }

    @ViewBuilder
    private func directionArrows(diameter: CGFloat) -> some View {
        let offset = diameter * 0.5 + 20
        let showLeft = currentPoseTarget == .left || (completedCount == 1 && currentPoseTarget == nil)
        let showRight = currentPoseTarget == .right || (completedCount == 1 && currentPoseTarget == nil)
        let showUp = currentPoseTarget == .up
        let showDown = currentPoseTarget == .down

        if showUp {
            arrowBadge(systemName: "chevron.up")
                .offset(y: -offset)
        }
        if showDown {
            arrowBadge(systemName: "chevron.down")
                .offset(y: offset)
        }
        if showLeft {
            arrowBadge(systemName: "chevron.left")
                .offset(x: -offset)
        }
        if showRight {
            arrowBadge(systemName: "chevron.right")
                .offset(x: offset)
        }
    }

    private func arrowBadge(systemName: String) -> some View {
        Image(systemName: systemName)
            .font(.system(size: 16, weight: .bold))
            .foregroundStyle(.white)
            .padding(8)
            .background(Circle().fill(scanTint.opacity(0.85)))
            .shadow(color: .black.opacity(0.25), radius: 3, y: 1)
    }

    private struct DirectionalSegment: Identifiable {
        let pose: ScanPose
        let start: Angle
        let end: Angle
        var id: ScanPose { pose }
    }

    private static let directionalSegments: [DirectionalSegment] = [
        DirectionalSegment(pose: .up, start: .degrees(-130), end: .degrees(-50)),
        DirectionalSegment(pose: .right, start: .degrees(-40), end: .degrees(40)),
        DirectionalSegment(pose: .down, start: .degrees(50), end: .degrees(130)),
        DirectionalSegment(pose: .left, start: .degrees(140), end: .degrees(220))
    ]
}

private struct ArcSegment: Shape {
    let startAngle: Angle
    let endAngle: Angle

    func path(in rect: CGRect) -> Path {
        var path = Path()
        let center = CGPoint(x: rect.midX, y: rect.midY)
        let radius = min(rect.width, rect.height) * 0.5
        path.addArc(
            center: center,
            radius: radius,
            startAngle: startAngle,
            endAngle: endAngle,
            clockwise: false
        )
        return path
    }
}

private struct FaceCameraPreview: UIViewRepresentable {
    let capture: FaceCapture

    func makeCoordinator() -> FaceCapture { capture }

    func makeUIView(context: Context) -> ARSCNView {
        let view = ARSCNView(frame: .zero)
        view.session.delegateQueue = context.coordinator.processingQueue
        view.session.delegate = context.coordinator
        context.coordinator.start(view.session)
        return view
    }

    func updateUIView(_ view: ARSCNView, context: Context) {}

    static func dismantleUIView(_ view: ARSCNView, coordinator: FaceCapture) {
        view.session.pause()
        view.session.delegate = nil
    }
}

private enum ScanPose: CaseIterable, Hashable {
    case front, left, right, up, down

    func accepts(_ angle: SIMD2<Float>, holding: Bool) -> Bool {
        let (yaw, pitch) = (angle.x, angle.y)
        let tolerance: Float = holding ? 3 : 0
        let sideMin: Float = 13 - tolerance
        let tiltMin: Float = 9 - tolerance
        switch self {
        case .front: return abs(yaw) <= 12 + tolerance && abs(pitch) <= 14 + tolerance
        case .left: return yaw <= -sideMin && yaw >= -39 && abs(pitch) <= 20 + tolerance
        case .right: return yaw >= sideMin && yaw <= 39 && abs(pitch) <= 20 + tolerance
        case .up: return pitch <= -tiltMin && pitch >= -29 && abs(yaw) <= 17 + tolerance
        case .down: return pitch >= tiltMin && pitch <= 29 && abs(yaw) <= 17 + tolerance
        }
    }

    // Local camera position tells us which part of the fitted mesh each view exposes.
    func weight(at point: SIMD3<Float>, relativeTo center: SIMD3<Float>, size: SIMD3<Float>) -> Float {
        let fraction: Float
        switch self {
        case .front: return 2
        case .left: fraction = (center.x - point.x) / size.x
        case .right: fraction = (point.x - center.x) / size.x
        case .up: fraction = (center.y - point.y) / size.y
        case .down: fraction = (point.y - center.y) / size.y
        }
        return 0.15 + 4 * max(0, min(0.5, fraction))
    }
}

private final class FaceCapture: NSObject, ObservableObject, ARSessionDelegate {
    @Published private(set) var instruction = hx("让发际线、额头和下颌都进入画面。", "Fit your hairline, forehead and chin in the frame.")
    @Published private(set) var completed = 0
    @Published private(set) var result: FaceScan?
    @Published private(set) var angleFeedback = hx("等待识别面部", "Looking for your face")
    @Published private(set) var currentPoseTarget: ScanPose?
    @Published private(set) var holdProgress: Double = 0
    @Published private(set) var poseCompletedFlags: [ScanPose: Bool]
    @Published private(set) var autoConfirmCountdown: Double?

    let processingQueue = DispatchQueue(label: "com.truedepthhair.capture", qos: .userInitiated)

    private let reference: FaceScan?
    var foreheadOnly: Bool { reference != nil }

    private static var initialPoseFlags: [ScanPose: Bool] {
        Dictionary(uniqueKeysWithValues: ScanPose.allCases.map { ($0, false) })
    }

    init(reference: FaceScan?) {
        self.reference = reference
        self.currentPoseTarget = reference == nil ? .front : nil
        self.poseCompletedFlags = Self.initialPoseFlags
        self.lastPublishedPoseTarget = reference == nil ? .front : nil
        super.init()
    }

    // All mutable capture state below is accessed exclusively on `processingQueue`.
    private var isFinished = false
    private var forehead = ForeheadAccumulator()
    private var lastForeheadAttempt: TimeInterval?
    private var foreheadCaptureBegan: TimeInterval?
    private var lastMultiForeheadSample: TimeInterval?
    private var poses: [ScanPose] = []
    private var meshes: [[SIMD3<Float>]] = []
    private var samplingPose: ScanPose?
    private var poseDepth: (frame: ARFrame, face: ARFaceAnchor)?
    private var triangles: [Int] = []
    private var depthViews = 0
    private var eyeSamples: [SIMD2<Float>] = []
    private var opticalMetrics: [String: Float] = [:]
    private var frameSum: [SIMD3<Float>] = []
    private var frameCount = 0
    private var firstSample: TimeInterval?
    private var lastSample: TimeInterval?
    private var lastDepth: TimeInterval?
    private var anchorID: UUID?
    private var frontAngle = SIMD2<Float>.zero
    private var frontDistance: Float?
    private var frontFaceTexture: String?
    private var frontFaceUVs: [Float]?
    private var frontSkinTone: [Float]?
    private let ciContext = CIContext(options: [.useSoftwareRenderer: false])

    private var lastPublishedInstruction = hx("让发际线、额头和下颌都进入画面。", "Fit your hairline, forehead and chin in the frame.")
    private var lastPublishedAngleFeedback = hx("等待识别面部", "Looking for your face")
    private var lastPublishedHoldProgress: Double = 0
    private var lastPublishedPoseTarget: ScanPose?

    var heading: String {
        if foreheadOnly { return result == nil ? hx("正视镜头，或微微低头", "Face forward or tilt down slightly") : hx("额头补扫完成", "Forehead captured") }
        switch completed {
        case 0: return hx("1/5  正视镜头", "1/5  Look straight ahead")
        case 1: return hx("2/5  向任意一侧慢慢转头", "2/5  Turn slowly to one side")
        case 2: return hx("3/5  转向刚才的另一侧", "3/5  Turn to the other side")
        case 3: return hx("4/5  转回正面，微微抬头", "4/5  Face forward and tilt up")
        case 4: return hx("5/5  微微低头", "5/5  Tilt down slightly")
        default: return hx("五个角度已采集", "All five angles captured")
        }
    }

    private var nextPoses: [ScanPose] {
        switch poses.count {
        case 0: return [.front]
        case 1: return [.left, .right]
        case 2: return poses[1] == .left ? [.right] : [.left]
        case 3: return [.up]
        default: return [.down]
        }
    }

    private var idlePoseTarget: ScanPose? {
        guard !foreheadOnly, poses.count < ScanPose.allCases.count else { return nil }
        let candidates = nextPoses
        return candidates.count == 1 ? candidates[0] : nil
    }

    func start(_ session: ARSession) {
        let formats = ARFaceTrackingConfiguration.supportedVideoFormats.filter {
            $0.captureDeviceType == .builtInTrueDepthCamera
        }
        // Prefer the depth sensor's typical 4:3 framing when Center Stage offers several crops.
        let format = formats.first(where: {
            abs($0.imageResolution.width / $0.imageResolution.height - 4.0 / 3.0) < 0.02
        }) ?? formats.first
        guard let format else { return }

        let configuration = ARFaceTrackingConfiguration()
        configuration.videoFormat = format
        configuration.maximumNumberOfTrackedFaces = 1
        session.run(configuration, options: [.resetTracking, .removeExistingAnchors])
    }

    func setStatus(_ message: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.instruction != message else { return }
            self.instruction = message
        }
    }

    func setAutoConfirmCountdown(_ seconds: Double?) {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.autoConfirmCountdown != seconds else { return }
            self.autoConfirmCountdown = seconds
        }
    }

    private func publishStatus(_ message: String) {
        guard lastPublishedInstruction != message else { return }
        lastPublishedInstruction = message
        DispatchQueue.main.async { [weak self] in
            guard let self, self.instruction != message else { return }
            self.instruction = message
        }
    }

    private func publishAngleFeedback(_ feedback: String) {
        guard lastPublishedAngleFeedback != feedback else { return }
        lastPublishedAngleFeedback = feedback
        DispatchQueue.main.async { [weak self] in
            guard let self, self.angleFeedback != feedback else { return }
            self.angleFeedback = feedback
        }
    }

    private func publishPoseGuide(target: ScanPose?, progress: Double) {
        let clamped = max(0, min(1, progress))
        let targetChanged = lastPublishedPoseTarget != target
        let progressChanged = (clamped == 0 || clamped == 1)
            ? lastPublishedHoldProgress != clamped
            : abs(clamped - lastPublishedHoldProgress) >= 0.03
        guard targetChanged || progressChanged else { return }
        lastPublishedPoseTarget = target
        lastPublishedHoldProgress = clamped
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if self.currentPoseTarget != target { self.currentPoseTarget = target }
            if self.holdProgress != clamped { self.holdProgress = clamped }
        }
    }

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard !isFinished else { return }
        let hasDepth = frame.capturedDepthData != nil
        let depthOffset = abs(frame.timestamp - frame.capturedDepthDataTimestamp)
        if hasDepth { lastDepth = frame.timestamp }
        guard let face = frame.anchors.compactMap({ $0 as? ARFaceAnchor }).first(where: \.isTracked) else {
            if let lastSample, frame.timestamp - lastSample > 0.20 { clearSamples() }
            publishAngleFeedback(hx("未检测到脸", "No face detected"))
            publishStatus(hx("请把脸移回画面中央，转头时留一部分正脸朝向镜头。", "Center your face. Keep part of it facing the camera as you turn."))
            return
        }
        if let anchorID, anchorID != face.identifier {
            resetCollection()
        }
        anchorID = face.identifier

        let localCamera = (simd_inverse(face.transform) * frame.camera.transform).columns.3
        let distance = simd_length(SIMD3(localCamera.x, localCamera.y, localCamera.z))
        guard (0.22 ... 0.75).contains(distance),
              frontDistance.map({ abs($0 - distance) < 0.15 }) ?? true
        else {
            clearSamples()
            publishStatus(hx("请保持正常自拍距离。手机保持不动，只轻轻转头。", "Keep your phone still at selfie distance. Turn only your head."))
            return
        }
        let yaw = atan2(localCamera.x, localCamera.z) * (180 / Float.pi)
        let pitch = atan2(localCamera.y, hypot(localCamera.x, localCamera.z)) * (180 / Float.pi)
        let angle = SIMD2(yaw, pitch)
        guard yaw.isFinite, pitch.isFinite else { return }
        if let reference {
            collectForehead(frame: frame, face: face, angle: angle, reference: reference)
            return
        }
        let relative = angle - frontAngle
        let side = Int((abs(relative.x) / 2).rounded()) * 2
        let tilt = Int((abs(relative.y) / 2).rounded()) * 2
        publishAngleFeedback(hx("侧转 \(side)°   抬低头 \(tilt)°", "Turn \(side)°   Tilt \(tilt)°"))

        guard let pose = nextPoses.first(where: { $0.accepts(relative, holding: $0 == samplingPose) }) else {
            clearSamples()
            if poses.count == 1 || poses.count == 2 {
                if abs(relative.x) > 39 {
                    publishStatus(hx("转得有点多，请往镜头方向回一点。", "Turn back toward the camera a little."))
                } else if abs(relative.y) > 20 {
                    publishStatus(hx("保持下巴水平，再慢慢侧转。", "Keep your chin level, then turn slowly."))
                } else if poses.count == 2 && abs(relative.x) >= 13 {
                    publishStatus(hx("这侧已采到。先回正，再向另一侧转。", "This side is done. Face forward, then turn the other way."))
                } else {
                    publishStatus(hx("再侧转一点，约 13° 到 39° 就可以。", "Turn a little more, about 13° to 39°."))
                }
            } else {
                publishStatus(hx("按上方提示轻轻调整角度。", "Follow the guide above to adjust your angle."))
            }
            return
        }
        guard (face.blendShapes[.jawOpen]?.floatValue ?? 0) < 0.31 else {
            clearSamples()
            publishStatus(hx("角度合适，请轻轻合上嘴并保持。", "Good angle. Gently close your mouth and hold still."))
            return
        }
        if samplingPose != pose || (lastSample.map { frame.timestamp - $0 > 0.25 } ?? false) {
            clearSamples()
        }
        samplingPose = pose
        if hasDepth, depthOffset < 0.12 {
            poseDepth = (frame, face)
            if (pose == .front || pose == .down),
               lastMultiForeheadSample.map({ frame.timestamp - $0 >= 0.12 }) ?? true {
                lastMultiForeheadSample = frame.timestamp
                if let view = ForeheadCapture(frame: frame, face: face) {
                    forehead.add(view)
                }
            }
        }

        let vertices = face.geometry.vertices
        guard !vertices.isEmpty else { return }
        if let first = meshes.first, first.count != vertices.count {
            resetCollection()
            return
        }
        if pose == .front {
            let left = face.leftEyeTransform.columns.3
            let right = face.rightEyeTransform.columns.3
            let span = abs(left.x - right.x) * 1000
            let level = (left.y + right.y) * 500
            if (40...85).contains(span), level.isFinite, abs(level) < 80 {
                eyeSamples.append(SIMD2(span, level))
            }
        }
        lastSample = frame.timestamp
        if let firstSample {
            for i in vertices.indices { frameSum[i] += vertices[i] }
            frameCount += 1
            let elapsed = frame.timestamp - firstSample
            let progress = min(min(1.0, elapsed / 0.18), min(1.0, Double(frameCount) / 4.0))
            publishPoseGuide(target: pose, progress: progress)
            guard frameCount >= 4, elapsed >= 0.18 else { return }
            let hasPairedDepth = poseDepth.map { frame.timestamp - $0.frame.timestamp < 0.50 } ?? false
            if !hasPairedDepth {
                let depthActive = lastDepth.map { frame.timestamp - $0 < 0.75 } ?? false
                // Verify the sensor during the front scan. At other angles, the tracked
                // mesh can still contribute when the raw depth map is unavailable.
                if (pose == .front && !depthActive) || elapsed < 0.65 {
                    publishStatus(hx("角度合适，正在采集，请保持片刻。", "Good angle. Hold still while we capture it."))
                    if elapsed > 0.80 { clearSamples() }
                    return
                }
            }
        } else {
            firstSample = frame.timestamp
            frameSum = vertices
            frameCount = 1
            publishPoseGuide(target: pose, progress: 0.2)
            publishStatus(lastDepth.map { frame.timestamp - $0 < 0.5 } == true
                ? hx("角度合适，保持片刻…", "Good angle. Hold still…")
                : hx("角度合适，正在等待 TrueDepth 深度。", "Good angle. Waiting for depth data."))
            return
        }
        if pose == .front {
            triangles = face.geometry.triangleIndices.map(Int.init)
            if eyeSamples.count >= 3 {
                let spans = eyeSamples.map { $0.x }.sorted()
                let levels = eyeSamples.map { $0.y }.sorted()
                let mid = spans.count / 2
                if spans[spans.count - 1] - spans[0] <= 2, levels[levels.count - 1] - levels[0] <= 3 {
                    opticalMetrics["eyeSpan"] = spans[mid]
                    opticalMetrics["eyeLevel"] = levels[mid]
                }
            }
            measureEyeRegion(frame: frame, face: face)
            frontAngle = angle
            frontDistance = distance
        }
        let average = frameSum.map { $0 / Float(frameCount) }
        if let poseDepth, frame.timestamp - poseDepth.frame.timestamp < 0.50,
           let refined = refineWithDepth(average, face: poseDepth.face, frame: poseDepth.frame) {
            meshes.append(refined)
            depthViews += 1
        } else {
            meshes.append(average)
        }
        if (pose == .front || pose == .down), let poseDepth,
           frame.timestamp - poseDepth.frame.timestamp < 0.50,
           lastMultiForeheadSample.map({ abs(poseDepth.frame.timestamp - $0) >= 0.05 }) ?? true,
           let view = ForeheadCapture(frame: poseDepth.frame, face: poseDepth.face) {
            lastMultiForeheadSample = poseDepth.frame.timestamp
            forehead.add(view)
        }
        poses.append(pose)
        let completedCount = meshes.count
        var flags = Self.initialPoseFlags
        for recorded in poses { flags[recorded] = true }
        clearSamples()

        if completedCount == ScanPose.allCases.count {
            let scan = mergeScans()
            let finalDepthViews = depthViews
            isFinished = true
            meshes.removeAll()
            forehead.reset()
            lastPublishedAngleFeedback = ""
            let finalMessage = hx("已合并五个角度的面部网格，\(finalDepthViews) 个角度通过红外深度校验。", "Five views merged. \(finalDepthViews) passed the depth check.")
            lastPublishedInstruction = finalMessage
            lastPublishedHoldProgress = 0
            lastPublishedPoseTarget = nil
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.completed = completedCount
                self.poseCompletedFlags = flags
                self.currentPoseTarget = nil
                self.holdProgress = 0
                self.angleFeedback = ""
                self.instruction = finalMessage
                self.result = scan
                HapticEngine.trigger("success")
            }
        } else {
            let nextTarget = idlePoseTarget
            let nextMessage = hx("刚才的角度已记录，请继续下一个方向。", "Angle captured. Move to the next position.")
            lastPublishedInstruction = nextMessage
            lastPublishedPoseTarget = nextTarget
            lastPublishedHoldProgress = 0
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.completed = completedCount
                self.poseCompletedFlags = flags
                self.currentPoseTarget = nextTarget
                self.holdProgress = 0
                self.instruction = nextMessage
                HapticEngine.trigger("medium")
            }
        }
    }

    private func collectForehead(frame: ARFrame, face: ARFaceAnchor, angle: SIMD2<Float>, reference: FaceScan) {
        guard abs(angle.x) <= 18, angle.y >= -14, angle.y <= 31,
              (face.blendShapes[.jawOpen]?.floatValue ?? 0) < 0.31 else {
            publishAngleFeedback("")
            publishStatus(hx("保持脸朝向镜头，让整个额头留在画面内。", "Face the camera and keep your forehead in the frame."))
            return
        }
        publishAngleFeedback("")
        let began = foreheadCaptureBegan ?? frame.timestamp
        foreheadCaptureBegan = began
        guard frame.capturedDepthData != nil,
              abs(frame.timestamp - frame.capturedDepthDataTimestamp) < 0.12 else {
            if lastDepth.map({ frame.timestamp - $0 > 0.45 }) ?? true {
                publishStatus(hx("正在等额头的深度数据，请保持片刻。", "Hold still while we capture forehead depth."))
            }
            return
        }
        if let lastForeheadAttempt, frame.timestamp - lastForeheadAttempt < 0.30 { return }
        lastForeheadAttempt = frame.timestamp
        if let view = ForeheadCapture(frame: frame, face: face), view.center != nil {
            if let combined = reference.supplementForehead(from: view, matching: face.geometry.vertices) {
                isFinished = true
                let doneMessage = hx("额头已补扫，可查看合并后的测量结果。", "Forehead captured. Your updated scan is ready.")
                lastPublishedInstruction = doneMessage
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    self.instruction = doneMessage
                    self.result = combined
                    HapticEngine.trigger("success")
                }
            } else {
                publishStatus(hx("请回到接近第一次扫描的位置，放松面部后保持片刻。", "Return to your first position, relax your face and hold still."))
            }
        } else if frame.timestamp - began > 2 {
            publishStatus(hx("还没识别到发际线。试着微微低头，让额头在均匀光线下完整入镜。", "Hairline not found. Tilt down slightly and light your forehead evenly."))
        } else {
            publishStatus(hx("正在识别发际线，请保持片刻。", "Finding your hairline. Hold still."))
        }
    }

    private func refineWithDepth(
        _ mesh: [SIMD3<Float>], face: ARFaceAnchor, frame: ARFrame
    ) -> [SIMD3<Float>]? {
        guard let rawDepth = frame.capturedDepthData else { return nil }
        let depth = rawDepth.depthDataType == kCVPixelFormatType_DepthFloat32
            ? rawDepth : rawDepth.converting(toDepthDataType: kCVPixelFormatType_DepthFloat32)
        let map = depth.depthDataMap
        let width = CVPixelBufferGetWidth(map)
        let height = CVPixelBufferGetHeight(map)
        let projection = CameraProjection(frame: frame, face: face)
        let scale = SIMD2(Float(width), Float(height)) / projection.resolution
        // Compare only when the sensor and image layouts appear to share the same crop.
        guard width > 2, height > 2, scale.x.isFinite, scale.y.isFinite, scale.y > 0,
              abs(scale.x / scale.y - 1) < 0.025,
              CVPixelBufferLockBaseAddress(map, .readOnly) == kCVReturnSuccess
        else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(map, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(map) else { return nil }
        let stride = CVPixelBufferGetBytesPerRow(map) / MemoryLayout<Float>.stride
        let meters = base.assumingMemoryBound(to: Float.self)
        var adjusted = mesh
        var matched = 0
        for i in mesh.indices {
            guard let ray = projection.project(mesh[i]) else { continue }
            let depthPixel = ray.pixel * scale
            let x = depthPixel.x
            let y = depthPixel.y
            guard x >= 0, x < Float(width - 1), y >= 0, y < Float(height - 1) else { continue }
            let col = Int(x)
            let row = Int(y)
            let offset = row * stride + col
            let a = meters[offset], b = meters[offset + 1]
            let c = meters[offset + stride], d = meters[offset + stride + 1]
            let low = min(min(a, b), min(c, d))
            let high = max(max(a, b), max(c, d))
            guard a.isFinite, b.isFinite, c.isFinite, d.isFinite, low > 0.15,
                  high - low < 0.012 else { continue }
            let fx = x - Float(col), fy = y - Float(row)
            let measured = (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy
            let delta = measured - ray.depth
            // Reject hair, holes, silhouettes, and probable RGB/depth misalignment.
            guard abs(delta) < 0.022 else { continue }
            matched += 1
            let limitedCorrection = max(-0.006, min(0.006, delta * 0.55))
            adjusted[i] = projection.backProject(ray.direction, depth: ray.depth + limitedCorrection)
        }
        return matched * 2 >= mesh.count ? adjusted : nil
    }

    private func mergeScans() -> FaceScan {
        let front = meshes[0]
        let minimum = front.dropFirst().reduce(front[0]) { simd_min($0, $1) }
        let maximum = front.dropFirst().reduce(front[0]) { simd_max($0, $1) }
        let center = (minimum + maximum) / 2
        let size = simd_max(maximum - minimum, SIMD3(repeating: 0.001))
        var vertices = front.indices.flatMap { index -> [Float] in
            var sum = SIMD3<Float>.zero
            var total: Float = 0
            for (pose, mesh) in zip(poses, meshes) {
                let weight = pose.weight(at: front[index], relativeTo: center, size: size)
                sum += mesh[index] * weight
                total += weight
            }
            let point = sum / total
            return [point.x, point.y, point.z]
        }
        let baseVertexCount = vertices.count / 3
        var combinedTriangles = triangles
        forehead.append(to: &vertices, triangles: &combinedTriangles)
        return FaceScan(
            vertices: vertices, triangles: combinedTriangles, depthViews: depthViews,
            baseVertexCount: baseVertexCount, baseTriangleCount: triangles.count / 3,
            hairlineCenter: forehead.center,
            faceTexture: frontFaceTexture,
            faceUVs: frontFaceUVs,
            skinTone: frontSkinTone, opticalMetrics: opticalMetrics
        )
    }

    // Keep only dimensionless ratios from the accepted front frame.
    private func measureEyeRegion(frame: ARFrame, face: ARFaceAnchor) {
        let mesh = face.geometry.vertices
        guard mesh.count == 1220 else { return }
        let projection = CameraProjection(frame: frame, face: face)
        guard let top = projection.project(mesh[36])?.pixel,
              let bottom = projection.project(mesh[1049])?.pixel else { return }
        let down = bottom - top
        let orientation: CGImagePropertyOrientation
        if abs(down.x) > abs(down.y) {
            orientation = down.x > 0 ? .right : .left
        } else {
            orientation = down.y > 0 ? .up : .down
        }
        let request = VNDetectFaceLandmarksRequest()
        let handler = VNImageRequestHandler(cvPixelBuffer: frame.capturedImage, orientation: orientation, options: [:])
        guard (try? handler.perform([request])) != nil,
              let faces = request.results, faces.count == 1,
              let landmarks = faces.first?.landmarks,
              let left = landmarks.leftEye, let right = landmarks.rightEye,
              let browL = landmarks.leftEyebrow, let browR = landmarks.rightEyebrow,
              let chin = landmarks.faceContour?.normalizedPoints.map({ $0.y }).min()
        else { return }
        func meanY(_ region: VNFaceLandmarkRegion2D) -> CGFloat {
            region.normalizedPoints.reduce(CGFloat.zero) { $0 + $1.y } / CGFloat(max(1, region.pointCount))
        }
        let eye = (meanY(left) + meanY(right)) / 2
        let brow = (meanY(browL) + meanY(browR)) / 2
        let height = brow - chin
        guard height > 0.2 else { return }
        let gap = Float((brow - eye) / height)
        if (0.03...0.25).contains(gap) { opticalMetrics["browGap"] = gap }
        if let base = landmarks.nose?.normalizedPoints.map({ $0.y }).min() {
            let middle = Float((brow - base) / height)
            if (0.25...0.7).contains(middle) { opticalMetrics["middle"] = middle }
        }
    }

    private func captureFaceTexture(mesh: [SIMD3<Float>], face: ARFaceAnchor, frame: ARFrame) {
        let count = min(mesh.count, 1220)
        guard count == 1220 else { return }
        let projection = CameraProjection(frame: frame, face: face)
        let imgW = projection.resolution.x
        let imgH = projection.resolution.y
        guard imgW > 16, imgH > 16 else { return }

        var projected = [SIMD2<Float>?](repeating: nil, count: count)
        var minX = Float.greatestFiniteMagnitude
        var minY = Float.greatestFiniteMagnitude
        var maxX = -Float.greatestFiniteMagnitude
        var maxY = -Float.greatestFiniteMagnitude
        var validCount = 0

        for i in 0..<count {
            if let ray = projection.project(mesh[i]) {
                projected[i] = ray.pixel
                minX = min(minX, ray.pixel.x)
                maxX = max(maxX, ray.pixel.x)
                minY = min(minY, ray.pixel.y)
                maxY = max(maxY, ray.pixel.y)
                validCount += 1
            }
        }
        guard validCount > 900, maxX > minX + 20, maxY > minY + 20 else { return }

        let padX = (maxX - minX) * 0.22
        let padY = (maxY - minY) * 0.22
        let cropMinX = max(0, floor(minX - padX))
        let cropMaxX = min(imgW, ceil(maxX + padX))
        let cropMinY = max(0, floor(minY - padY))
        let cropMaxY = min(imgH, ceil(maxY + padY))
        let cropW = cropMaxX - cropMinX
        let cropH = cropMaxY - cropMinY
        guard cropW > 32, cropH > 32 else { return }

        let ciImage = CIImage(cvPixelBuffer: frame.capturedImage)
        let ciCrop = CGRect(
            x: CGFloat(cropMinX),
            y: CGFloat(imgH - cropMaxY),
            width: CGFloat(cropW),
            height: CGFloat(cropH)
        )
        let maxSide = max(cropW, cropH)
        let scale = min(1.0, 512.0 / maxSide)
        var cropped = ciImage.cropped(to: ciCrop)
        cropped = cropped.transformed(by: CGAffineTransform(translationX: -ciCrop.origin.x, y: -ciCrop.origin.y))
        if scale < 0.999 {
            cropped = cropped.transformed(by: CGAffineTransform(scaleX: CGFloat(scale), y: CGFloat(scale)))
        }
        let targetRect = CGRect(
            x: 0,
            y: 0,
            width: max(1, floor(CGFloat(cropW * scale))),
            height: max(1, floor(CGFloat(cropH * scale)))
        )
        guard let cgImage = ciContext.createCGImage(cropped, from: targetRect),
              let jpegData = UIImage(cgImage: cgImage).jpegData(compressionQuality: 0.86)
        else { return }

        var uvs = [Float](repeating: 0.5, count: count * 2)
        for i in 0..<count {
            guard let pt = projected[i] else { continue }
            let u = max(0, min(1, (pt.x - cropMinX) / cropW))
            let v = max(0, min(1, (pt.y - cropMinY) / cropH))
            uvs[i * 2] = (u * 10000).rounded() / 10000
            uvs[i * 2 + 1] = (v * 10000).rounded() / 10000
        }

        // Sample interior cheek skin tone median so neck/ears match user's true skin tone
        var skinTone: [Float]? = nil
        let outW = cgImage.width
        let outH = cgImage.height
        if outW > 8, outH > 8 {
            var rgba = [UInt8](repeating: 0, count: outW * outH * 4)
            let cs = CGColorSpaceCreateDeviceRGB()
            if let ctx = CGContext(
                data: &rgba,
                width: outW,
                height: outH,
                bitsPerComponent: 8,
                bytesPerRow: outW * 4,
                space: cs,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            ) {
                ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: outW, height: outH))
                let cheekIndices = [118, 123, 147, 187, 205, 567, 572, 596, 636, 654]
                var rs: [Float] = [], gs: [Float] = [], bs: [Float] = []
                for idx in cheekIndices where idx < count {
                    let px = max(0, min(outW - 1, Int(uvs[idx * 2] * Float(outW - 1))))
                    let py = max(0, min(outH - 1, Int(uvs[idx * 2 + 1] * Float(outH - 1))))
                    let off = (py * outW + px) * 4
                    rs.append(Float(rgba[off]) / 255.0)
                    gs.append(Float(rgba[off + 1]) / 255.0)
                    bs.append(Float(rgba[off + 2]) / 255.0)
                }
                if rs.count >= 3 {
                    rs.sort(); gs.sort(); bs.sort()
                    let mid = rs.count / 2
                    skinTone = [
                        (rs[mid] * 1000).rounded() / 1000,
                        (gs[mid] * 1000).rounded() / 1000,
                        (bs[mid] * 1000).rounded() / 1000
                    ]
                }
            }
        }

        frontFaceTexture = "data:image/jpeg;base64," + jpegData.base64EncodedString()
        frontFaceUVs = uvs
        frontSkinTone = skinTone
    }

    private func clearSamples() {
        samplingPose = nil
        poseDepth = nil
        firstSample = nil
        lastSample = nil
        frameCount = 0
        frameSum.removeAll(keepingCapacity: true)
        eyeSamples.removeAll(keepingCapacity: true)
        publishPoseGuide(target: idlePoseTarget, progress: 0)
    }

    private func resetCollection() {
        clearSamples()
        meshes.removeAll()
        poses.removeAll()
        forehead.reset()
        opticalMetrics.removeAll()
        frontAngle = .zero
        frontDistance = nil
        frontFaceTexture = nil
        frontFaceUVs = nil
        frontSkinTone = nil
        depthViews = 0
        anchorID = nil
        lastForeheadAttempt = nil
        foreheadCaptureBegan = nil
        lastMultiForeheadSample = nil
        let target = idlePoseTarget
        let flags = Self.initialPoseFlags
        lastPublishedPoseTarget = target
        lastPublishedHoldProgress = 0
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.completed = 0
            self.poseCompletedFlags = flags
            self.currentPoseTarget = target
            self.holdProgress = 0
        }
    }

    func sessionWasInterrupted(_ session: ARSession) {
        if !isFinished {
            resetCollection()
            lastDepth = nil
            publishStatus(foreheadOnly ? hx("相机会话已中断，将继续补扫额头。", "Camera interrupted. The forehead scan will resume.") : hx("相机会话已中断，将从正面重新采集。", "Camera interrupted. The scan will restart from the front."))
        }
    }

    func sessionInterruptionEnded(_ session: ARSession) {
        if !isFinished { start(session) }
    }

    func session(_ session: ARSession, didFailWithError error: Error) {
        if !isFinished {
            resetCollection()
            publishStatus(hx("相机启动失败，请取消后重试。", "Camera couldn’t start. Cancel and try again."))
        }
    }
}
