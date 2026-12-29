// Run: swiftc ios/App/RegionalProfile.swift ios/check_regions.swift -o /tmp/hx-regions
// All geometry is synthetic. Camera suitability must still be checked on a device.
@main
enum RegionTests {
    typealias P = SIMD3<Float>

    static func check(_ value: Float?, _ expected: Float) {
        precondition(value.map { abs($0 - expected) < 0.015 } == true, "expected \(expected), got \(String(describing: value))")
    }

    // Perspective rays from a simulated camera. The locator mesh is deliberately
    // smooth, while the actual surface has a dip. A side view that is too shallow
    // for the ray to hit the intended lane must return nil, not a smaller dip.
    static func perspective(_ mesh: [P], _ region: FaceRegion, _ half: Float) -> Int {
        let sign = region.sign, tone = P(145,111,140)
        var accepted = 0
        for (sinYaw,cosYaw) in [(Float(0.259),Float(0.966)),(0.423,0.906),(0.574,0.819)] {
            for distance: Float in [0.30,0.45,0.60] {
                let camera = P(sign * distance * sinYaw, 0, distance * cosYaw)
                let radial = P(sign * 0.8, 0, 0.6)
                for mm: Float in [0,2,4,6,8,10] {
                    let value = RegionalGeometry.temple(region, mesh: mesh) { seed in
                        if seed.y == 0 { return (seed, tone) }
                        let dip: Float = abs(seed.y / half - 0.34) < 0.1 ? mm / 1000 : 0
                        let ray = seed - camera
                        let t = (half - dip - (radial * camera).sum()) / (radial * ray).sum()
                        let point = camera + t * ray
                        let delta = point - seed
                        guard (delta * delta).sum() < 0.014 * 0.014 else { return nil }
                        return (point, tone)
                    }
                    if mm <= 2 { precondition(value != nil) }
                    if let value {
                        check(value, mm)
                        accepted += 1
                    }
                }
            }
        }
        return accepted
    }

