import Combine
import Foundation
import Metal
import RealityKit
import UIKit
import simd

/// The bundled character carries the scanned-light fan, the phone and the
/// hair on the same skeleton. Only the twelve windows are separate models.
@available(iOS 18.0, *)
@MainActor
final class HomeStage {
    enum LoadError: Error {
        case noActor, missingAnimation, noShaders, missingPortrait(String)
    }

    let root = Entity()
    let camera = PerspectiveCamera()
    let presentation: HomePresentation
    private let wall = Entity()
    private let figure = Entity()
    private let actor: Entity
    private let motion: AnimationResource
    private let key = DirectionalLight(), rim = DirectionalLight(), fill = DirectionalLight()
    private var controller: AnimationPlaybackController?
    private let anchor = AnchorEntity(world: .zero)
    private weak var surface: ARView?
    private var subscription: (any Cancellable)?
    private var ended = false
    private var probe: UUID?
    private var nextProbe: TimeInterval = 0
    private let ticks = AsyncStream<TimeInterval>.makeStream(bufferingPolicy: .bufferingNewest(1))
    private var gate: HomeFrameGate
    var updates: AsyncStream<TimeInterval> { ticks.stream }
    var stalled: Bool { gate.stalled(at: CACurrentMediaTime()) }
    #if targetEnvironment(simulator)
    var failurePhase: String { gate.failurePhase }
    #endif

    private let sortGroup = ModelSortGroup()
    private var tiles: [Tile] = []
    private var lastFrame: HomeMotion?
    private var isDark: Bool?
    private var wallSettled = false
    private var lastWallTime: Float?

    private struct Tile {
        let entity: ModelEntity
        var glass: CustomMaterial
        var order: Int32 = -1
    }

    /// Only share immutable resources. A previous surface can still be
    /// tearing down while the tab's next view is already on screen.
    struct Assets {
        let presentation: HomePresentation
        let character: Entity
        let mesh: MeshResource
        let panels: [CustomMaterial]
        let footprint: ModelEntity
    }

    static func load(presentation: HomePresentation) async throws -> Assets {
        guard let url = Bundle.main.url(forResource: "HomeActor", withExtension: "usdz") else {
            throw LoadError.noActor
        }
        guard let library = MTLCreateSystemDefaultDevice()?.makeDefaultLibrary() else {
            throw LoadError.noShaders
        }
        let character = try await Entity(contentsOf: url)
        try Task.checkCancellation()
        let panels: [CustomMaterial]
        switch presentation {
        case .hair: panels = try await ribbon(library: library)
        case .eyewear: panels = try await frameWall(library: library)
        }
        let mesh = try strip(divisions: presentation == .hair ? HomeMotion.divisions : 1)
        var shade = try CustomMaterial(
            surfaceShader: .init(named: "hairXFootprint", in: library), lightingModel: .unlit
        )
        shade.blending = .transparent(opacity: .init(floatLiteral: 1))
        let floor = ModelEntity(mesh: .generatePlane(width: 1.44, depth: 1.16), materials: [shade])
        floor.position.y = -0.005
        return Assets(presentation: presentation, character: character, mesh: mesh,
                      panels: panels, footprint: floor)
    }

    private static func animationSource(in node: Entity) -> (Entity, AnimationResource)? {
        if let clip = node.availableAnimations.first { return (node, clip) }
        for child in node.children {
            if let source = animationSource(in: child) { return source }
        }
        return nil
    }

