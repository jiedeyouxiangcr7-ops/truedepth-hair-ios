# iPhone 离线版

这个测试工程用 SwiftUI 封装本地界面。PLY 解析、WebGL 预览、3D 标点、比例计算和发型排序都在设备上运行。资源已打包进 App，没有运行时服务器、账号或外部接口。首版从现成扫描文件导入。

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
5. 真机验证完成后，下一阶段添加前置 TrueDepth 采集和自动标点。之后再准备 TestFlight 或 App Store 所需的开发者账号、图标、隐私说明和审核资料。

[在真机运行 App](https://developer.apple.com/documentation/xcode/building-and-running-an-app) · [iPhone 开发者模式](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)

## 更新和复测

在项目根目录修改共用界面或 hairstyles.json 后，用 Python 3 运行 ios/build_offline.py 重新生成 ios/App/Offline.html。构建 Xcode 项目时直接打包此文件。offline_core.js 是可在 Node.js 上执行的移植版，Python 原型和浏览器版共用发型库，修改评分规则时应同步维护两份实现。

安装根目录 requirements.txt 并准备 Node.js 后，运行 ios/check_offline.py，比较离线版与 Python 后端的坐标、比例、分类、推荐和 PLY 解析结果。可追加 --report 路径与多次 --ply 路径，复测本地真实数据。验证用文件单独留在用户的电脑，不随 App 包或源码分享。

目前已在 Windows 浏览器验证本地数据处理和界面；iOS 工程的编译、签名、原生分享和设备实测还需在 Mac 与 iPhone 上完成。
