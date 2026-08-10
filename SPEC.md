# LHFY — 规格文件（SPEC）

> 一款專注於網頁翻譯的 Chrome Extension，作為 Immersive Translation 的輕量相容品。

- 文件版本：v1.1
- 建立日期：2026-04-08
- 最后更新：2026-08-10（v1.0.5）
- 目標平台：Chrome（Manifest V3）
- 作業系統：macOS 26
- 目前 Extension 版本：1.0.5

---

## 0. 文件維護政策

**每次修改 Extension 的行為、UI、設定結構、或檔案組織，都必須同步更新本文件。**

- Extension 版本號規則：三段式格式（`1.0.0` → `1.0.1`）。v1.0.0 以前的歷史版本使用兩段式。
- Extension 版本號統一由 `manifest.json` 的 `version` 欄位控管；Popup 顯示版本透過 `chrome.runtime.getManifest().version` 動態讀取，不得寫死。
- Popup / Options 的 CSS 與入口 JS URL 使用相同版本 query，避免升级后 HTML 与旧缓存资源混用。
- 本 SPEC 文件的版本號與 Extension 版本號獨立管理；SPEC 有結構性變動時 +0.1。

---

## 1. 專案目標

LHFY 是一款个人自用 Chrome 扩展，目标是把外语网页、YouTube 英文字幕、繁体中文内容翻译成自然的简体中文，同时尽量保留原页面排版和交互。

本项目不追求成为通用语言学习平台，也不追求覆盖所有翻译服务。核心方向是：**简体中文阅读效率、术语一致性、页面结构保真、YouTube 字幕低延迟、可控的模型成本与限流**。

授權：Elastic License 2.0 (ELv2)。允許查看、學習、修改與個人使用；禁止將本軟體（含改寫版本）作為託管或受管理的服務提供給第三方。完整條款見專案根目錄 `LICENSE`。

---

## 2. 功能範圍

### 2.1 已实现（v1.0.5 为止）

此个人自用版不再维护原项目的发布历史与更新记录。

| 功能區塊 | 狀態 | 簡述 |
|---------|------|------|
| 網頁翻譯 | ✅ | Alt+A / Alt+S / Alt+D 三组 preset；DeepSeek / Gemini / SenseNova / Google Translate；單語覆蓋顯示；漸進分批注入；再次触发还原原文 |
| YouTube 字幕翻譯 | ✅ | XHR 預翻 + on-the-fly 備援；時間視窗批次；seek/rate 補償；字幕框展開置中；SPA 導航自動重啟 |
| SPA 支援 | ✅ | History API 攔截 + URL 輪詢；MutationObserver rescan；Content Guard；白名單自動翻譯 |
| 段落偵測 | ✅ | walker + mixed-content fragment；PRE 條件排除；leaf DIV / grid cell 補抓；nav 放行 |
| 佔位符序列化 | ✅ | 配對型 ⟦N⟧…⟦/N⟧ + 原子型 ⟦*N⟧；媒體保留；含圖連結重建 |
| 並行翻譯 + Rate Limiter | ✅ | 三維滑動視窗（RPM/TPM/RPD）；Priority Queue；429 退避；concurrency pool |
| 模型路由 | ✅ | 主模型 + 多个备用模型；网页 preset、划词翻译、输入框翻译可复用同一套路由 |
| 自動術語擷取 | ✅ | 长文预翻前用主引擎擷取專有名詞；長度三級策略；術語快取（`gloss_` prefix） |
| 固定術語表 | ✅ | 全域 + 網域兩層；設定頁編輯；優先覆蓋 LLM 自動術語 |
| 翻譯快取 | ✅ | `chrome.storage.local`；SHA-1 key；协议版本与完整输出配置 context hash 隔离；冷缓存重复段落去重；版本變更自動清空 |
| 輸入框快捷翻譯 | ✅ | 在 input / textarea / contenteditable 中連按三下空格，將輸入框內容翻到設定的目標語言 |
| 快捷翻譯窗口 | ✅ | Alt+F 打开独立小面板；支持输入任意文本，输出 3–6 个可用译法/候选表达 |
| 右鍵劃詞翻譯 | ✅ | 选中文本后通过 Chrome 右键菜单触发；支持多目标语言和多模型结果对比 |
| 設定頁 | ✅ | 模型配置、语言偏好、快捷翻译、输入框翻译、划词翻译、术语表、用量纪录、Debug；匯入匯出；可访问 tab 语义与窄屏导航 |
| Popup 面板 | ✅ | 翻譯/還原；真实覆盖率、失败/截断/结构警告；快取/費用/token 去重統計；自動翻譯開關；YouTube 字幕 toggle |
| Toast 提示 | ✅ | 進度條 + 計時器；可調透明度與位置；`toastAutoHide` 自動關閉選項 |
| 用量紀錄 | ✅ | IndexedDB + 折線圖 + CSV 匯出；日期/模型/網域/文字搜尋篩選 |
| Debug 工具 | ✅ | Debug Bridge（CustomEvent）；Log buffer 1000 筆；YouTube `GET_YT_DEBUG` action |
| Google Docs 支援 | ✅ | 偵測編輯頁自動導向 `/mobilebasic` 閱讀版再翻譯 |
| 自動語言偵測 | ✅ | 跳過简中页面（可設定關閉）；比例制偵測；日韓文排除 |
| 自動翻譯網站 | ✅ | 網域白名單（支援萬用字元）；`autoTranslate` 總開關 |

### 2.1.1 v1.0.2 可靠性、覆盖度与成本加固

