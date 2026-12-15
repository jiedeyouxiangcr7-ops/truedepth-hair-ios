// Standalone test, not part of the app. Compile with ios/App/HomeMotion.swift.
import Foundation

@main
enum CheckHome {
    typealias V = HomeMotion.V

    static func dot(_ a: V, _ b: V) -> Float { a.x*b.x + a.y*b.y + a.z*b.z }
    static func length(_ v: V) -> Float { sqrt(dot(v, v)) }
    static func unit(_ v: V) -> V { v / length(v) }
    static func cross(_ a: V, _ b: V) -> V {
        V(a.y*b.z - a.z*b.y, a.z*b.x - a.x*b.z, a.x*b.y - a.y*b.x)
    }
    static func screen(_ x: V, _ cue: HomeMotion) -> SIMD2<Float> {
        screen(x, focus: cue.focus, fov: cue.fieldOfView)
    }
    static func screen(_ x: V, focus: V, fov: Float) -> SIMD2<Float> {
        let toward = unit(focus - HomeMotion.eye)
        let right = unit(cross(toward, V(0, 1, 0)))
        let up = cross(right, toward)
        let r = x - HomeMotion.eye
        let f: Float = 225.5 / (tan(fov * .pi / 360) * dot(toward, r))
        return SIMD2(201 + f * dot(r, right), 225.5 - f * dot(r, up))
    }
    static func corner(_ p: HomeMotion.Pane, _ x: Float, _ y: Float) -> V {
        let a = x * HomeMotion.arc
        let u = sin(a) / HomeMotion.arc
        let v = (1 - cos(a)) / HomeMotion.arc
        var r = p.center + p.up * (p.height * y)
        r += p.right * (p.width * (u + (x - u) * p.unroll))
        r += p.inward * (p.width * v * (1 - p.unroll))
        return r
    }

    static func checkFrames() {
        typealias F = FrameMotion
        var clock = HomeClock(presentation: .eyewear)
        clock.advance(to: 1)
        clock.advance(to: 2.6)
        precondition(clock.matched && clock.fps == 24)
        clock.replay()
        precondition(clock.elapsed == 0 && clock.fps == 60)
        precondition(length(cross(F.right, F.up) - F.inward) < 0.00001)
        let gaze = unit(V(0, F.eyeLevel, 0) - F.center)
        precondition(length(gaze - F.inward) < 0.00001)
        precondition(F.count == 12 && F.columns == 4 && F.width < F.pitchX && F.height < F.pitchY)
        precondition(F.photoScale == 1.045)
        func point(_ x: V) -> SIMD2<Float> {
            screen(x, focus: F.focus, fov: F.fieldOfView)
        }
        let head = point(V(0.045, F.eyeLevel, 0))
        let end = F(F.duration)
        var average = V.zero
        for i in 0..<F.count {
            let start = Float(i) * F.delay
            precondition(F(start).pane(i) == nil && F(start + 0.04).pane(i) != nil)
            let p = end.pane(i)!
            average += p.center
            precondition(abs(p.scale - 1) < 0.0001 && abs(dot(p.center - F.center, F.inward)) < 0.0001)
            precondition(length(F(120).pane(i)!.center - p.center) < 0.0001)
            if i % 4 != 0 {
                let offset = p.center - end.pane(i - 1)!.center
                precondition(length(offset - F.right * F.pitchX) < 0.0001)
            }
            if i >= 4 {
                let offset = p.center - end.pane(i - 4)!.center
                precondition(length(offset + F.up * F.pitchY) < 0.0001)
            }
            for x: Float in [-0.5, 0.5] {
                for y: Float in [-0.5, 0.5] {
                    let corner = p.center + F.right * (x * F.width) + F.up * (y * F.height)
                    let q = point(corner)
                    precondition(q.x > head.x + 16 && q.x < 400 && q.y > 0 && q.y < 300)
                }
            }
        }
        precondition(length(average / Float(F.count) - F.center) < 0.0001)
        for step in 0...240 {
            let cue = F(Float(step) / 120)
            let visible = (0..<F.count).filter { cue.pane($0) != nil }
            precondition(visible == Array(0..<visible.count))
            precondition(cue.pose >= 3.61 && cue.pose <= 4.44 && abs(cue.lift) <= 0.0111)
        }
        print("PASS: eyewear grid, perspective, actor clearance, reveal order, idle and replay")
    }

