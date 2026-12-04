import CoreGraphics
import Foundation
import RealityKit
import SceneKit
import simd
import UIKit

struct HairMeshPart: Decodable {
    let posB64: String
    let nrmB64: String
    let uvB64: String
    let idxB64: String
    let texB64: String?
    let hasAlpha: Bool?
}

struct StudioRenderRequest: Decodable {
    let requestId: String
    let head: HairMeshPart
    let scalp: HairMeshPart?
    let hair: HairMeshPart?
    let fixedCenter: [Float]
    let fixedSpan: Float
    let yaw: Float
    let pitch: Float
    let skinMode: Int
    let hairColor: String
    let styleName: String
    let shapeName: String
    let note: String
    let colorLabel: String
}

struct USDZExportRequest: Decodable {
    let head: HairMeshPart
    let scalp: HairMeshPart?
    let hair: HairMeshPart?
    let fixedCenter: [Float]
    let skinMode: Int
    let hairColor: String
    let styleName: String
}

enum HairStudioKit {
    static func headColor(skinMode: Int) -> UIColor {
        if skinMode == 1 {
            return UIColor(red: 0.84, green: 0.85, blue: 0.87, alpha: 1.0)
        }
        return UIColor(red: 0.67, green: 0.68, blue: 0.70, alpha: 1.0)
    }

    static func hairTintColor(key: String) -> UIColor {
        switch key {
        case "espresso":
            return UIColor(red: 0.25, green: 0.16, blue: 0.11, alpha: 1.0)
        case "ash":
            return UIColor(red: 0.31, green: 0.29, blue: 0.28, alpha: 1.0)
        default:
            return UIColor(red: 0.14, green: 0.15, blue: 0.18, alpha: 1.0)
        }
    }

