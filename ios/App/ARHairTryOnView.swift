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

    private var colorChoices: [(key: String, label: String, color: Color)] {
        StudioPalette.shared.hair.compactMap { swatch in
            guard let key = swatch.key else { return nil }
            return (key, swatch.name, Color(uiColor: swatch.tint))
        }
    }

    init(request: ARTryOnRequest) {
        self.request = request
        let clamped = max(0, min(request.activeIndex, max(0, request.styles.count - 1)))
        _selectedIndex = State(initialValue: clamped)
        _selectedColor = State(initialValue: request.hairColor.isEmpty ? "black" : request.hairColor)
    }

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var snapshotError = false

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if ARFaceTrackingConfiguration.isSupported {
                ARFaceTryOnContainer(
                    request: request,
                    selectedIndex: selectedIndex,
                    hairColor: selectedColor,
                    yOffsetMeters: yOffsetMm * 0.001,
                    onBindSnapshot: { fn in snapshotAction = fn }
                )
                .ignoresSafeArea()
                VStack {
                    Spacer()
                    adjustments
                }
            } else {
                ContentUnavailableView(hx("此设备不支持实时试戴", "Live try-on is unavailable"), systemImage: "camera.viewfinder",
                                       description: Text(hx("请在支持 TrueDepth 的 iPhone 上使用。", "Use an iPhone with a TrueDepth camera.")))
            }
        }
        .navigationTitle(hx("实时试戴", "Live Try-On"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button { dismiss() } label: { Label(hx("关闭", "Close"), systemImage: "xmark") }
            }
            ToolbarItem(placement: .primaryAction) {
                Button(action: snapshot) {
                    Label(hx("拍照并分享", "Capture and Share"), systemImage: snapshotBusy ? "hourglass" : "camera.fill")
                }
                .disabled(snapshotBusy || snapshotAction == nil)
            }
        }
        .environment(\.colorScheme, .dark)
        .toolbarColorScheme(.dark, for: .navigationBar, .tabBar)
        .alert(hx("未能拍摄照片", "Couldn’t take a photo"), isPresented: $snapshotError) {
            Button(hx("好", "OK"), role: .cancel) {}
        }
        .sheet(item: $shareFile) { item in
            ARShareSheet(url: item.url)
                .presentationDetents([.medium, .large])
        }
    }

    private var adjustments: some View {
        VStack(spacing: 12) {
            if request.styles.count > 1 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(Array(request.styles.enumerated()), id: \.element.id) { idx, style in
                            Button {
                                selectedIndex = idx
                                HapticEngine.trigger("selection")
                            } label: {
                                Text(style.name).font(.subheadline.weight(.medium))
                                    .foregroundStyle(selectedIndex == idx ? Color.black : .white)
                                    .padding(.horizontal, 14).frame(minHeight: 44)
                                    .background(selectedIndex == idx ? Color.white : .clear, in: Capsule())
                            }
                            .accessibilityAddTraits(selectedIndex == idx ? .isSelected : [])
                        }
                    }
                    .animation(reduceMotion ? nil : .smooth(duration: 0.24), value: selectedIndex)
                }
            } else if let only = request.styles.first {
                Text(only.name).font(.headline)
            }
            VStack(spacing: 2) {
                ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 0) {
                    ForEach(colorChoices, id: \.key) { item in
                        Button {
                            selectedColor = item.key
                            HapticEngine.trigger("selection")
                        } label: {
                            Circle().fill(item.color).frame(width: 28, height: 28)
                                .overlay {
                                    Circle().strokeBorder(
                                        selectedColor == item.key ? Color.white : Color.white.opacity(0.34),
                                        lineWidth: selectedColor == item.key ? 2 : 1
                                    )
                                }
                                .scaleEffect(selectedColor == item.key ? 1.16 : 1)
                                .frame(width: 44, height: 44).contentShape(Rectangle())
                        }
                        .id(item.key)
                        .accessibilityLabel(item.label)
                        .accessibilityAddTraits(selectedColor == item.key ? .isSelected : [])
                    }
                }
                .scrollTargetLayout()
                .animation(reduceMotion ? nil : .spring(duration: 0.3), value: selectedColor)
                }
                .scrollPosition(id: Binding<String?>(get: { selectedColor }, set: { _ in }), anchor: .center)
                Text(colorChoices.first(where: { $0.key == selectedColor })?.label ?? "")
                    .font(.subheadline.weight(.medium)).contentTransition(.opacity)
            }
            HStack(spacing: 12) {
                Image(systemName: "arrow.up.and.down")
                Slider(value: $yOffsetMm, in: -18...18, step: 1)
                    .tint(.white).accessibilityLabel(hx("发型高度", "Hair height"))
                    .accessibilityValue(hx("\(Int(yOffsetMm)) 毫米", "\(Int(yOffsetMm)) millimeters"))
                Text("\(Int(yOffsetMm)) mm")
                    .font(.caption.monospacedDigit()).frame(width: 54, alignment: .trailing)
                    .contentTransition(.numericText())
                Button {
                    withAnimation(reduceMotion ? nil : .smooth(duration: 0.26)) { yOffsetMm = 0 }
                } label: {
                    Image(systemName: "arrow.counterclockwise").frame(width: 44, height: 44)
                }
                .accessibilityLabel(hx("重置高度", "Reset height"))
            }
        }
        .foregroundStyle(.white).tint(.white)
        .padding(.horizontal, 16).padding(.vertical, 14)
        .controlShelf()
        .padding(.horizontal, 14).padding(.bottom, 12)
    }

    private func snapshot() {
        guard !snapshotBusy, let snapshotAction else { return }
        snapshotBusy = true
        snapshotAction { image in
            snapshotBusy = false
            guard let jpg = image?.jpegData(compressionQuality: 0.92) else {
                snapshotError = true
                return
            }
            let dir = FileManager.default.temporaryDirectory
                .appendingPathComponent(UUID().uuidString, isDirectory: true)
            let url = dir.appendingPathComponent(hx("HairX-AR-实时试戴.jpg", "HairX-AR-TryOn.jpg"))
            do {
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                try jpg.write(to: url, options: .atomic)
                shareFile = ARSnapshotItem(url: url)
            } catch {
                snapshotError = true
            }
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
        arView.renderOptions.insert(.disableFaceMesh)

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
