import ARKit
import AVFoundation
import CoreVideo
import simd

struct ForeheadCapture {
    // The upper perimeter of the 1,220-vertex ARKit topology, ordered by face-local X.
    private static let rim = [330, 212, 211, 131, 352, 425, 20, 853, 783, 580, 659, 660, 765]
    private let rows: [[SIMD3<Float>?]]
    private let boundaries: [SIMD3<Float>?]

    var score: Int { reliableLine.count * 200 + patchCells.count }

    private var patchCells: [(row: Int, column: Int)] {
        let cells = connectedCells
        return cells.count >= 5 && cells.contains(where: { (4...7).contains($0.column) }) ? cells : []
    }

    private var reliableLine: [(column: Int, point: SIMD3<Float>)] {
        let middle = Self.rim.count / 2
        let cells = patchCells
        func visiblePoint(_ column: Int) -> SIMD3<Float>? {
            guard let point = boundaries[column], let rim = rows[0][column] else { return nil }
            if point.y <= rim.y + 0.0015 { return point }
            guard let last = cells.last(where: { $0.column == column || $0.column + 1 == column }),
                  let upper = rows[last.row][column], point.y <= upper.y + 0.004 else { return nil }
            return point
        }
        guard let center = visiblePoint(middle) else { return [] }
        var line = [(column: middle, point: center)]
        for direction in [-1, 1] {
            var last = center
            var column = middle + direction
            while boundaries.indices.contains(column), let point = visiblePoint(column),
                  abs(point.y - last.y) <= 0.015, abs(point.z - last.z) <= 0.018 {
                if direction < 0 { line.insert((column, point), at: 0) }
                else { line.append((column, point)) }
                last = point
                column += direction
            }
        }
        guard let first = line.first, let last = line.last,
              first.column < middle, last.column > middle else { return [] }
        return line
    }

    var center: SIMD3<Float>? { reliableLine.first { $0.column == Self.rim.count / 2 }?.point }

    private var connectedCells: [(row: Int, column: Int)] {
        var cells: [(Int, Int)] = []
        var columns = Array(Self.rim.indices.dropLast())
        for row in rows.indices.dropFirst() {
            columns = columns.filter { column in
                guard let a = rows[row - 1][column], let b = rows[row - 1][column + 1],
                      let c = rows[row][column], let d = rows[row][column + 1] else { return false }
                return simd_distance(a, b) < 0.019 && simd_distance(c, d) < 0.019
            }
            cells.append(contentsOf: columns.map { (row, $0) })
        }
        return cells
    }

    init?(frame: ARFrame, face: ARFaceAnchor) {
        let mesh = face.geometry.vertices
        guard mesh.count == 1220, face.geometry.triangleCount == 2304 else { return nil }
        let border = Self.rim.map { mesh[$0] }
        guard zip(border.dropLast(), border.dropFirst()).allSatisfy({ pair in pair.0.x < pair.1.x }),
              let middle = border.dropFirst(6).first, middle.y > mesh[36].y else { return nil }

        let camera = Projection(frame: frame, face: face)
        let scan = Self.sampleForehead(frame: frame, camera: camera, border: border)
        rows = scan.rows
        boundaries = scan.boundaries
    }

    func append(to vertices: inout [Float], triangles: inout [Int], offset: SIMD3<Float> = .zero) {
        let cells = patchCells
        guard !cells.isEmpty else { return }
        var indices: [Int: Int] = [:]

        func index(_ row: Int, _ column: Int) -> Int {
            if row == 0 { return Self.rim[column] }
            let key = row * Self.rim.count + column
            if let index = indices[key] { return index }
            let index = vertices.count / 3
            if let point = rows[row][column] {
                let aligned = point + offset
                vertices.append(contentsOf: [aligned.x, aligned.y, aligned.z])
            }
            indices[key] = index
            return index
        }
        for cell in cells {
            let a = index(cell.row - 1, cell.column)
            let b = index(cell.row - 1, cell.column + 1)
            let c = index(cell.row, cell.column)
            let d = index(cell.row, cell.column + 1)
            triangles.append(contentsOf: [a, b, c, b, d, c])
        }
    }

