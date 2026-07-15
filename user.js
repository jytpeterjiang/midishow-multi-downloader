// ==UserScript==
// @name         midishow高级批量下载器
// @namespace    http://tampermonkey.net/
// @version      2.1.0
// @description  支持单曲下载与搜索关键词批量打包下载
// @author       jytpeterjiang
// @match        https://www.midishow.com/*
// @require      https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js
// @icon         https://www.google.com/s2/favicons?sz=64&domain=midishow.com
// @grant        none
// ==/UserScript==
//
// 参考项目：https://github.com/Saobby/midishow-downloader-js
// 参考项目版权：Copyright (c) 2026 Zhichen Wan
//           基于 MIT 许可证进行修改和扩展
// 修改版权：Copyright (c) 2026 Yutao Jiang
//           新增功能：多路并发下载、搜索关键词批量打包、UI 面板等
//
// Licensed under the MIT License.

(function() {
    'use strict';

    // ═══════════════════════════════════════════════════════════
    // 通用工具函数
    // ═══════════════════════════════════════════════════════════

    function binaryStringToUint8Array(str) {
        const len = str.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = str.charCodeAt(i) & 0xff;
        }
        return bytes;
    }

    function sanitizeFilename(name) {
        return name.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim() || 'untitled';
    }

    function sleep(ms) {
        return new Promise(r => setTimeout(r, ms));
    }

    function escapeHtml(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    // ═══════════════════════════════════════════════════════════
    // IFRAME 模式 — 批量下载工作线程
    // 油猴脚本通过 @match 规则在 iframe 内的 MIDI 详情页自动执行
    // ═══════════════════════════════════════════════════════════

    if (window !== window.top) {
        const MAX_WAIT = 20000;   // 等待 JZZ 库加载的最大时间
        const RETRY_LIMIT = 15;   // 播放按钮重试次数
        const RETRY_INTERVAL = 500; // 重试间隔 ms
        let hookSetup = false;
        let retryCount = 0;
        const startTime = Date.now();

        function notifyError(errMsg) {
            window.top.postMessage({
                type: 'midi_error',
                url: location.href,
                error: errMsg
            }, '*');
        }

        // 轮询等待 JZZ.MIDI.SMF 可用
        function waitForJZZ() {
            if (hookSetup) return;

            if (window.JZZ && window.JZZ.MIDI && window.JZZ.MIDI.SMF) {
                setupHook();
                return;
            }

            if (Date.now() - startTime > MAX_WAIT) {
                notifyError('JZZ library not loaded within timeout');
                return;
            }

            setTimeout(waitForJZZ, 300);
        }

        // Hook SMF 函数并触发播放
        function setupHook() {
            hookSetup = true;
            const oldSMF = window.JZZ.MIDI.SMF;
            let sent = false;

            window.JZZ.MIDI.SMF = function(...args) {
                // 只捕获第一次调用（避免循环或重复触发）
                if (sent) return oldSMF.apply(this, args);
                sent = true;

                // 提取曲目标题
                const h1 = document.querySelector('h1.font-size-2.mb-1.pl-md-player');
                const title = h1
                    ? h1.textContent.trim()
                    : (document.title || '').replace(/\s*[-–|]\s*MidiShow.*$/i, '').trim() || 'unknown';

                // 回传 MIDI 数据到主窗口
                window.top.postMessage({
                    type: 'midi_data',
                    midiData: args[0],
                    title: title,
                    url: location.href
                }, '*');

                return oldSMF.apply(this, args);
            };

            // 延迟后触发播放按钮（给页面渲染留出时间）
            setTimeout(clickPlayButton, 800);
        }

        // 查找并点击播放按钮，带重试
        function clickPlayButton() {
            const btn = document.querySelector('button.ms-player-play');
            if (btn) {
                btn.click();
                return;
            }

            // 重试机制：播放按钮可能是异步渲染的
            if (retryCount < RETRY_LIMIT) {
                retryCount++;
                setTimeout(clickPlayButton, RETRY_INTERVAL);
            } else {
                notifyError('Play button not found after retries');
            }
        }

        // 启动等待
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => setTimeout(waitForJZZ, 300));
        } else {
            setTimeout(waitForJZZ, 300);
        }

        return; // iframe 模式下不执行后续代码
    }

    // ═══════════════════════════════════════════════════════════
    // 主窗口模式 (window === window.top)
    // ═══════════════════════════════════════════════════════════

    // ── 全局配置 ──
    const IFRAME_TIMEOUT = 30000;     // 每个 iframe 最大等待时间
    const STAGGER_DELAY = 1500;       // 并发 worker 启动间隔 ms
    const REQUEST_DELAY = 1000;       // 同 worker 内连续请求间隔 ms
    const COOLDOWN_ON_BLOCK = 15000;  // 被 Cloudflare 拦截后冷却时间 ms
    const MAX_CONSECUTIVE_TIMEOUTS = 2; // 连续超时触发冷却的阈值

    // ── 应用状态 ──
    const appState = {
        results: [],            // { title, url }[]
        downloadResults: new Map(), // url -> { title, data: Uint8Array, success: bool, error?: string }
        seenUrls: new Set(),    // 去重用 URL 集合
        isSearching: false,
        isDownloading: false,
        panelVisible: false,
        concurrency: 1,         // 并发下载数 (1-4)
        abortController: null,  // 用于停止下载的 AbortController
    };

    // ═══════════════════════════════════════════════════════════
    // Phase 1.3 — 单曲下载（MIDI 详情页保留原功能）
    // ═══════════════════════════════════════════════════════════

    function isMidiDetailPage() {
        return location.pathname.includes('/midi/');
    }

    function installSingleDownloadHook() {
        const pollInterval = setInterval(() => {
            if (window.JZZ && window.JZZ.MIDI && window.JZZ.MIDI.SMF) {
                clearInterval(pollInterval);

                const oldFunc = window.JZZ.MIDI.SMF;
                window.JZZ.MIDI.SMF = function(...args) {
                    const h1tag = document.querySelector('h1.font-size-2.mb-1.pl-md-player');
                    const filename = sanitizeFilename(
                        (h1tag ? h1tag.textContent.trim() : 'midi') + '.mid'
                    );
                    const blob = new Blob([binaryStringToUint8Array(args[0])], { type: 'audio/midi' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = filename;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    URL.revokeObjectURL(url);
                    return oldFunc.apply(this, args);
                };
            }
        }, 300);
    }

    if (isMidiDetailPage()) {
        installSingleDownloadHook();
    }

    // ═══════════════════════════════════════════════════════════
    // Phase 2 — UI 组件
    // ═══════════════════════════════════════════════════════════

    // ── CSS 样式 ──
    function injectStyles() {
        const style = document.createElement('style');
        style.textContent = `
/* 浮动按钮 */
#ms-dl-btn {
    position: fixed;
    bottom: 24px;
    right: 24px;
    z-index: 99999;
    width: 52px;
    height: 52px;
    border-radius: 50%;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    border: none;
    cursor: pointer;
    box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.2s ease, box-shadow 0.2s ease;
    overflow: hidden;
}
#ms-dl-btn:hover {
    transform: scale(1.1);
    box-shadow: 0 6px 24px rgba(102, 126, 234, 0.55);
}
#ms-dl-btn:active {
    transform: scale(0.95);
}
#ms-dl-btn svg {
    width: 24px;
    height: 24px;
    fill: #fff;
    pointer-events: none;
}

/* 遮罩层 */
#ms-panel-overlay {
    position: fixed;
    inset: 0;
    z-index: 99998;
    background: rgba(0, 0, 0, 0.4);
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.3s ease;
}
#ms-panel-overlay.show {
    opacity: 1;
    pointer-events: auto;
}

/* 侧面板 */
#ms-panel {
    position: fixed;
    top: 0;
    right: 0;
    z-index: 99999;
    width: 430px;
    max-width: 100vw;
    height: 100vh;
    background: #1e1e2e;
    color: #cdd6f4;
    display: flex;
    flex-direction: column;
    transform: translateX(100%);
    transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1);
    box-shadow: -4px 0 30px rgba(0, 0, 0, 0.4);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    font-size: 13px;
    line-height: 1.5;
    overflow: hidden;
}
#ms-panel.open {
    transform: translateX(0);
}

/* 面板头部 */
#ms-panel-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 20px;
    border-bottom: 1px solid #313244;
    flex-shrink: 0;
    user-select: none;
}
#ms-panel-header h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
    color: #cdd6f4;
}
#ms-panel-close {
    background: none;
    border: none;
    color: #a6adc8;
    cursor: pointer;
    font-size: 24px;
    padding: 2px 8px;
    border-radius: 6px;
    line-height: 1;
    transition: color 0.15s, background 0.15s;
}
#ms-panel-close:hover {
    color: #fff;
    background: #313244;
}

/* 面板主体 */
#ms-panel-body {
    flex: 1;
    overflow-y: auto;
    padding: 16px 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
}
#ms-panel-body::-webkit-scrollbar { width: 6px; }
#ms-panel-body::-webkit-scrollbar-thumb {
    background: #45475a;
    border-radius: 3px;
}

/* 表单元素 */
.ms-form-group {
    display: flex;
    flex-direction: column;
    gap: 4px;
}
.ms-form-group label {
    font-size: 11px;
    font-weight: 600;
    color: #a6adc8;
    text-transform: uppercase;
    letter-spacing: 0.5px;
}
.ms-form-group input {
    padding: 9px 12px;
    border: 1px solid #313244;
    border-radius: 8px;
    background: #181825;
    color: #cdd6f4;
    font-size: 13px;
    outline: none;
    transition: border-color 0.2s;
    box-sizing: border-box;
}
.ms-form-group input:focus {
    border-color: #667eea;
}
.ms-form-group input::placeholder {
    color: #6c7086;
}
.ms-form-row {
    display: flex;
    gap: 10px;
}
.ms-form-row .ms-form-group { flex: 1; }

/* 按钮 */
.ms-btn {
    padding: 10px 18px;
    border: none;
    border-radius: 8px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    transition: background 0.2s, opacity 0.2s;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    justify-content: center;
    white-space: nowrap;
}
.ms-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}
.ms-btn-primary {
    background: linear-gradient(135deg, #667eea, #764ba2);
    color: #fff;
}
.ms-btn-primary:hover:not(:disabled) {
    background: linear-gradient(135deg, #7b93f0, #8b5fbf);
}
.ms-btn-secondary {
    background: #313244;
    color: #cdd6f4;
}
.ms-btn-secondary:hover:not(:disabled) { background: #45475a; }
.ms-btn-success {
    background: #40a02b;
    color: #fff;
}
.ms-btn-success:hover:not(:disabled) { background: #4caf38; }
.ms-btn-danger {
    background: #d20f39;
    color: #fff;
}
.ms-btn-danger:hover:not(:disabled) { background: #e64553; }
.ms-btn-sm {
    padding: 6px 12px;
    font-size: 11px;
}

/* 结果列表 */
#ms-results-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 2px;
}
#ms-results-count {
    font-size: 12px;
    color: #a6adc8;
    font-weight: 500;
}
#ms-results-list {
    flex: 1;
    overflow-y: auto;
    max-height: 280px;
    min-height: 60px;
    border: 1px solid #313244;
    border-radius: 8px;
    background: #181825;
}
#ms-results-list::-webkit-scrollbar { width: 5px; }
#ms-results-list::-webkit-scrollbar-thumb {
    background: #45475a;
    border-radius: 3px;
}

.ms-result-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border-bottom: 1px solid #252536;
    cursor: pointer;
    font-size: 12px;
    transition: background 0.12s;
    user-select: none;
}
.ms-result-item:last-child { border-bottom: none; }
.ms-result-item:hover { background: #252536; }
.ms-result-item input[type="checkbox"] {
    accent-color: #667eea;
    flex-shrink: 0;
    margin: 0;
    cursor: pointer;
}
.ms-result-item .ms-title {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.ms-result-item .ms-url {
    font-size: 10px;
    color: #6c7086;
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex-shrink: 0;
}
.ms-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 80px;
    color: #6c7086;
    font-size: 13px;
}

/* 操作栏 */
#ms-action-bar {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
}

/* 进度面板 */
#ms-progress-section {
    border-top: 1px solid #313244;
    padding-top: 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
}
#ms-progress-text {
    font-size: 12px;
    color: #a6adc8;
    font-weight: 500;
}
#ms-progress-bar-wrap {
    height: 6px;
    background: #313244;
    border-radius: 3px;
    overflow: hidden;
}
#ms-progress-bar {
    height: 100%;
    width: 0%;
    background: linear-gradient(90deg, #667eea, #764ba2);
    transition: width 0.3s ease;
    border-radius: 3px;
}
#ms-log {
    max-height: 140px;
    overflow-y: auto;
    font-size: 11px;
    font-family: "SF Mono", "Fira Code", "Cascadia Code", Consolas, monospace;
    background: #11111b;
    border-radius: 6px;
    padding: 8px 10px;
    line-height: 1.7;
}
#ms-log::-webkit-scrollbar { width: 4px; }
#ms-log::-webkit-scrollbar-thumb {
    background: #45475a;
    border-radius: 2px;
}
#ms-log .log-ok   { color: #a6e3a1; }
#ms-log .log-err  { color: #f38ba8; }
#ms-log .log-info { color: #89b4fa; }
#ms-log .log-warn { color: #f9e2af; }

/* 下拉框 */
.ms-form-group select {
    padding: 9px 12px;
    border: 1px solid #313244;
    border-radius: 8px;
    background: #181825;
    color: #cdd6f4;
    font-size: 13px;
    outline: none;
    transition: border-color 0.2s;
    box-sizing: border-box;
    cursor: pointer;
    width: 100%;
}
.ms-form-group select:focus {
    border-color: #667eea;
}

/* 滑动条 */
.ms-range-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
}
.ms-range-wrap input[type="range"] {
    flex: 1;
    -webkit-appearance: none;
    appearance: none;
    height: 6px;
    background: #313244;
    border-radius: 3px;
    outline: none;
    cursor: pointer;
}
.ms-range-wrap input[type="range"]::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: linear-gradient(135deg, #667eea, #764ba2);
    cursor: pointer;
    box-shadow: 0 2px 6px rgba(102, 126, 234, 0.3);
}
.ms-range-val {
    font-size: 13px;
    font-weight: 600;
    color: #cdd6f4;
    min-width: 22px;
    text-align: center;
}

/* 登录区域 */
#ms-login-section {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 18px;
    padding: 30px 0;
    text-align: center;
    flex: 1;
}
#ms-login-section .ms-warn-icon {
    font-size: 48px;
    line-height: 1;
}
#ms-login-section .ms-login-text {
    font-size: 14px;
    color: #a6adc8;
    line-height: 1.8;
}
#ms-login-section .ms-login-link {
    color: #89b4fa;
    text-decoration: underline;
    cursor: pointer;
    font-size: 13px;
}
#ms-login-section .ms-login-hint {
    font-size: 11px;
    color: #6c7086;
}
        `;
        document.head.appendChild(style);
    }

    // ── DOM 元素引用 ──
    let panel, overlay, floatingBtn;
    let logEl, progressBar, progressText, resultsList, resultsCountEl;

    // ── 创建 UI ──
    function createUI() {
        // ── 浮动按钮 ──
        floatingBtn = document.createElement('button');
        floatingBtn.id = 'ms-dl-btn';
        floatingBtn.innerHTML = `
            <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>
            </svg>`;

        // 动态 tooltip + 左右键行为
        if (isMidiDetailPage()) {
            floatingBtn.title = '左键下载当前 MIDI | 右键批量面板';
            floatingBtn.addEventListener('click', directDownloadCurrentMidi);
        } else {
            floatingBtn.title = 'MidiShow 批量下载器';
            floatingBtn.addEventListener('click', togglePanel);
        }
        // 右键：全站统一弹出面板
        floatingBtn.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            togglePanel();
        });

        document.body.appendChild(floatingBtn);

        // ── 遮罩 ──
        overlay = document.createElement('div');
        overlay.id = 'ms-panel-overlay';
        overlay.addEventListener('click', closePanel);
        document.body.appendChild(overlay);

        // ── 侧面板 ──
        panel = document.createElement('div');
        panel.id = 'ms-panel';
        panel.innerHTML = `
            <div id="ms-panel-header">
                <h2>MidiShow 批量下载</h2>
                <button id="ms-panel-close" title="关闭">&times;</button>
            </div>
            <div id="ms-panel-body">
                <!-- 登录提示区域（默认隐藏） -->
                <div id="ms-login-section" style="display:none">
                    <div class="ms-warn-icon">&#x26A0;&#xFE0F;</div>
                    <div class="ms-login-text">
                        您尚未登录 MidiShow<br>
                        批量下载功能需要登录后才能使用
                    </div>
                    <a class="ms-login-link" href="https://www.midishow.com/user/account/login"
                       target="_blank" rel="noopener">
                        &#x1F517; 前往登录页面（新标签页打开）
                    </a>
                    <div class="ms-login-hint">登录后请点击下方按钮</div>
                    <button id="ms-login-check" class="ms-btn ms-btn-primary">
                        我已完成登录
                    </button>
                </div>

                <!-- 搜索区域（默认可见） -->
                <div id="ms-search-section">
                    <div class="ms-form-group">
                        <label>搜索关键词</label>
                        <input id="ms-search-input" type="text"
                               placeholder="例如: animenz  或  user:Zygarde animenz">
                    </div>
                    <div class="ms-form-row">
                        <div class="ms-form-group">
                            <label>排序方式</label>
                            <select id="ms-sort-select">
                                <option value="default">综合排序</option>
                                <option value="time_desc">最新优先</option>
                                <option value="time_asc">最早优先</option>
                                <option value="popularity">人气热度</option>
                                <option value="marks">星级评分</option>
                            </select>
                        </div>
                        <div class="ms-form-group">
                            <label>最多收取（条）</label>
                            <input id="ms-max-batch" type="number" min="0"
                                   placeholder="留空不限制" value="">
                        </div>
                    </div>
                    <div class="ms-form-row">
                        <div class="ms-form-group">
                            <label>起始页</label>
                            <input id="ms-page-start" type="number" min="1" value="1">
                        </div>
                        <div class="ms-form-group">
                            <label>结束页</label>
                            <input id="ms-page-end" type="number" min="1" value="1">
                        </div>
                    </div>
                    <!-- 下载配置分隔区域 -->
                    <div style="margin-top:8px;padding-top:14px;border-top:1px solid #313244">
                        <div class="ms-form-group">
                            <label>并发下载</label>
                            <div class="ms-range-wrap">
                                <span style="font-size:11px;color:#6c7086">1</span>
                                <input id="ms-concurrency" type="range" min="1" max="4" value="1">
                                <span style="font-size:11px;color:#6c7086">4</span>
                                <span id="ms-concurrency-val" class="ms-range-val">1</span>
                            </div>
                        </div>
                        <div style="color:#f38ba8;font-size:11px;margin-top:4px;line-height:1.4">
                            ⚠ 并发过高可能导致被暂时封锁，请慎重！
                        </div>
                    </div>
                    <button id="ms-search-btn" class="ms-btn ms-btn-primary"
                            style="width:100%;margin-top:14px">搜索</button>

                    <!-- 结果列表头 -->
                    <div id="ms-results-header" style="display:none">
                        <span id="ms-results-count">0 条结果</span>
                        <div style="display:flex;gap:6px">
                            <button id="ms-select-all"
                                    class="ms-btn ms-btn-secondary ms-btn-sm">全选</button>
                            <button id="ms-deselect-all"
                                    class="ms-btn ms-btn-secondary ms-btn-sm">取消</button>
                        </div>
                    </div>

                    <!-- 结果列表 -->
                    <div id="ms-results-list">
                        <div class="ms-empty">输入关键词开始搜索</div>
                    </div>

                    <!-- 操作按钮 -->
                    <div id="ms-action-bar" style="display:none">
                        <button id="ms-dl-selected"
                                class="ms-btn ms-btn-success">下载选中</button>
                        <button id="ms-dl-all"
                                class="ms-btn ms-btn-primary">下载全部</button>
                        <button id="ms-clear-list"
                                class="ms-btn ms-btn-danger ms-btn-sm">清空</button>
                    </div>
                </div><!-- /#ms-search-section -->

                <!-- 进度面板（初始隐藏） -->
                <div id="ms-progress-section" style="display:none">
                    <div id="ms-progress-text"></div>
                    <div id="ms-progress-bar-wrap">
                        <div id="ms-progress-bar"></div>
                    </div>
                    <button id="ms-stop-btn" class="ms-btn ms-btn-danger ms-btn-sm"
                            style="align-self:flex-start;margin-top:4px;display:none">停止并打包</button>
                    <div id="ms-log"></div>
                </div>
            </div>`;
        document.body.appendChild(panel);

        // 缓存 DOM 引用
        logEl = panel.querySelector('#ms-log');
        progressBar = panel.querySelector('#ms-progress-bar');
        progressText = panel.querySelector('#ms-progress-text');
        resultsList = panel.querySelector('#ms-results-list');
        resultsCountEl = panel.querySelector('#ms-results-count');

        const searchInput = panel.querySelector('#ms-search-input');
        const pageEndInput = panel.querySelector('#ms-page-end');

        // 如果在搜索页，预填当前 URL 的 q 参数
        const urlParams = new URLSearchParams(location.search);
        const qParam = urlParams.get('q');
        if (qParam && location.pathname.includes('/search/')) {
            searchInput.value = qParam;
            pageEndInput.value = '';
        }

        // 并发滑动条联动数值显示
        const concurrencySlider = panel.querySelector('#ms-concurrency');
        const concurrencyVal = panel.querySelector('#ms-concurrency-val');
        concurrencySlider.addEventListener('input', () => {
            concurrencyVal.textContent = concurrencySlider.value;
            appState.concurrency = parseInt(concurrencySlider.value);
        });
        appState.concurrency = parseInt(concurrencySlider.value);

        // 事件绑定
        panel.querySelector('#ms-panel-close').addEventListener('click', closePanel);
        panel.querySelector('#ms-search-btn').addEventListener('click', doSearch);
        panel.querySelector('#ms-login-check').addEventListener('click', () => {
            if (checkLoginStatus()) {
                showSearchSection();
            } else {
                alert('仍未检测到登录状态，请确认已登录后再试');
            }
        });
        panel.querySelector('#ms-select-all').addEventListener('click', () => setAllCheckboxes(true));
        panel.querySelector('#ms-deselect-all').addEventListener('click', () => setAllCheckboxes(false));
        panel.querySelector('#ms-dl-selected').addEventListener('click', () => startBatchDownload('selected'));
        panel.querySelector('#ms-dl-all').addEventListener('click', () => startBatchDownload('all'));
        panel.querySelector('#ms-clear-list').addEventListener('click', clearResults);
        panel.querySelector('#ms-stop-btn').addEventListener('click', stopAndPackage);

        // 回车搜索
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') doSearch();
        });
    }

    function togglePanel() {
        appState.panelVisible ? closePanel() : openPanel();
    }

    function openPanel() {
        appState.panelVisible = true;
        panel.classList.add('open');
        overlay.classList.add('show');
        floatingBtn.style.display = 'none';

        // 检测登录态
        if (checkLoginStatus()) {
            showSearchSection();
        } else {
            showLoginSection();
        }
    }

    function closePanel() {
        appState.panelVisible = false;
        panel.classList.remove('open');
        overlay.classList.remove('show');
        floatingBtn.style.display = 'flex';
    }

    function showLoginSection() {
        panel.querySelector('#ms-login-section').style.display = 'flex';
        panel.querySelector('#ms-search-section').style.display = 'none';
    }

    function showSearchSection() {
        panel.querySelector('#ms-login-section').style.display = 'none';
        panel.querySelector('#ms-search-section').style.display = '';
    }

    function setAllCheckboxes(checked) {
        resultsList.querySelectorAll('input[type="checkbox"]').forEach(cb => {
            cb.checked = checked;
        });
    }

    function clearResults() {
        appState.results = [];
        appState.seenUrls.clear();
        appState.downloadResults.clear();
        renderResults();
        hideProgress();
        panel.querySelector('#ms-action-bar').style.display = 'none';
    }

    // ═══════════════════════════════════════════════════════════
    // Phase 3 — 搜索与数据收集
    // ═══════════════════════════════════════════════════════════

    async function doSearch() {
        if (appState.isSearching) return;

        const keyword = panel.querySelector('#ms-search-input').value.trim();
        if (!keyword) {
            appendLog('请输入搜索关键词', 'warn');
            return;
        }

        const pageStart = parseInt(panel.querySelector('#ms-page-start').value) || 1;
        const pageEnd = parseInt(panel.querySelector('#ms-page-end').value) || pageStart;
        const maxBatch = parseInt(panel.querySelector('#ms-max-batch').value) || 0;
        const sort = panel.querySelector('#ms-sort-select').value || 'default';

        if (pageStart < 1 || pageEnd < 1 || pageEnd < pageStart) {
            appendLog('页码范围无效，请检查', 'warn');
            return;
        }

        // 准备 — 不清空之前的结果，支持多次搜索累计
        appState.isSearching = true;
        const searchBtn = panel.querySelector('#ms-search-btn');
        searchBtn.disabled = true;
        searchBtn.textContent = '搜索中...';

        showProgress();
        const totalPages = pageEnd - pageStart + 1;
        updateProgress(0, totalPages);
        appendLog(`开始搜索: "${keyword}" (第 ${pageStart}-${pageEnd} 页, 排序: ${sort})`, 'info');

        let pageCount = 0;
        const limit = maxBatch > 0 ? maxBatch : Infinity;
        try {
            for (let page = pageStart; page <= pageEnd; page++) {
                if (appState.results.length >= limit) {
                    appendLog(`已达到累计上限 ${maxBatch} 条，停止搜索`, 'warn');
                    break;
                }

                pageCount++;
                appendLog(`获取第 ${page} 页...`, 'info');

                const html = await fetchSearchPage(keyword, page, sort);
                const items = parseSearchResults(html);

                // 去重 — 使用 Set O(1) 检查
                let added = 0;
                for (const item of items) {
                    if (appState.results.length >= limit) break;
                    if (!appState.seenUrls.has(item.url)) {
                        appState.seenUrls.add(item.url);
                        appState.results.push(item);
                        added++;
                    }
                }

                renderResults();
                updateProgress(pageCount, totalPages);

                if (items.length === 0 && page === pageStart) {
                    appendLog('未找到任何结果，请检查关键词是否正确', 'warn');
                    break;
                }
                if (added === 0 && page === pageStart) {
                    appendLog('起始页无新增曲目（均已被去重），建议更换排序方式或增大页数范围', 'warn');
                }

                appendLog(`  第 ${page} 页: 新增 ${added} 条`, added > 0 ? 'ok' : 'err');

                // 最后一页（不足 20 条）不必继续
                if (items.length < 20) break;

                // 页面间的短暂间隔
                await sleep(300);
            }
        } catch (err) {
            appendLog(`搜索出错: ${err.message}`, 'err');
        } finally {
            appState.isSearching = false;
            searchBtn.disabled = false;
            searchBtn.textContent = '搜索';
            appendLog(`搜索完成，共 ${appState.results.length} 条结果`, 'ok');
        }
    }

    async function fetchSearchPage(keyword, page, sort = 'default') {
        const url = `https://www.midishow.com/search/result?q=${encodeURIComponent(keyword)}&page=${page}&sort=${sort}`;
        const resp = await fetch(url, { credentials: 'include' });
        if (!resp.ok) {
            throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
        }
        return resp.text();
    }

    function parseSearchResults(html) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        const items = doc.querySelectorAll('#search-result [data-key]');
        const results = [];

        items.forEach(el => {
            const link = el.querySelector('a');
            const titleEl = el.querySelector('h3');
            if (link && link.href && titleEl) {
                results.push({
                    title: titleEl.textContent.trim(),
                    url: link.href
                });
            }
        });

        return results;
    }

    function renderResults() {
        const header = panel.querySelector('#ms-results-header');
        const actionBar = panel.querySelector('#ms-action-bar');

        if (appState.results.length === 0) {
            resultsList.innerHTML = '<div class="ms-empty">暂无搜索结果</div>';
            header.style.display = 'none';
            actionBar.style.display = 'none';
        } else {
            header.style.display = 'flex';
            actionBar.style.display = 'flex';
            resultsCountEl.textContent = `${appState.results.length} 条结果`;

            resultsList.innerHTML = appState.results.map((item, i) => `
                <div class="ms-result-item">
                    <input type="checkbox" data-index="${i}" checked>
                    <span class="ms-title" title="${escapeHtml(item.title)}">
                        ${escapeHtml(item.title)}
                    </span>
                    <span class="ms-url" title="${escapeHtml(item.url)}">
                        ${escapeHtml(extractId(item.url))}
                    </span>
                </div>
            `).join('');
        }
    }

    function getSelectedItems() {
        const checked = resultsList.querySelectorAll('input[type="checkbox"]:checked');
        return Array.from(checked).map(cb => {
            const idx = parseInt(cb.dataset.index);
            return appState.results[idx];
        }).filter(Boolean);
    }

    function extractId(url) {
        try {
            return new URL(url).pathname;
        } catch {
            return url;
        }
    }

    // ── 停止下载并打包已下载的曲目 ──
    function stopAndPackage() {
        if (!appState.isDownloading) return;

        appendLog('用户请求停止下载，正在终止...', 'warn');

        if (appState.abortController) {
            appState.abortController.abort();
        }

        const stopBtn = panel.querySelector('#ms-stop-btn');
        if (stopBtn) stopBtn.style.display = 'none';
    }

    // ═══════════════════════════════════════════════════════════
    // Phase 4 — 批量下载（并发 worker 池）
    // ═══════════════════════════════════════════════════════════

    async function startBatchDownload(mode) {
        if (appState.isDownloading) return;

        let targets;
        if (mode === 'selected') {
            targets = getSelectedItems();
        } else {
            targets = [...appState.results];
        }

        if (targets.length === 0) {
            appendLog('没有可下载的曲目', 'warn');
            return;
        }

        // 准备
        appState.isDownloading = true;
        appState.abortController = new AbortController();
        appState.downloadResults.clear();
        showProgress();

        // 显示停止按钮
        const stopBtn = panel.querySelector('#ms-stop-btn');
        if (stopBtn) stopBtn.style.display = '';

        updateProgress(0, targets.length);

        // 禁用按钮
        const btnSelected = panel.querySelector('#ms-dl-selected');
        const btnAll = panel.querySelector('#ms-dl-all');
        btnSelected.disabled = true;
        btnAll.disabled = true;

        logEl.innerHTML = '';
        const wCount = Math.min(appState.concurrency, targets.length);
        appendLog(`开始下载 ${targets.length} 首曲目 (${wCount} 路并发)...`, 'info');

        const startTime = Date.now();
        let nextIdx = 0;
        let completed = 0;
        let wasStopped = false;

        async function worker() {
            let consecutiveTimeouts = 0;

            while (nextIdx < targets.length) {
                // 检查是否请求停止
                if (appState.abortController && appState.abortController.signal.aborted) {
                    break;
                }

                // 连续超时触发冷却
                if (consecutiveTimeouts >= MAX_CONSECUTIVE_TIMEOUTS) {
                    appendLog(`连续 ${consecutiveTimeouts} 次超时，可能被 Cloudflare 限流，暂停 ${COOLDOWN_ON_BLOCK / 1000} 秒...`, 'warn');
                    await sleep(COOLDOWN_ON_BLOCK);

                    // 冷却后再次检查是否停止
                    if (appState.abortController && appState.abortController.signal.aborted) break;

                    consecutiveTimeouts = 0;
                }

                const idx = nextIdx++;
                const item = targets[idx];
                const prefix = `[${idx + 1}/${targets.length}]`;

                appendLog(`${prefix} ${truncate(item.title, 45)}`, 'info');

                try {
                    const data = await downloadOneViaIframe(item.url, appState.abortController.signal);
                    consecutiveTimeouts = 0;
                    appState.downloadResults.set(item.url, {
                        title: item.title,
                        data: data,
                        success: true
                    });
                    appendLog(`  OK (${(data.length / 1024).toFixed(1)} KB)`, 'ok');
                } catch (err) {
                    // 用户取消 — 立即退出 worker
                    if (err.message === '用户取消') {
                        appendLog(`  已取消`, 'warn');
                        break;
                    }
                    consecutiveTimeouts++;
                    appState.downloadResults.set(item.url, {
                        title: item.title,
                        data: null,
                        success: false,
                        error: err.message
                    });
                    appendLog(`  失败: ${err.message}`, 'err');
                }

                completed++;
                updateProgress(completed, targets.length);

                // 请求间隔（未停止且有下一项时）
                if (nextIdx < targets.length &&
                    !(appState.abortController && appState.abortController.signal.aborted)) {
                    await sleep(REQUEST_DELAY);
                }
            }
        }

        // 启动并发 worker，带 stagger 启动间隔
        const workers = [];
        for (let w = 0; w < wCount; w++) {
            workers.push(worker());
            if (w < wCount - 1) {
                await sleep(STAGGER_DELAY);
            }
        }

        await Promise.all(workers);

        // 判断是否被用户停止
        wasStopped = appState.abortController && appState.abortController.signal.aborted;

        // 恢复 UI
        btnSelected.disabled = false;
        btnAll.disabled = false;
        if (stopBtn) stopBtn.style.display = 'none';
        appState.isDownloading = false;
        appState.abortController = null;

        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        const successCount = [...appState.downloadResults.values()].filter(r => r.success).length;

        if (wasStopped) {
            appendLog(`已停止 (${elapsed}s)`, 'warn');
        }
        appendLog(`完成: ${successCount}/${targets.length} 成功 (${elapsed}s)`,
            successCount === targets.length ? 'ok' : 'err');

        // 自动打包
        if (successCount > 0) {
            appendLog('正在打包 ZIP...', 'info');
            await packageAndDownload();
        }

        // 正常完成时自动关闭面板；被停止时保持面板打开供用户查看
        if (!wasStopped) {
            setTimeout(closePanel, 1500);
        }
    }

    function downloadOneViaIframe(url, signal) {
        return new Promise((resolve, reject) => {
            const iframe = document.createElement('iframe');
            // 隐藏 iframe，避免音频干扰（不设置 muted，因为需要页面正常渲染播放器）
            iframe.style.cssText =
                'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;';
            iframe.src = url;

            let resolved = false;

            function cleanup() {
                if (signal) {
                    signal.removeEventListener('abort', onAbort);
                }
                window.removeEventListener('message', handleMessage);
                // 延迟移除 iframe，避免正在进行的请求被中断
                setTimeout(() => {
                    try {
                        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
                    } catch (_) { /* 忽略 */ }
                }, 2000);
            }

            function onAbort() {
                if (!resolved) {
                    resolved = true;
                    clearTimeout(timer);
                    cleanup();
                    reject(new Error('用户取消'));
                }
            }

            // 如果已有 abort signal，监听
            if (signal) {
                if (signal.aborted) {
                    onAbort();
                    return;
                }
                signal.addEventListener('abort', onAbort, { once: true });
            }

            const timer = setTimeout(() => {
                if (!resolved) {
                    resolved = true;
                    cleanup();
                    reject(new Error('超时（30s）'));
                }
            }, IFRAME_TIMEOUT);

            function handleMessage(e) {
                // 安全校验：只接受同源 iframe 的消息
                if (e.source !== iframe.contentWindow) return;

                if (e.data.type === 'midi_data') {
                    if (!resolved) {
                        resolved = true;
                        clearTimeout(timer);
                        cleanup();
                        try {
                            const data = binaryStringToUint8Array(e.data.midiData);
                            resolve(data);
                        } catch (err) {
                            reject(new Error('数据转换失败: ' + err.message));
                        }
                    }
                } else if (e.data.type === 'midi_error') {
                    if (!resolved) {
                        resolved = true;
                        clearTimeout(timer);
                        cleanup();
                        reject(new Error(e.data.error || '未知错误'));
                    }
                }
            }

            window.addEventListener('message', handleMessage);

            // iframe 加载失败处理
            iframe.addEventListener('error', () => {
                if (!resolved) {
                    resolved = true;
                    clearTimeout(timer);
                    cleanup();
                    reject(new Error('iframe 加载失败'));
                }
            });

            document.body.appendChild(iframe);
        });
    }

    // ═══════════════════════════════════════════════════════════
    // Phase 5 — JSZip 打包下载
    // ═══════════════════════════════════════════════════════════

    async function packageAndDownload() {
        if (typeof JSZip === 'undefined') {
            appendLog('JSZip 未加载，请检查脚本 @require 配置', 'err');
            return;
        }

        const zip = new JSZip();
        const successEntries = [...appState.downloadResults.entries()]
            .filter(([, v]) => v.success);

        if (successEntries.length === 0) {
            appendLog('没有可打包的文件', 'warn');
            return;
        }

        for (const [, result] of successEntries) {
            let filename = sanitizeFilename(result.title) + '.mid';

            // 处理重名文件：添加序号
            if (zip.file(filename)) {
                const base = filename.replace(/\.mid$/i, '');
                let counter = 1;
                do {
                    filename = `${base}_${counter}.mid`;
                    counter++;
                } while (zip.file(filename));
            }

            zip.file(filename, result.data);
        }

        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
        const zipFilename = `midishow_batch_${ts}.zip`;

        try {
            appendLog('压缩中...', 'info');
            const blob = await zip.generateAsync({ type: 'blob' });
            const blobUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = zipFilename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            // 延迟释放 URL
            setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);

            appendLog(`已下载: ${zipFilename} (${successEntries.length} 个文件, ${(blob.size / 1024).toFixed(0)} KB)`, 'ok');
        } catch (err) {
            appendLog(`打包失败: ${err.message}`, 'err');
        }
    }

    // ═══════════════════════════════════════════════════════════
    // UI 辅助函数
    // ═══════════════════════════════════════════════════════════

    function showProgress() {
        panel.querySelector('#ms-progress-section').style.display = 'flex';
        if (!logEl.innerHTML) {
            logEl.innerHTML = '';
        }
    }

    function hideProgress() {
        panel.querySelector('#ms-progress-section').style.display = 'none';
    }

    function updateProgress(current, total) {
        const pct = total > 0 ? Math.round((current / total) * 100) : 0;
        progressBar.style.width = pct + '%';
        progressText.textContent = `进度: ${current} / ${total} (${pct}%)`;
    }

    function appendLog(msg, type) {
        const clsMap = {
            'ok': 'log-ok',
            'err': 'log-err',
            'warn': 'log-warn',
            'info': 'log-info'
        };
        const cls = clsMap[type] || 'log-info';
        const div = document.createElement('div');
        div.className = cls;
        div.textContent = msg;
        logEl.appendChild(div);
        logEl.scrollTop = logEl.scrollHeight;
    }

    function truncate(str, maxLen) {
        return str.length > maxLen ? str.substring(0, maxLen - 1) + '…' : str;
    }

    // ═══════════════════════════════════════════════════════════
    // Phase 6 — 登录检测与详情页直接下载
    // ═══════════════════════════════════════════════════════════

    function checkLoginStatus() {
        // 检测登录链接是否还存在（未登录时有此链接）
        return !document.querySelector('a[href="/user/account/login"]');
    }

    function directDownloadCurrentMidi() {
        const MAX_POLL = 5000;
        const INTERVAL = 300;
        const start = Date.now();

        function tryClick() {
            const btn = document.querySelector('button.ms-player-play');
            // 双重保障：播放按钮存在 + JZZ 已加载（确保 SMF Hook 已就绪）
            if (btn && window.JZZ && window.JZZ.MIDI && window.JZZ.MIDI.SMF) {
                btn.click();
                // 视觉反馈：按钮短暂变绿
                floatingBtn.style.background = 'linear-gradient(135deg, #40a02b 0%, #4caf38 100%)';
                setTimeout(() => {
                    floatingBtn.style.background = 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';
                }, 800);
                return;
            }
            if (Date.now() - start > MAX_POLL) {
                alert('播放器尚未就绪，请稍后再试');
                return;
            }
            setTimeout(tryClick, INTERVAL);
        }

        tryClick();
    }

    // ═══════════════════════════════════════════════════════════
    // 启动
    // ═══════════════════════════════════════════════════════════

    injectStyles();
    createUI();

})();
