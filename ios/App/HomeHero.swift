import Combine
import RealityKit
import SwiftUI
import UIKit

/// Only occupies the flexible space between the title and measurement controls.
/// Neither the loading poster nor the interactive scene ever covers the CTA.
struct HomeHero: View {
    let active: Bool
    @Environment(\.scenePhase) private var phase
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
                        LiveHomeHero(active: active && phase == .active, dark: night)
                    } else {
                        HomePoster(matched: true)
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

    var body: some View {
        Image(matched ? "HomeMatch" : "HomeOrbit")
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
    @StateObject private var playback = HomePlayback()

    var body: some View {
        ZStack {
            if active, let stage = playback.stage {
                RealityView { content in
                    content.camera = .virtual
                    guard !Task.isCancelled else { return }
                    content.add(stage.camera)
                    content.add(stage.root)
                    playback.start(stage, dark: dark)
                } placeholder: {
                    HomePoster(matched: playback.matched)
                }
                .allowsHitTesting(false)
                .accessibilityHidden(true)
                .onDisappear { playback.stop() }

                Button(action: playback.replay) {
                    Color.clear.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("重播发型匹配演示")
                .accessibilityIdentifier("measure.hero.replay")
            } else {
                HomePoster(matched: playback.failed || playback.matched)
            }
        }
        .task(id: active) {
            if active {
                await playback.prepare()
            } else {
                playback.stop()
            }
        }
        .onChange(of: dark) { _, night in playback.relight(night) }
        .onDisappear { playback.stop() }
    }
}

@available(iOS 18.0, *)
@MainActor
private final class HomePlayback: ObservableObject {
    @Published private(set) var stage: HomeStage?
    @Published private(set) var failed = false

    private var timer: CADisplayLink?
    private var dark = false
    private var clock = HomeClock()
    var matched: Bool { clock.matched }

    func prepare() async {
        guard stage == nil && !failed else { return }
        do {
            let scene = try await HomeStage.load()
            try Task.checkCancellation()
            stage = scene
        } catch {
            guard !Task.isCancelled else { return }
            failed = true
            #if DEBUG
            print("Hair X home scene unavailable", error)
            #endif
        }
    }

    func start(_ scene: HomeStage, dark: Bool) {
        stop()
        self.dark = dark
        scene.attach()
        scene.paint(at: Float(clock.elapsed), dark: dark)
        let target = HomeClockTarget()
        target.owner = self
        let link = CADisplayLink(target: target, selector: #selector(HomeClockTarget.tick(_:)))
        link.preferredFramesPerSecond = clock.fps
        timer = link
        link.add(to: .main, forMode: .common)
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        clock.pause()
        stage?.detach()
    }

    func relight(_ night: Bool) {
        dark = night
        if timer != nil { stage?.paint(at: Float(clock.elapsed), dark: dark) }
    }

    func replay() {
        guard let timer else { return }
        clock.replay()
        timer.preferredFramesPerSecond = clock.fps
        stage?.paint(at: 0, dark: dark)
    }

    func advance(_ link: CADisplayLink) {
        guard timer === link else { return }
        let fps = clock.fps
        clock.advance(to: link.timestamp)
        stage?.paint(at: Float(clock.elapsed), dark: dark)
        if fps != clock.fps { link.preferredFramesPerSecond = clock.fps }
    }
}

/// A display link retains its target, so never use the scene owner as the target.
@available(iOS 18.0, *)
@MainActor
private final class HomeClockTarget: NSObject {
    weak var owner: HomePlayback?

    @objc func tick(_ link: CADisplayLink) {
        guard let owner else { link.invalidate(); return }
        owner.advance(link)
    }
}
