import Foundation

/// Display-link timestamps are monotonic. Forget the last timestamp while
/// hidden so time spent in the camera, in a sheet or off-app never counts.
struct HomeClock {
    private(set) var elapsed: TimeInterval = 0
    private var previous: TimeInterval?
    var matched: Bool { elapsed >= TimeInterval(HomeMotion.duration) }
    var fps: Int { matched ? 24 : 60 }

    mutating func pause() { previous = nil }
    mutating func replay() { self = HomeClock() }

    mutating func advance(to stamp: TimeInterval) {
        if let previous {
            guard stamp > previous else { return }
            elapsed += stamp - previous
        }
        previous = stamp
    }
}

/// Metres, Y up, subject looking along +X. The eye stays behind the shoulder.
/// This is the only clock for the rig, the camera and the twelve glass panels.
struct HomeMotion {
    typealias V = SIMD3<Float>
    static let portraits = [
        "side_part", "american_spiky", "mens_long_curls", "short_curly_taper",
        "korean_bracket_fringe", "low_crew", "retro_long_curtain", "textured_quiff",
        "caesar_crop", "medium_natural_waves", "vintage_pompadour", "japanese_perm_short"
    ]
    static let aspect: Float = 402 / 451
    static let duration: Float = 4.5
    // The preview flips drawing Y before rendering. In Y-up space that
    // puts the viewer on +Z, with the phone on the right of the silhouette.
    static let eye = V(-4.85 / sqrt(2), 1.365, 4.85 / sqrt(2))
    static let radius: Float = 1.205
    static let arc = 2 * Float.pi / Float(portraits.count)
    static let divisions = 24

    struct Pane {
        let center, right, up, inward: V
        let width, height, angle, opacity, unroll: Float
    }

    let time, ring, framing, reveal, breath: Float
    let focus: V
    let fieldOfView: Float

    init(_ elapsed: Float) {
        let t = max(0, elapsed)
        let frame = Self.ease(3.22, 4.5, t)
        let idle = max(0, t - Self.duration)
        time = t
        ring = Self.orbit(t)
        framing = frame
        reveal = Self.ease(4, 4.5, t)
        breath = sin(idle * 1.62) * Self.smooth(0, 0.82, idle)
        focus = V(0.723 * frame, 1.058 - 0.022 * frame, 0)
        let d = Self.eye - focus
        let distance = sqrt(d.x * d.x + d.y * d.y + d.z * d.z)
        let span: Float = 2.98 - 0.53 * frame
        fieldOfView = 2 * atan(span / (2 * Self.aspect * distance)) * 180 / .pi
    }

    private static func unit(_ x: Float) -> Float { min(1, max(0, x)) }

    static func smooth(_ a: Float, _ b: Float, _ t: Float) -> Float {
        let x = unit((t - a) / (b - a))
        return x * x * (3 - 2 * x)
    }

    private static func ease(_ a: Float, _ b: Float, _ t: Float) -> Float {
        let x = unit((t - a) / (b - a))
        return x * x * x * (10 + x * (-15 + 6 * x))
    }

    // Integrate speed analytically so a skipped frame still lands on the same photo.
    private static func orbit(_ t: Float) -> Float {
        let slow: Float = 0.385, fast: Float = 3.56
        func integral(_ x: Float) -> Float { x * x * x * (1 - 0.5 * x) }
        if t >= 4 { return 0 }
        if t >= 3 { return -fast * integral(4 - t) }
        let remaining = unit((3 - t) / 1.5)
        let ramp = fast * remaining + (slow - fast) * integral(remaining)
        return -fast * 0.5 - 1.5 * ramp - slow * max(0, 1.5 - t)
    }

    func pane(_ index: Int) -> Pane? {
        let lead = index == 0
        let out = lead ? 0 : Self.smooth(3.07, 3.99, time)
        guard out < 1 else { return nil }
        let open: Float = lead ? reveal : 0
        let tilt = 0.44 - 0.118 * framing
        let ct = cos(tilt), st = sin(tilt)
        let angle = ring + atan2(ct, 1) + Self.arc * Float(index)
        let c = cos(angle), s = sin(angle), k: Float = 1 / sqrt(2)
        let radial = V(k * (ct * c + s), st * c, k * (s - ct * c))
        let tangent = V(k * (c - ct * s), -st * s, k * (c + ct * s))
        let axis = V(-k * st, ct, k * st)
        let reach = Self.radius + out * 0.76 + open * 0.118
        var center = radial * reach
        center.y += 1.49 + 0.014 * sin(time * 1.7) * (1 - framing)
        let idle = max(0, time - Self.duration)
        if lead { center.y += 0.012 * sin(idle * 1.37) * Self.smooth(0, 0.85, idle) }

        // Keep local +Z facing the person. Unroll the survivor about its own
        // normal, so its perspective is still that of a window in the scene.
        let unroll: Float = lead ? Self.smooth(3.36, 4, time) : 0
        let roll = (atan2(-tangent.y, axis.y) - 0.172) * unroll
        let right = tangent * cos(roll) + axis * sin(roll)
        let up = axis * cos(roll) - tangent * sin(roll)
        let shrink = 1 - 0.15 * out
        let width = Self.radius * Self.arc
        return Pane(center: center, right: right, up: up, inward: -radial,
                    width: (width + (1.61 - width) * open) * shrink,
                    height: (0.51 + 0.508 * open) * shrink,
                    angle: angle, opacity: 1 - out, unroll: unroll)
    }
}
