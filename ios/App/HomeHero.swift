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
                HomeGlow(night: night, width: width)
                Group {
                    if #available(iOS 18.0, *), !reduceMotion {
                        LiveHomeHero(active: active && width > 1, dark: night, width: width, presentation: presentation)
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

private struct HomeGlow: View {
    let night: Bool
    let width: CGFloat

    var body: some View {
        RadialGradient(
            colors: [night ? Color.blue.opacity(0.17) : Color.white.opacity(0.94),
                     HairTheme.paper.opacity(0)],
            center: .center, startRadius: 0, endRadius: max(1, width * 0.56)
        )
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
    let width: CGFloat
    let presentation: HomePresentation
    @Environment(\.scenePhase) private var phase
    @StateObject private var playback = HomePlayback()
    @State private var retry = 0

    var body: some View {
        let running = active && phase == .active
        let live = running && playback.ready
        ZStack {
            if running, let stage = playback.stage {
                HomeSurface(stage: stage, time: playback.time, dark: dark, width: width)
                    .id(ObjectIdentifier(stage))
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }

            // Keep the renderer at full opacity and cover it from above until
            // the renderer's own image contains visible artwork.
            HomePoster(matched: playback.failed || playback.matched, presentation: presentation)
                .frame(width: width, height: width / CGFloat(HomeMotion.aspect))
                .background { HomeGlow(night: dark, width: width).background(HairTheme.paper) }
                .opacity(live ? 0 : 1)
                .animation(live ? .easeOut(duration: 0.14) : nil, value: live)
                .allowsHitTesting(false)

            if running {
                Button {
                    playback.replay()
                    if playback.failed { retry += 1 }
                } label: {
                    Color.clear.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(presentation == .hair ? hx("重播发型匹配演示", "Replay hairstyle matching") : hx("重播 12 款镜框展示", "Replay 12 sample frames"))
                .accessibilityIdentifier(presentation == .hair ? "measure.hero.replay" : "optics.hero.replay")
                #if targetEnvironment(simulator)
                .accessibilityValue(Text(verbatim: live ? "live" : playback.failed ? "poster-" + playback.failurePhase : "warming"))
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

/// A non-AR RealityKit surface exposes its own rendered image. It never
/// opens a camera or creates a tracking session for the home artwork.
@available(iOS 18.0, *)
@MainActor
private struct HomeSurface: UIViewRepresentable {
    let stage: HomeStage
    let time: Float
    let dark: Bool
    let width: CGFloat

    func makeCoordinator() -> HomeStage { stage }

    func makeUIView(context: Context) -> ARView {
        let frame = CGRect(x: 0, y: 0, width: width, height: width / CGFloat(HomeMotion.aspect))
        let view = ARView(frame: frame, cameraMode: .nonAR, automaticallyConfigureSession: false)
        view.isOpaque = false
        view.backgroundColor = .clear
        view.environment.background = .color(.clear)
        view.isUserInteractionEnabled = false
        view.renderOptions.insert(.disableMotionBlur)
        stage.attach(to: view)
        stage.paint(at: time, dark: dark)
        return view
    }

    func updateUIView(_ view: ARView, context: Context) {}

    static func dismantleUIView(_ view: ARView, coordinator: HomeStage) {
        coordinator.detach()
    }
}

@available(iOS 18.0, *)
@MainActor
private final class HomePlayback: ObservableObject {
    @Published private(set) var stage: HomeStage?
    @Published private(set) var ready = false
    @Published private(set) var failed = false
    #if targetEnvironment(simulator)
    private(set) var failurePhase = ""
    #endif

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
        let coldStart = assets == nil
        if coldStart { clock = HomeClock(presentation: presentation) }
        // Retry a transient resource error or a stalled surface once. Give
        // SwiftUI a turn to release the old view before attaching its replacement.
        for attempt in 0..<2 {
            do {
                if attempt > 0 {
                    try await Task.sleep(for: .milliseconds(220))
                    guard visit == id else { return }
                }
                if assets == nil {
                    let loaded = try await HomeStage.load(presentation: presentation)
                    try Task.checkCancellation()
                    guard visit == id else { return }
                    assets = loaded
                }
                guard let assets else { return }
                let scene = try HomeStage(assets: assets, coldStart: coldStart)
                stage = scene
                await display(scene)
                try Task.checkCancellation()
                guard visit == id else { return }
                #if targetEnvironment(simulator)
                failurePhase = scene.failurePhase
                #endif
                unmount()
            } catch {
                guard !Task.isCancelled, visit == id else { return }
                assets = nil
                #if targetEnvironment(simulator)
                failurePhase = String(describing: type(of: error))
                #endif
                #if DEBUG
                print("Hair X home scene unavailable", error)
                #endif
            }
        }
        failed = true
    }

    private func display(_ scene: HomeStage) async {
        // A renderer with no frames cannot report its own stall.
        let watchdog = Task { @MainActor in
            while !Task.isCancelled {
                try await Task.sleep(for: .milliseconds(250))
                guard self.stage === scene else { return }
                if scene.stalled {
                    scene.detach()
                    return
                }
            }
        }
        defer { watchdog.cancel() }

        for await stamp in scene.updates {
            guard !Task.isCancelled, stage === scene else { return }
            let visible = scene.canReveal(at: stamp)
            if ready != visible { ready = visible }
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