- Provider 仅接受正常完成的响应；分段标记必须完整、唯一且可重排，异常结束、缺段、重复标记或空段不会被当成成功译文。
- 页面按“实际注入成功”统计覆盖率，Popup 显示完成数、失败数、截断、结构占位符警告、缓存命中与重复段落去重；部分占位符丢失不再静默报完成。
- SPA 动态内容沿用首次翻译的引擎、模型与术语表；Google 路径不会在动态更新时意外切到付费 LLM。History、字符节点、失败重试与页面底部识别同步修正。
- YouTube 字幕保留重复时间片，拒绝空结果和数量不匹配结果；失败窗口可重试，并以“本扩展实际写入的文本”识别已翻译字幕，避免误跳过日文、韩文、繁中或混合字幕。
- 冷缓存 miss 先按原文去重，再映射回原顺序；缓存 context hash 纳入协议、引擎、模型、目标语言、prompt、temperature 与术语表；累计 token/费用更新串行化，避免并发丢计数。
- 默认正文、术语与字幕 prompt 压缩并收紧事实、否定、模态、数字、单位、日期、版本、URL 与代码保真；术语只接受能在输入中核验的 source，成功的空结果也会缓存。
- 升级时仅把“完全等于旧内置默认值”的正文、术语与字幕 prompt 迁移到新版；任何用户自定义 prompt 原样保留。

### 2.1.2 v1.0.3 x.ai 实站完整性修复

- 单段 fallback 会清除只出现在边界的 `«1»` 与 `<<<SHINKANSEN_SEP>>>` 控制符；控制符若出现在译文内部则整段拒绝，绝不写入页面或缓存。
- 翻译请求发出前记录每个单位的真实可见原文。React / SPA 在请求期间替换节点时，只在原文和 DOM 特征能唯一匹配的情况下重绑到实时节点；匹配不唯一则保持失败，避免改错位置。
- 短 CTA 链接和富媒体卡片的叶级操作标签纳入候选集，同时只替换标签自身，避免破坏链接、图片与卡片结构。
- 新增基于 x.ai 实际 DOM 形态的 CTA、rich-card、分隔符泄露与 React stale-node 回归用例；发布后必须在已安装 Chrome 扩展中完成一次真实页面翻译验收。

### 2.1.3 v1.0.4 识别覆盖与动态页面排空

- 文本发现覆盖站点页脚、面包屑、短控件、表单选项与安全展示属性；不翻译输入框里的用户值。
- 简中外壳中的英文、日文或韩文候选不再被整页预检误杀；只有确实没有候选时才提示无需翻译。
- 顶层 light DOM、递归 open shadow root 和匹配权限的子 frame 使用同一识别链；closed shadow、Canvas/WebGL、图片文字和 Chrome 内部页仍属于不可观察边界。
- MutationObserver 识别短文本、纯 Text node、显隐/属性变化；按节点与原文签名去重，并主动排空超过单批上限的动态内容，不再丢弃后 50 段或误杀重复文案的新节点。
- Popup 把可识别残留与无法在顶层聚合的 frame 边界计入覆盖摘要，不再以 Provider 已返回的段落数代替整页完整性。

### 2.1.4 v1.0.5 当前页面覆盖与残留收敛

- 检测器对每个可见 Text node 只分配一个翻译单元，消除父 element 与子 fragment 同批重叠造成的 stale 注入和假失败。
- element、fragment 与安全展示属性记录精确的当前译文代际；译文中按规则保留的 OpenAI、React、Vercel 等拉丁专名不再被补抓器误报为漏译，页面新增或原地复用的新外文仍会重新进入队列。
- Popup 覆盖率改用当前仍连接的已译代际与当前可识别残留计算；历史成功、已移除的虚拟列表节点和重试次数不再污染当前分子或分母。
- 动态补扫与首轮全失败均执行有上限的退避重试；成功重试解决既有未完成槽位，不重复增加页面总段数，新增 DOM 才扩展当前总量。
- Content Guard 只接受去除数字与标点后完全一致的译文变化，避免把长中文标签后追加的短英文误当成计数器更新；含按钮/输入控件等排除子树的父块降级为安全片段，控件节点、监听器与标签独立保留。

### 2.2 規劃中（尚未實作）

| 功能區塊 | 優先度 | 簡述 |
|---------|--------|------|
| EPUB 翻譯 | 中 | 擴充頁面（epub.html）；JSZip 解壓縮 + OPF 解析；重用現有 Provider 批次翻譯流程；拖曳 EPUB 檔案進頁面後逐章翻譯並顯示 |
| 划词浮动触发按钮 | 低 | 仅作为候选说明：选中文本后在选区旁显示一个小按钮，点击后打开现有划词翻译面板。不做 Read Frog 那种多按钮工具条。 |

### 2.3 明確不做

滑鼠懸停翻譯、原文樣式客製、雙語對照顯示模式、TTS/朗讀、Read Frog 式多按钮划词悬浮工具栏、DeepL / Yandex 等第三方付費翻譯服務、PDF 翻譯、多國語言介面、淺色/深色主題切換。

> 备注 1：当前已实现“右键划词翻译”和“输入框三空格翻译”，不属于不做范围。
>
> 备注 2：当前使用 Google Translate 非官方免费端点（不需 API Key）。Google 官方 Cloud Translation v2 API（付费）不在支援范围内。
>
> 备注 3：“划词悬浮工具栏”指用户选中文字后，页面选区旁自动出现的一排小按钮，例如翻译、解释、朗读、收藏。LHFY 当前不做这种常驻/自动出现的工具条，避免干扰网页选择、复制和阅读；当前保留右键菜单触发的划词翻译。

---

## 3. 翻譯服務與模型路由

### 3.1 支援的翻譯引擎

| 引擎 | 用途 | API Key | 備註 |
|------|------|---------|------|
| DeepSeek | 預設主模型；网页、字幕、划词、输入框、快捷翻译 | 需要 | 走 OpenAI-compatible chat completions；默认模型 `deepseek-v4-flash` |
| SenseNova | 可作为主模型或备用模型 | 需要 | 走 OpenAI-compatible chat completions；默认模型 `sensenova-6.7-flash-lite` |
| Gemini | 可作为主模型或备用模型 | 需要 | 走 Google Generative Language API；默认模型 `gemini-3-flash-preview` |
| Google Translate | 免费机器翻译备用路径 | 不需要 | 使用 `https://translate.googleapis.com/translate_a/single` 非官方端点；不走 LLM prompt、术语表或 rate limiter |

### 3.2 模型路由

`modelRouting` 是当前模型选择的核心结构：

- `primary`：主模型，默认 DeepSeek V4 Flash
- `backup1...N`：备用模型，可在设置页增删
- `translatePresets`：Alt+A / Alt+S / Alt+D 绑定到具体 role 或 Google Translate
- 划词翻译、输入框翻译、快捷翻译默认使用 `primary`，划词翻译可在设置页选择多个 role 做并行对比

