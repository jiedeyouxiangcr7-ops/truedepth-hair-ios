import Foundation

enum HomePresentation {
    case hair, eyewear

    var duration: Float {
        self == .eyewear ? FrameMotion.duration : HomeMotion.duration
    }
}

/// Scene events can keep arriving while the actual render surface is blank.
/// Require both a stable, attached scene and a nonempty image from that scene.
struct HomeFrameGate {
    private enum Progress: Int { case creating, mounted, attached, sampling, displayed }
    private var progress = Progress.creating
    private let coldStart: Bool
    private var frames = 0
    private var lastUpdate: TimeInterval?
    private var reference: TimeInterval
    private var verified = false
    private var sampledBlank = false
    var stable: Bool { frames >= 3 }
    var ready: Bool { stable && verified }
    #if targetEnvironment(simulator)
    var failurePhase: String { sampledBlank && !verified ? "blank" : String(describing: progress) }
    #endif

    init(start: TimeInterval, coldStart: Bool = false) {
        reference = start
        self.coldStart = coldStart
    }

    // Account for initial GPU setup separately. Each milestone grants time
    // once, so a stream of updates with empty images cannot hide a stall.
    private mutating func mark(_ step: Progress, at now: TimeInterval) {
        guard step.rawValue > progress.rawValue else { return }
        progress = step
        reference = max(reference, now)
    }

    mutating func mounted(at now: TimeInterval) { mark(.mounted, at: now) }

    mutating func observe(at now: TimeInterval, attached: Bool) {
        guard attached else {
            frames = 0
            lastUpdate = nil
            verified = false
            return
        }
        if let lastUpdate {
            guard now > lastUpdate else { return }
            if now - lastUpdate > 0.8 {
                frames = 0
                verified = false
            }
        }
        lastUpdate = now
        frames = min(3, frames + 1)
        mark(stable ? .sampling : .attached, at: now)
        if ready { reference = max(reference, now) }
    }

    mutating func checkImage(_ luminance: [UInt8], at now: TimeInterval) {
        guard stable, luminance.count >= 100 else { return }
        // Trim isolated bright and dark pixels. A blank canvas and the soft
        // background gradient both have much lower contrast than the figure.
        let values = luminance.sorted()
        let trim = values.count / 100
        verified = Int(values[values.count - trim - 1]) - Int(values[trim]) > 40
        if verified {
            mark(.displayed, at: now)
            reference = now
            lastUpdate = now
        } else {
            sampledBlank = true
        }
    }

    func stalled(at now: TimeInterval) -> Bool {
        let waitingForFirstImage = coldStart && progress != .displayed && !sampledBlank
        let limit = ready ? 0.8 : (waitingForFirstImage ? 8.0 : 2.4)
        return now - reference >= limit
    }
}

/// Scene timestamps are monotonic. Forget the last timestamp while
/// hidden so time spent in the camera, in a sheet or off-app never counts.
struct HomeClock {
    private(set) var elapsed: TimeInterval = 0
    private var previous: TimeInterval?
    let duration: TimeInterval
    var matched: Bool { elapsed >= duration }
    var fps: Int { matched ? 24 : 60 }

    init(presentation: HomePresentation = .hair) {
        duration = TimeInterval(presentation.duration)
    }

    mutating func pause() { previous = nil }
    mutating func replay() { elapsed = 0; pause() }

    mutating func advance(to stamp: TimeInterval) {
        if let previous {
            guard stamp > previous else { return }
            elapsed += stamp - previous
        }
        previous = stamp
    }

    /// Limit transform writes on ProMotion displays, including 24 fps idle.
    mutating func sample(at stamp: TimeInterval) -> Bool {
        let rate = Double(fps)
        if let previous, floor(stamp * rate) <= floor(previous * rate) { return false }
        advance(to: stamp)
        return true
    }
}

/// The subject faces +X. The screen normal, extended backwards, meets
/// his eyes. All twelve windows use this one basis and move together at rest.
struct FrameMotion {
    typealias V = SIMD3<Float>
    static let count = 12
    static let columns = 4
    static let delay: Float = 0.098
    static let entrance: Float = 0.485
    static let duration = Float(count - 1) * delay + entrance
    static let pitchX: Float = 0.697, pitchY: Float = 0.521, gap: Float = 0.052
    static let width = pitchX - gap, height = pitchY - gap
    static let focus = V(1.53, 1.205, 0)
    static let center = V(1.85, 1.978, 0)
    static let eyeLevel: Float = 1.54
    static let photoScale: Float = 1.045
    static let fieldOfView: Float = {
        let d = HomeMotion.eye - focus
        let distance = sqrt(d.x * d.x + d.y * d.y + d.z * d.z)
        return 2 * atan(3.32 / (2 * HomeMotion.aspect * distance)) * 180 / .pi
    }()
    private static let tilt = atan2(center.y - eyeLevel, center.x)
    private static let roll: Float = -0.233
    static let right = V(-sin(tilt) * sin(roll), cos(tilt) * sin(roll), cos(roll))
    static let up = V(-sin(tilt) * cos(roll), cos(tilt) * cos(roll), -sin(roll))
    static let inward = V(-cos(tilt), -sin(tilt), 0)

    struct Pane {
        let center: V
        let scale, age: Float
    }

    let time: Float
    let pose, breath, lift: Float

    init(_ seconds: Float) {
        let t = max(0, seconds)
        time = t
        // Only use the relaxed, post-scan part of the same rigged clip.
        let progress = min(1, t / Self.duration)
        let eased = progress * progress * progress * (10 + progress * (-15 + 6 * progress))
        pose = 3.62 + 0.81 * eased
        let idle = max(0, t - Self.duration)
        breath = sin(idle * 1.62) * HomeMotion.smooth(0, 0.82, idle)
        lift = 0.011 * sin(idle * 1.37) * HomeMotion.smooth(0, 0.85, idle)
    }

    func pane(_ index: Int) -> Pane? {
        let age = time - Float(index) * Self.delay
        guard (0..<Self.count).contains(index), age > 0 else { return nil }
        let remaining = 1 - min(1, age / Self.entrance)
        let offset = remaining * remaining * remaining
        let x = (Float(index % Self.columns) - 1.5) * Self.pitchX
        let y = (1 - Float(index / Self.columns)) * Self.pitchY - 0.069 * offset
        var position = Self.center + Self.right * x + Self.up * y
        position -= Self.inward * (0.19 * offset)
        return Pane(center: position, scale: 1 - 0.18 * offset, age: min(age, Self.entrance))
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
