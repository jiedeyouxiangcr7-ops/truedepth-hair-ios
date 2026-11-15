# 用 Windows 安装 Hair X 到 iPhone

你需要有权限访问此 GitHub 仓库的 Actions、能用数据线连接的 iPhone，以及用于签名的 Apple 账号。前置 TrueDepth 扫描需要配备该摄像头的 iPhone，App 最低支持 iOS 17。

## 获取 IPA

1. 在此仓库的 [Actions](https://github.com/jiedeyouxiangcr7-ops/truedepth-hair-ios/actions/workflows/build-iphone.yml) 打开 **Build iPhone IPA**。如需打包当前代码，点击 **Run workflow**。
2. 打开一次成功的运行，在 **Artifacts** 区域下载 **TrueDepthHair-iPhone**。
3. 解压下载的文件，取出 `TrueDepthHair-unsigned.ipa`。下一步会签名并安装。

## 安装到 iPhone

1. 从 [Sideloadly 官网](https://sideloadly.io/) 下载 Windows 版，并按官网要求安装 Apple 组件。
2. 解锁 iPhone，用数据线接上 Windows。若 iPhone 提示「信任此电脑」，按手机上的提示操作。
3. 打开 Sideloadly，选择已连接的 iPhone，拖入 IPA。填写自己的 Apple 账号，点击 **Start**，按提示完成签名和安装。
4. 如果 iPhone 提示需要信任开发者或启用开发者模式，完成系统提示后，从主屏幕打开 **Hair X**。

普通 Apple 账号签名有效期为七天，可通过 Sideloadly 刷新。详见 [Sideloadly 官方说明](https://sideloadly.io/#faq)。