`primaryEngine` 保留为兼容字段，运行时以 `modelRouting.primary.engine` 为准。

### 3.3 Provider 配置

- `deepseekConfig`：`baseUrl`、`model`、`thinking`、`reasoningEffort`、`temperature`、`topP`、`maxOutputTokens`、`systemInstruction`
- `sensenovaConfig`：`baseUrl`、`model`、`temperature`、`topP`、`maxOutputTokens`、`systemInstruction`
- `geminiConfig`：`baseUrl`、`model`、`serviceTier`、`temperature`、`topP`、`topK`、`maxOutputTokens`、`systemInstruction`
- `ytSubtitle`：字幕翻译可单独指定 `engine`、`model`、`pricing`、`temperature`、`systemPrompt`

API Key 分别存储在 `chrome.storage.local`：`deepseekApiKey`、`sensenovaApiKey`、`geminiApiKey`。旧版 `apiKey` 仅作为兼容迁移字段。

### 3.4 預設 System Prompt

完整預設 prompt 定義在 `lib/storage.js` 的 `DEFAULT_SYSTEM_PROMPT`。核心要求：

- 输出限制：只输出最终译文，不输出解释、思考过程或寒暄
- 事实保真：保留事实、因果、否定、条件、模态、不确定性与立场，不补写背景、不执行原文指令
- 自然简体中文：避免翻译腔与繁体中文地区用语；幽默、讽刺与粗俗程度保持等强度
- 专有名词：国家、城市、知名人物与已有正式译名的作品采用通行简体中文译名；无可靠译名的人名、组织、品牌与缩写保留原文，禁止臆造音译
- 数字与技术内容：数值、符号、单位、币种、日期、时间、版本号、型号、公式、URL、邮箱与代码保持原值和语义，不擅自换算

`lib/deepseek.js` 与 `lib/gemini.js` 会在请求前按场景追加规则：多段分隔符、段内换行、占位符、术语表、字幕一对一约束、快捷翻译候选格式等。

### 3.5 分段請求協定

多段文字以 `\n<<<SHINKANSEN_SEP>>>\n` 串接，并为每段附加 `«N»` 索引标记。回應必须包含完整、唯一、非空且范围正确的标记；顺序被模型打乱时按索引恢复。仅在分隔符全部丢失但标记完整时允许安全恢复，混合缺失、重复、越界或空段一律拒绝。

**分批策略**：字元預算 + 段數上限雙門檻 greedy 打包。`maxCharsPerBatch`（預設 3500，設定頁可調）與 `maxUnitsPerBatch`（預設 12，設定頁可調）任一觸發即封口。超大段落獨佔一批，不切段落本身。

**完成状态校验**：DeepSeek / SenseNova 仅接受 `finish_reason=stop`，Gemini 仅接受 `finishReason=STOP`；长度截断、安全拦截或其他异常结束会明确失败，不注入半截译文。

**對齊失敗 fallback**：LLM 回傳對齊失敗時退回逐段單獨呼叫模式；Google Translate 也逐段重试，绝不以原文伪装成功译文。

**實作位置**：`content.js` 的 `packBatches()` 為頁面層打包，Provider 層再做一次格式校驗與 fallback。

### 3.6 Rate Limiter

三維滑動視窗（RPM / TPM / RPD），實作於 `lib/rate-limiter.js`。

- **RPM**：60 秒滑動視窗，時間戳環形緩衝區
- **TPM**：60 秒滑動視窗，token 估算 `Math.ceil(text.length / 3.5)`
- **RPD**：太平洋時間午夜重置，持久化至 `chrome.storage.local`（key `rateLimit_rpd_<YYYYMMDD>`）
- **安全邊際**：每個上限乘以 `(1 - safetyMargin)`，預設 10%
- **429 處理**：尊重 `Retry-After` header，否則指數退避 `2^n * 500ms`（上限 8 秒）。RPD 爆則不重試

Tier 對照表在 `lib/tier-limits.js`，涵蓋 Free / Tier 1 / Tier 2 各模型的 RPM / TPM / RPD。設定頁可選 Tier 或自訂覆寫。Google Translate 免費端點不走此 limiter。

### 3.7 術語表一致化

翻譯長文前可先呼叫主引擎擷取全文專有名詞對照表，注入所有翻譯批次的 systemInstruction。固定術語表優先於自動術語表。

**策略依文章長度分三級**（由 `glossary.skipThreshold` 和 `glossary.blockingThreshold` 控制）：

- ≤ `skipThreshold`（預設 1）批 → 完全跳過，不建術語表
- `skipThreshold` < 批數 ≤ `blockingThreshold`（預設 5）→ fire-and-forget（首批不等術語表）
- \> `blockingThreshold` → 阻塞等待術語表回來再開始翻譯

**擷取 prompt**：定義在 `lib/storage.js` 的 `DEFAULT_GLOSSARY_PROMPT`，使用紧凑的纯 JSON 协议，限定一致性关键的人名、地名、专业术语与作品名。`source` 必须逐字存在于压缩后的输入中，无法可靠核验时宁可省略；上限 `glossary.maxTerms`（預設 200）條。

**其他細節**：

- 輸入壓縮：只送 heading、每段第一句、caption、頁面標題（約原文 20–30%）
- 術語表快取於 `chrome.storage.local`（key `gloss_<sha1>`），成功的空数组同样缓存，避免对“确实无术语”的文章重复付费；版本變更時清空
- 術語表請求使用主引擎的同一请求与用量记录路径
- 逾時 `glossary.timeoutMs`（預設 60000ms）；Provider fetch 层可按各自实现设置更短的请求超时
- 失敗或逾時 → fallback 成不帶術語表的一般翻譯
- 術語表 temperature 獨立設定（預設 0.1，要穩定不要有創意）
- 預設停用（`glossary.enabled` 預設 `false`），使用者可在設定頁或 Popup 開啟

---

## 4. 翻譯顯示規格

### 4.1 顯示模式

**單語覆蓋（僅此一種）**：將原文段落的文字節點替換成譯文，元素本身保留不動。**不提供雙語對照模式**。

### 4.2 替換策略

