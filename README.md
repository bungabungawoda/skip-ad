# Skip Ad

[English](README.md) | [简体中文](README.zh-CN.md)

[![Tests](https://github.com/bungabungawoda/skip-ad/actions/workflows/test.yml/badge.svg)](https://github.com/bungabungawoda/skip-ad/actions/workflows/test.yml)
[![Build](https://github.com/bungabungawoda/skip-ad/actions/workflows/build.yml/badge.svg)](https://github.com/bungabungawoda/skip-ad/actions/workflows/build.yml)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Skip%20Ad-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/skip-ad/jgakklgonpopejbmlpidfjhjmhgjbmpa)

A Chrome extension that skips ads while you watch videos on Bilibili and YouTube:

- YouTube platform ads need no configuration. The extension fast-forwards them to the end.
- Sponsored segments read by the creator are skipped automatically once you connect an AI service.

## Install

Regular users do not need Node or to build anything. Install from the Chrome Web Store first.

### Install from the Chrome Web Store

Open the [Chrome Web Store](https://chromewebstore.google.com/detail/skip-ad/jgakklgonpopejbmlpidfjhjmhgjbmpa) and install. The store version updates automatically and is the best choice for most users.

### Install from a downloaded package

If the store is not reachable, download `skip-ad-chrome.zip` from [Releases](https://github.com/bungabungawoda/skip-ad/releases/latest) and extract the `skip-ad-chrome` folder. Open `chrome://extensions`, turn on **Developer mode** in the top-right corner, click **Load unpacked**, and select that folder. The settings page opens automatically after the first install.

Releases also include `skip-ad-chrome.crx`, but it is self-signed and does not carry the Chrome Web Store verification mark. Chrome on Windows and macOS refuses to install it; CRX files downloaded from the store carry that mark, so they work. This CRX is only suitable for Chrome on Linux or for devices managed by enterprise policy. Regular users should use the zip above.

### Update

Versions installed from the Chrome Web Store update automatically; no manual action is needed. For a manual install, download the latest `skip-ad-chrome.zip` from [Releases](https://github.com/bungabungawoda/skip-ad/releases/latest), overwrite the existing `skip-ad-chrome` folder, then click the refresh button on the extension card in `chrome://extensions`.

### One-sentence install

If you would rather not run commands yourself, send the following sentence to a coding assistant you use (Codex, Claude Code, and so on):

> Follow the install skill at https://github.com/bungabungawoda/skip-ad to install the extension for me.

The assistant reads the repository's [install skill](skills/install-skip-ad/SKILL.md) and first asks whether you have your own model API key. If you do, it uses your key. If not, it explains what magpie is and what the risks are, and installs it only after you agree. It also downloads and extracts the release package. In the end, you only need to click **Load unpacked** on Chrome's extensions page and select the `skip-ad-chrome` folder.

To modify the code or build from source, see [Development and release](#development-and-release) below.

## Quick start

### Check which sites the extension works on

In the settings page, click **Sites** in the left sidebar. Bilibili has switches for enabling the extension and for analyzing in-video ads; YouTube also has a switch for fast-forwarding platform ads. All are on by default. Green means on, gray means off, and changes are saved immediately.

![Site switches on the settings page](images/sites.png)

### How ads are skipped during playback

**YouTube platform ads: skipped automatically with no configuration.** When an ad appears, the extension jumps straight to its end; if it cannot jump, it plays the ad at high speed with the sound muted.

**Sponsored segments inside videos: connect an AI service once, then they are skipped automatically.** The extension draws ad segments as colored blocks on the progress bar (blue on YouTube; on Bilibili the color depends on the segment type). When playback reaches the start of a segment, the extension jumps over it and shows "Skipped" in the top-right corner. You can undo within 5 seconds. Undo returns you to the position you were at before the jump and stops this playback session from auto-skipping that segment again. You can also hover over a block and click the play-icon button to jump manually.

The blocks are only markers and do not affect dragging the progress bar. To watch the ad, just drag into it as usual.

The popup lists the segments found for the current video. Click **Jump to end** to skip immediately, or **Not an ad** to remember that segment and stop flagging it.

<img src="images/popup-segments.png" alt="Ad segment list in the popup" width="360">

The blocks on the player progress bar mark ad segments. Hover over one to reveal a jump button, or click it directly to skip:

<img src="images/player-progress-ad.png" alt="Ad block and jump button on the player progress bar">

Analysis results are saved on your computer. The next time you open the same video, they are reused without another model request. The cache is capped at 2 MB; when it exceeds that, the oldest records are removed automatically. It stores only the video identifier, ad time ranges, and the information needed for decisions — not captions, danmaku, or titles. To clear it immediately, click **Clear analysis cache** at the bottom of **Model connection** on the settings page.

If a video is unlocked during playback (for example, Bilibili continues automatically after you pay to unlock it), the extension re-reads the captions and analyzes the full version as soon as it starts loading. No manual refresh is needed.

The demo below shows automatic skipping and undo:

https://github.com/user-attachments/assets/38183045-32ac-4d5e-b70f-58623ebd14e2

The toolbar badge tells you what the extension is doing:

| Badge | Meaning |
|---|---|
| `…` | Looking for ads |
| `AD 3` | Found 3 segments |
| `AD 0` | Finished, no ads found |
| `∅` | Could not read captions or danmaku |
| `!` | Something went wrong; check the settings page |

## Configure a model

Sponsored segments inside videos require your own model key. The extension author does not collect keys or send them to any server owned by the author.

1. In **Model connection** on the settings page, choose a provider; the API address is filled in automatically. You can also paste a provider address directly into **API address** and the extension will recognize it.
2. Paste the key that provider gave you and click **Connect**.
3. The extension picks a cheap, fast model and verifies it. On success it shows "Connected to provider · model".

The key is stored only in the browser on your computer. When a request is made, the key is sent to the provider you selected. To use a self-hosted service, paste its address into **API address**. If the extension does not recognize a known provider, it switches to **Custom endpoint**; enter the model name as well.

The address field shows the current provider's API address by default and keeps showing the address actually in use after a successful connection. You can omit `https://` when pasting, and a local gateway can be entered as `127.0.0.1:port`; the extension treats it as a local HTTP address.

The settings page, popup, and player messages follow the browser UI language automatically: Simplified Chinese for Chinese locales, English for everything else.

If you have an API key for Jev (TypeSafe) or Google's decision model, you can fill in the endpoint, key, and model name under **Decision model** on the same page. Google Gemini and TypeSafe request formats are supported, and the extension detects the format from the endpoint address. For TypeSafe, enter `https://api.typesafe.ai/v1/systemone` as the endpoint and `jev-latest` as the model name, and paste the key TypeSafe gave you. When configured, this model is used first; if the request fails, the current analysis stops and does not fall back to the service above.

When judging sponsored segments, if the creator first explains the product's principles, materials, comparisons, or use cases and only later gives the brand and call to action, the whole passage counts as an ad starting from the setup. General educational content unrelated to the later brand does not count.

When both models are configured, the video popup shows a **Review with the other model** button at the bottom. Clicking it sends the current video to the other configured model for a second opinion, then merges the result with the original: segments that both models call ads get higher confidence, boundaries take the longest range from both, and segments found by only one model are kept. Reviewing makes new model requests and consumes quota from that provider. The merged result is written back to the local cache and remains in effect when you reopen the video.

### Skip the API key with magpie

If you do not want to apply for a model API key, you can run [magpie](https://github.com/yetone/magpie) locally first. It provides a local endpoint that forwards the extension's requests to a model or an already signed-in account configured in magpie, so the key can be left empty.

1. Start magpie and add a working model in its interface.
2. Go back to the extension settings page, set **API address** to `http://127.0.0.1:3425/v1`, and leave the key empty.
3. Enter the full model id printed by `magpie models`, such as `deepseek/deepseek-v4-pro` or `group/xxx`, and click **Connect**.

The extension connects only to local addresses and never goes through the extension author's server. Where requests ultimately go depends on the provider or local model you configured in magpie.

magpie is third-party software that reads accounts already signed in to local AI applications and forwards requests through them. Using it to send requests for other programs may violate the provider's terms of service and carries a risk of rate limiting or account suspension. Confirm this yourself before installing.

## Permissions and privacy

The extension requests local storage, access to Bilibili and YouTube video pages, and the AI endpoint addresses of built-in providers. The first time you connect to a custom service address, it asks separately. It does not read cookies and does not need your sign-in state.

For analysis, the extension sends content directly to the model provider you selected: for Bilibili, the video title, creator, description, captions, and a danmaku sample; for YouTube, the video ID, duration, and captions. Your account information and browsing history are not sent. How the provider uses this data is governed by its own privacy policy.

For the full privacy policy, data usage details, and how consent works, see [PRIVACY.md](PRIVACY.md).

## Development and release

Building the extension from source requires Node 22.13 or later:

```bash
npm install
npm run build
```

The build output is in `output/chrome-mv3`. Load that folder in `chrome://extensions`. The settings page opens automatically after the first install.

`npm run build` runs lint and type checks first and stops packaging if either fails. To run the checks alone without packaging, use `npm run check`.

Common commands:

```bash
npm test
npm run lint
npm run check
npm run build
```

Generate Chrome Web Store release assets:

```bash
npm run store:assets
```

This command builds the extension, generates store-sized screenshots and promotional images, and writes them to `release/`. The script looks for Chrome for Testing by default; if it cannot find it, set `CHROME_PATH` to the browser executable.

## License

The code in this project is licensed under the [MIT License](LICENSE). Third-party components remain under their respective licenses.