    private static func sampleForehead(
        frame: ARFrame, camera: Projection, border: [SIMD3<Float>]
    ) -> (rows: [[SIMD3<Float>?]], boundaries: [SIMD3<Float>?]) {
        let base = border.map(Optional.some)
        let empty = ([base], Array<SIMD3<Float>?>(repeating: nil, count: border.count))
        guard let raw = frame.capturedDepthData else { return empty }
        let depth = raw.depthDataType == kCVPixelFormatType_DepthFloat32
            ? raw : raw.converting(toDepthDataType: kCVPixelFormatType_DepthFloat32)
        let depthMap = depth.depthDataMap
        let rgb = frame.capturedImage
        let width = CVPixelBufferGetWidth(depthMap)
        let height = CVPixelBufferGetHeight(depthMap)
        let aspect = Float(width) / Float(height)
        let colorAspect = camera.resolution.x / camera.resolution.y
        guard width > 2, height > 2, abs(aspect / colorAspect - 1) < 0.025,
              CVPixelBufferLockBaseAddress(depthMap, .readOnly) == kCVReturnSuccess else { return empty }
        defer { CVPixelBufferUnlockBaseAddress(depthMap, .readOnly) }
        guard CVPixelBufferGetPlaneCount(rgb) == 2,
              CVPixelBufferLockBaseAddress(rgb, .readOnly) == kCVReturnSuccess else { return empty }
        defer { CVPixelBufferUnlockBaseAddress(rgb, .readOnly) }
        guard let baseAddress = CVPixelBufferGetBaseAddress(depthMap),
              let color = SkinPixels(buffer: rgb) else { return empty }

        let map = baseAddress.assumingMemoryBound(to: Float.self)
        let stride = CVPixelBufferGetBytesPerRow(depthMap) / MemoryLayout<Float>.stride
        let scale = SIMD2(Float(width), Float(height)) / camera.resolution
        func observe(_ seed: SIMD3<Float>) -> (point: SIMD3<Float>, color: SIMD3<Float>)? {
            guard let ray = camera.project(seed),
                  let appearance = color.at(ray.pixel, resolution: camera.resolution) else { return nil }
            let pixel = ray.pixel * scale
            guard pixel.x >= 0, pixel.x < Float(width - 1), pixel.y >= 0, pixel.y < Float(height - 1) else { return nil }
            let x = Int(pixel.x), y = Int(pixel.y)
            let offset = y * stride + x
            let a = map[offset], b = map[offset + 1]
            let c = map[offset + stride], d = map[offset + stride + 1]
            guard [a, b, c, d].allSatisfy({ $0.isFinite && $0 > 0.15 && abs($0 - ray.depth) < 0.015 }) else { return nil }
            let lo = min(min(a, b), min(c, d))
            let hi = max(max(a, b), max(c, d))
            guard hi - lo < 0.008 else { return nil }
            let fx = pixel.x - Float(x), fy = pixel.y - Float(y)
            let top = a + (b - a) * fx
            let bottom = c + (d - c) * fx
            let measured = top + (bottom - top) * fy
            return (camera.backProject(ray.direction, depth: measured), appearance)
        }

        func tone(at point: SIMD3<Float>) -> SIMD3<Float>? {
            guard let pixel = camera.project(point)?.pixel else { return nil }
            return color.at(pixel, resolution: camera.resolution)
        }

        // Calibrate from this person's forehead. The boundary needs sustained contrast,
        // so a single shadow pixel or a missing depth sample cannot mark the line.
        func isHair(_ candidate: SIMD3<Float>, versus skin: SIMD3<Float>) -> Bool {
            let brightness = candidate.x - skin.x
            let chroma = max(abs(candidate.y - skin.y), abs(candidate.z - skin.z))
            return brightness < -max(24, skin.x * 0.24) ||
                chroma >= 19 || (abs(brightness) >= 32 && chroma >= 10)
        }

        let boundaries = border.map { edge -> SIMD3<Float>? in
            let seed = edge + SIMD3(0, -0.020, 0.007)
            guard let lower = observe(seed),
                  simd_distance(lower.point, seed) < 0.010 else { return nil }
            let step = SIMD3<Float>(0, 0.002, -0.0007)
            var previous = lower.point
            var skinSamples = 1
            for _ in 0..<25 {
                let probe = previous + step
                guard let currentTone = tone(at: probe) else { return nil }
                if isHair(currentTone, versus: lower.color) {
                    guard skinSamples >= 3 else { return nil }
                    for offset in [Float(1), Float(2)] {
                        guard let farther = tone(at: probe + step * offset),
                              isHair(farther, versus: lower.color) else { return nil }
                    }
                    return previous
                }
                guard let sample = observe(probe), simd_distance(sample.point, previous) < 0.008,
                      sample.point.y > previous.y + 0.0008 else { return nil }
                previous = sample.point
                skinSamples += 1
            }
            return nil
        }

        // Calibrate each extension column against nearby forehead already on the mesh.
        let skin = border.map { edge -> SIMD3<Float>? in
            let probe = edge + SIMD3(0, -0.007, 0.002)
            guard let sample = observe(probe), simd_distance(sample.point, probe) < 0.010 else { return nil }
            return sample.color
        }
        var rows = [base]
        for _ in 0..<10 {
            guard let previous = rows.last else { break }
            let next = previous.enumerated().map { column, point -> SIMD3<Float>? in
                guard let point, let skin = skin[column] else { return nil }
                let probe = point + SIMD3(0, 0.003, -0.0015)
                if let boundary = boundaries[column], probe.y > boundary.y + 0.001 { return nil }
                guard let next = observe(probe),
                      simd_distance(next.point, point) < 0.010,
                      next.point.y - point.y > 0.0012,
                      abs(next.color.x - skin.x) < 27,
                      abs(next.color.y - skin.y) < 11,
                      abs(next.color.z - skin.z) < 12 else { return nil }
                return next.point
            }
            guard next.contains(where: { $0 != nil }) else { break }
            rows.append(next)
        }
        return (rows, boundaries)
    }

}