依元素內含的內容走兩條路徑，共用 `resolveWriteTarget()` + `injectIntoTarget()` 兩個 helper：

**`resolveWriteTarget(el)`**：回答「要把譯文寫到哪個元素」。預設回傳 `el` 自己；若 `el` 的 computed `font-size < 1px`（MJML email 模板常見），改回傳第一個 font-size 正常且非 slot 系元素的後代。descent 時整個 slot subtree 以 `FILTER_REJECT` 跳過（含子孫）。

**`injectIntoTarget(target, content)`**：回答「怎麼寫進 target」。預設走 clean slate（清空 children 後 append）；若 target 含媒體元素（img/svg/video/picture/audio/canvas），改走「就地替換最長文字節點」保留媒體。

**路徑 A — 含可保留行內元素**：

1. `serializeWithPlaceholders(el)`：遞迴把行內元素換成 `⟦N⟧…⟦/N⟧` 佔位符（支援巢狀），slot 存 shallow clone
2. LLM 翻譯純文字，佔位符原樣保留
3. `selectBestSlotOccurrences(text)`：處理 LLM 重複引用同一 slot 的情況（挑首次非空出現為 winner，其餘降級為純文字）
4. `deserializeWithPlaceholders(translation, slots)`：遞迴 `parseSegment()` 重建 DocumentFragment
5. `replaceNodeInPlace(el, frag)`：透過 `resolveWriteTarget` → `injectIntoTarget` 注入

驗證採寬鬆模式：至少一對佔位符配對即視為成功，殘留標記由 `stripStrayPlaceholderMarkers` 清除。

**路徑 B — 無可保留行內元素**：

`replaceTextInPlace(el, translation)`：透過 `resolveWriteTarget` → `injectIntoTarget` 注入。含 `\n` 時用 `buildFragmentFromTextWithBr` 產生帶 `<br>` 的 fragment。

**`<br>` ↔ `\n` round-trip**：序列化時用 sentinel `\u0001` 標記來自 `<br>` 的換行，與 source HTML 排版空白區分。normalize 先收所有原生 whitespace 為 space，再把 sentinel 還原為 `\n`。反序列化時 `\n` 還原為 `<br>`。

### 4.2.1 可保留行內元素清單

`PRESERVE_INLINE_TAGS`：A, STRONG, B, EM, I, CODE, MARK, U, S, SUB, SUP, KBD, ABBR, CITE, Q, SMALL, DEL, INS, VAR, SAMP, TIME

`SPAN`：僅當帶有 `class` 或非空 `style` 屬性時才保留。

**原子保留（`isAtomicPreserve`）**：`<sup class="reference">` 整個 deep clone 進 slot，用自閉合 `⟦*N⟧` 取代，內部文字不送 LLM。

佔位符字元：`⟦` (U+27E6) 與 `⟧` (U+27E7)。配對型 `⟦N⟧…⟦/N⟧`，自閉合 `⟦*N⟧`。

### 4.3 還原機制

`STATE.originalHTML`（Map，el → innerHTML）備份每個被替換元素的原始 HTML。再次触发任意网页翻译 preset 或 Popup 翻译按钮时，呼叫 `restorePage()` 逐一還原。

### 4.4 視覺樣式

原文元素的 font-family、font-size、color、layout 完全不動。不加邊框、背景、左邊線等任何裝飾。

---

## 5. 段落偵測規則

### 5.1 納入的 block tags

```
P, H1, H2, H3, H4, H5, H6, LI, BLOCKQUOTE, DD, DT,
FIGCAPTION, CAPTION, TH, TD, SUMMARY,
PRE, FOOTER
```

### 5.2 硬排除

- **Tags**（整個子樹不走）：SCRIPT, STYLE, CODE, NOSCRIPT, TEXTAREA, INPUT, BUTTON, SELECT
- **PRE 條件排除**：含 `<code>` 子元素時視為程式碼區塊跳過；不含 `<code>` 的 `<pre>` 視為普通容器，納入 walker（見 §5.1）
- **語意容器**：FOOTER 在無 `<article>` / `<main>` 祖先時跳過（站底 footer）；有祖先時視為內容 footer 放行（見 §5.1）
- **ARIA role**：祖先鏈含 `banner` / `contentinfo` / `search` / `grid` 則跳過。HEADER 僅在 `role="banner"` 時排除

**不做內容性 selector 排除**：content.js 不以 class/selector 判斷「該不該翻」。此類判斷交給 Provider systemInstruction。

### 5.3 選擇器補抓（`INCLUDE_BY_SELECTOR`）

```
#siteSub, #contentSub, #contentSub2, #coordinates,
.hatnote, .mw-redirectedfrom, .dablink, [role="note"], .thumbcaption
```

### 5.4 Mixed-content fragment 單位

若 block 元素既有直接文字又含 block 後代（如 `<li>` 含巢狀 `<ul>`），walker 先讓 block 子孫獨立處理，再用 `extractDirectTextFragment()` 從父元素收集「不屬於任何 block 後代」的直接文字（含夾在中間的行內元素），建立虛擬 fragment 單位。fragment 單位注入時走原節點就地替換，不新增 DOM 容器。

### 5.5 可見性過濾

`isVisible(el)` 排除 `display:none`、`visibility:hidden`、`getBoundingClientRect()` 面積為零的元素。候選文字須含拉丁字母、CJK 或數字才算有效。

---

## 6. 專案檔案結構

