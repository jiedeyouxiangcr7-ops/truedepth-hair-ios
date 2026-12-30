# Hair X

**An offline iPhone app that turns a 3D face scan into a haircut brief you can take to a barber.**

Choose how much length to keep, how much time you spend styling, and how your hair naturally falls. Hair X combines those preferences with TrueDepth measurements, ranks 56 hairstyles, and lets you compare them in 3D. A separate eyewear tool suggests three frames from a catalog of 48.

[Try the desktop demo](#try-the-desktop-demo) · [Explore the ranking code](ios/offline_core.js) · [iPhone build](#run-on-iphone) · [简体中文](README.zh-CN.md)

<p align="center">
  <img src="docs/home.png" width="30%" alt="Hair X demo scan with a ring of hairstyle references">
  <img src="docs/styles.png" width="30%" alt="Haircut catalog filtered by length, texture and care">
  <img src="docs/frames.png" width="30%" alt="Eyewear gallery showing twelve sample frames">
</p>

*English desktop preview with a synthetic face mesh. The style portraits are AI-generated references. The interface also supports Simplified Chinese.*

## Why a face shape alone is too coarse

Two people can both have an oval face and different facial proportions. You can see this in the [scan-to-report test](ios/check_layout.cjs). Keep the mesh, hair texture and density fixed. Change only the relative position of the nose.

| Synthetic input | Face shape | Rank of Blowout Taper |
| --- | --- | --- |
| Higher nose (0.31) | Oval | 1st |
| Baseline (0.38) | Oval | 2nd |
| Lower nose (0.49) | Oval | Outside the top three |

Run <code>node ios/check_layout.cjs</code> to reproduce the rankings. The numbers are normalized inputs. This example shows how the rules respond to a change in geometry. Whether someone likes the result still depends on their taste and their hair.

## From camera to haircut

1. **Capture.** [Swift and ARKit](ios/App/FaceCapture.swift) collect several views on the phone. A separate [forehead pass](ios/App/ForeheadCapture.swift) can fill a gap without repeating the entire scan.
2. **Check the evidence.** [RegionalProfile.swift](ios/App/RegionalProfile.swift) tracks sample count and spread for each temple and hairline corner. The app can use partial readings and fall back to simpler scoring when inputs are missing.
3. **Rank and explain.** The [offline engine](ios/offline_core.js) uses explicit scoring rules and the [style catalog](hairstyles.json). The user can adjust preferences and share cutting instructions. [Eyewear matching](ios/eyewear.js) is a styling aid. An optician should confirm physical fit and prescription measurements.
4. **Compare.** The [3D renderer](ios/hair3d.js) lets users inspect the silhouette from different angles and try 12 colors. The desktop build reuses the phone’s offline report and substitutes a [synthetic scan](preview/tools/fixture.cjs) for the camera.

<details>
<summary>See 12 hairstyles rendered on the same head</summary>

![Twelve examples of the 3D try-on geometry](docs/try-on.jpg)

</details>

## Try the desktop demo

Install Node.js 22 and FFmpeg with WebP encoding support. From the repository root, run

~~~sh
cd preview
npm ci
npm test
npm run build
~~~

Open **preview/dist/HairX-Preview.html** in Chrome. Choose **Profile → Language → English** if needed. Select **Start Scan** to use the sample data or **Frames → See Frame Matches** to compare eyewear. The demo runs locally without camera access. Live tracking requires an iPhone.

## Run on iPhone

Open [TrueDepthHair.xcodeproj](ios/TrueDepthHair.xcodeproj) in Xcode 26, select your signing team and run the TrueDepthHair scheme on a TrueDepth-equipped iPhone with iOS 17 or later. After changing shared scripts or catalog data, run <code>python3 ios/build_offline.py</code> from the repository root before rebuilding.

[Setup guide in Chinese](ios/README.md) · [Build history](https://github.com/jiedeyouxiangcr7-ops/truedepth-hair-ios/actions/workflows/build-iphone.yml) · [Third-party credits](trim_sync/UPSTREAM.md)

## What the tests cover

Run <code>npm test</code> at the repository root with Node.js. No installation is needed for these checks.

| Check | Coverage |
| --- | --- |
| [Hair ranking](ios/check_collections.cjs) | 19,440 synthetic profiles, all 56 cuts appear in the top three at least once |
| [Eyewear](ios/check_eyewear.cjs) | 18,000 synthetic cases, all 48 frames appear in the top three at least once |
| [Scan history](ios/check_layout.cjs) | Partial readings, older records and clearing state between scans |
| [3D fitting room](ios/check_studio.cjs) | Portrait assets, style geometry and export consistency |

These checks measure catalog coverage and software behavior. Real-world fit, measurement accuracy and live camera performance require separate testing on people and devices.
