# Hair X · iPhone 离线版

这个测试工程用 SwiftUI 封装本地界面。PLY 解析、WebGL 预览、3D 标点、比例计算和发型排序都在设备上运行。资源已打包进 App，没有运行时服务器、账号或外部接口。iPhone 可使用前置 TrueDepth 扫脸或导入现成扫描文件。

## 在 iPhone 上直接扫脸

1. 在 Hair X 首页点「开始测量」，首次使用时允许相机权限。拨开遮住额头的头发，手机保持不动，依次正视、向任意一侧转头、转向另一侧、抬头和低头。每个方向保持片刻。
2. 点「使用这次扫描」，查看三维脸模。标记齐全时点「查看测量结果」，浏览尺寸和发型建议。App 合并五个方向的多帧 ARKit 网格，对通过校验的区域用 TrueDepth 实测深度修正，再自动放置六个候选点并显示推荐。结果区会列出通过深度校验的方向数。点击任意点位名称可在网格上重选。
3. 可按发质、发量、长度等偏好调整推荐。扫脸预览只显示统一材质的三维网格，深度补扫和发际线识别用于后台测量。拨开刘海后移开手，露出头发和额头的交界。扫描画面保留在采集会话中。发际线识别后会自动标出额头上缘中点，并从同一个三维截面自动取左右上额外缘，供计算额宽和脸型。仅额头标记缺失时，确认页会提供「补扫额头」入口，保留原脸模。拨开刘海，让头发和额头的交界完整露出，正视镜头或微微低头即可补扫。额头点齐全后显示测量和推荐。网格覆盖范围受 ARKit 面部模型边界限制。面部网格仅在 App 内存中处理，可按需导出测量报告。

PLY 导入、手工标记和报告导出位于首页「工具」。

## Windows 现在可试

1. 双击 App/Offline.html，在 Edge 或 Chrome 中打开。可以断网测试。
2. 点击「打开 PLY」，选择 mesh(1).ply 或 mesh(2).ply。拖动旋转，使用 ＋／− 放大缩小，也可以点击「平移」后拖动画面。原始扫描包含背景和衣服时，可先将脸转到正面，再放大。
3. 点击「导入标点报告」，选择之前导出的「扫描对照.json」。报告按文件名匹配，恢复标点并重新计算新版结果。用报告对应的原始文件，保留原来的文件名。
4. 也可以点「合成示例」练习。手动标出颧部、下颌、鼻根和下巴六点可先出推荐，补上额头三点可启用完整比例和脸型。
5. 更改发质、发量、刘海、耳侧和打理偏好，查看理发师沟通单。选择「导出 JSON」可保存结果。

## 只有 Windows 时安装到自己的 iPhone

使用 [GitHub Actions 打包和 Windows 装机流程](WINDOWS_INSTALL.md) 生成 IPA，通过 AltStore Classic 签名并装到 iPhone。

## 到 Mac 后安装到自己的 iPhone

1. 解压源码后，打开 ios/TrueDepthHair.xcodeproj。使用与手机系统兼容的 Xcode。测试版的最低部署版本是 iOS 17。
2. 在 Xcode 的 Settings → Accounts 登入 Apple 账号。选择 TrueDepthHair target 的 Signing & Capabilities，启用 Automatically manage signing，并选自己的 Team。如果默认包名冲突，改成自己独有的 Bundle Identifier。
3. 连接并解锁 iPhone，按系统提示信任电脑并启用开发者模式。以这台 iPhone 为运行目标，选择 Run。打包好的离线资源无需额外安装项目依赖。
4. 把两份 PLY 和「扫描对照.json」复制到手机「文件」的「在我的 iPhone」中。开飞行模式后分别导入，恢复标点。两份的脸型参考应为鹅蛋脸；保持 Windows 版的相同偏好，核对比例和发型排序。修改偏好，试一次触摸旋转、缩放、手动改点和分享 JSON 到「文件」。
5. 在支持前置 TrueDepth 的 iPhone 上点「开始扫脸」，核对六个自动点位、网格单位及首屏推荐。连续扫两次，在等距离和表情下比较颧宽与下颌宽。

[在真机运行 App](https://developer.apple.com/documentation/xcode/building-and-running-an-app) · [iPhone 开发者模式](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)

## 更新和复测

在项目根目录修改共用界面或 hairstyles.json 后，用 Python 3 运行 ios/build_offline.py 重新生成 ios/App/Offline.html。构建 Xcode 项目时直接打包此文件。offline_core.js 是可在 Node.js 上执行的移植版，Python 原型和浏览器版共用发型库，修改评分规则时应同步维护两份实现。

安装根目录 requirements.txt 并准备 Node.js 后，运行 ios/check_offline.py，比较离线版与 Python 后端的坐标、比例、分类、推荐和 PLY 解析结果。可追加 --report 路径与多次 --ply 路径，复测本地真实数据。验证用文件单独留在用户的电脑，不随 App 包或源码分享。

GitHub Actions 可编译真机 IPA。相机、权限和实测点位需要在支持 TrueDepth 的 iPhone 上验证。