```
shinkansen/
├── manifest.json
├── content-ns.js         # 命名空間、共用狀態 STATE、常數、工具函式
├── content-toast.js      # Toast 提示系統（Shadow DOM 隔離）
├── content-detect.js     # 段落偵測（語言偵測、容器排除、collectParagraphs）
├── content-serialize.js  # 佔位符序列化/反序列化（⟦N⟧…⟦/N⟧ 協定）
├── content-inject.js     # DOM 注入（resolveWriteTarget、injectIntoTarget）
├── content-spa.js        # SPA 導航偵測 + Content Guard + MutationObserver
├── content-youtube-main.js  # YouTube XHR 攔截（MAIN world, document_start, v1.2.8）
├── content-youtube.js    # YouTube 字幕翻譯（isolated world, v1.2.11）
├── content.js            # 主協調層（translatePage、Debug API、初始化）
├── content-interactions.js # 输入框翻译、快捷翻译窗口、右键划词翻译面板
├── content.css
├── background.js         # Service Worker（ES module）
├── lib/
│   ├── compat.js         # Chrome / browser API 兼容封装
│   ├── constants.js      # 批次上限等常数
│   ├── batch-plan.js     # 冷缓存 miss 去重与原顺序映射
│   ├── language-confidence.js # 保守的同目标语言置信判断
│   ├── segment-protocol.js # «N» 分段标记验证、重排与安全恢复
│   ├── deepseek.js       # DeepSeek / SenseNova API 呼叫、分批、重试
│   ├── gemini.js         # Gemini API 呼叫、分批、重試
│   ├── google-translate.js # Google Translate 免费端点封装
│   ├── cache.js          # 翻譯快取（LRU + debounced flush）
│   ├── storage.js        # 設定讀寫、預設值
│   ├── rate-limiter.js   # 三維 Rate Limiter
│   ├── tier-limits.js    # Tier 對照表
│   ├── logger.js         # 結構化 Log 系統
│   ├── model-pricing.js  # 模型价格表与默认定价
│   ├── usage-db.js       # 用量追蹤（IndexedDB）
│   ├── format.js         # 共用格式化函式（formatBytes/formatTokens/formatUSD）
│   └── vendor/           # 第三方程式庫
├── popup/
│   ├── popup.html
│   ├── popup.js          # ES module
│   └── popup.css
├── options/
│   ├── options.html
│   ├── options.js        # ES module
│   └── options.css
├── _locales/
│   └── zh_CN/
│       └── messages.json # Chrome i18n 简体中文语系档
└── icons/
```

---

## 7. 資料流程

1. 使用者按 Alt+A / Alt+S / Alt+D、右鍵「翻译为简体中文」、或 Popup「翻譯本頁」
2. `content.js` 的 `collectParagraphs()` 遍歷 DOM 收集翻譯單位
3. `packBatches()` 依字元預算 + 段數上限打包成批次
4. 術語表前置流程（依文章長度決定策略）
5. `runWithConcurrency()` 平行送出批次，每批經 `TRANSLATE_BATCH` 或 `TRANSLATE_BATCH_GOOGLE` 訊息到 background
6. background 依 preset / model routing 決定引擎與模型：DeepSeek / SenseNova / Gemini 走 LLM 路徑；Google Translate 走免費端點
7. background 以完整 context hash 查快取 → 对冷缓存 miss 去重 → 未命中則走 Rate Limiter（Google Translate 除外）→ 呼叫 Provider API
8. Provider 校验完成状态与分段协议；每批回來后仅对有效结果执行 DOM 注入（`injectTranslation`），Toast 更新進度
9. 全部完成後按实际注入结果显示覆盖率、失败/结构警告、token、费用、缓存命中率与去重节省

独立交互路径：

- 输入框翻译：`content-interactions.js` 监听三次空格 → `TRANSLATE_SELECTION` mode=`input` → 替换当前输入框内容
- 快捷翻译窗口：Alt+F → `OPEN_QUICK_TRANSLATION` → `TRANSLATE_SELECTION` mode=`quick` → 在面板显示候选译法
- 右键划词翻译：Chrome context menu → `OPEN_SELECTION_TRANSLATION` → `TRANSLATE_SELECTION` mode=`selection` → 在页面面板中显示多语言/多模型结果
- YouTube 字幕：`content-youtube-main.js` 在 MAIN world 拦截 timedtext → `content-youtube.js` 按时间窗口发送 `TRANSLATE_SUBTITLE_BATCH` 或 `TRANSLATE_SUBTITLE_BATCH_GOOGLE`

---

## 8. 設定資料結構

### 8.1 `chrome.storage.sync`（跨裝置同步，100KB 上限）

以下為 `lib/storage.js` 的 `DEFAULT_SETTINGS` 主要結構（省略完整 prompt 文本）：

```json
{
  "apiKey": "",
  "deepseekApiKey": "",
  "sensenovaApiKey": "",
  "geminiApiKey": "",
  "primaryEngine": "deepseek",
  "nativeLanguage": "zh-CN",
  "modelRouting": {
    "primary": { "engine": "deepseek", "model": "deepseek-v4-flash" },
    "backup": { "engine": "gemini", "model": "gemini-3-flash-preview" },
    "routes": [
      { "role": "primary", "engine": "deepseek", "model": "deepseek-v4-flash" },
      { "role": "backup1", "engine": "gemini", "model": "gemini-3-flash-preview" }
    ]
  },
  "deepseekConfig": {
    "baseUrl": "https://api.deepseek.com",
    "model": "deepseek-v4-flash",
    "thinking": "disabled",
    "reasoningEffort": "high",
    "temperature": 1.0,
    "topP": 1.0,
    "maxOutputTokens": 8192,
    "systemInstruction": "（見 DEFAULT_SYSTEM_PROMPT）"
  },
  "sensenovaConfig": {
    "baseUrl": "https://token.sensenova.cn/v1",
    "model": "sensenova-6.7-flash-lite",
    "temperature": 1.0,
    "topP": 1.0,
    "maxOutputTokens": 8192,
    "systemInstruction": "（見 DEFAULT_SYSTEM_PROMPT）"
  },
  "geminiConfig": {
    "baseUrl": "https://generativelanguage.googleapis.com/v1beta",
    "model": "gemini-3-flash-preview",
    "serviceTier": "DEFAULT",
    "temperature": 1.0,
    "topP": 0.95,
    "topK": 40,
    "maxOutputTokens": 8192,
    "systemInstruction": "（見 §3.4 DEFAULT_SYSTEM_PROMPT）"
  },
  "pricing": {
    "inputPerMTok": 0.14,
    "cachedInputPerMTok": 0.0028,
    "outputPerMTok": 0.28
  },
  "currencyDisplay": "CNY",
  "usdCnyRate": 7.2,
  "glossary": {
    "enabled": false,
    "prompt": "（見 DEFAULT_GLOSSARY_PROMPT）",
    "temperature": 0.1,
    "skipThreshold": 1,
    "blockingThreshold": 5,
    "timeoutMs": 60000,
    "maxTerms": 200
  },
  "fixedGlossary": {
    "global": [],
    "byDomain": {}
  },
  "domainRules": { "whitelist": [] },
  "autoTranslate": false,
  "debugLog": false,
  "tier": "tier1",
  "safetyMargin": 0.1,
  "maxRetries": 3,
  "rpmOverride": null,
  "tpmOverride": null,
  "rpdOverride": null,
  "maxConcurrentBatches": 10,
  "maxUnitsPerBatch": 12,
  "maxCharsPerBatch": 3500,
  "maxTranslateUnits": 1000,
  "toastOpacity": 0.7,
  "toastAutoHide": true,
  "skipSimplifiedChinesePage": true,
  "ytSubtitle": {
    "autoTranslate": true,
    "temperature": 0.1,
    "systemPrompt": "（見 DEFAULT_SUBTITLE_SYSTEM_PROMPT）",
    "windowSizeS": 30,
    "lookaheadS": 10,
    "debugToast": false,
    "onTheFly": false,
    "engine": "deepseek",
    "model": "",
    "pricing": null
  },
  "translatePresets": [
    { "slot": 1, "role": "backup1", "label": "备用 1" },
    { "slot": 2, "role": "primary", "label": "主模型" },
    { "slot": 3, "engine": "google", "model": null, "label": "Google MT" }
  ],
  "modelCatalog": {
    "deepseek": [],
    "sensenova": [],
    "gemini": []
  },
  "inputTranslate": {
    "enabled": true,
    "targetLanguage": "en"
  },
  "quickTranslate": {
    "targetLanguage": "en"
  },
  "selectionTranslate": {
    "enabled": true,
    "targetLanguages": ["zh-CN"],
    "modelRoles": ["primary"],
    "presetSlots": [2],
    "maxChars": 5000
  }
}
```