    init(assets: Assets, coldStart: Bool) throws {
        let character = assets.character.clone(recursive: true)
        guard let (owner, animation) = Self.animationSource(in: character) else {
            throw LoadError.missingAnimation
        }
        presentation = assets.presentation
        actor = owner
        motion = animation
        gate = HomeFrameGate(start: CACurrentMediaTime(), coldStart: coldStart)
        figure.addChild(character)
        root.addChild(figure)
        camera.camera.near = 0.15
        camera.camera.far = 20
        camera.camera.fieldOfViewOrientation = .vertical
        func place(_ light: DirectionalLight, _ position: SIMD3<Float>, _ color: UIColor) {
            light.light.color = color
            light.look(at: .zero, from: position, relativeTo: nil)
            root.addChild(light)
        }
        place(key, [-2, 7, -4], UIColor(red: 1, green: 0.965, blue: 0.925, alpha: 1))
        place(rim, [4, 2, 4], UIColor(red: 0.59, green: 0.77, blue: 1, alpha: 1))
        place(fill, [-5, 3, 4], UIColor(red: 0.90, green: 0.94, blue: 1, alpha: 1))
        root.addChild(assets.footprint.clone(recursive: true))
        if presentation == .eyewear { root.addChild(wall) }
        for (index, glass) in assets.panels.enumerated() {
            let entity = ModelEntity(mesh: assets.mesh, materials: [glass])
            switch presentation {
            case .hair:
                entity.name = "Window." + HomeMotion.portraits[index]
                root.addChild(entity)
            case .eyewear:
                entity.name = "Frame.\(index)"
                entity.isEnabled = false
                entity.orientation = simd_quatf(simd_float3x3(columns: (FrameMotion.right, FrameMotion.up, FrameMotion.inward)))
                entity.components.set(ModelSortGroupComponent(group: sortGroup, order: Int32(index)))
                wall.addChild(entity)
            }
            tiles.append(Tile(entity: entity, glass: glass))
        }
    }

    /// Decode and downsample off the main actor. Only the final photo needs to
    /// fill a large window. Do not upload all seven contact sheets to the GPU.
    private nonisolated static func bitmap(id: String, lead: Bool) async throws -> CGImage {
        try Task.checkCancellation()
        return try autoreleasepool {
            guard let original = HairPortrait.image(for: id)?.cgImage else {
                throw LoadError.missingPortrait(id)
            }
            let width = min(original.width, lead ? 672 : 196)
            let height = max(1, original.height * width / original.width)
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let context = CGContext(data: nil, width: width, height: height,
                                          bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                          bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
                throw LoadError.missingPortrait(id)
            }
            context.interpolationQuality = .high
            context.draw(original, in: CGRect(x: 0, y: 0, width: CGFloat(width), height: CGFloat(height)))
            guard let result = context.makeImage() else { throw LoadError.missingPortrait(id) }
            return result
        }
    }

    private static func ribbon(library: MTLLibrary) async throws -> [CustomMaterial] {
        var panels: [CustomMaterial] = []
        var glass = try CustomMaterial(
            surfaceShader: .init(named: "hairXWindow", in: library),
            geometryModifier: .init(named: "hairXCurve", in: library), lightingModel: .unlit
        )
        glass.faceCulling = .none
        glass.blending = .transparent(opacity: .init(floatLiteral: 1))
        for (index, id) in HomeMotion.portraits.enumerated() {
            let image = try await Self.bitmap(id: id, lead: index == 0)
            try Task.checkCancellation()
            let photo = try await TextureResource(image: image, options: .init(semantic: .color))
            try Task.checkCancellation()
            glass.custom.texture = .init(photo)
            panels.append(glass)
        }
        return panels
    }

    private static func frameWall(library: MTLLibrary) async throws -> [CustomMaterial] {
        guard let image = UIImage(named: "FrameCatalog")?.cgImage else {
            throw LoadError.missingPortrait("FrameCatalog")
        }
        // One shared atlas, one draw per independent glass window. There
        // is deliberately no board behind the transparent space between them.
        let atlas = try await TextureResource(image: image, options: .init(semantic: .color))
        try Task.checkCancellation()
        var glass = try CustomMaterial(
            surfaceShader: .init(named: "hairXEyewear", in: library), lightingModel: .unlit
        )
        glass.faceCulling = .none
        glass.blending = .transparent(opacity: .init(floatLiteral: 1))
        // Shadow margins overlap on one plane. Keep depth testing against
        // the figure, but never let a transparent edge mask the next frame.
        glass.writesDepth = false
        glass.custom.texture = .init(atlas)
        return Array(repeating: glass, count: FrameMotion.count)
    }

