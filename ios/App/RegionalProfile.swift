// Face-local distances are in metres. Only aggregated millimetres leave the capture session.
// No ARKit dependency here so the same geometry and evidence gates can run in offline tests.
enum FaceRegion: String, CaseIterable {
    case templeLeft, templeRight, cornerLeft, cornerRight

    var temple: Bool { self == .templeLeft || self == .templeRight }
    var left: Bool { self == .templeLeft || self == .cornerLeft }
    // In ARFaceAnchor space +X is the wearer's left. Camera yaw is opposite to the head turn.
    var sign: Float { left ? 1 : -1 }
    var range: ClosedRange<Float> { temple ? -8...14 : -18...34 }
    var tolerance: Float { temple ? 2.5 : 4 }
}

struct RegionalReading {
    let mm: Float
    let samples: Int
    let spreadMM: Float

    var payload: [String: Any] { ["mm": mm, "samples": samples, "spreadMM": spreadMM] }
}

typealias RegionalReadings = [FaceRegion: RegionalReading]

struct RegionalEvidence {
    private struct Sample {
        let time: Double
        let value: Float
    }
    private var history: [FaceRegion: [Sample]] = [:]

    mutating func add(_ region: FaceRegion, mm: Float?, time: Double) {
        guard let mm, region.range.contains(mm), time.isFinite else { return }
        var list = history[region] ?? []
        // A depth map may appear in several RGB frames. Never count it twice.
        if let last = list.last, time - last.time < 0.025 { return }
        if let last = list.last, time - last.time > 0.65 { list.removeAll() }
        list.append(Sample(time: time, value: mm))
        history[region] = Array(list.suffix(7))
    }

    func reading(_ region: FaceRegion) -> RegionalReading? {
        guard let list = history[region], list.count >= 3 else { return nil }
        let center = RegionalGeometry.median(list.map(\.value))
        let stable = list.filter { abs($0.value - center) <= region.tolerance * 0.75 }
        guard stable.count >= 3, stable.count * 3 >= list.count * 2,
              let first = stable.first, let last = stable.last, last.time - first.time >= 0.06 else { return nil }
        let v = stable.map(\.value).sorted()
        let spread = v[v.count - 1] - v[0]
        guard spread <= region.tolerance else { return nil }
        return RegionalReading(mm: RegionalGeometry.median(v), samples: v.count, spreadMM: spread)
    }

    // Commit only at the end of a successful pose. The front and downward
    // views can both see a corner. Conflicting readings warrant a closer look.
    func mergePose(into result: inout RegionalReadings) {
        for region in FaceRegion.allCases {
            guard let next = reading(region) else { continue }
            if let previous = result[region] {
                let gap = abs(next.mm - previous.mm)
                guard gap <= region.tolerance else {
                    result[region] = nil
                    continue
                }
                let chosen = next.spreadMM < previous.spreadMM ||
                    (next.spreadMM == previous.spreadMM && next.samples > previous.samples) ? next : previous
                result[region] = RegionalReading(mm: chosen.mm, samples: chosen.samples,
                                                 spreadMM: max(chosen.spreadMM, gap))
            } else {
                result[region] = next
            }
        }
    }
}

// The front/down poses expose both corners. A side pose only supplies its near temple.
enum RegionStep: Equatable {
    case corners, leftTemple, rightTemple

    static func next(_ readings: RegionalReadings, skipping: [RegionStep] = []) -> RegionStep? {
        if !skipping.contains(.corners), readings[.cornerLeft] == nil || readings[.cornerRight] == nil {
            return .corners
        }
        if !skipping.contains(.leftTemple), readings[.templeLeft] == nil { return .leftTemple }
        if !skipping.contains(.rightTemple), readings[.templeRight] == nil { return .rightTemple }
        return nil
    }

    func accepts(yaw: Float, pitch: Float) -> Bool {
        switch self {
        case .corners: return abs(yaw) <= 13 && (-5...30).contains(pitch)
        case .leftTemple: return (16...40).contains(yaw) && abs(pitch) <= 16
        case .rightTemple: return (-40 ... -16).contains(yaw) && abs(pitch) <= 16
        }
    }
}

enum RegionalGeometry {
    typealias Point = SIMD3<Float>

    static func median(_ samples: [Float]) -> Float {
        let s = samples.sorted()
        return (s[(s.count - 1) / 2] + s[s.count / 2]) / 2
    }