    static func decodePackedFloats(_ b64: String) -> [Float]? {
        guard let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters),
              data.count % 4 == 0
        else { return nil }
        let count = data.count / 4
        var out = [Float](repeating: 0, count: count)
        data.withUnsafeBytes { raw in
            guard let ptr = raw.baseAddress else { return }
            for i in 0..<count {
                let le = ptr.load(fromByteOffset: i * 4, as: UInt32.self)
                out[i] = Float(bitPattern: UInt32(littleEndian: le))
            }
        }
        return out
    }

    static func decodePackedUInt32(_ b64: String) -> [UInt32]? {
        guard let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters),
              data.count % 4 == 0
        else { return nil }
        let count = data.count / 4
        var out = [UInt32](repeating: 0, count: count)
        data.withUnsafeBytes { raw in
            guard let ptr = raw.baseAddress else { return }
            for i in 0..<count {
                let le = ptr.load(fromByteOffset: i * 4, as: UInt32.self)
                out[i] = UInt32(littleEndian: le)
            }
        }
        return out
    }

    static func unpackGeometry(
        part: HairMeshPart,
        offset: SIMD3<Float>,
        scale: Float
    ) -> (positions: [SIMD3<Float>], normals: [SIMD3<Float>], uvs: [SIMD2<Float>], indices: [UInt32])? {
        guard let posF = decodePackedFloats(part.posB64),
              let nrmF = decodePackedFloats(part.nrmB64),
              let uvF = decodePackedFloats(part.uvB64),
              let indices = decodePackedUInt32(part.idxB64),
              posF.count >= 9,
              posF.count % 3 == 0,
              nrmF.count == posF.count,
              uvF.count == (posF.count / 3) * 2,
              indices.count >= 3
        else { return nil }

        let vCount = posF.count / 3
        var positions = [SIMD3<Float>]()
        positions.reserveCapacity(vCount)
        var normals = [SIMD3<Float>]()
        normals.reserveCapacity(vCount)
        var uvs = [SIMD2<Float>]()
        uvs.reserveCapacity(vCount)

        for v in 0..<vCount {
            let p = SIMD3<Float>(
                (posF[v * 3] - offset.x) * scale,
                (posF[v * 3 + 1] - offset.y) * scale,
                (posF[v * 3 + 2] - offset.z) * scale
            )
            positions.append(p)

            let n = SIMD3<Float>(nrmF[v * 3], nrmF[v * 3 + 1], nrmF[v * 3 + 2])
            let len = simd_length(n)
            normals.append(len > 1e-6 ? n / len : SIMD3<Float>(0, 0, 1))

            let u = uvF[v * 2]
            let vCoord = 1.0 - uvF[v * 2 + 1]
            uvs.append(SIMD2<Float>(u, vCoord))
        }

        return (positions, normals, uvs, indices)
    }

    static func makeMeshResource(
        part: HairMeshPart,
        name: String,
        offset: SIMD3<Float> = .zero,
        scale: Float = 1.0
    ) throws -> MeshResource {
        guard let geo = unpackGeometry(part: part, offset: offset, scale: scale) else {
            throw NSError(domain: "HairStudioKit", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid mesh buffers"])
        }
        var descriptor = MeshDescriptor(name: name)
        descriptor.positions = MeshBuffers.Positions(geo.positions)
        descriptor.normals = MeshBuffers.Normals(geo.normals)
        descriptor.textureCoordinates = MeshBuffers.TextureCoordinates(geo.uvs)
        descriptor.primitives = .triangles(geo.indices)
        return try MeshResource.generate(from: [descriptor])
    }

    static func tintedHairCGImage(dataURL: String, tint: UIColor) -> CGImage? {
        let base64: String
        if let r = dataURL.range(of: "data:image/png;base64,") {
            base64 = String(dataURL[r.upperBound...])
        } else if let r = dataURL.range(of: "data:image/jpeg;base64,") {
            base64 = String(dataURL[r.upperBound...])
        } else {
            base64 = dataURL
        }
        guard let imgData = Data(base64Encoded: base64, options: .ignoreUnknownCharacters),
              let image = UIImage(data: imgData),
              let cgImage = image.cgImage
        else { return nil }

        let width = cgImage.width
        let height = cgImage.height
        guard width > 0, height > 0 else { return nil }

        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let colorSpace = CGColorSpaceCreateDeviceRGB()
        guard let ctx = CGContext(
            data: &pixels,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width * 4,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return cgImage }

        ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))

        var tr: CGFloat = 0.14
        var tg: CGFloat = 0.15
        var tb: CGFloat = 0.18
        var ta: CGFloat = 1.0
        tint.getRed(&tr, green: &tg, blue: &tb, alpha: &ta)
        let rMul = Float(tr) * 1.38
        let gMul = Float(tg) * 1.38
        let bMul = Float(tb) * 1.38

        for i in stride(from: 0, to: pixels.count, by: 4) {
            let a = Float(pixels[i + 3])
            if a <= 0 { continue }
            let alphaNorm = a / 255.0
            let lum = (Float(pixels[i]) / a)
            let nr = min(1.0, max(0.0, lum * rMul)) * alphaNorm * 255.0
            let ng = min(1.0, max(0.0, lum * gMul)) * alphaNorm * 255.0
            let nb = min(1.0, max(0.0, lum * bMul)) * alphaNorm * 255.0
            pixels[i] = UInt8(nr)
            pixels[i + 1] = UInt8(ng)
            pixels[i + 2] = UInt8(nb)
        }

        return ctx.makeImage() ?? cgImage
    }

    static func scalpColor(hairColor: String) -> UIColor {
        let base = hairTintColor(key: hairColor)
        var r: CGFloat = 0.14
        var g: CGFloat = 0.15
        var b: CGFloat = 0.18
        var a: CGFloat = 1.0
        base.getRed(&r, green: &g, blue: &b, alpha: &a)
        return UIColor(red: r * 0.62, green: g * 0.62, blue: b * 0.62, alpha: 1.0)
    }

    static func makeHeadMaterial(skinMode: Int) -> PhysicallyBasedMaterial {
        var mat = PhysicallyBasedMaterial()
        mat.baseColor = .init(tint: headColor(skinMode: skinMode))
        mat.roughness = .init(floatLiteral: 0.64)
        mat.metallic = .init(floatLiteral: 0.0)
        return mat
    }

    static func makeScalpMaterial(hairColor: String) -> PhysicallyBasedMaterial {
        var mat = PhysicallyBasedMaterial()
        mat.baseColor = .init(tint: scalpColor(hairColor: hairColor))
        mat.roughness = .init(floatLiteral: 0.72)
        mat.metallic = .init(floatLiteral: 0.0)
        return mat
    }

    static func makeHairMaterial(hairColor: String, texDataURL: String?, hasAlpha: Bool) -> PhysicallyBasedMaterial {
        var mat = PhysicallyBasedMaterial()
        let tint = hairTintColor(key: hairColor)
        mat.roughness = .init(floatLiteral: 0.38)
        mat.metallic = .init(floatLiteral: 0.05)
        mat.faceCulling = .none

        if let texDataURL,
           let cgImage = tintedHairCGImage(dataURL: texDataURL, tint: tint),
           let texRes = try? TextureResource.generate(
               from: cgImage,
               withName: "HairTex-\(UUID().uuidString)",
               options: .init(semantic: .color)
           ) {
            mat.baseColor = .init(texture: .init(texRes))
            if hasAlpha {
                mat.blending = .transparent(opacity: .init(floatLiteral: 1.0))
                mat.opacityThreshold = 0.36
            }
        } else {
            mat.baseColor = .init(tint: tint)
        }
        return mat
    }
}

