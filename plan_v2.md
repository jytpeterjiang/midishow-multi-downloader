# midishow 油猴脚本升级计划

## 目标

将现有单曲下载脚本 (`user.js`) 升级为支持**批量搜索、多选、打包下载**的全功能工具，保留原有单曲下载能力。

---

## 架构总览

```
┌─────────────────────────────────────────────────────────────┐
│                      主窗口 (top window)                      │
│  ┌─────────────────────────────────────────────────────┐    │
│  │                    浮动按钮                          │    │
│  │              (右下角，所有页面可见)                    │    │
│  └──────────────────────┬──────────────────────────────┘    │
│                         │ 点击                               │
│                         ▼                                    │
│  ┌─────────────────────────────────────────────────────┐    │
│  │                   侧面板 UI                           │    │
│  │  ┌──────────┬──────────────────┐                    │    │
│  │  │ 搜索页输入 │  搜索结果列表    │                    │    │
│  │  │ 页码范围  │  标题 + 链接    │                    │    │
│  │  │ [搜索按钮] │  ☑ 全选/多选    │                    │    │
│  │  │          │  [下载选中] [全下] │                    │    │
│  │  └──────────┴──────────────────┘                    │    │
│  │              ┌──────────────────┐                    │    │
│  │              │   下载进度面板     │                    │    │
│  │              │   进度条 + 日志   │                    │    │
│  │              └──────────────────┘                    │    │
│  └─────────────────────────────────────────────────────┘    │
│                                                              │
│  ┌───────────────────┐  ┌───────────────────┐               │
│  │  fetch +          │  │     JSZip 库      │               │
│  │  DOMParser       │  │  打包为 .zip      │               │
│  │  解析搜索页 HTML  │  │  触发下载          │               │
│  └───────────────────┘  └───────────────────┘               │
│                                                              │
│                          │ postMessage                       │
│                          ▼                                   │
│  ┌─────────────────────────────────────────────────────┐    │
│  │              隐藏 iframe × N (串行)                   │    │
│  │  ┌──────────────────────────────────────────────┐   │    │
│  │  │  加载 MIDI 详情页 → SMF Hook 捕获 → 回传数据  │   │    │
│  │  └──────────────────────────────────────────────┘   │    │
│  └─────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────┘
```

---

## 已确认的技术决策

| 决策 | 内容 |
|------|------|
| **方案** | 方案A：iframe + SMF Hook + postMessage（不逆向 MIDI URL） |
| **搜索页数据获取** | 后台 `fetch` + `DOMParser` 解析 HTML（已测试通过，200 OK，20条/页） |
| **MIDI 数据获取** | iframe 加载详情页 → Monkey Patch `JZZ.MIDI.SMF` → postMessage 回传 |
| **传输方式** | 主窗口 ↔ iframe 通过 `postMessage` + `MessageChannel` |
| **并发控制** | 串行（单线程），一次只处理一个 iframe |
| **UI 入口** | 右下角浮动按钮，点击弹出侧面板 |
| **批量上限** | 50 首 |
| **代码组织** | 重写 `user.js`，保留原单曲下载 + 新增批量功能 |
| **打包方式** | JSZip 打包为 .zip 文件 |
| **速度** | 无特殊要求，慢速可接受（约 2-4 分钟 / 50 首） |

---

## 关键 DOM 选择器

基于已测截图分析：

| 用途 | 选择器 | 说明 |
|------|--------|------|
| 搜索结果项 | `#search-result [data-key]` | 包含所有搜索结果卡片 |
| 曲目标题 | `h3.text-hover-primary` | 位于搜索结果卡片内 |
| 曲目链接 | `a.d-block` | href 指向 `/midi/...` 详情页 |
| 分页导航 | `nav[aria-label='分页']` | 检测是否存在分页及页码范围 |
| 搜索 URL 模板 | `/search/result?q={keyword}&page={n}` | 支持高级搜索如 `user:xxx keyword` |
| 详情页标题 | `h1.font-size-2.mb-1.pl-md-player` | 用于获取 MIDI 文件名 |

---

## 代码分流逻辑

通过 `window === window.top` 判断运行上下文：