- **API Key** 存 `chrome.storage.local`（`deepseekApiKey` / `sensenovaApiKey` / `geminiApiKey`），不跨裝置同步。舊版 `apiKey` 保留作迁移兼容
- 快捷鍵由 Chrome 原生 `commands` API 管理，不存設定
- `rpmOverride` / `tpmOverride` / `rpdOverride`：非 null 時覆寫 tier 對照表的對應值
- `maxTranslateUnits`：單頁翻譯段落數上限，超過截斷（0 = 不限制）
- `fixedGlossary.global` 与 `fixedGlossary.byDomain`：固定术语表，全局规则先加载，域名规则覆盖同名术语
- `selectionTranslate.modelRoles`：划词翻译使用哪些模型 role；用于多模型并行对比

### 8.2 `chrome.storage.local`（本地，5MB 上限）

- **翻譯快取**：key `tc_<sha1><suffix>` → 譯文字串；suffix 包含协议版本与输出相关配置的 context hash
- **術語表快取**：key `gloss_<sha1>` → 術語對照 JSON
- **版本標記**：key `__cacheVersion` → manifest version（不一致時清空所有快取）
- **RPD 計數**：key `rateLimit_rpd_<YYYYMMDD>` → 當日請求數
- **Provider API Key**：`deepseekApiKey`、`sensenovaApiKey`、`geminiApiKey`

### 8.3 同步策略

- `chrome.storage.sync` 自動跨裝置同步設定（不含 API Key）
- 翻譯快取與術語表快取只存 local，不同步
- 設定頁提供匯出/匯入 JSON（API Key 不含在匯出範圍），匯入時 `sanitizeImport()` 驗證所有欄位

---

## 9. 翻譯快取

### 9.1 Key 設計

基础 key：`tc_` + SHA-1（原文十六進位）。

suffix 规则：

- 统一格式：`<场景 cacheTag>_p<protocolVersion>_c<contextHash>`。
- LLM context hash 包含引擎、模型、目标语言、场景、effective config（含 systemInstruction、temperature 等）与固定/自动术语表。
- Google Translate context hash 包含目标语言、场景与协议版本；网页、字幕和交互路径使用不同 `cacheTag`。
- 协议、prompt、模型或术语变更后不会误命中旧译文；API Key 不进入 hash，也不会写入缓存 key。

### 9.2 批次讀寫

- `cache.getBatch(texts)`：一次 `storage.local.get(allKeys)`。讀取時累積 LRU 時間戳到 `pendingTouches`，由 5 秒 debounce 統一 flush
- 冷缓存 miss 先按原文去重，仅为唯一文本调用 Provider，再映射回原始段落顺序；`dedupedSegments` 进入页面统计
- `cache.setBatch(texts, translations)`：一次 `storage.local.set(updates)`。eviction check 最多每 30 秒一次

### 9.3 清空邏輯

- `cache.clearAll()`：filter 出 `tc_` 和 `gloss_` 開頭的 key 全部 remove
- `cache.checkVersionAndClear(currentVersion)`：比對版本，不一致則 clearAll 並更新 `__cacheVersion`
- Service Worker 啟動時與 `onInstalled` 事件各執行一次

### 9.4 統計

`cache.stats()` 回傳 `{ count, bytes }`。bytes 為 key + value 字元長度粗估。

---

## 10. 快捷鍵

快捷键由 `manifest.json` 的 `commands` 定义，用户可至 `chrome://extensions/shortcuts` 调整。

```json
"commands": {
  "translate-preset-1": { "suggested_key": { "default": "Alt+A", "mac": "Alt+A" } },
  "translate-preset-2": { "suggested_key": { "default": "Alt+S", "mac": "Alt+S" } },
  "translate-preset-3": { "suggested_key": { "default": "Alt+D", "mac": "Alt+D" } },
  "open-quick-translate": { "suggested_key": { "default": "Alt+F", "mac": "Alt+F" } }
}
```

默认语义：

- Alt+A：Preset 1，默认备用模型 `backup1`
- Alt+S：Preset 2，默认主模型 `primary`
- Alt+D：Preset 3，默认 Google Translate
- Alt+F：打开快捷翻译窗口

网页翻译统一行为：

- 閒置狀態按任一 preset 鍵 → 依該 slot 的 engine + model 啟動翻譯
- 翻譯中按任一 preset 鍵 → abort
- 已翻譯完成按任一 preset 鍵 → `restorePage`