enum RealityKitPosterRenderer {
    @MainActor
    static func render(request: StudioRenderRequest, completion: @escaping (String?) -> Void) {
        let center: SIMD3<Float>
        if request.fixedCenter.count >= 3 {
            center = SIMD3<Float>(request.fixedCenter[0], request.fixedCenter[1], request.fixedCenter[2])
        } else {
            center = .zero
        }
        let scale: Float = 2.0 / max(request.fixedSpan, 0.05)

        let headMesh: MeshResource
        do {
            headMesh = try HairStudioKit.makeMeshResource(
                part: request.head,
                name: "HeadStudio",
                offset: center,
                scale: scale
            )
        } catch {
            completion(nil)
            return
        }

        var scalpEntity: ModelEntity?
        if let scalpPart = request.scalp,
           let scalpMesh = try? HairStudioKit.makeMeshResource(
               part: scalpPart,
               name: "ScalpStudio",
               offset: center,
               scale: scale
           ) {
            scalpEntity = ModelEntity(
                mesh: scalpMesh,
                materials: [HairStudioKit.makeScalpMaterial(hairColor: request.hairColor)]
            )
        }

        var hairEntity: ModelEntity?
        if let hairPart = request.hair {
            if let hairMesh = try? HairStudioKit.makeMeshResource(
                part: hairPart,
                name: "HairStudio",
                offset: center,
                scale: scale
            ) {
                let hairMat = HairStudioKit.makeHairMaterial(
                    hairColor: request.hairColor,
                    texDataURL: hairPart.texB64,
                    hasAlpha: hairPart.hasAlpha ?? false
                )
                hairEntity = ModelEntity(mesh: hairMesh, materials: [hairMat])
            }
        }

        let arView = ARView(
            frame: CGRect(x: 0, y: 0, width: 540, height: 720),
            cameraMode: .nonAR,
            automaticallyConfigureSession: false
        )
        arView.contentScaleFactor = 2.0
        arView.isOpaque = false
        arView.backgroundColor = .clear
        arView.environment.background = .color(.clear)
        arView.isUserInteractionEnabled = false

        let keyWindow = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
            .first(where: { $0.isKeyWindow })
            ?? UIApplication.shared.connectedScenes
                .compactMap { $0 as? UIWindowScene }
                .flatMap { $0.windows }
                .first

        guard let hostWindow = keyWindow else {
            completion(nil)
            return
        }
        hostWindow.insertSubview(arView, at: 0)

        let sceneAnchor = AnchorEntity(world: .zero)
        let modelRoot = Entity()
        let headEntity = ModelEntity(mesh: headMesh, materials: [HairStudioKit.makeHeadMaterial(skinMode: request.skinMode)])
        modelRoot.addChild(headEntity)
        if let scalpEntity {
            modelRoot.addChild(scalpEntity)
        }
        if let hairEntity {
            modelRoot.addChild(hairEntity)
        }

        let qYaw = simd_quatf(angle: request.yaw, axis: SIMD3<Float>(0, 1, 0))
        let qPitch = simd_quatf(angle: request.pitch, axis: SIMD3<Float>(1, 0, 0))
        modelRoot.orientation = qPitch * qYaw
        sceneAnchor.addChild(modelRoot)

        let camera = PerspectiveCamera()
        camera.camera.fieldOfViewInDegrees = 34
        camera.look(at: SIMD3<Float>(0, -0.06, 0), from: SIMD3<Float>(0, -0.06, 2.75), relativeTo: nil)
        sceneAnchor.addChild(camera)

        let keyLight = DirectionalLight()
        keyLight.light.color = UIColor(red: 1.0, green: 0.99, blue: 0.97, alpha: 1.0)
        keyLight.light.intensity = 2500
        keyLight.shadow = DirectionalLightComponent.Shadow()
        keyLight.look(at: .zero, from: SIMD3<Float>(-0.75, 1.30, 1.45), relativeTo: nil)
        sceneAnchor.addChild(keyLight)

        let fillLight = DirectionalLight()
        fillLight.light.color = UIColor(red: 0.93, green: 0.96, blue: 1.0, alpha: 1.0)
        fillLight.light.intensity = 1000
        fillLight.look(at: .zero, from: SIMD3<Float>(1.35, 0.35, 1.05), relativeTo: nil)
        sceneAnchor.addChild(fillLight)

        let rimLight = DirectionalLight()
        rimLight.light.color = UIColor(red: 0.96, green: 0.97, blue: 1.0, alpha: 1.0)
        rimLight.light.intensity = 1150
        rimLight.look(at: .zero, from: SIMD3<Float>(0.0, 1.45, -1.25), relativeTo: nil)
        sceneAnchor.addChild(rimLight)

        arView.scene.anchors.append(sceneAnchor)

        DispatchQueue.main.asyncAfter(deadline: .now() + 0.24) {
            arView.snapshot(saveToHDR: false) { snapshotImage in
                arView.removeFromSuperview()
                guard let modelImage = snapshotImage else {
                    completion(nil)
                    return
                }
                let posterImage = composePoster(modelImage: modelImage, request: request)
                guard let jpegData = posterImage.jpegData(compressionQuality: 0.93) else {
                    completion(nil)
                    return
                }
                completion("data:image/jpeg;base64," + jpegData.base64EncodedString())
            }
        }
    }