```text
if (window === window.top) {
    // 主窗口：UI、搜索、列表、下载管理、JSZip 打包
} else {
    // iframe 上下文：监听 SMF 数据，通过 postMessage 回传给 top
}
```

确保同一个 `@match` 规则下，脚本在详情页 iframe 内也能正常工作。

---

## 分阶段实现计划

### Phase 1 — 基础框架搭建

**目标**：搭建代码骨架，确保主窗口/iframe 分流正确。

- [ ] 1.1 更新 `@match` 规则，新增搜索页匹配：
  - `https://www.midishow.com/search/*`
  - `https://www.midishow.com/zh-tw/search/*`
- [ ] 1.2 通过 `@require` 引入 JSZip CDN（`https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js`）
- [ ] 1.3 保留原 SMF Hook + `binaryStringToUint8Array` + `downloadMidi` 函数（单曲下载能力不变）
- [ ] 1.4 添加 `window === window.top` 分流判断，iframe 内编写 postMessage 回传逻辑
- [ ] 1.5 主窗口侧预留全局配置对象（如 `MAX_BATCH_SIZE = 50`）

---

### Phase 2 — UI 组件

**目标**：创建浮动按钮与侧面板 UI。

- [ ] 2.1 **浮动按钮**：右下角固定定位（`position: fixed; bottom: 20px; right: 20px; z-index: 99999`），圆形或胶囊形，图标/文字："批量下载"
- [ ] 2.2 **侧面板**：点击按钮展开/收起，CSS transition 动画从右侧滑入，宽度约 420px
- [ ] 2.3 **搜索表单**：
  - 输入框：搜索关键词（预填当前 URL 的 `?q=` 参数，如有）
  - 页码范围：起始页 + 结束页输入（默认均为 1）
  - "搜索"按钮
- [ ] 2.4 **结果列表**：
  - 显示标题、链接（截断显示）
  - 每项带 checkbox，表头带"全选/取消全选"
  - 显示已选数量 / 总数
- [ ] 2.5 **操作按钮**：
  - "下载选中"按钮
  - "下载全部"按钮（受 50 首上限约束，超过提示用户）
  - "清空列表"按钮
- [ ] 2.6 **进度面板**：
  - 横向进度条（已完成 / 总数）
  - 实时日志（正在下载：xxx... ✅/❌）
  - 状态文字
- [ ] 2.7 所有 CSS 内联写入脚本（不依赖外部样式表），使用高 z-index 防止被页面遮盖，配色简洁现代

---

### Phase 3 — 搜索与数据收集

**目标**：fetch 搜索页、解析结果、汇总到侧面板列表。

- [ ] 3.1 实现 `fetchSearchPage(keyword, page)`：
  - 使用 `fetch(URL, { credentials: 'include' })` 带 cookie
  - 返回 `response.text()`
- [ ] 3.2 实现 `parseSearchResults(html)`：
  - `DOMParser` 解析 HTML
  - `#search-result [data-key]` 定位结果卡片
  - 从每个卡片提取 `h3.text-hover-primary` 标题 + `a.d-block` 链接
  - 返回 `{ title, url }[]` 数组
- [ ] 3.3 实现 `parseMaxPage(html)`：
  - 从 `nav[aria-label='分页']` 获取最大页码
  - 用于"获取全部页"场景
- [ ] 3.4 **去重**：同一 URL 不去重覆盖，但允许用户手动去重（或提供去重开关）
- [ ] 3.5 搜索按钮点击流程：
  - 显示 loading 状态
  - 按页码范围串行 fetch 每一页
  - 每页结果追加到列表（不覆盖已有数据，支持增量加载）
  - 总数超过 50 时仅保留前 50 条，弹出警告
  - 完成后恢复 UI

---

### Phase 4 — 批量下载（iframe 串行）

**目标**：通过隐藏 iframe 逐个加载 MIDI 详情页，捕获 MIDI 数据。

- [ ] 4.1 实现 `downloadOneViaIframe(midiUrl, index)`：
  - 创建隐藏 iframe（`display: none` 或 `visibility: hidden`），src 指向目标 MIDI 详情页
  - 注入脚本到 iframe（通过 `srcdoc` 或 `contentWindow` 注入若同源——midishow 详情页非同源，须依赖油猴 `@match` 在 iframe 内自动执行脚本）
  - iframe 内的油猴脚本中，Monkey Patch `JZZ.MIDI.SMF`，捕获第一个参数（MIDI 二进制字符串）
  - 通过 `window.top.postMessage({ type: 'midi_data', midiData: ..., title: ..., url: ... }, '*')` 回传
  - 主窗口 `message` 事件接收数据，存入 Map
  - 超时处理：30 秒无响应视为失败，标记 ❌

