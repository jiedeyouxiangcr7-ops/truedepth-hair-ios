import Combine
import RealityKit
import SwiftUI
import UIKit

/// Only occupies the flexible space between the title and measurement controls.
/// Neither the loading poster nor the interactive scene ever covers the CTA.
struct HomeHero: View {
    let active: Bool
    var presentation: HomePresentation = .hair
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        GeometryReader { bounds in
            let aspect = CGFloat(HomeMotion.aspect)
            let width = max(0, min(bounds.size.width, bounds.size.height * aspect))
            let night = colorScheme == .dark
            ZStack {
                RadialGradient(
                    colors: [night ? Color.blue.opacity(0.17) : Color.white.opacity(0.94),
                             HairTheme.paper.opacity(0)],
                    center: .center, startRadius: 0, endRadius: max(1, width * 0.56)
                )
                Group {
                    if #available(iOS 18.0, *), !reduceMotion {
                        LiveHomeHero(active: active && width > 1, dark: night, presentation: presentation)
                    } else {
                        HomePoster(matched: true, presentation: presentation)
                    }
                }
                .frame(width: width, height: width / aspect)
                .clipped()
            }
            .frame(width: bounds.size.width, height: bounds.size.height)
        }
    }
}

private struct HomePoster: View {
    let matched: Bool
    let presentation: HomePresentation

    private var imageName: String {
        if presentation == .hair { return matched ? "HomeMatch" : "HomeOrbit" }
        if !matched { return "FrameObserver" }
        return "FrameWallLarge"
    }

    var body: some View {
        Image(imageName)
            .resizable().scaledToFit()
            .accessibilityHidden(true)
            .allowsHitTesting(false)
    }
}

@available(iOS 18.0, *)
@MainActor
private struct LiveHomeHero: View {
    let active: Bool
    let dark: Bool
    let presentation: HomePresentation
    @Environment(\.scenePhase) private var phase
    @StateObject private var playback = HomePlayback()
    @State private var retry = 0

    var body: some View {
        let running = active && phase == .active
        let live = running && playback.ready
        ZStack {
            // This image survives loading, an interrupted make and the time
            // between make returning and RealityKit starting to update.
            HomePoster(matched: playback.failed || playback.matched, presentation: presentation)
                .opacity(live ? 0 : 1)
                .animation(live ? .easeOut(duration: 0.14) : nil, value: live)

            if running, let stage = playback.stage {
                RealityView { content in
                    guard !Task.isCancelled, playback.stage === stage else { return }
                    stage.attach(to: &content)
                    stage.paint(at: playback.time, dark: dark)
                }
                .id(ObjectIdentifier(stage))
                // Keep the surface drawable while warming up.
                .opacity(live ? 1 : 0.01)
                .animation(live ? .easeOut(duration: 0.14) : nil, value: live)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            }

            if running {
                Button {
                    playback.replay()
                    if playback.failed { retry += 1 }
                } label: {
                    Color.clear.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(presentation == .hair ? "重播发型匹配演示" : "重播 12 款镜框展示")
                .accessibilityIdentifier(presentation == .hair ? "measure.hero.replay" : "optics.hero.replay")
                #if DEBUG && targetEnvironment(simulator)
                .accessibilityValue(Text(verbatim: live ? "live" : playback.failed ? "poster" : "warming"))
                #endif
            }
        }
        .task(id: running ? retry : nil) {
            guard running else { return }
            await playback.run(presentation: presentation, dark: dark)
        }
        .onChange(of: dark) { _, night in playback.relight(night) }
        .onChange(of: active) { _, visible in
            if !visible && presentation == .eyewear { playback.replay() }
        }
    }
}

@available(iOS 18.0, *)
@MainActor
private final class HomePlayback: ObservableObject {
    @Published private(set) var stage: HomeStage?
    @Published private(set) var ready = false
    @Published private(set) var failed = false

    private var assets: HomeStage.Assets?
    private var visit: UUID?
    private var dark = false
    private var clock = HomeClock()
    var matched: Bool { clock.matched }
    var time: Float { Float(clock.elapsed) }

    /// The lifetime of this task follows the visible tab, its navigation
    /// stack, and app foregrounding. Only the current visit may unmount it.
    func run(presentation: HomePresentation, dark: Bool) async {
        guard !Task.isCancelled else { return }
        let id = UUID()
        visit = id
        unmount()
        self.dark = dark
        failed = false
        defer {
            if visit == id {
                unmount()
                visit = nil
            }
        }
        do {
            if assets == nil {
                clock = HomeClock(presentation: presentation)
                let loaded = try await HomeStage.load(presentation: presentation)
                try Task.checkCancellation()
                guard visit == id else { return }
                assets = loaded
            }
            guard let assets else { return }
            // One new surface on a stall. No endless retries on an
            // unsupported renderer, and no retry while a camera is open.
            for _ in 0..<2 {
                let scene = try HomeStage(assets: assets)
                stage = scene
                await display(scene)
                try Task.checkCancellation()
                guard visit == id else { return }
                unmount()
            }
            failed = true
        } catch {
            guard !Task.isCancelled, visit == id else { return }
            failed = true
            assets = nil
            #if DEBUG
            print("Hair X home scene unavailable", error)
            #endif
        }
    }

    private func display(_ scene: HomeStage) async {
        var gate = HomeFrameGate(start: CACurrentMediaTime())
        // A renderer whose make never completes cannot report its own stall.
        let watchdog = Task { @MainActor in
            while !Task.isCancelled {
                try await Task.sleep(for: .milliseconds(250))
                guard self.stage === scene else { return }
                if gate.stalled(at: CACurrentMediaTime()) {
                    scene.detach()
                    return
                }
            }
        }
        defer { watchdog.cancel() }

        for await stamp in scene.updates {
            guard !Task.isCancelled, stage === scene else { return }
            gate.observe(at: stamp, attached: scene.attached)
            if ready != gate.ready { ready = gate.ready }
            guard ready else { clock.pause(); continue }
            if clock.sample(at: stamp) { scene.paint(at: time, dark: dark) }
        }
    }

    private func unmount() {
        clock.pause()
        stage?.detach()
        stage = nil
        ready = false
    }

    func relight(_ night: Bool) {
        dark = night
        if ready { stage?.paint(at: time, dark: dark) }
    }

    func replay() {
        clock.replay()
        if ready { stage?.paint(at: 0, dark: dark) }
    }
}
