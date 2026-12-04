import ARKit
import RealityKit
import simd
import SwiftUI
import UIKit

struct ARStyleItem: Decodable, Identifiable {
    let id: String
    let name: String
    let reason: String
    let hair: HairMeshPart
}

struct ARTryOnRequest: Identifiable, Decodable {
    let id = UUID()
    let styles: [ARStyleItem]
    let occlusionHead: HairMeshPart
    let activeIndex: Int
    let hairColor: String

    private enum CodingKeys: String, CodingKey {
        case styles
        case occlusionHead
        case activeIndex
        case hairColor
    }
}

struct ARHairTryOnView: View {
    let request: ARTryOnRequest
    @Environment(\.dismiss) private var dismiss

    @State private var selectedIndex: Int
    @State private var selectedColor: String
    @State private var yOffsetMm: Float = 0
    @State private var snapshotAction: ((@escaping (UIImage?) -> Void) -> Void)?
    @State private var shareFile: ARSnapshotItem?
    @State private var snapshotBusy = false

    private let colorChoices: [(key: String, label: String, color: Color)] = [
        ("black", "自然乌黑", Color(red: 0.14, green: 0.15, blue: 0.18)),
        ("espresso", "深咖棕", Color(red: 0.25, green: 0.16, blue: 0.11)),
        ("ash", "冷灰棕", Color(red: 0.31, green: 0.29, blue: 0.28)),
    ]

    init(request: ARTryOnRequest) {
        self.request = request
        let clamped = max(0, min(request.activeIndex, max(0, request.styles.count - 1)))
        _selectedIndex = State(initialValue: clamped)
        _selectedColor = State(initialValue: request.hairColor.isEmpty ? "black" : request.hairColor)
    }

    var body: some View {
        ZStack {
            if ARFaceTrackingConfiguration.isSupported {
                ARFaceTryOnContainer(
                    request: request,
                    selectedIndex: selectedIndex,
                    hairColor: selectedColor,
                    yOffsetMeters: yOffsetMm * 0.001,
                    onBindSnapshot: { fn in snapshotAction = fn }
                )
                .ignoresSafeArea()
            } else {
                VStack(spacing: 14) {
                    Image(systemName: "camera.metering.unknown")
                        .font(.system(size: 42, weight: .light))
                        .foregroundStyle(.secondary)
                    Text("当前设备不支持前置 TrueDepth AR 试戴")
                        .font(.headline)
                    Text("请在支持面容 ID 的 iPhone 上使用实时 AR 试戴功能。")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
                .padding(24)
            }

            VStack {
                HStack {
                    Button {
                        dismiss()
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "chevron.left")
                                .font(.system(size: 14, weight: .semibold))
                            Text("返回")
                                .font(.system(size: 15, weight: .semibold))
                        }
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .background(.ultraThinMaterial, in: Capsule())
                        .environment(\.colorScheme, .dark)
                    }

                    Spacer()

                    Text("Hair X · AR 实时试戴")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(.ultraThinMaterial, in: Capsule())
                        .environment(\.colorScheme, .dark)

                    Spacer()

                    Button {
                        guard !snapshotBusy else { return }
                        snapshotBusy = true
                        snapshotAction? { image in
                            snapshotBusy = false
                            guard let image,
                                  let jpg = image.jpegData(compressionQuality: 0.92)
                            else { return }
                            let dir = FileManager.default.temporaryDirectory
                                .appendingPathComponent(UUID().uuidString, isDirectory: true)
                            let url = dir.appendingPathComponent("HairX-AR-实时试戴.jpg")
                            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                            if (try? jpg.write(to: url, options: .atomic)) != nil {
                                shareFile = ARSnapshotItem(url: url)
                            }
                        }
                    } label: {
                        Image(systemName: snapshotBusy ? "hourglass" : "camera.fill")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(.white)
                            .frame(width: 40, height: 40)
                            .background(.ultraThinMaterial, in: Circle())
                            .environment(\.colorScheme, .dark)
                    }
                    .disabled(snapshotBusy || !ARFaceTrackingConfiguration.isSupported)
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)

                Spacer()

                VStack(spacing: 12) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(Array(request.styles.enumerated()), id: \.element.id) { idx, style in
                                Button {
                                    selectedIndex = idx
                                } label: {
                                    Text("\(idx + 1). \(style.name)")
                                        .font(.system(size: 14, weight: .semibold))
                                        .foregroundStyle(selectedIndex == idx ? Color(red: 20/255, green: 21/255, blue: 23/255) : .white)
                                        .padding(.horizontal, 14)
                                        .padding(.vertical, 9)
                                        .background(
                                            selectedIndex == idx
                                                ? AnyShapeStyle(Color.white)
                                                : AnyShapeStyle(Color.white.opacity(0.14)),
                                            in: Capsule()
                                        )
                                }
                            }
                        }
                        .padding(.horizontal, 2)
                    }