    private static func strip(divisions: Int) throws -> MeshResource {
        var vertices: [SIMD3<Float>] = []
        var uv: [SIMD2<Float>] = []
        var indices: [UInt32] = []
        for i in 0...divisions {
            let u = Float(i) / Float(divisions)
            vertices += [[u - 0.5, -0.5, 0], [u - 0.5, 0.5, 0]]
            uv += [[u, 0], [u, 1]]
            if i > 0 {
                let j = UInt32(i * 2)
                indices += [j - 2, j, j - 1, j - 1, j, j + 1]
            }
        }
        var descriptor = MeshDescriptor(name: "Hair X window")
        descriptor.positions = MeshBuffers.Positions(vertices)
        descriptor.normals = MeshBuffers.Normals(Array(repeating: SIMD3<Float>(0, 0, 1), count: vertices.count))
        descriptor.textureCoordinates = MeshBuffers.TextureCoordinates(uv)
        descriptor.primitives = .triangles(indices)
        return try MeshResource.generate(from: [descriptor])
    }

    // Start only after attaching to the virtual scene. Scrubbing a paused
    // controller avoids separate animation clocks drifting during interruptions.
    func attach(to view: ARView) {
        guard !ended, subscription == nil else { return }
        surface = view
        anchor.addChild(camera)
        anchor.addChild(root)
        view.scene.addAnchor(anchor)
        controller = actor.playAnimation(motion, transitionDuration: 0, startsPaused: true)
        let sink = ticks.continuation
        subscription = view.scene.subscribe(to: SceneEvents.Update.self) { _ in
            sink.yield(CACurrentMediaTime())
        }
        gate.mounted(at: CACurrentMediaTime())
    }

    /// The watchdog and the frame consumer both run on the main actor and
    /// only inspect the health of their own mounted stage.
    func canReveal(at stamp: TimeInterval) -> Bool {
        guard let surface, !ended else { return false }
        let attached = surface.window != nil && surface.bounds.width > 1 && surface.bounds.height > 1
            && root.scene === surface.scene && camera.scene === surface.scene
            && root.isActive && camera.isActive && actor.isActive
        gate.observe(at: stamp, attached: attached)
        guard gate.stable else {
            probe = nil
            return false
        }
        if !gate.ready && probe == nil && stamp >= nextProbe {
            // This is a sample of the non-AR scene only, never the user's
            // camera or the interface. Do not read back during normal playback.
            let id = UUID()
            probe = id
            nextProbe = stamp + 0.2
            surface.snapshot(saveToHDR: false) { [weak self] image in
                Task { @MainActor [weak self] in
                    guard let self, self.probe == id, !self.ended else { return }
                    self.probe = nil
                    guard let image = image?.cgImage else { return }
                    self.gate.checkImage(Self.luminance(image), at: CACurrentMediaTime())
                }
            }
        }
        return gate.ready
    }

    private static func luminance(_ image: CGImage) -> [UInt8] {
        let width = 48, height = 54
        var pixels = [UInt8](repeating: 0, count: width * height)
        pixels.withUnsafeMutableBytes { bytes in
            guard let context = CGContext(data: bytes.baseAddress, width: width, height: height,
                                          bitsPerComponent: 8, bytesPerRow: width,
                                          space: CGColorSpaceCreateDeviceGray(),
                                          bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return }
            context.interpolationQuality = .low
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        }
        return pixels
    }

    func detach() {
        guard !ended else { return }
        ended = true
        probe = nil
        subscription?.cancel()
        subscription = nil
        ticks.continuation.finish()
        controller?.stop()
        controller = nil
        surface?.scene.removeAnchor(anchor)
        surface = nil
    }