    // A corner is the rise of the visible lateral line above the central hairline,
    // not a change over time. Require a continuous, supported run out to the corner.
    static func corner(_ region: FaceRegion, line: [Point], center: Point, halfWidth: Float) -> Float? {
        guard !region.temple, (0.048...0.102).contains(halfWidth) else { return nil }
        let side = line.filter { ($0.x - center.x) * region.sign > 0 }
            .sorted { $0.x * region.sign < $1.x * region.sign }
        var previous = center
        var outer = [Point]()
        for point in side {
            let x = (point.x - center.x) * region.sign / halfWidth
            if x > 0.87 { break }
            guard abs(point.x - previous.x) <= 0.019, abs(point.y - previous.y) <= 0.015,
                  abs(point.z - previous.z) <= 0.018 else { break }
            if x >= 0.40 { outer.append(point) }
            previous = point
        }
        guard outer.count >= 2, let last = outer.last,
              abs(last.x - center.x) >= 0.56 * halfWidth else { return nil }
        // Two adjacent columns must support the high point. A single stray pixel cannot win.
        let supported = zip(outer, outer.dropFirst()).compactMap { a, b -> Float? in
            guard abs(a.y - b.y) <= 0.010 else { return nil }
            return (0.5 * (a.y + b.y) - center.y) * 1000
        }
        guard let value = supported.max(), region.range.contains(value) else { return nil }
        return value
    }

    // Three vertical levels across the zygoma, temple and lateral forehead. The mesh
    // locates skin probes only. Measure the surface with the original depth map.
    static func temple(_ region: FaceRegion, mesh: [Point],
                       observe: (Point) -> (point: Point, color: Point)?) -> Float? {
        guard region.temple, mesh.count == 1220 else { return nil }
        let cheek = mesh[region.left ? 1028 : 471]
        let half = (mesh[1028].x - mesh[471].x) / 2
        guard (0.048...0.102).contains(half), cheek.x * region.sign > 0.7 * half else { return nil }
        let sign = region.sign
        // Compare the entire lane with inner cheek skin from this frame.
        // Without an independent reference, a continuous layer of hair could
        // look consistent at all three heights.
        let reference = (region.left ? [602, 601] : [153, 152]).compactMap { index -> Point? in
            let p = mesh[index]
            guard (0.45...0.82).contains(p.x * sign / half),
                  abs(p.y - cheek.y) < 0.018 else { return nil }
            return observe(p)?.color
        }
        guard let first = reference.first, let last = reference.last else { return nil }
        let cheekColor = (first + last) * 0.5
        func support(_ p: Point) -> Float { 0.8 * sign * p.x + 0.6 * p.z }
        func tangent(_ p: Point) -> Float { 0.6 * sign * p.x - 0.8 * p.z }
        let heights: [Float] = [0.06, 0.34, 0.65].map { cheek.y + half * $0 }
        let candidates = mesh.filter { $0.x * sign > 0.62 * half && $0.y > cheek.y - 0.008 }
        // Use fixed tangential lanes so height-dependent face taper is not mistaken for a hollow.
        let anchor = candidates.filter { abs($0.y - heights[1]) < 0.009 }.max { support($0) < support($1) }
        guard let anchor else { return nil }
        let center = tangent(anchor)
        var depths = [Float]()
        for offset: Float in [-0.006, 0, 0.006] {
            let lane = center + offset
            var levels = [Point]()
            var skin: Point?
            for y in heights {
                // Interpolate locally from neighbours of this ray in the (tangent, height) plane.
                var weight: Float = 0, radius: Float = 0
                for v in candidates {
                    let dx = tangent(v) - lane, dy = v.y - y
                    let d2 = dx * dx + dy * dy
                    if d2 >= 0.000225 { continue }
                    let w = 1 / (0.000004 + d2)
                    radius += w * support(v)
                    weight += w
                }
                guard weight > 0 else { break }
                radius /= weight
                let seed = Point(sign * (0.8 * radius + 0.6 * lane), y, 0.6 * radius - 0.8 * lane)
                guard let value = observe(seed), abs(tangent(value.point) - lane) < 0.006,
                      abs(value.point.y - y) < 0.005 else { break }
                if let skin {
                    let delta = value.color - skin
                    guard abs(delta.x) < max(24, skin.x * 0.22),
                          abs(delta.y) < 13, abs(delta.z) < 13 else { break }
                } else {
                    let delta = value.color - cheekColor
                    guard abs(delta.x) < max(37, cheekColor.x * 0.34),
                          abs(delta.y) < 18, abs(delta.z) < 18 else { break }
                    skin = value.color
                }
                levels.append(value.point)
            }
            guard levels.count == 3 else { continue }
            let a = levels[0], b = levels[1], c = levels[2]
            guard c.y - a.y > 0.024 else { continue }
            let fraction = (b.y - a.y) / (c.y - a.y)
            guard (0.25...0.75).contains(fraction) else { continue }
            let baseline = support(a) + fraction * (support(c) - support(a))
            let mm = 1000 * (baseline - support(b))
            if region.range.contains(mm) { depths.append(mm) }
        }
        guard depths.count >= 2, let lo = depths.min(), let hi = depths.max(), hi - lo <= 4 else { return nil }
        return median(depths)
    }
}
