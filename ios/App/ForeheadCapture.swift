import ARKit
import AVFoundation
import CoreVideo
import simd

struct ForeheadCapture {
    // The upper perimeter of the 1,220-vertex ARKit topology, ordered by face-local X.
    private static let rim = [330, 212, 211, 131, 352, 425, 20, 853, 783, 580, 659, 660, 765]
    private let rows: [[SIMD3<Float>?]]
    private let boundaries: [SIMD3<Float>?]
    // Lateral rim vertices start lower than the center. Scan farther on the sides
    // for the corner estimate only, without extending the original patch or center.
    private let regionalEdges: [SIMD3<Float>?]
    private typealias BoundaryScan = (rows: [[SIMD3<Float>?]], boundaries: [SIMD3<Float>?], edges: [SIMD3<Float>?])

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
            // A confirmed line within one 3 mm patch step has no room for
            // another mesh row. Requiring that row would lose low hairlines.
            if point.y <= rim.y + 0.003 { return point }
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

    func recordCorners(in evidence: inout RegionalEvidence, mesh: [SIMD3<Float>], time: Double) {
        let middle = Self.rim.count / 2
        guard mesh.count == 1220, center != nil, let refinedCenter = regionalEdges[middle] else { return }
        let halfWidth = (mesh[1028].x - mesh[471].x) / 2
        for region: FaceRegion in [.cornerLeft, .cornerRight] {
            // Stop at the first missing column, even when two columns would fit
            // inside the spatial continuity threshold on a small face.
            let direction = region.left ? 1 : -1
            var column = middle + direction
            var line = [SIMD3<Float>]()
            while regionalEdges.indices.contains(column), let point = regionalEdges[column] {
                line.append(point)
                column += direction
            }
            let mm = RegionalGeometry.corner(region, line: line, center: refinedCenter, halfWidth: halfWidth)
            evidence.add(region, mm: mm, time: time)
        }
    }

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