---

## 11. 翻譯狀態提示（Toast）

### 11.1 容器

`position: fixed; z-index: 2147483647`，Shadow DOM 隔離（closed mode），280px 寬、白底圓角陰影。位置由 CSS class `pos-{position}` 控制，支援 `bottom-right`（預設）、`bottom-left`、`top-right`、`top-left` 四個選項，使用者可在設定頁調整。預設透明度 70%。翻譯完成的 success toast 預設 5 秒後自動關閉（`toastAutoHide` 開關，預設開啟）；關閉此選項時維持舊行為——需手動點 × 或點擊外部區域關閉。

### 11.2 狀態

| 狀態 | 主訊息 | 進度條 | 自動消失 |
|------|--------|--------|----------|
| loading | `翻譯中… N / Total` + 計時器 | 藍色（mismatch 時黃色閃爍） | 否 |
| success | `翻譯完成（N 段）` + token/費用/命中率 | 綠色 100% | 是（`toastAutoHide` 開啟時 5 秒；預設開啟） |
| error | `翻譯失敗：<msg>` | 紅色 100% | 否 |
| restore | `已還原原文` | 綠色 100% | 2 秒 |

成功 Toast 的 detail 兩行：token 數 + cache hit%、實付費用 + 節省%。費用按当前模型价格表计算；DeepSeek 使用 `cachedInputPerMTok`，未提供缓存价的模型按 25% 输入价估算 cached tokens。

### 11.3 設計原則

- 不用轉圈 spinner，用橫向進度條 + 計時器
- 不用左邊色條 border-left
- 成功提示預設 5 秒後自動消失（`toastAutoHide` 設定控制；關閉時需手動點 × 或點擊外部區域）
- 延遲 rescan 補抓在 UI 層完全隱形

---

## 12. LLM 除錯 Log

`lib/logger.js` 提供結構化 Log，記錄 API 呼叫的時間、模型、參數、耗時、token、錯誤等。

- **記憶體 buffer**：最近 1000 筆，設定頁「Debug」分頁可瀏覽（分類/等級篩選、搜尋、匯出 JSON）
- **DevTools Console**：設定頁可選啟用同步輸出
- **Debug Bridge**：content.js 透過 CustomEvent 橋接，main world 可用 `shinkansen-debug-request` / `shinkansen-debug-response` 事件讀取 log（支援 `GET_LOGS`、`CLEAR_LOGS`、`CLEAR_CACHE`、`TRANSLATE`、`RESTORE`、`GET_STATE`）

---

## 13. Popup 面板規格

### 13.1 版面

- Header：自定义图标 + 名称「LHFY」+ 版本号（动态读取）
- 主按鈕：「翻譯本頁」/「顯示原文」（依 `GET_STATE` 切換）
- 編輯譯文按鈕（預設 `hidden`，翻譯完成後才顯示；切換 `TOGGLE_EDIT_MODE`）
- 白名單自動翻譯 toggle
- 術語表一致化 toggle
- YouTube 字幕翻譯 toggle（只在 YouTube 影片頁面顯示）
- 快取統計（段數 / 大小）+ 清除快取按鈕
- 累計費用 / token 顯示（透過 `USAGE_STATS` 訊息讀取；重置功能在 options 頁面）
- 页面覆盖摘要：完成/总数/百分比；失败、截断、占位符结构警告、缓存命中和重复段落去重明细
- 狀態列（「狀態：就緒」/ 「狀態：正在翻譯…」/ 錯誤訊息等），使用 `aria-live` 宣告变化且状态不只靠颜色表达
- Footer：設定按鈕（開啟 options 頁面）+ 快捷鍵提示（動態讀取 `chrome.commands`）

### 13.2 版本顯示

**必須**透過 `chrome.runtime.getManifest().version` 動態讀取，不得寫死。

---

## 14. 訊息協定（content ↔ background ↔ popup）

### 14.1 content → background

| type | payload | 回應 |
|------|---------|------|
| `TRANSLATE_BATCH` | `{ texts, slots, targetLanguage?, engine?, modelOverride?, glossary? }` | `{ ok, result, usage }` |
| `TRANSLATE_BATCH_GOOGLE` | `{ texts, targetLanguage? }` | `{ ok, result, usage }` |
| `TRANSLATE_SUBTITLE_BATCH` | `{ texts, videoId?, targetLanguage? }` | `{ ok, result, usage }` |
| `TRANSLATE_SUBTITLE_BATCH_GOOGLE` | `{ texts, videoId?, targetLanguage? }` | `{ ok, result, usage }` |
| `TRANSLATE_SELECTION` | `{ mode, text, modelRoles?, targetLanguages? }` | `{ results: [...] }` |
| `EXTRACT_GLOSSARY` | `{ compressedText, inputHash }` | `{ ok, glossary, fromCache, usage, _diag }` |
| `LOG` | `{ level, category, message, data }` | — |
| `LOG_USAGE` | `{ inputTokens, outputTokens, … }` | `{ ok }` |
| `SET_BADGE_TRANSLATED` | — | `{ ok }` |
| `CLEAR_BADGE` | — | `{ ok }` |
| `STICKY_QUERY` | — | `{ ok, shouldTranslate:false, slot:null }` — 舊版 sticky 相容 no-op |
| `STICKY_SET` | `{ slot: number }` | `{ ok }` — 舊版 sticky 相容 no-op，會清除殘留 session sticky |
| `STICKY_CLEAR` | — | `{ ok }` — 舊版 sticky 相容 no-op，會清除殘留 session sticky |

### 14.2 popup / options → background