    private static func composePoster(modelImage: UIImage, request: StudioRenderRequest) -> UIImage {
        let size = CGSize(width: 1080, height: 1440)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.0
        format.opaque = true
        let renderer = UIGraphicsImageRenderer(size: size, format: format)

        return renderer.image { context in
            let cg = context.cgContext
            let colorSpace = CGColorSpaceCreateDeviceRGB()

            // Clean grey-white studio radial backdrop
            let bgColors = [
                UIColor(red: 0.95, green: 0.955, blue: 0.965, alpha: 1).cgColor,
                UIColor(red: 0.90, green: 0.906, blue: 0.922, alpha: 1).cgColor,
                UIColor(red: 0.847, green: 0.859, blue: 0.878, alpha: 1).cgColor,
            ] as CFArray
            if let bgGrad = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 0.62, 1.0]) {
                cg.drawRadialGradient(
                    bgGrad,
                    startCenter: CGPoint(x: size.width * 0.48, y: size.height * 0.36),
                    startRadius: size.width * 0.06,
                    endCenter: CGPoint(x: size.width * 0.50, y: size.height * 0.45),
                    endRadius: size.height * 0.72,
                    options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
                )
            }

            let spotColors = [
                UIColor(white: 1.0, alpha: 0.48).cgColor,
                UIColor(white: 1.0, alpha: 0.0).cgColor,
            ] as CFArray
            if let spotGrad = CGGradient(colorsSpace: colorSpace, colors: spotColors, locations: [0.0, 1.0]) {
                cg.drawRadialGradient(
                    spotGrad,
                    startCenter: CGPoint(x: size.width * 0.28, y: size.height * 0.20),
                    startRadius: 20,
                    endCenter: CGPoint(x: size.width * 0.42, y: size.height * 0.38),
                    endRadius: size.width * 0.72,
                    options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
                )
            }