        let camera = CameraProjection(frame: frame, face: face)
        let scan = Self.sampleForehead(frame: frame, camera: camera, border: border)
        rows = scan.rows
        boundaries = scan.boundaries
        regionalEdges = scan.edges
    }

    func append(to vertices: inout [Float], triangles: inout [Int], offset: SIMD3<Float> = .zero) {
        append(to: &vertices, triangles: &triangles, offset: offset, topShift: .zero)
    }

    fileprivate func append(
        to vertices: inout [Float], triangles: inout [Int],
        offset: SIMD3<Float>, topShift: SIMD3<Float>
    ) {
        let cells = patchCells
        guard !cells.isEmpty else { return }
        let maxRow = max(1, cells.map(\.row).max() ?? 1)
        var indices: [Int: Int] = [:]

        func index(_ row: Int, _ column: Int) -> Int {
            if row == 0 { return Self.rim[column] }
            let key = row * Self.rim.count + column
            if let index = indices[key] { return index }
            let index = vertices.count / 3
            if let point = rows[row][column] {
                let blend = Float(row) / Float(maxRow)
                let aligned = point + offset + topShift * blend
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

    private static func robustAverage(_ samples: [SIMD3<Float>]) -> SIMD3<Float>? {
        switch samples.count {
        case 0:
            return nil
        case 1:
            return samples[0]
        case 2:
            return (samples[0] + samples[1]) * 0.5
        case 3:
            let a = samples[0], b = samples[1], c = samples[2]
            let lo = simd_min(a, simd_min(b, c))
            let hi = simd_max(a, simd_max(b, c))
            return a + b + c - lo - hi
        default:
            var sum = SIMD3<Float>.zero
            var lo = SIMD3<Float>(repeating: .greatestFiniteMagnitude)
            var hi = SIMD3<Float>(repeating: -.greatestFiniteMagnitude)
            for s in samples {
                sum += s
                lo = simd_min(lo, s)
                hi = simd_max(hi, s)
            }
            return (sum - lo - hi) / Float(samples.count - 2)
        }
    }

    private static func sampleForehead(
        frame: ARFrame, camera: CameraProjection, border: [SIMD3<Float>]
    ) -> BoundaryScan {
        let base = border.map(Optional.some)
        let empty: BoundaryScan = ([base], Array(repeating: nil, count: border.count), Array(repeating: nil, count: border.count))
        return SkinDepthFrame.read(frame, camera: camera) { depth in
            sampleBoundary(depth: depth, border: border)
        } ?? empty
    }

    private static func sampleBoundary(depth: SkinDepthFrame, border: [SIMD3<Float>])
        -> BoundaryScan {
        let base = border.map(Optional.some)
        let observe = depth.observe
        func tone(at point: SIMD3<Float>) -> SIMD3<Float>? { depth.tone(at: point) }

        // Calibrate from this person's forehead. Hairline detection combines sustained
        // color contrast with local depth-discontinuity evidence against a running skin model.
        func isHair(_ candidate: SIMD3<Float>, versus skin: SIMD3<Float>) -> Bool {
            let brightness = candidate.x - skin.x
            let chroma = max(abs(candidate.y - skin.y), abs(candidate.z - skin.z))
            return brightness < -max(24, skin.x * 0.24) ||
                chroma >= 19 || (abs(brightness) >= 32 && chroma >= 10)
        }

        func isModerateHair(_ candidate: SIMD3<Float>, versus skin: SIMD3<Float>) -> Bool {
            let brightness = candidate.x - skin.x
            let chroma = max(abs(candidate.y - skin.y), abs(candidate.z - skin.z))
            return brightness < -max(14, skin.x * 0.14) ||
                chroma >= 12 || (abs(brightness) >= 20 && chroma >= 7)
        }

        func hasDepthDiscontinuity(at probe: SIMD3<Float>, expectedRoughness: Float) -> Bool {
            guard let metrics = depth.depthMetrics(at: probe) else { return false }
            let depthOffset = abs(metrics.measured - metrics.ray.depth)
            let roughnessJump = max(Float(0.0045), expectedRoughness * 2.5)
            return metrics.roughness >= roughnessJump || depthOffset >= 0.0055
        }

        let seedOffsets: [SIMD3<Float>] = [
            SIMD3(0, -0.024, 0.008),
            SIMD3(0, -0.018, 0.006),
            SIMD3(0, -0.012, 0.004)
        ]

        var edges = [SIMD3<Float>?](repeating: nil, count: border.count)
        let boundaries = border.enumerated().map { column, edge -> SIMD3<Float>? in
            var seedSamples: [(point: SIMD3<Float>, color: SIMD3<Float>, roughness: Float)] = []
            for seedOffset in seedOffsets {
                let seed = edge + seedOffset
                if let sample = observe(seed), simd_distance(sample.point, seed) < 0.010 {
                    seedSamples.append(sample)
                }
            }
            guard let firstSeed = seedSamples.first,
                  let baselineSkin = Self.robustAverage(seedSamples.map(\.color)) else { return nil }

            var runningSkin = baselineSkin
            var runningRoughness = seedSamples.map(\.roughness).reduce(0, +) / Float(seedSamples.count)
            let step = SIMD3<Float>(0, 0.002, -0.0007)
            var previous = firstSeed.point
            func confirmedEdge(_ index: Int, moderate: Bool = false) -> SIMD3<Float>? {
                // Bisect only the last 2 mm interval after the sustained contrast test passed.
                var lo: Float = 0, hi: Float = 1
                for _ in 0..<3 {
                    let t = (lo + hi) * 0.5
                    guard let pixel = tone(at: previous + step * t) else { break }
                    let hair = moderate ? isModerateHair(pixel, versus: runningSkin)
                                        : isHair(pixel, versus: runningSkin)
                    if hair { hi = t } else { lo = t }
                }
                edges[column] = previous + step * ((lo + hi) * 0.5)
                return index < 25 ? previous : nil
            }
            var skinSamples = 1
            // Beyond the original 25 steps, still require continuous skin and
            // depth support for each 2 mm step. Never fill a gap by extrapolation.
            let maxSteps = column == border.count / 2 ? 25 : 48
            for index in 0..<maxSteps {
                let probe = previous + step
                guard let currentTone = tone(at: probe) else { return nil }

                if isHair(currentTone, versus: runningSkin) {
                    guard skinSamples >= 3 else { return nil }
                    if let next1 = tone(at: probe + step),
                       isHair(next1, versus: runningSkin) {
                        if let next2 = tone(at: probe + step * 2),
                           isModerateHair(next2, versus: runningSkin) {
                            return confirmedEdge(index)
                        }
                        if hasDepthDiscontinuity(at: probe, expectedRoughness: runningRoughness) {
                            return confirmedEdge(index)
                        }
                    }
                    return nil
                }

                if skinSamples >= 3,
                   isModerateHair(currentTone, versus: runningSkin),
                   hasDepthDiscontinuity(at: probe, expectedRoughness: runningRoughness) {
                    if let next1 = tone(at: probe + step),
                       isModerateHair(next1, versus: runningSkin) {
                        return confirmedEdge(index, moderate: true)
                    }
                }

                guard let sample = observe(probe), simd_distance(sample.point, previous) < 0.008,
                      sample.point.y > previous.y + 0.0008 else { return nil }
                previous = sample.point
                skinSamples += 1
                if !isModerateHair(sample.color, versus: runningSkin) {
                    runningSkin = runningSkin * 0.80 + sample.color * 0.20
                    runningRoughness = runningRoughness * 0.80 + sample.roughness * 0.20
                }
            }
            return nil
        }

        // Calibrate each extension column against nearby forehead already on the mesh.
        var skin = border.map { edge -> SIMD3<Float>? in
            let probe = edge + SIMD3(0, -0.007, 0.002)
            guard let sample = observe(probe), simd_distance(sample.point, probe) < 0.010 else { return nil }
            return sample.color
        }
        var rows = [base]
        for _ in 0..<10 {
            guard let previous = rows.last else { break }
            let next = previous.enumerated().map { column, point -> SIMD3<Float>? in
                guard let point, let referenceSkin = skin[column] else { return nil }
                let probe = point + SIMD3(0, 0.003, -0.0015)
                if let boundary = boundaries[column], probe.y > boundary.y + 0.001 { return nil }
                guard let next = observe(probe),
                      simd_distance(next.point, point) < 0.010,
                      next.point.y - point.y > 0.0012,
                      abs(next.color.x - referenceSkin.x) < 27,
                      abs(next.color.y - referenceSkin.y) < 11,
                      abs(next.color.z - referenceSkin.z) < 12 else { return nil }
                skin[column] = referenceSkin * 0.82 + next.color * 0.18
                return next.point
            }
            guard next.contains(where: { $0 != nil }) else { break }
            rows.append(next)
        }
        return (rows, boundaries, edges)
    }

}

struct ForeheadAccumulator {
    private static let maxCaptures = 6
    private var captures: [ForeheadCapture] = []

    init() {}

    mutating func add(_ capture: ForeheadCapture) {
        guard capture.score > 0 else { return }
        captures.append(capture)
        captures.sort { $0.score > $1.score }
        if captures.count > Self.maxCaptures {
            captures.removeLast(captures.count - Self.maxCaptures)
        }
    }

    var count: Int { captures.count }

    var hasReliableLine: Bool { center != nil }

    var center: SIMD3<Float>? {
        let centers = captures.compactMap(\.center)
        guard !centers.isEmpty else { return nil }
        return SIMD3(
            Self.median(centers.map(\.x)),
            Self.median(centers.map(\.y)),
            Self.median(centers.map(\.z))
        )
    }

    func append(to vertices: inout [Float], triangles: inout [Int], offset: SIMD3<Float> = .zero) {
        guard let best = captures.first else { return }
        var topShift = SIMD3<Float>.zero
        if let fusedCenter = center, let bestCenter = best.center {
            let delta = fusedCenter - bestCenter
            let length = simd_length(delta)
            if length.isFinite, length > 0 {
                topShift = length > 0.012 ? delta * (0.012 / length) : delta
            }
        }
        best.append(to: &vertices, triangles: &triangles, offset: offset, topShift: topShift)
    }

    mutating func reset() {
        captures.removeAll()
    }

    private static func median(_ values: [Float]) -> Float {
        let sorted = values.sorted()
        let mid = sorted.count / 2
        if sorted.count.isMultiple(of: 2) {
            return (sorted[mid - 1] + sorted[mid]) * 0.5
        }
        return sorted[mid]
    }
}


// The image buffers are locked only while reading a single matched pair.
// Return scalar summaries or value arrays, never buffer pointers.
private struct SkinDepthFrame {
    let camera: CameraProjection
    let width: Int
    let height: Int
    let map: UnsafeMutablePointer<Float>
    let stride: Int
    let scale: SIMD2<Float>
    let color: SkinPixels

    static func read<T>(_ frame: ARFrame, camera: CameraProjection,
                        _ body: (SkinDepthFrame) -> T) -> T? {
        guard let raw = frame.capturedDepthData else { return nil }
        let depth = raw.depthDataType == kCVPixelFormatType_DepthFloat32
            ? raw : raw.converting(toDepthDataType: kCVPixelFormatType_DepthFloat32)
        let depthMap = depth.depthDataMap
        let rgb = frame.capturedImage
        let width = CVPixelBufferGetWidth(depthMap)
        let height = CVPixelBufferGetHeight(depthMap)
        let aspect = Float(width) / Float(height)
        let colorAspect = camera.resolution.x / camera.resolution.y
        guard width > 2, height > 2, abs(aspect / colorAspect - 1) < 0.025,
              CVPixelBufferLockBaseAddress(depthMap, .readOnly) == kCVReturnSuccess else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(depthMap, .readOnly) }
        guard CVPixelBufferGetPlaneCount(rgb) == 2,
              CVPixelBufferLockBaseAddress(rgb, .readOnly) == kCVReturnSuccess else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(rgb, .readOnly) }
        guard let baseAddress = CVPixelBufferGetBaseAddress(depthMap),
              let color = SkinPixels(buffer: rgb) else { return nil }

        let map = baseAddress.assumingMemoryBound(to: Float.self)
        let stride = CVPixelBufferGetBytesPerRow(depthMap) / MemoryLayout<Float>.stride
        let scale = SIMD2(Float(width), Float(height)) / camera.resolution

        return body(SkinDepthFrame(camera: camera, width: width, height: height,
                                   map: map, stride: stride, scale: scale, color: color))
    }

    func depthMetrics(
        at seed: SIMD3<Float>
    ) -> (ray: (pixel: SIMD2<Float>, direction: SIMD2<Float>, depth: Float), measured: Float, roughness: Float)? {
        guard let ray = camera.project(seed) else { return nil }
        let pixel = ray.pixel * scale
        guard pixel.x >= 0, pixel.x < Float(width - 1), pixel.y >= 0, pixel.y < Float(height - 1) else { return nil }
        let x = Int(pixel.x), y = Int(pixel.y)
        let offset = y * stride + x
        let a = map[offset], b = map[offset + 1]
        let c = map[offset + stride], d = map[offset + stride + 1]
        guard a.isFinite, b.isFinite, c.isFinite, d.isFinite,
              a > 0.15, b > 0.15, c > 0.15, d > 0.15 else { return nil }
        let lo = min(min(a, b), min(c, d))
        let hi = max(max(a, b), max(c, d))
        let fx = pixel.x - Float(x), fy = pixel.y - Float(y)
        let top = a + (b - a) * fx
        let bottom = c + (d - c) * fx
        let measured = top + (bottom - top) * fy
        return (ray, measured, hi - lo)
    }

    func observe(_ seed: SIMD3<Float>) -> (point: SIMD3<Float>, color: SIMD3<Float>, roughness: Float)? {
        guard let metrics = depthMetrics(at: seed),
              abs(metrics.measured - metrics.ray.depth) < 0.015,
              metrics.roughness < 0.008,
              let appearance = color.at(metrics.ray.pixel, resolution: camera.resolution) else { return nil }
        return (camera.backProject(metrics.ray.direction, depth: metrics.measured), appearance, metrics.roughness)
    }

    func tone(at point: SIMD3<Float>) -> SIMD3<Float>? {
        guard let pixel = camera.project(point)?.pixel else { return nil }
        return color.at(pixel, resolution: camera.resolution)
    }
}