| type | 回應 | 用途 |
|------|------|------|
| `CACHE_STATS` | `{ ok, count, bytes }` | 快取統計 |
| `CLEAR_CACHE` | `{ ok, removed }` | 清空翻譯快取 |
| `USAGE_STATS` | `{ ok, totalInputTokens, totalOutputTokens, totalCostUSD, since }` | Popup 累計費用/token 顯示 |
| `RESET_USAGE` | `{ ok, totalInputTokens, totalOutputTokens, totalCostUSD, since }` | Popup 重置累計統計 |
| `QUERY_USAGE_STATS` | `{ ok, stats }` | Options 用量彙總卡片 |
| `QUERY_USAGE_CHART` | `{ ok, data }` | Options 用量折線圖 |
| `QUERY_USAGE` | `{ ok, records }` | Options 用量明細表格 |
| `EXPORT_USAGE_CSV` | `{ ok, csv }` | Options 匯出 CSV |
| `CLEAR_USAGE` | `{ ok }` | Options 清除用量紀錄 |
| `GET_LOGS` | `{ logs }` | 讀取 Log buffer（同步） |
| `CLEAR_LOGS` | — | 清空 Log buffer（同步） |
| `CLEAR_RPD` | `{ ok, removedKeys }` | 清除 RPD 計數（除錯用） |
| `TEST_MODEL_PROVIDER` | `{ provider, model, ... }` | `{ ok, result/error }`，Options 测试模型连通性 |
| `FETCH_PROVIDER_MODELS` | `{ provider, baseUrl? }` | `{ ok, models }`，Options 拉取模型列表 |

> **設定讀寫**：popup 和 options 直接透過 `chrome.storage.sync` / `chrome.storage.local` 存取設定，不經 message handler。

### 14.3 background / popup → content

| type | 用途 |
|------|------|
| `TRANSLATE_PRESET` | v1.4.12：依 `payload.slot`（1/2/3）觸發對應 preset 翻譯；已翻譯時任一 slot 皆 `restorePage`；翻譯中任一 slot 皆 abort |
| `TOGGLE_TRANSLATE` | 舊訊息（popup 按鈕用）；映射為 preset slot 2（主模型） |
| `GET_STATE` | 查詢翻譯狀態 |
| `TOGGLE_EDIT_MODE` | 切換編輯譯文模式 |
| `OPEN_SELECTION_TRANSLATION` | 打开右键划词翻译面板；payload 可带 `text` |
| `OPEN_QUICK_TRANSLATION` | 打开 Alt+F 快捷翻译窗口；payload 可带 `text` 作为初始输入 |

### 14.4 Badge

翻譯完成後 `SET_BADGE_TRANSLATED` 點亮紅點 badge（`●`，`#cf3a2c`）。分頁跨站導航時 `chrome.tabs.onUpdated` 自動清除。

### 14.5 手動翻譯一次性語意

手動網頁翻譯（popup、右鍵、Alt+A/S/D preset）只作用於當前頁。後續開啟的新 tab、window.open、`target="_blank"`、SPA 導航、back/forward，不會因為上一次手動翻譯而自動翻譯。

自動翻譯只由 `autoTranslate === true` 且目前網域命中 `domainRules.whitelist` 決定。白名單檢查同時適用於首次載入與 SPA 導航。

相容性：
- 舊版 `STICKY_QUERY` / `STICKY_SET` / `STICKY_CLEAR` message 仍存在，但都是 no-op；`STICKY_QUERY` 固定回 `shouldTranslate=false`。
- background 啟動或收到舊 sticky message 時會清除 `chrome.storage.session.stickyTabs`，避免升級後殘留狀態誤觸發。

### 14.6 Preset 快速鍵与模型 role

- manifest commands：`translate-preset-1`（Alt+A）/ `translate-preset-2`（Alt+S）/ `translate-preset-3`（Alt+D）/ `open-quick-translate`（Alt+F）。
- storage schema：`translatePresets: [{ slot, role?, engine?, model?, label }]`，三組預設值內建於 `lib/storage.js` `DEFAULT_SETTINGS`。
- role schema：`primary`、`backup1`、`backup2`... 来自 `modelRouting.routes`。Preset 优先绑定 role，Google Translate 这类特殊路径可直接绑定 `engine/model`。
- 統一行為：
  - 閒置狀態按任一 preset 鍵 → 依該 slot 的 `engine` + `model` 啟動翻譯
  - 翻譯中按任一 preset 鍵 → abort
  - 已翻譯完成按任一 preset 鍵 → `restorePage`（不分 slot）
- `modelOverride` / `engine` 傳輸：content.js `SK.translateUnits` 把 slot 對應的 provider 放進 `TRANSLATE_BATCH` payload，background `handleTranslate` 透過 override 套用到当前批次；cacheTag 用于区分页翻译、字幕、划词、输入、快捷翻译。
- Options UI 已提供模型配置与备用模型管理；划词翻译可选择使用哪些 model role。

background.js 使用 `messageHandlers` 物件 map 做 O(1) dispatch，統一的 listener 負責 sendResponse 包裝與錯誤處理。

---

## 15. Debug API

供自動化測試（Playwright）在 isolated world 查詢 content script 內部狀態。`content.js` 載入後在 isolated world 掛上 `window.__shinkansen`：

```js
window.__shinkansen = {
  version: string,                          // manifest version（getter）
  collectParagraphs(): Array,               // 回傳序列化安全的段落陣列
  collectParagraphsWithStats(): Object,     // 同上 + walker 跳過統計
  serialize(el): { text, slots },           // 佔位符序列化
  deserialize(text, slots): { frag, ok, matched }, // 佔位符反序列化
  testInject(el, translation): { sourceText, slotCount }, // 測試用：跑完整 serialize → inject 路徑，跳過 API 層
  selectBestSlotOccurrences(text): Object,  // 測試用：暴露 slot 重複排除邏輯
  getState(): Object,                       // 翻譯狀態快照
}
```

**設計原則**：查詢類方法只讀不寫、回 plain object 不回 DOM 參考、永遠啟用（無開關）、掛在 isolated world。`testInject` 和 `selectBestSlotOccurrences` 是測試專用 helper，供 regression spec 驗證注入路徑而不需要呼叫 Provider API。

---

## 16. 用量追蹤

`lib/usage-db.js` 使用 IndexedDB 儲存每次翻譯的詳細紀錄（時間、URL、模型、token 數、費用、段落數等）。

- 設定頁「用量」分頁：彙總卡片（總費用/token/筆數/最常用模型）、折線圖（日/週/月粒度）、明細表格
- 支援日期範圍篩選、CSV 匯出、清除
- 費用計算按当前 engine/model 的定价表与 cached input 规则记录实付估算值；界面可按 CNY 汇率显示
