import Combine
import RealityKit
import SwiftUI
import UIKit

/// Only occupies the flexible space between the title and measurement controls.
/// Neither the loading poster nor the interactive scene ever covers the CTA.
struct HomeHero: View {
    let active: Bool
    var presentation: HomePresentation = .hair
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
                        LiveHomeHero(active: active && phase == .active, dark: night, presentation: presentation)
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
                    HomePoster(matched: playback.matched, presentation: presentation)
                }
                .allowsHitTesting(false)
                .accessibilityHidden(true)
                .onDisappear { playback.stop() }

                Button(action: playback.replay) {
                    Color.clear.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(presentation == .hair ? "重播发型匹配演示" : "重播 12 款镜框展示")
                .accessibilityIdentifier(presentation == .hair ? "measure.hero.replay" : "optics.hero.replay")
            } else {
                HomePoster(matched: playback.failed || playback.matched, presentation: presentation)
            }
        }
        .task(id: active) {
            if active {
                await playback.prepare(presentation: presentation)
            } else {
                playback.stop()
            }
        }
        .onChange(of: dark) { _, night in playback.relight(night) }
        .onDisappear { playback.leave() }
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

    func prepare(presentation: HomePresentation) async {
        guard stage == nil && !failed else { return }
        clock = HomeClock(presentation: presentation)
        do {
            let scene = try await HomeStage.load(presentation: presentation)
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

    func leave() {
        stop()
        // A new visit introduces the twelve frames again. Backgrounding
        // only calls stop(), so it resumes at the existing time.
        if stage?.presentation == .eyewear { clock.replay() }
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