    static func checkRecovery() {
        // No make, no active camera, or duplicate callbacks must leave the cover up.
        var gate = HomeFrameGate(start: 0)
        precondition(!gate.ready && !gate.stalled(at: 2.3) && gate.stalled(at: 2.41))
        for i in 1...60 { gate.observe(at: Double(i) / 60, attached: false) }
        precondition(!gate.ready && gate.stalled(at: 3))
        gate = HomeFrameGate(start: 10)
        for _ in 0..<4 { gate.observe(at: 10.01, attached: true) }
        gate.observe(at: 10.02, attached: true)
        precondition(!gate.ready)
        gate.observe(at: 10.04, attached: true)
        precondition(gate.stable && !gate.ready)
        // The failure from the eyewear tab: valid updates, completely white image.
        var blank = [UInt8](repeating: 255, count: 1000)
        blank[123] = 0
        gate.checkImage(blank, at: 10.04)
        precondition(!gate.ready && gate.stalled(at: 12.5))
        gate.checkImage([UInt8](repeating: 0, count: 1000), at: 10.04)
        precondition(!gate.ready)
        gate.checkImage((0..<1000).map { UInt8(224 + $0 % 30) }, at: 10.04)
        precondition(!gate.ready)
        let subject = [UInt8](repeating: 72, count: 125) + [UInt8](repeating: 242, count: 875)
        gate.checkImage(subject, at: 10.04)
        precondition(gate.ready && !gate.stalled(at: 10.8) && gate.stalled(at: 10.9))
        gate.observe(at: 11, attached: true)
        precondition(!gate.ready)
        gate.observe(at: 11.03, attached: true)
        gate.observe(at: 11.04, attached: false)
        gate.observe(at: 11.05, attached: true)
        precondition(!gate.ready)
        gate.observe(at: 11.06, attached: true)
        gate.observe(at: 11.07, attached: true)
        precondition(gate.stable && !gate.ready)
        gate.checkImage(subject, at: 11.07)
        precondition(gate.ready && !gate.stalled(at: 11.8))

        // First use can spend seconds creating a Metal surface, mounting the
        // camera, or returning the image. Give each real milestone time.
        var cold = HomeFrameGate(start: 0, coldStart: true)
        cold.mounted(at: 6.2)
        precondition(!cold.stalled(at: 12) && cold.stalled(at: 14.3))
        cold.observe(at: 12.1, attached: true)
        cold.observe(at: 12.15, attached: true)
        cold.observe(at: 12.2, attached: true)
        precondition(!cold.ready && !cold.stalled(at: 17.1))
        var stuck = cold
        cold.checkImage(subject, at: 17.2)
        cold.observe(at: 17.22, attached: true)
        precondition(cold.ready && !cold.stalled(at: 17.8))
        // More ticks and blank callbacks are not forward progress.
        for i in 1...30 {
            let stamp = 12.2 + Double(i) / 10
            stuck.observe(at: stamp, attached: true)
            stuck.checkImage(blank, at: stamp)
        }
        precondition(!stuck.ready && stuck.stalled(at: 15.2))

        var clock = HomeClock()
        var active = 0, idle = 0
        for tick in 0..<1200 {
            let painted = clock.sample(at: 1.001 + Double(tick) / 120)
            if painted && tick < 120 { active += 1 }
            if painted && tick >= 1080 { idle += 1 }
        }
        precondition(active == 60 && idle == 24)
        let before = clock.elapsed
        clock.pause()
        precondition(clock.sample(at: 420) && clock.elapsed == before)
        print("PASS: reject blank renders, first frames, detach, recovery, ProMotion and idle cadence")
    }

    static func main() {
        checkRecovery()
        checkFrames()
        var clock = HomeClock()
        clock.advance(to: 10)
        clock.advance(to: 12.25)
        clock.pause()
        clock.advance(to: 7212.25)
        precondition(clock.elapsed == 2.25 && clock.fps == 60)
        clock.advance(to: 7214.50)
        precondition(clock.matched && clock.fps == 24)
        clock.pause()
        clock.advance(to: 9000)
        precondition(clock.elapsed == 4.5)
        clock.replay()
        clock.advance(to: 9001)
        precondition(clock.elapsed == 0 && !clock.matched && clock.fps == 60)
        print("PASS: suspend, resume, idle and replay")
        precondition(HomeMotion.portraits.count == 12 && Set(HomeMotion.portraits).count == 12)
        precondition(HomeMotion.eye.y > 1.26 && HomeMotion.eye.y < 1.49)
        var prev = HomeMotion(0).ring
        var worstGap: Float = 0
        for step in 0...540 {
            let t = Float(step) / 120
            let motion = HomeMotion(t)
            precondition(motion.ring >= prev - 0.000002)
            prev = motion.ring
            let panes = HomeMotion.portraits.indices.compactMap { motion.pane($0) }
            for (i, p) in panes.enumerated() {
                precondition(length(cross(p.right, p.up) - p.inward) < 0.00001)
                precondition(p.opacity > 0 && p.opacity <= 1)
                if t <= 3 {
                    let center = V(0, 1.49 + 0.014 * sin(t * 1.7), 0)
                    precondition(panes.count == 12 && p.opacity == 1)
                    precondition(length(unit(center - p.center) - p.inward) < 0.00001)
                    for y: Float in [-0.5, 0.5] {
                        let next = panes[(i+1) % panes.count]
                        let gap = length(corner(p, 0.5, y) - corner(next, -0.5, y))
                        worstGap = max(worstGap, gap)
                    }
                }
            }
            if t >= 4 {
                precondition(panes.count == 1 && panes[0].unroll == 1)
                precondition(abs(panes[0].center.z) < 0.00001 && panes[0].center.x > 1)
                precondition(motion.ring == 0)
            }
        }
        precondition(worstGap < 0.00001)
        for t: Float in [0, 1.5, 2.41, 3, 4, 4.5, 8, 42, 600] {
            let cue = HomeMotion(t)
            let p = cue.pane(0)!
            let foot = screen(.zero, cue)
            let head = screen(V(0.045, 1.47, 0), cue)
            let result = screen(p.center, cue)
            if t >= 4.5 {
                precondition(cue.pane(1) == nil && p.opacity == 1 && p.width > 1.60)
                precondition(foot.x < 150 && foot.y < 451 && result.x > 220 && result.y < head.y)
                for x: Float in [-0.5, 0.5] {
                    for y: Float in [-0.5, 0.5] {
                        let point = screen(corner(p, x, y), cue)
                        precondition(point.x > head.x && point.x < 402 && point.y > 0 && point.y < foot.y)
                        precondition((point.y < result.y) == (y > 0))
                    }
                }
            }
            print("t=\(t) head=\(head) feet=\(foot) match=\(result)")
        }
        print("PASS: 541 poses, 12 inward-facing panes, max seam gap \(worstGap) m, single result")
    }
}