extension RegionalEvidence {
    mutating func recordTemple(_ region: FaceRegion, frame: ARFrame, face: ARFaceAnchor) {
        let camera = CameraProjection(frame: frame, face: face)
        let measurement: Float? = SkinDepthFrame.read(frame, camera: camera) { depth in
            RegionalGeometry.temple(region, mesh: face.geometry.vertices) { seed in
                guard let sample = depth.observe(seed), sample.roughness < 0.006,
                      simd_distance(seed, sample.point) < 0.014 else { return nil }
                return (sample.point, sample.color)
            }
        } ?? nil
        add(region, mm: measurement, time: frame.capturedDepthDataTimestamp)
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
        let w = CVPixelBufferGetWidthOfPlane(buffer, 0)
        let h = CVPixelBufferGetHeightOfPlane(buffer, 0)
        let cw = CVPixelBufferGetWidthOfPlane(buffer, 1)
        let ch = CVPixelBufferGetHeightOfPlane(buffer, 1)
        guard w > 0, h > 0, cw > 0, ch > 0 else { return nil }
        luma = UnsafePointer(y.assumingMemoryBound(to: UInt8.self))
        chroma = UnsafePointer(uv.assumingMemoryBound(to: UInt8.self))
        width = w
        height = h
        lumaStride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
        chromaWidth = cw
        chromaHeight = ch
        chromaStride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 1)
    }

    func at(_ pixel: SIMD2<Float>, resolution: SIMD2<Float>) -> SIMD3<Float>? {
        let uv = pixel / resolution
        guard uv.x >= 0, uv.x < 1, uv.y >= 0, uv.y < 1 else { return nil }
        let x = min(width - 1, max(0, Int(uv.x * Float(width))))
        let y = min(height - 1, max(0, Int(uv.y * Float(height))))
        let cx = min(chromaWidth - 1, max(0, Int(uv.x * Float(chromaWidth))))
        let cy = min(chromaHeight - 1, max(0, Int(uv.y * Float(chromaHeight))))

        var sum = SIMD3<Float>.zero
        var lo = SIMD3<Float>(repeating: .greatestFiniteMagnitude)
        var hi = SIMD3<Float>(repeating: -.greatestFiniteMagnitude)
        for dy in -1...1 {
            let sy = min(height - 1, max(0, y + dy))
            let scy = min(chromaHeight - 1, max(0, cy + dy))
            let yRow = sy * lumaStride
            let cRow = scy * chromaStride
            for dx in -1...1 {
                let sx = min(width - 1, max(0, x + dx))
                let scx = min(chromaWidth - 1, max(0, cx + dx))
                let cOffset = cRow + scx * 2
                let sample = SIMD3<Float>(
                    Float(luma[yRow + sx]),
                    Float(chroma[cOffset]),
                    Float(chroma[cOffset + 1])
                )
                sum += sample
                lo = simd_min(lo, sample)
                hi = simd_max(hi, sample)
            }
        }
        return (sum - lo - hi) / 7
    }
}

struct CameraProjection {
    private let faceToCamera: simd_float4x4
    private let cameraToFace: simd_float4x4
    private let intrinsics: simd_float3x3
    let resolution: SIMD2<Float>
    private let calibration: AVCameraCalibrationData?
    private let distortion: [Float]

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