                    HStack(spacing: 12) {
                        HStack(spacing: 10) {
                            ForEach(colorChoices, id: \.key) { item in
                                Button {
                                    selectedColor = item.key
                                } label: {
                                    Circle()
                                        .fill(item.color)
                                        .frame(width: 26, height: 26)
                                        .overlay(
                                            Circle()
                                                .strokeBorder(
                                                    selectedColor == item.key ? Color.white : Color.white.opacity(0.32),
                                                    lineWidth: selectedColor == item.key ? 2.5 : 1.0
                                                )
                                        )
                                }
                                .accessibilityLabel(item.label)
                            }
                        }

                        Divider()
                            .frame(height: 18)
                            .overlay(Color.white.opacity(0.24))

                        HStack(spacing: 8) {
                            Text("上下微调")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(.white.opacity(0.84))
                            Slider(value: $yOffsetMm, in: -18...18, step: 1)
                                .tint(.white)
                            Text("\(Int(yOffsetMm))mm")
                                .font(.system(size: 12, weight: .medium).monospacedDigit())
                                .foregroundStyle(.white.opacity(0.88))
                                .frame(width: 42, alignment: .trailing)
                        }
                    }
                }
                .padding(14)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                .environment(\.colorScheme, .dark)
                .padding(.horizontal, 14)
                .padding(.bottom, 16)
            }
        }
        .sheet(item: $shareFile) { item in
            ARShareSheet(url: item.url)
                .presentationDetents([.medium, .large])
        }
    }
}

private struct ARSnapshotItem: Identifiable {
    let url: URL
    var id: URL { url }
}

private struct ARShareSheet: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        controller.completionWithItemsHandler = { _, _, _, _ in
            try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
        }
        return controller
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

private struct ARFaceTryOnContainer: UIViewRepresentable {
    let request: ARTryOnRequest
    let selectedIndex: Int
    let hairColor: String
    let yOffsetMeters: Float
    let onBindSnapshot: (@escaping (@escaping (UIImage?) -> Void) -> Void) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(request: request)
    }

    func makeUIView(context: Context) -> ARView {
        let arView = ARView(frame: .zero)
        arView.renderOptions.insert(.disableFaceOcclusions)

        let config = ARFaceTrackingConfiguration()
        config.isLightEstimationEnabled = true
        arView.automaticallyConfigureSession = false
        arView.session.run(config, options: [.resetTracking, .removeExistingAnchors])

        let faceAnchor = AnchorEntity(.face)
        if let occlusionMesh = try? HairStudioKit.makeMeshResource(
            part: request.occlusionHead,
            name: "FaceOcclusionHead"
        ) {
            let occlusionEntity = ModelEntity(mesh: occlusionMesh, materials: [OcclusionMaterial()])
            faceAnchor.addChild(occlusionEntity)
        }

        let holder = Entity()
        faceAnchor.addChild(holder)
        arView.scene.anchors.append(faceAnchor)

        context.coordinator.arView = arView
        context.coordinator.hairHolder = holder
        context.coordinator.applyHair(index: selectedIndex, color: hairColor, yOffset: yOffsetMeters)

        DispatchQueue.main.async {
            onBindSnapshot { completion in
                context.coordinator.arView?.snapshot(saveToHDR: false, completion: completion)
            }
        }
        return arView
    }

    func updateUIView(_ uiView: ARView, context: Context) {
        context.coordinator.applyHair(index: selectedIndex, color: hairColor, yOffset: yOffsetMeters)
    }

    static func dismantleUIView(_ uiView: ARView, coordinator: Coordinator) {
        uiView.session.pause()
        coordinator.arView = nil
    }

    final class Coordinator {
        let request: ARTryOnRequest
        weak var arView: ARView?
        var hairHolder: Entity?
        private var meshCache: [Int: MeshResource] = [:]
        private var activeIndex: Int = -1
        private var activeColor: String = ""
        private var hairEntity: ModelEntity?

        init(request: ARTryOnRequest) {
            self.request = request
        }

        func applyHair(index: Int, color: String, yOffset: Float) {
            guard let holder = hairHolder,
                  index >= 0,
                  index < request.styles.count
            else { return }

            holder.position = SIMD3<Float>(0, yOffset, 0)

            if activeIndex != index || activeColor != color {
                activeIndex = index
                activeColor = color
                let style = request.styles[index]
                let mesh: MeshResource
                if let cached = meshCache[index] {
                    mesh = cached
                } else if let built = try? HairStudioKit.makeMeshResource(part: style.hair, name: "ARHair-\(style.id)") {
                    meshCache[index] = built
                    mesh = built
                } else {
                    return
                }
                let mat = HairStudioKit.makeHairMaterial(
                    hairColor: color,
                    texDataURL: style.hair.texB64,
                    hasAlpha: style.hair.hasAlpha ?? false
                )
                if let existing = hairEntity {
                    existing.model = ModelComponent(mesh: mesh, materials: [mat])
                } else {
                    let entity = ModelEntity(mesh: mesh, materials: [mat])
                    holder.addChild(entity)
                    hairEntity = entity
                }
            }
        }
    }
}