- [ ] 4.2 **触发播放**（关键步骤，已通过诊断脚本验证）：
  - iframe 内脚本需触发 midishow 页面播放按钮点击
  - **已确认选择器**：`button.ms-player-play`（同时匹配移动端 `.d-md-none` 和桌面端 `.d-md-inline-block` 两个按钮，页面同时只显示一个）
  - 播放触发后，`JZZ.MIDI.SMF` 被调用，Hook 捕获数据

- [ ] 4.3 实现 `downloadBatch(selectedUrls[])`：
  - 逐个串行：`for (const url of selectedUrls) { await downloadOneViaIframe(url, i); }`
  - 每次下载前更新进度条
  - 全部完成后触发打包

- [ ] 4.4 **错误处理**：
  - iframe load 超时 → 标记失败，跳过，继续下一个
  - postMessage 超时 → 同上
  - 网络错误 → 重试 1 次，仍失败则跳过

---

### Phase 5 — 打包与下载

**目标**：将收集到的 MIDI 数据打包为 .zip 并触发下载。

- [ ] 5.1 使用 JSZip 实例，遍历所有成功收集的 `{ filename, data }`：
  - `data` 从捕获的二进制字符串经 `binaryStringToUint8Array` 转为 Uint8Array
  - `zip.file(filename, uint8array)`
- [ ] 5.2 `zip.generateAsync({ type: 'blob' })` 生成 Blob
- [ ] 5.3 `URL.createObjectURL(blob)` + 动态 `<a>` 点击触发下载
  - 文件名：`midishow_batch_{YYYY-MM-DD_HH-mm}.zip`（带时间戳）
- [ ] 5.4 可选：导出为 CSV（URL + 标题 + 状态汇总）

---

## @match 规则更新

```javascript
// ==UserScript==
// @name         midishow下载器
// @namespace    http://tampermonkey.net/
// @version      2.0.0
// @description  支持单曲下载与批量搜索打包下载
// @author       You
// @match        https://www.midishow.com/midi/*
// @match        https://www.midishow.com/zh-tw/midi/*
// @match        https://www.midishow.com/search/*
// @match        https://www.midishow.com/zh-tw/search/*
// @require      https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js
// @icon         https://www.google.com/s2/favicons?sz=64&domain=midishow.com
// @grant        none
// ==/UserScript==
```

---

## 潜在风险与缓解措施

| 风险 | 等级 | 缓解措施 |
|------|------|----------|
| iframe 内播放按钮选择器无效 | 🟢 低 | ~~需调试确认~~ 已通过诊断脚本验证：`button.ms-player-play` 可触发 SMF 调用，选择器同时覆盖移动端和桌面端 |
| postMessage 跨域限制 | 🟡 中 | iframe src 与主窗口同域（midishow.com），`postMessage` 使用 `*` 通配符即可 |
| Cloudflare / 反爬频率限制 | 🟡 中 | 串行请求，加入 500ms ~ 1s 间隔，单曲下载已有延迟（需加载页面+触发播放） |
| 搜索结果无 `#search-result` | 🟢 低 | 已通过 fetch 测试确认该选择器有效 |
| JSZip 内存占用过大 | 🟢 低 | 50 个 MIDI 文件预计 < 10MB，浏览器可承受 |
| 页面播放器自动播放导致音频干扰 | 🟡 中 | iframe 设置 `muted` 属性或隐藏 iframe 避免音频输出 |

---

## 测试计划

1. **搜索功能测试**：正常关键词、高级搜索（`user:xxx`）、无结果、超过 50 上限
2. **单曲下载测试**：确保原功能不受影响
3. **批量下载测试**：1 首、5 首、50 首上限
4. **错误场景测试**：网络中断、页面不存在、播放器未加载
5. **跨语言测试**：`www.midishow.com` 与 `www.midishow.com/zh-tw` 均需验证
