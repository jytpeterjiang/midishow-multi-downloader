# midishow-multi-downloader

> **midishow高级批量下载器** v2.1.0 — 油猴脚本 | 单曲一键下载 + 关键词批量搜索 & 一键打包下载

本脚本基于 [Saobby/midishow-downloader-js](https://github.com/Saobby/midishow-downloader-js)（MIT License）进行扩展，在原有单曲下载能力之上新增了**UI**、**搜索关键词批量抓取**、**多路并发下载**、**JSZip 自动打包**等高级功能。由于 MidiShow 引入了 Cloudflare JS 质询，传统自托管下载器已无法工作，油猴脚本内置于浏览器中执行，天然绕过该限制。

适用域名：`https://www.midishow.com/*`

> 🔊 **下载前请将系统静音或调低音量！** 脚本通过 iframe 加载 MIDI 页面并触发播放器来捕获数据，下载过程中可能发出 MIDI 播放声音。

---

## 目录

- [功能特性](#功能特性)
- [安装指南](#安装指南)
- [使用指南](#使用指南)
  - [单曲下载（MIDI 详情页）](#1-单曲下载midi-详情页)
  - [批量下载（搜索 / 任意页面）](#2-批量下载搜索--任意页面)
  - [高级搜索语法](#3-高级搜索语法)
  - [并发配置与注意事项](#4-并发配置与注意事项)
- [架构原理](#架构原理)
- [配置参数说明](#配置参数说明)
- [免责声明](#免责声明)
- [致谢与许可](#致谢与许可)

---

## 功能特性

| 分类        | 功能                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------ |
| 🎵 单曲下载 | MIDI 详情页一键下载，左键浮动按钮即可触发，带轮询等待机制确保播放器就绪                                            |
| 🔍 批量搜索 | 关键词搜索 + 高级语法`user:XXX keyword`，支持多页逐页抓取，结果自动去重                                          |
| 📊 排序筛选 | 5 种排序方式：综合 / 最新优先 / 最早优先 / 人气热度 / 星级评分                                                     |
| ⚡ 多路并发 | 1–4 路可调并发 worker 池，滑动条可视化配置                                                                        |
| 📦 一键打包 | JSZip 自动打包为带时间戳的`.zip` 文件并触发浏览器下载                                                            |
| 🔐 登录检测 | 打开面板时自动检测登录状态，未登录时引导用户到登录页，登录后可一键恢复功能面板                                     |
| 🛡 防封策略 | 连续超时自动冷却机制（`COOLDOWN_ON_BLOCK`），worker 启动间隔（`STAGGER_DELAY`），请求间隔（`REQUEST_DELAY`） |
| 🎨 暗色 UI  | Catppuccin Mocha 风格侧面板，实时日志、进度条、全选 / 反选 / 停止并打包                                            |
| 🖱 智能交互 | 详情页：左键直接下载 + 右键打开面板；其他页面：左右键均可打开面板；hover tooltip 提示操作方式                      |

---

## 安装指南

### 前置条件

- 浏览器安装 [Tampermonkey](https://www.tampermonkey.net/) 扩展
- 拥有 MidiShow 账号（需登录）

### 安装步骤

1. 打开 Tampermonkey 管理面板
2. 点击「新建脚本」
3. 将 `user.js` 的完整代码粘贴到编辑器中
4. 保存（`Ctrl + S`）
5. 确保脚本处于「已启用」状态

### 依赖

- [JSZip 3.10.1](https://stuk.github.io/jszip/)（通过 `@require` CDN 自动加载，无需手动处理）

---

## 使用指南

### 1. 单曲下载（MIDI 详情页）

当你浏览某个 MIDI 详情页（URL 包含 `/midi/`）时，页面右下角会出现一个紫色渐变圆形浮动按钮。

**操作：** 鼠标左键点击浮动按钮

**反馈：** 按钮短暂变为绿色，浏览器自动下载 `.mid` 文件

提示：鼠标悬停在按钮上会显示「左键下载当前 MIDI | 右键批量面板」

![脚本下载入口按钮](./image/README/download_button.png "脚本下载入口按钮")

---

### 2. 批量下载（搜索 / 任意页面）

**操作流程：**

1. **打开面板** — 点击右下角浮动按钮（详情页右键点击，其他页面左右键均可）
2. **登录检查** — 若未登录，面板会显示登录引导，点击链接在新标签页完成登录后，回到面板点击「我已完成登录」
3. **输入搜索关键词** — 在面板中输入关键词（例如 `animenz`）
4. **配置搜索选项（可选）：**

   - 排序方式：综合 / 最新优先 / 最早优先 / 人气热度 / 星级评分
   - 页码范围：起始页 & 结束页
   - 最多收取（条）：留空表示不限制
5. **点击「搜索」** — 脚本逐页抓取搜索结果，进度条实时显示
6. **勾选曲目** — 搜索结果列表默认全选，支持全选 / 反选，手动勾选你需要的曲目
7. **选择下载方式：**

   - 「下载选中」：只下载已勾选的曲目
   - 「下载全部」：下载搜索结果中所有曲目
8. **等待并发 worker 逐个下载** — 进度条实时更新，日志区显示彩色实时日志
9. **自动打包** — 全部下载完成后，JSZip 自动打包为带时间戳的 `.zip` 文件并触发浏览器下载

**中途停止：** 下载过程中可随时点击「停止并打包」按钮，脚本会终止所有进行中的请求并将已完成下载的文件打包。正常完成后侧面板会在 1.5 秒后自动关闭；使用「停止并打包」后面板保持打开，方便查看日志。

![主面板](./image/README/main_panel.png "主面板")

---

### 3. 高级搜索语法

脚本直接复用 MidiShow 的原生高级搜索语法，可直接在搜索框中使用：

```
user:Zygarde animenz
```

表示搜索作者 **Zygarde** 下包含 **"animenz"** 的作品。

---

### 4. 并发配置与注意事项

面板底部的滑动条可调节 1–4 路并发下载：

| 并发数 | 速度       | 风险 |
| ------ | ---------- | ---- |
| 1      | 慢，最稳妥 | 极低 |
| 2      | 中等       | 较低 |
| 3      | 较快       | 一般 |
| 4      | 最快       | 较高 |

> ⚠️ **警告：** 并发过高可能导致 IP 被 Cloudflare 临时封锁。脚本内置了自动冷却机制：连续超时 2 次后自动暂停 15 秒再恢复。建议初次使用时从低并发开始尝试。

> 🔊 **重要提示：下载过程中可能发出声音。** 脚本批量下载时会创建隐藏 iframe 加载 MIDI 详情页并自动触发播放按钮，MidiShow 播放器可能播放 MIDI 音频。建议在批量下载前将系统音量调低或静音。

---

## 架构原理

同一脚本在主窗口和隐藏 iframe 中执行不同的逻辑，通过 `postMessage` 通信协同完成下载。

```mermaid
flowchart TB
    subgraph 主窗口
        A[浮动按钮] --> B[侧面板 UI]
        B --> C[fetch 搜索页 HTML]
        C --> D[parse 解析结果列表]
        D --> E[并发 Worker 池]
        E --> F[JSZip 打包]
        F --> G[触发浏览器下载 .zip]
    end

    subgraph "隐藏 iframe × N"
        H[加载 MIDI 详情页]
        H --> I[等待 JZZ 库加载]
        I --> J[Monkey Patch SMF 函数]
        J --> K[模拟点击播放按钮]
        K --> L[SMF Hook 捕获 MIDI 数据]
        L -->|postMessage| E
    end

    E -->|创建 iframe| H
```

### 核心技术点

- **分流架构** — 通过 `window === window.top` 判断执行环境，同一脚本在主窗口和 iframe 中运行截然不同的代码
- **SMF Hook** — Monkey Patch `JZZ.MIDI.SMF` 函数，在 MidiShow 播放器解码 MIDI 时拦截原始数据，无需逆向 MIDI 文件真实 URL
- **postMessage 通信** — iframe 通过 `window.top.postMessage` 将捕获的 MIDI 数据回传到主窗口，带同源安全校验
- **并发 Worker 池** — 主窗口维护一个共享任务队列，各 worker 自行取任务、创建 iframe、等待回传、err，带 stagger 启动间隔
- **防封冷却** — 同一 worker 连续超时阈值触发暂停冷却，避免被 Cloudflare 判定为恶意爬虫

---

## 配置参数说明

### 主窗口配置

| 参数                         | 默认值       | 说明                                            |
| ---------------------------- | ------------ | ----------------------------------------------- |
| `IFRAME_TIMEOUT`           | `30000` ms | 单个 iframe 最大等待时间，超时则标记为失败      |
| `STAGGER_DELAY`            | `1500` ms  | 各并发 worker 启动间隔，避免同时加载大量 iframe |
| `REQUEST_DELAY`            | `1000` ms  | 同一 worker 内连续两次请求之间的冷却间隔        |
| `COOLDOWN_ON_BLOCK`        | `15000` ms | 触发连续超时冷却后的暂停时长                    |
| `MAX_CONSECUTIVE_TIMEOUTS` | `2`        | 连续超时次数阈值，达到后自动进入冷却            |

### iframe 内配置

| 参数               | 默认值       | 说明                                   |
| ------------------ | ------------ | -------------------------------------- |
| `MAX_WAIT`       | `20000` ms | iframe 内轮询等待 JZZ 库加载的最大时间 |
| `RETRY_LIMIT`    | `15`       | 播放按钮查找的最大重试次数             |
| `RETRY_INTERVAL` | `500` ms   | 播放按钮重试间隔                       |

> 以上参数均在 `user.js` 顶部声明，可根据实际网络环境调整。

---

## 免责声明

此工具仅用于教育目的。它旨在方便下载 MIDI。请尊重知识产权。**未经作者许可，请勿将您下载的 MIDI 转发到其他网站。不要将您下载的 MIDI 出售给他人。** 本项目的开发人员对因使用或误用本工具而引起的任何损害、损失或法律问题不承担任何责任。这包括但不限于任何直接、间接、偶然或后果性损害。**用户承担使用此工具的所有风险。** 本免责声明可能随时更新或修改，恕不另行通知。鼓励用户定期查看，以了解其责任和义务。

---

## 致谢与许可

- 感谢原项目 [Saobby/midishow-downloader-js](https://github.com/Saobby/midishow-downloader-js) 及其作者 **Zhichen Wan**，其 SMF Hook 方案为批量下载提供了核心基础
- 本脚本基于 MIT License 进行修改和扩展：
  - 原项目版权：Copyright (c) 2026 Zhichen Wan
  - 新增功能版权：Copyright (c) 2026 Yutao Jiang

```
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
