# Skip Ad

[English](README.md) | 简体中文

[![Tests](https://github.com/bungabungawoda/skip-ad/actions/workflows/test.yml/badge.svg)](https://github.com/bungabungawoda/skip-ad/actions/workflows/test.yml)
[![Build](https://github.com/bungabungawoda/skip-ad/actions/workflows/build.yml/badge.svg)](https://github.com/bungabungawoda/skip-ad/actions/workflows/build.yml)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Skip%20Ad-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/skip-ad/jgakklgonpopejbmlpidfjhjmhgjbmpa)

一个 Chrome 扩展，帮你在哔哩哔哩和 YouTube 上看视频时跳过广告：

- YouTube 的片头广告不用配置，自动快进到结尾。
- 视频创作者自己念的推广口播，配置一次 AI 服务后，播放到时自动跳过。

## 安装

普通用户不用安装 Node，也不用自己构建。优先从 Chrome 应用商店安装。

### 从 Chrome 应用商店安装

打开 [Chrome 应用商店](https://chromewebstore.google.com/detail/skip-ad/jgakklgonpopejbmlpidfjhjmhgjbmpa) 安装。商店版会自动更新，适合普通用户。

### 下载安装包

如果商店打不开，到 [Releases](https://github.com/bungabungawoda/skip-ad/releases/latest) 下载 `skip-ad-chrome.zip`，解压出 `skip-ad-chrome` 文件夹。打开 `chrome://extensions`，开启右上角的「开发者模式」，点「加载已解压的扩展程序」，选择这个文件夹。第一次安装会自动打开设置页。

Release 里也附带 `skip-ad-chrome.crx`，但它是自己签名的，没有 Chrome 应用商店的校验标记。Windows 和 macOS 的 Chrome 会拒绝安装；从应用商店下载的 CRX 带校验标记，所以能装。这份 CRX 只适合 Linux 的 Chrome 或企业策略设备，普通用户请用上面的 zip。

### 更新

从 Chrome 应用商店安装的版本由浏览器自动更新，不需要手动操作。手动安装的版本到 [Releases](https://github.com/bungabungawoda/skip-ad/releases/latest) 下载新版 `skip-ad-chrome.zip`，覆盖原来的 `skip-ad-chrome` 文件夹，然后在 `chrome://extensions` 里点扩展卡片上的刷新按钮。

### 一句话装好

不想自己敲命令，可以把下面这句话发给你常用的编程助手（Codex、Claude Code 等）：

> 按 https://github.com/bungabungawoda/skip-ad 里的安装技能，帮我装好扩展。

助手会读取仓库里的 [安装技能](skills/install-skip-ad/SKILL.md)，先问你有没有自己的模型 API Key：有就直接用你的 Key；没有会先说明 magpie 是什么、有什么风险，得到你同意后才安装。它还会下载发布包并解压，最后你只需要在 Chrome 的扩展页点「加载已解压的扩展程序」，选择 `skip-ad-chrome` 文件夹。

想自己改代码或从源码构建，见下面的「开发与发布」。

## 快速上手

### 确认扩展在哪些网站工作

设置页左侧点「站点」。哔哩哔哩有启用和分析视频内广告两个开关；YouTube 还有自动快进平台广告的开关。默认都开着，绿色表示开启，灰色表示关闭，改动立刻保存。

![设置页的站点开关](images/sites.png)

### 看视频时怎么跳过广告

**YouTube 片头广告：不用配置，自动跳。** 广告出现时扩展直接跳到结尾；跳不过去就用很快的速度静音播完。

**视频里的推广口播：先配一次 AI 服务，之后自动跳。** 扩展在进度条上把广告段画成色块（YouTube 用蓝色，哔哩哔哩按片段类型用不同颜色），播放到开头时自动跳过去，右上角提示「已跳过」，5 秒内可以撤销。撤销会回到你跳转前的位置，并且本次播放不再自动跳这一段。你也可以把鼠标移到色块上，点带播放图标的按钮自己跳。

色块只是标记，不影响拖动进度条。想看这段广告，照常拖进去就行。

弹窗里能看到这次找到的片段，点「跳到结尾」可以立即跳过去；点「不是广告」会记住这一段，之后不再提示。

<img src="images/popup-segments.png" alt="弹窗里的广告片段列表" width="360">

播放器进度条上的色块标出广告段；鼠标移上去会出现跳转按钮，也可以直接点它跳过：

<img src="images/player-progress-ad.png" alt="播放器进度条上的广告色块和跳转按钮">

分析结果会保存在本机，同一条视频再次打开时直接复用，不需要重新请求模型。缓存最多占用 2 MB，超过后自动删掉最旧的记录；只保存视频标识、广告时间段和判定所需的信息，不保存字幕、弹幕或标题。想立即清空，到设置页「模型连接」底部点「清除分析缓存」。

如果视频在播放过程中才解锁（例如哔哩哔哩充电后自动继续播放），扩展会在完整版开始加载时自动重新读取字幕并分析，不用手动刷新。

下面这段演示展示了自动跳过和撤销的过程：

https://github.com/user-attachments/assets/38183045-32ac-4d5e-b70f-58623ebd14e2

工具栏角标告诉你扩展现在在做什么：

| 角标 | 含义 |
|---|---|
| `…` | 正在找广告 |
| `AD 3` | 找到了 3 段 |
| `AD 0` | 看完，没发现广告 |
| `∅` | 没读到字幕和弹幕 |
| `!` | 出错了，去设置页看看 |

## 配置模型

视频里的推广口播需要你自己的模型 Key。扩展作者不收集 Key，也不会把 Key 发到自己的服务器。

1. 在设置页「模型连接」里选一家服务商，API 地址会自动填好；也可以直接把服务商地址粘到「API 地址」，扩展会自动识别。
2. 粘贴这家给你的 Key，点「连接」。
3. 扩展会挑一个便宜、快的模型并验证，成功后显示「已连接 服务商 · 模型」。

Key 只保存在你这台电脑的浏览器里；发起请求时，Key 会发给你选定的服务商。想用自建服务，把地址粘到「API 地址」；认不出已知服务商时会切到「自定义端点」，再填模型名即可。

地址框默认显示当前服务商的接口地址，连接成功后也会继续显示实际使用的地址。粘贴时省略 `https://` 也能识别；本机网关可以填 `127.0.0.1:端口`，扩展会按本机 HTTP 地址处理。

设置页、弹窗和播放器提示会自动跟随浏览器界面语言：中文环境显示简体中文，其他语言显示英文。

如果你有 Jev（TypeSafe）或 Google 决策模型的 API Key，可以在同一页填写「决策模型」的接口、Key 和模型名。目前支持 Google Gemini 和 TypeSafe 两种请求格式，扩展按接口地址自动识别。TypeSafe 填 `https://api.typesafe.ai/v1/systemone`，模型名填 `jev-latest`，Key 填 TypeSafe 给你的 Key。填了会优先用它；请求失败时本次分析会停止，不会自动改用上面的服务。

判定推广口播时，如果先讲产品原理、材料、对比或使用场景，后面才出现品牌和购买号召，整段从铺垫开始算广告；与后面品牌无关的普通科普不算。

两个模型都配置后，视频弹窗底部会显示「用另一个模型复核」按钮。点它会把当前视频交给另一个已配置的模型再判一次，再和原结果合并：两个模型都判定为广告的片段置信度更高，边界取两边合起来的最长范围；只有一个模型找到的片段也会保留。复核会重新请求模型，用掉对应服务商的额度。复核后的合并结果会写回本机缓存，重新打开这条视频仍然生效。

### 用 magpie 省掉 API Key

不想申请模型 API Key，可以先在本机运行 [magpie](https://github.com/yetone/magpie)。它提供一个本地接口，把扩展的请求转给你在 magpie 里配置的模型或已经登录的账号，Key 可以留空。

1. 启动 magpie，在它的界面里添加一个可用的模型。
2. 回到扩展设置页，把「API 地址」填成 `http://127.0.0.1:3425/v1`，Key 留空。
3. 模型名填 `magpie models` 打印的完整 id，例如 `deepseek/deepseek-v4-pro` 或 `group/xxx`，点「连接」。

扩展只连本机地址，不经过扩展作者的服务器。请求最终发给谁，取决于你在 magpie 里配置的服务商或本地模型。

magpie 是第三方软件，会读取本机 AI 应用已经登录的账号来转发请求。用它给别的程序发请求，可能不符合服务商的使用条款，存在被限流或封号的风险，装之前请自己确认。

## 权限与隐私

扩展申请本地存储、哔哩哔哩和 YouTube 视频页访问权限，以及内置服务商的 AI 接口地址。第一次连接自定义服务地址时会单独询问。不读取 Cookie，不需要你的登录态。

分析时，扩展会把内容直接发给你选定的模型服务商：B 站发视频标题、UP 主、简介、字幕和弹幕样本；YouTube 发视频 ID、时长和字幕。你的账号信息、浏览器历史不会发送。服务商如何使用这些数据，受它自己的隐私政策约束。

完整的隐私政策、数据使用说明和同意方式见 [PRIVACY.md](PRIVACY.md)。

## 开发与发布

从源码构建扩展，需要 Node 22.13 以上：

```bash
npm install
npm run build
```

构建结果在 `output/chrome-mv3`，在 `chrome://extensions` 里加载这个文件夹。第一次安装会自动打开设置页。

`npm run build` 会先跑代码检查和类型检查，任何一项不通过就停止打包。只想单独检查、不打包时用 `npm run check`。

常用命令：

```bash
npm test
npm run lint
npm run check
npm run build
```

生成 Chrome Web Store 发布素材：

```bash
npm run store:assets
```

这个命令会构建扩展、生成商店规格的截图和促销图，并输出到 `release/`。脚本默认查找 Chrome for Testing；找不到时用 `CHROME_PATH` 指定浏览器可执行文件。

## 许可证

本项目代码使用 [MIT License](LICENSE)。第三方组件继续适用各自的许可证。