private struct SkinPixels {
    let luma: UnsafePointer<UInt8>
    let chroma: UnsafePointer<UInt8>
    let width: Int
    let height: Int
    let lumaStride: Int
    let chromaWidth: Int
    let chromaHeight: Int
    let chromaStride: Int

    init?(buffer: CVPixelBuffer) {
        let format = CVPixelBufferGetPixelFormatType(buffer)
        guard format == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange ||
              format == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange else { return nil }
        guard let y = CVPixelBufferGetBaseAddressOfPlane(buffer, 0),
              let uv = CVPixelBufferGetBaseAddressOfPlane(buffer, 1) else { return nil }
        luma = UnsafePointer(y.assumingMemoryBound(to: UInt8.self))
        chroma = UnsafePointer(uv.assumingMemoryBound(to: UInt8.self))
        width = CVPixelBufferGetWidthOfPlane(buffer, 0)
        height = CVPixelBufferGetHeightOfPlane(buffer, 0)
        lumaStride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
        chromaWidth = CVPixelBufferGetWidthOfPlane(buffer, 1)
        chromaHeight = CVPixelBufferGetHeightOfPlane(buffer, 1)
        chromaStride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 1)
    }

    func at(_ pixel: SIMD2<Float>, resolution: SIMD2<Float>) -> SIMD3<Float>? {
        let uv = pixel / resolution
        guard uv.x >= 0, uv.x < 1, uv.y >= 0, uv.y < 1 else { return nil }
        let x = min(width - 1, Int(uv.x * Float(width)))
        let y = min(height - 1, Int(uv.y * Float(height)))
        let cx = min(chromaWidth - 1, Int(uv.x * Float(chromaWidth)))
        let cy = min(chromaHeight - 1, Int(uv.y * Float(chromaHeight)))
        let offset = cy * chromaStride + cx * 2
        return SIMD3(Float(luma[y * lumaStride + x]), Float(chroma[offset]), Float(chroma[offset + 1]))
    }
}

private struct Projection {
    let faceToCamera: simd_float4x4
    let cameraToFace: simd_float4x4
    let intrinsics: simd_float3x3
    let resolution: SIMD2<Float>
    let calibration: AVCameraCalibrationData?
    let distortion: [Float]

    init(frame: ARFrame, face: ARFaceAnchor) {
        faceToCamera = simd_inverse(frame.camera.transform) * face.transform
        cameraToFace = simd_inverse(faceToCamera)
        intrinsics = frame.camera.intrinsics
        let size = frame.camera.imageResolution
        resolution = SIMD2(Float(size.width), Float(size.height))
        calibration = frame.capturedDepthData?.cameraCalibrationData
        distortion = calibration?.lensDistortionLookupTable?.withUnsafeBytes {
            Array($0.bindMemory(to: Float.self))
        } ?? []
    }

    func project(_ local: SIMD3<Float>) -> (pixel: SIMD2<Float>, direction: SIMD2<Float>, depth: Float)? {
        let p = faceToCamera * SIMD4(local.x, local.y, local.z, 1)
        let depth = -p.z
        guard depth.isFinite, depth > 0.12 else { return nil }
        let direction = SIMD2(p.x / depth, p.y / depth)
        let x = intrinsics.columns.0.x * direction.x + intrinsics.columns.2.x
        let y = intrinsics.columns.2.y - intrinsics.columns.1.y * direction.y
        let pixel = distorted(SIMD2(x, y))
        guard pixel.x.isFinite, pixel.y.isFinite else { return nil }
        return (pixel, direction, depth)
    }

    private func distorted(_ pixel: SIMD2<Float>) -> SIMD2<Float> {
        guard let calibration, distortion.count > 1 else { return pixel }
        let size = calibration.intrinsicMatrixReferenceDimensions
        let bounds = SIMD2(Float(size.width), Float(size.height))
        let scale = bounds / resolution
        guard scale.x > 0, scale.y > 0, abs(scale.x / scale.y - 1) < 0.025 else { return pixel }
        let centerPoint = calibration.lensDistortionCenter
        let center = SIMD2(Float(centerPoint.x), Float(centerPoint.y))
        let radius = simd_length(simd_max(center, bounds - center))
        guard radius.isFinite, radius > 0 else { return pixel }
        let offset = pixel * scale - center
        let distance = simd_length(offset)
        guard distance.isFinite else { return pixel }
        let position = min(Float(distortion.count - 1), distance / radius * Float(distortion.count - 1))
        let low = Int(position)
        let high = min(low + 1, distortion.count - 1)
        let gain = distortion[low] + (distortion[high] - distortion[low]) * (position - Float(low))
        return (center + offset * (1 + gain)) / scale
    }

    func backProject(_ direction: SIMD2<Float>, depth: Float) -> SIMD3<Float> {
        let p = cameraToFace * SIMD4(direction.x * depth, direction.y * depth, -depth, 1)
        return SIMD3(p.x, p.y, p.z)
    }
}
