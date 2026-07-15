v2.0.0脚本问题与改进建议

1：当前该脚本爬取速度有些慢，每首曲目会花费平均5-10s，这可能是什么原因？我认为可以加入并发来加快速度

2：不应该对最大爬取数量做出限制，请移除该限制。

3：midishow网站还对返回的搜索结果提供了排序功能，在请求URL中加入&sort参数即可指定排序方式，一共有下面几种排序方式：

* sort=default（默认综合排序）
* sort=time_desc（最新优先）
* sort=time_asc（最早优先）
* 
* sort=popularity（人气热度）
* sort=marks（星级评分）

我认为让用户可以选择特定的排序方式来爬取更好，这样脚本从第一页开始爬取时就带有了排序信息，这对后续的数据库构建，人工筛选，多关键词但只爬取质量高的有指导意义

4：该脚本应该在用户位于midishow网站任意页面都启用，这意味着只要检测到用户在[www.midishow.com](https://www.midishow.com/)中，就运行该脚本

5：由于本脚本需要在用户登录后才能正常使用，所有添加一个检测用户是否已经登录的小功能

下图为没有登录时的界面

![1](image/improve_v2/1.png)

下面为已登录后的代码（用户名为Peter_Jiang）

![2](image/improve_v2/2.png)

如果用户没有登录，那么提示用户到下面的网址去登录

[www.midishow.com/user/account/login](https://www.midishow.com/user/account/login)

Q&A v2.1.0：

1. 并发数：用户可配置，默认为2，最小为1，最大为4，可以做成一个小的滑动条
2. MAX_BATCH_SIZE：用户可填写
3. 排序选择：不需要持久化，UI为搜索按钮旁边一个下拉框（综合/最新/最早/热度/星级），默认为default
4. 登录检测：未登录时用户点开下载按钮可以提示用户需要自行手动登录
5. 只是将v2.0.0升级未v2.1.0即可
6. 登录检测 DOM 选择器：只用匹配是否有这个链接即可，简单易懂

Q&A v2.1.0：

1. 并发下载相关：移除1000ms的延迟，日志选择方案A
2. 最大下载数量：无论搜多少次，总共最多N条
3. sort参数放在page后即可，下拉框内部填充一个说明文字：排序方式
4. 如果用户直接停留在MIDI的详细页面，那么点击下载时就不用弹出详细的UI了，点击就下载即可
5. 不用自动恢复，打开面板检测一次即可，UI比较合适

Q&A v2.1.0：

1. 你认为当前是否需要去重功能的加入？
2. 在详细页时，如果用户点击下载，那么触发一个轻量的轮询即可
3. 详细页如果检测到用户右键了该按钮那么弹出详细页面板
4. 可以提示一下用户

Q&A v2.1.0：

1. 非详细页面上无论左右键都可以打开面板，详细页面如果用户的鼠标移动到下载按钮时候可以弹出一个小提示

---

## v2.1.0 实施计划

基于以上 Q&A 最终确认的方案，对 `user.js` 进行以下修改：

| # | 改动点 | 说明 |
|---|--------|------|
| 1 | `@match` / `@version` | 版本升至 2.1.0；match 改为单条 `https://www.midishow.com/*` |
| 2 | 移除 `MAX_BATCH_SIZE` / `DOWNLOAD_DELAY` | 移除硬限制常量；新增 `STAGGER_DELAY=200ms` |
| 3 | `appState` 扩展 | 新增 `seenUrls: Set`、`concurrency: 2` |
| 4 | CSS 新增 | 下拉框、range 滑动条、登录提示区域样式 |
| 5 | `createUI` 重构 | 新增排序下拉框、最多收取输入框、并发滑动条；浮动按钮动态 tooltip + 左右键分派 + 右键弹面板 |
| 6 | `openPanel` | 面板打开时检测登录态，未登录则显示登录提示区域 |
| 7 | `clearResults` | 同步清空 `seenUrls` |
| 8 | `doSearch` | 不清空旧结果（累计模式）；`&sort` 参数；Set O(1) 去重；动态上限 |
| 9 | `fetchSearchPage` | 签名加 `sort` 参数 |
| 10 | `startBatchDownload` | 串行 → worker pool 并发池；移除 `DOWNLOAD_DELAY`；200ms stagger |
| 11 | 新函数 | `checkLoginStatus()`、`directDownloadCurrentMidi()`、`showLoginSection()`、`showSearchSection()` |
| 12 | 详情页交互 | 左键 → 轻量轮询直接下载；右键 → 弹出批量面板 |

### 交互矩阵

| 页面 | 左键 | 右键 | hover tip |
|------|------|------|-----------|
| MIDI 详情页 | 轮询 → 直接下载 | 弹出面板 | `左键下载当前 MIDI \| 右键批量面板` |
| 其他页面 | 弹出面板 | 弹出面板 | `MidiShow 批量下载器` |

### 并发相关

- 并发数：滑动条 1-4，默认 2
- worker pool 模式，200ms stagger 启动
- 日志使用自然交错风格（方案 A）
- 移除原有的 1000ms `DOWNLOAD_DELAY`

### 去重

- 使用 `Set<string>` 替代 `Array.some()`
- `clearResults()` 时同步清空 Set
