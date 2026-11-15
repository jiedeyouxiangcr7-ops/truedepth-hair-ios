import ARKit
import AVFoundation
import simd
import SwiftUI

struct FaceScan: Identifiable {
    let id = UUID()
    let vertices: [Float]
    let triangles: [Int]

    init(geometry: ARFaceGeometry) {
        vertices = geometry.vertices.flatMap { [$0.x, $0.y, $0.z] }
        triangles = geometry.triangleIndices.map(Int.init)
    }

    var payload: [String: Any] {
        ["vertices": vertices, "triangles": triangles]
    }
}

struct FaceCaptureView: View {
    let onScan: (FaceScan) -> Void

    @Environment(\.dismiss) private var dismiss
    @StateObject private var capture = FaceCapture()
    @State private var cameraAllowed = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                if cameraAllowed {
                    FaceCameraPreview(capture: capture)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .clipShape(RoundedRectangle(cornerRadius: 16))
                } else {
                    Spacer()
                    Image(systemName: "camera.viewfinder")
                        .font(.system(size: 48))
                        .foregroundStyle(.secondary)
                    Spacer()
                }

                Text("露出脸颊和下颌，正视镜头，让下巴放松。")
                    .font(.subheadline)
                Text(capture.instruction)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .accessibilityIdentifier("scan-status")
                Button("使用这次扫描") {
                    if let scan = capture.snapshot() {
                        onScan(scan)
                        dismiss()
                    }
                }
                .buttonStyle(.borderedProminent)
                .disabled(!capture.canCapture)
            }
            .multilineTextAlignment(.center)
            .padding()
            .navigationTitle("TrueDepth 扫脸")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
            }
        }
        .task {
            guard ARFaceTrackingConfiguration.isSupported,
                  ARFaceTrackingConfiguration.supportedVideoFormats.contains(where: {
                      $0.captureDeviceType == .builtInTrueDepthCamera
                  })
            else {
                capture.setStatus("这台设备没有可用的前置 TrueDepth。可以返回导入 PLY。")
                return
            }
            cameraAllowed = await AVCaptureDevice.requestAccess(for: .video)
            if !cameraAllowed {
                capture.setStatus("相机权限未开启。可在 iPhone 设置里给本 App 开启相机权限。")
            }
        }
    }
}

private struct FaceCameraPreview: UIViewRepresentable {
    let capture: FaceCapture

    func makeCoordinator() -> FaceCapture { capture }

    func makeUIView(context: Context) -> ARSCNView {
        let view = ARSCNView()
        view.session.delegateQueue = .main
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

private final class FaceCapture: NSObject, ObservableObject, ARSessionDelegate {
    @Published private(set) var instruction = "正在准备相机…"
    @Published private(set) var canCapture = false

    private weak var session: ARSession?
    private var lastDepth: TimeInterval?
    private var steadySince: TimeInterval?
    private var lastUpdate: TimeInterval?

    func start(_ session: ARSession) {
        guard let format = ARFaceTrackingConfiguration.supportedVideoFormats.first(where: {
            $0.captureDeviceType == .builtInTrueDepthCamera
        }) else { return }

        let configuration = ARFaceTrackingConfiguration()
        configuration.videoFormat = format
        configuration.maximumNumberOfTrackedFaces = 1
        self.session = session
        session.run(configuration, options: [.resetTracking, .removeExistingAnchors])
    }

    func setStatus(_ message: String, ready: Bool = false) {
        if instruction != message { instruction = message }
        if canCapture != ready { canCapture = ready }
    }

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        let now = ProcessInfo.processInfo.systemUptime
        if let lastUpdate, now - lastUpdate > 0.5 {
            lastDepth = nil
            steadySince = nil
        }
        lastUpdate = now
        if frame.capturedDepthData != nil { lastDepth = frame.timestamp }
        guard let lastDepth, frame.timestamp - lastDepth <= 0.35 else {
            steadySince = nil
            setStatus("正在等待前置 TrueDepth 深度帧…")
            return
        }
        guard let face = trackedFace(in: frame) else {
            steadySince = nil
            setStatus("把脸移到画面中央，正视镜头并放松下巴。")
            return
        }
        // Face anchors are in session space. Compare the face and camera normals in that space.
        let facing = abs(simd_dot(face.transform.columns.2.xyz, frame.camera.transform.columns.2.xyz))
        guard facing >= 0.94, (face.blendShapes[.jawOpen]?.floatValue ?? 0) < 0.22 else {
            steadySince = nil
            setStatus("请转回正面，轻轻合上嘴。")
            return
        }
        let start = steadySince ?? frame.timestamp
        steadySince = start
        let ready = frame.timestamp - start >= 0.35
        setStatus(ready ? "已捕捉到深度与面部网格。" : "保持正面片刻…", ready: ready)
    }

    func snapshot() -> FaceScan? {
        guard canCapture,
              let lastUpdate, ProcessInfo.processInfo.systemUptime - lastUpdate <= 0.35,
              let frame = session?.currentFrame,
              let lastDepth, frame.timestamp - lastDepth <= 0.35,
              let face = trackedFace(in: frame)
        else {
            steadySince = nil
            setStatus("扫描已失去跟踪，请重新正视镜头。")
            return nil
        }
        return FaceScan(geometry: face.geometry)
    }

    private func trackedFace(in frame: ARFrame) -> ARFaceAnchor? {
        frame.anchors.lazy.compactMap { $0 as? ARFaceAnchor }.first(where: \.isTracked)
    }

    func sessionWasInterrupted(_ session: ARSession) {
        steadySince = nil
        lastDepth = nil
        setStatus("相机会话已中断。")
    }

    func sessionInterruptionEnded(_ session: ARSession) { start(session) }

    func session(_ session: ARSession, didFailWithError error: Error) {
        steadySince = nil
        lastDepth = nil
        setStatus("相机启动失败，请取消后重试。")
    }
}

private extension SIMD4 where Scalar == Float {
    var xyz: SIMD3<Float> { SIMD3(x, y, z) }
}