            // Composite RealityKit PBR head + hair snapshot
            modelImage.draw(in: CGRect(origin: .zero, size: size))

            // Bottom editorial scrim
            let scrimColors = [
                UIColor(red: 20/255, green: 21/255, blue: 23/255, alpha: 0.0).cgColor,
                UIColor(red: 20/255, green: 21/255, blue: 23/255, alpha: 0.28).cgColor,
                UIColor(red: 20/255, green: 21/255, blue: 23/255, alpha: 0.64).cgColor,
            ] as CFArray
            if let scrimGrad = CGGradient(colorsSpace: colorSpace, colors: scrimColors, locations: [0.0, 0.55, 1.0]) {
                cg.drawLinearGradient(
                    scrimGrad,
                    start: CGPoint(x: 0, y: size.height * 0.68),
                    end: CGPoint(x: 0, y: size.height),
                    options: []
                )
            }

            let pad: CGFloat = 56
            let brandAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: 30, weight: .semibold),
                .foregroundColor: UIColor(red: 20/255, green: 21/255, blue: 23/255, alpha: 1),
            ]
            NSString(string: "Hair X").draw(at: CGPoint(x: pad, y: 44), withAttributes: brandAttrs)

            let pillText = "TrueDepth 3D · RealityKit"
            let pillAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: 22, weight: .semibold),
                .foregroundColor: UIColor(red: 30/255, green: 77/255, blue: 69/255, alpha: 1),
            ]
            let pillSize = NSString(string: pillText).size(withAttributes: pillAttrs)
            let pillW = pillSize.width + 38
            let pillRect = CGRect(x: size.width - pad - pillW, y: 40, width: pillW, height: 44)
            let pillPath = UIBezierPath(roundedRect: pillRect, cornerRadius: 22)
            UIColor(white: 1.0, alpha: 0.88).setFill()
            pillPath.fill()
            NSString(string: pillText).draw(
                at: CGPoint(x: pillRect.minX + 19, y: pillRect.midY - pillSize.height / 2),
                withAttributes: pillAttrs
            )

            let titleAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: 54, weight: .bold),
                .foregroundColor: UIColor.white,
            ]
            NSString(string: request.styleName).draw(
                at: CGPoint(x: pad, y: size.height - 196),
                withAttributes: titleAttrs
            )

            let metaParts = [
                request.shapeName,
                request.colorLabel.isEmpty ? "" : "发色：\(request.colorLabel)",
            ].filter { !$0.isEmpty }
            if !metaParts.isEmpty {
                let metaAttrs: [NSAttributedString.Key: Any] = [
                    .font: UIFont.systemFont(ofSize: 25, weight: .medium),
                    .foregroundColor: UIColor(white: 1.0, alpha: 0.88),
                ]
                NSString(string: metaParts.joined(separator: " · ")).draw(
                    at: CGPoint(x: pad, y: size.height - 122),
                    withAttributes: metaAttrs
                )
            }

            if !request.note.isEmpty {
                let noteAttrs: [NSAttributedString.Key: Any] = [
                    .font: UIFont.systemFont(ofSize: 22, weight: .regular),
                    .foregroundColor: UIColor(white: 1.0, alpha: 0.72),
                ]
                let maxW = size.width - pad * 2 - 190
                let noteRect = CGRect(x: pad, y: size.height - 76, width: maxW, height: 34)
                NSString(string: request.note).draw(
                    with: noteRect,
                    options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine],
                    attributes: noteAttrs,
                    context: nil
                )
            }

            let tagAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: 22, weight: .medium),
                .foregroundColor: UIColor(white: 1.0, alpha: 0.70),
            ]
            let tagSize = NSString(string: "3D 影棚定妆照").size(withAttributes: tagAttrs)
            NSString(string: "3D 影棚定妆照").draw(
                at: CGPoint(x: size.width - pad - tagSize.width, y: size.height - 76),
                withAttributes: tagAttrs
            )
        }
    }
}