    func paint(at time: Float, dark: Bool) {
        let changed = dark != isDark
        if changed {
            isDark = dark
            key.light.intensity = dark ? 920 : 1550
            rim.light.intensity = dark ? 2250 : 1380
            fill.light.intensity = dark ? 245 : 430
        }
        if presentation == .eyewear {
            paintFrameWall(at: time, dark: dark, relight: changed)
            return
        }
        let cue = HomeMotion(time)
        let settled = cue.time >= HomeMotion.duration && (lastFrame?.time ?? 0) >= HomeMotion.duration
        let reframing = lastFrame?.framing != cue.framing
        lastFrame = cue
        figure.scale = [1 + cue.breath * 0.002, 1 + cue.breath * 0.0022, 1]
        if settled && !changed {
            // Idle uses just two transform writes. No image, material, camera
            // or skeleton work, and no automatic restart of the scan.
            if let match = cue.pane(0) { tiles[0].entity.position = match.center }
            return
        }
        if !settled, let controller {
            let end = max(0, controller.duration - 0.001)
            controller.time = min(end, TimeInterval(cue.time))
        }
        if reframing {
            camera.camera.fieldOfViewInDegrees = cue.fieldOfView
            camera.look(at: cue.focus, from: HomeMotion.eye, relativeTo: nil)
        }
        let detached = HomeMotion.smooth(3.02, 3.38, cue.time)
        var depths: [(index: Int, distance: Float)] = []
        for index in tiles.indices {
            let entity = tiles[index].entity
            guard let pane = cue.pane(index) else {
                if entity.isEnabled { entity.isEnabled = false }
                continue
            }
            if !entity.isEnabled { entity.isEnabled = true }
            let axes = simd_float3x3(columns: (pane.right, pane.up, pane.inward))
            entity.transform = Transform(scale: [pane.width, pane.height, pane.width],
                                         rotation: simd_quatf(axes), translation: pane.center)
            let transition = index == 0 ? pane.unroll + cue.reveal : pane.opacity - 1
            tiles[index].glass.custom.value = SIMD4(pane.angle, detached, transition, dark ? 1 : 0)
            entity.model?.materials = [tiles[index].glass]
            depths.append((index, simd_distance_squared(pane.center, HomeMotion.eye)))
        }
        // Composite back-to-front across the loop, also as windows drift apart.
        depths.sort { $0.distance > $1.distance }
        for (rank, entry) in depths.enumerated() {
            let i = entry.index, order = Int32(rank)
            guard tiles[i].order != order else { continue }
            tiles[i].order = order
            tiles[i].entity.components.set(ModelSortGroupComponent(group: sortGroup, order: order))
        }
    }

    private func paintFrameWall(at time: Float, dark: Bool, relight: Bool) {
        let cue = FrameMotion(time)
        if lastWallTime == nil || time < (lastWallTime ?? 0) {
            camera.camera.fieldOfViewInDegrees = FrameMotion.fieldOfView
            camera.look(at: FrameMotion.focus, from: HomeMotion.eye, relativeTo: nil)
            wallSettled = false
        }
        lastWallTime = time
        figure.scale = [1 + cue.breath * 0.002, 1 + cue.breath * 0.0022, 1]
        wall.position.y = cue.lift
        if wallSettled && !relight { return }
        if !wallSettled, let controller {
            controller.time = min(max(0, controller.duration - 0.001), TimeInterval(cue.pose))
        }
        for index in tiles.indices {
            let entity = tiles[index].entity
            guard let pane = cue.pane(index) else {
                if entity.isEnabled { entity.isEnabled = false }
                continue
            }
            if !wallSettled {
                if !entity.isEnabled { entity.isEnabled = true }
                entity.position = pane.center
                // The transparent margin is reserved for the glass shadow.
                let s = 1.36 * pane.scale
                entity.scale = [s * FrameMotion.width, s * FrameMotion.height, 1]
            }
            tiles[index].glass.custom.value = SIMD4(Float(index), pane.age, FrameMotion.photoScale, dark ? 1 : 0)
            entity.model?.materials = [tiles[index].glass]
        }
        wallSettled = time >= FrameMotion.duration
    }
}