    static func main() {
        // Three planes along the lateral face. All planes have a natural slope.
        // A flat sloping surface should read as zero, not a hollow.
        var trials = 0, perspectiveCases = 0
        for sign: Float in [-1, 1] {
            let region: FaceRegion = sign > 0 ? .templeLeft : .templeRight
            for half: Float in [0.055, 0.065, 0.073, 0.081, 0.090] {
                var mesh = [P](repeating: .zero, count: 1220)
                mesh[1028] = P(half, 0, 0)
                mesh[471] = P(-half, 0, 0)
                func probe(_ r: Float, _ lane: Float, _ y: Float) -> P {
                    P(sign * (0.8 * r + 0.6 * lane), y, 0.6 * r - 0.8 * lane)
                }
                var index = 0
                for i in -5...5 {
                    for j in 0...20 {
                        let y = Float(j) * 0.003
                        mesh[index] = probe(half - Float(i*i)*0.00025, half * 0.35 + Float(i)*0.003, y)
                        index += 1
                    }
                }
                let skin = P(145, 111, 140)
                for i in region.left ? [602, 601] : [153, 152] {
                    mesh[i] = P(sign * 0.65 * half, 0, 0.035)
                }
                perspectiveCases += perspective(mesh, region, half)
                // Dark hair of uniform colour over the entire temple.
                precondition(RegionalGeometry.temple(region, mesh: mesh) { seed in
                    (seed, abs(seed.x) <= 0.7 * half ? skin : P(40, 120, 135))
                } == nil)
                for mm in -4...12 {
                    let value = RegionalGeometry.temple(region, mesh: mesh) { seed in
                        let lane = 0.6 * sign * seed.x - 0.8 * seed.z
                        let middle = abs(seed.y / half - 0.34) < 0.1
                        let surface = half - seed.y * 0.07 - (middle ? Float(mm) / 1000 : 0)
                        return (probe(surface, lane, seed.y), skin)
                    }
                    check(value, Float(mm))
                    trials += 1
                }
                precondition(RegionalGeometry.temple(region, mesh: mesh) { _ in nil } == nil)
                precondition(RegionalGeometry.temple(region, mesh: mesh) { seed in
                    (seed, seed.y > 0.01 ? P(35, 120, 135) : skin)
                } == nil)
                precondition(RegionalGeometry.temple(region, mesh: mesh) { seed in
                    seed.y > half * 0.5 ? nil : (seed, skin)
                } == nil)
            }
        }
        let center = P(0, 0.09, 0.018)
        var line = [center]
        for i in 1...5 {
            let x = Float(i) * 0.011
            line.append(center + P(x, min(0.012, x * 0.36), 0))
            line.append(center + P(-x, -0.003, 0))
        }
        check(RegionalGeometry.corner(.cornerLeft, line: line, center: center, halfWidth: 0.075), 12)
        check(RegionalGeometry.corner(.cornerRight, line: line, center: center, halfWidth: 0.075), -3)
        for bad in [line.filter { $0.x < 0.035 }, line.filter { $0.x > 0.030 }, [center]] {
            precondition(RegionalGeometry.corner(.cornerLeft, line: bad, center: center, halfWidth: 0.075) == nil)
        }
        var e = RegionalEvidence()
        e.add(.templeLeft, mm: .nan, time: 0)
        e.add(.templeLeft, mm: 20, time: 0.1)
        e.add(.templeLeft, mm: 4, time: 1)
        e.add(.templeLeft, mm: 4, time: 1)
        e.add(.templeLeft, mm: 4, time: 1.05)
        precondition(e.reading(.templeLeft) == nil)
        e.add(.templeLeft, mm: 11, time: 1.10)
        precondition(e.reading(.templeLeft) == nil)
        e.add(.templeLeft, mm: 4.2, time: 1.15)
        check(e.reading(.templeLeft)?.mm, 4)
        precondition(e.reading(.templeLeft)?.samples == 3)
        e.add(.templeLeft, mm: 3, time: 3)
        precondition(e.reading(.templeLeft) == nil)
        func pose(_ mm: Float) -> RegionalEvidence {
            var data = RegionalEvidence()
            for i in 0..<5 {
                data.add(.cornerRight, mm: mm, time: Double(i) * 0.04)
            }
            return data
        }
        var fused = RegionalReadings()
        pose(11).mergePose(into: &fused)
        precondition(fused[.cornerRight]?.samples == 5)
        pose(13).mergePose(into: &fused)
        check(fused[.cornerRight]?.spreadMM, 2)
        pose(2).mergePose(into: &fused)
        precondition(fused[.cornerRight] == nil)
        let valid = RegionalReading(mm: 3, samples: 3, spreadMM: 1)
        for mask in 0..<16 {
            var captured = RegionalReadings()
            for (i, area) in FaceRegion.allCases.enumerated() where mask & (1 << i) != 0 { captured[area] = valid }
            var skipped = [RegionStep]()
            while let step = RegionStep.next(captured, skipping: skipped) {
                precondition(!skipped.contains(step))
                skipped.append(step)
            }
            precondition(skipped.contains(.corners) == (captured[.cornerLeft] == nil || captured[.cornerRight] == nil))
            precondition(skipped.contains(.leftTemple) == (captured[.templeLeft] == nil))
            precondition(skipped.contains(.rightTemple) == (captured[.templeRight] == nil))
        }
        precondition(RegionStep.leftTemple.accepts(yaw: 25, pitch: 0))
        precondition(!RegionStep.leftTemple.accepts(yaw: -25, pitch: 0))
        precondition(RegionStep.rightTemple.accepts(yaw: -25, pitch: 0))
        precondition(!RegionStep.corners.accepts(yaw: -25, pitch: 0))
        print("Passed \(trials) known-depth cases, hairline, occlusion, timestamps, outliers and all 16 missing-area combinations.")
        print("Perspective sweep: \(perspectiveCases) measured, \(540 - perspectiveCases) outside the probe limits.")
    }
}