enum USDZExporter {
    static func export(request: USDZExportRequest) -> URL? {
        let center: SIMD3<Float>
        if request.fixedCenter.count >= 3 {
            center = SIMD3<Float>(request.fixedCenter[0], request.fixedCenter[1], request.fixedCenter[2])
        } else {
            center = .zero
        }

        let scene = SCNScene()

        guard let headNode = makeSCNNode(part: request.head, offset: center) else {
            return nil
        }
        let headMat = SCNMaterial()
        headMat.lightingModel = .physicallyBased
        headMat.diffuse.contents = HairStudioKit.headColor(skinMode: request.skinMode)
        headMat.roughness.contents = NSNumber(value: 0.64)
        headMat.metalness.contents = NSNumber(value: 0.0)
        headNode.geometry?.materials = [headMat]
        scene.rootNode.addChildNode(headNode)

        if let scalpPart = request.scalp,
           let scalpNode = makeSCNNode(part: scalpPart, offset: center) {
            let scalpMat = SCNMaterial()
            scalpMat.lightingModel = .physicallyBased
            scalpMat.diffuse.contents = HairStudioKit.scalpColor(hairColor: request.hairColor)
            scalpMat.roughness.contents = NSNumber(value: 0.72)
            scalpMat.metalness.contents = NSNumber(value: 0.0)
            scalpNode.geometry?.materials = [scalpMat]
            scene.rootNode.addChildNode(scalpNode)
        }

        if let hairPart = request.hair,
           let hairNode = makeSCNNode(part: hairPart, offset: center) {
            let hairMat = SCNMaterial()
            hairMat.lightingModel = .physicallyBased
            hairMat.isDoubleSided = true
            hairMat.roughness.contents = NSNumber(value: 0.38)
            hairMat.metalness.contents = NSNumber(value: 0.05)

            let tint = HairStudioKit.hairTintColor(key: request.hairColor)
            if let texB64 = hairPart.texB64,
               let cgImage = HairStudioKit.tintedHairCGImage(dataURL: texB64, tint: tint) {
                hairMat.diffuse.contents = UIImage(cgImage: cgImage)
                if hairPart.hasAlpha == true {
                    hairMat.transparencyMode = .aOne
                }
            } else {
                hairMat.diffuse.contents = tint
            }
            hairNode.geometry?.materials = [hairMat]
            scene.rootNode.addChildNode(hairNode)
        }

        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        let safeStyle = request.styleName
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: ":", with: "-")
        let name = safeStyle.isEmpty ? "HairX-3D-发型模型.usdz" : "HairX-\(safeStyle).usdz"
        let outURL = dir.appendingPathComponent(name)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let ok = scene.write(to: outURL, options: nil, delegate: nil, progressHandler: nil)
            return ok ? outURL : nil
        } catch {
            return nil
        }
    }

    private static func makeSCNNode(part: HairMeshPart, offset: SIMD3<Float>) -> SCNNode? {
        guard let geo = HairStudioKit.unpackGeometry(part: part, offset: offset, scale: 1.0) else {
            return nil
        }
        let scnPositions = geo.positions.map { SCNVector3($0.x, $0.y, $0.z) }
        let scnNormals = geo.normals.map { SCNVector3($0.x, $0.y, $0.z) }
        let scnUVs = geo.uvs.map { CGPoint(x: CGFloat($0.x), y: CGFloat($0.y)) }

        let vSource = SCNGeometrySource(vertices: scnPositions)
        let nSource = SCNGeometrySource(normals: scnNormals)
        let tSource = SCNGeometrySource(textureCoordinates: scnUVs)
        let element = SCNGeometryElement(indices: geo.indices, primitiveType: .triangles)

        let geometry = SCNGeometry(sources: [vSource, nSource, tSource], elements: [element])
        return SCNNode(geometry: geometry)
    }
}
