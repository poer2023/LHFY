# LHFY UI Acceptance Contract

## 2026-08-27：模型页实时显示主备路由

### Scope

- Target: 设置页「模型」中四个供应商标题的角色与模型提示。
- User job: 不离开模型页即可看清当前真正的主模型与备用顺序，不把安装默认值或旧静态文案误认为实时路由。
- Files: `shinkansen/options/options.html`、`options.js`、`options.css`、版本与对应 UI 测试；不修改已保存的 API Key、模型路由、用量历史或新安装默认路由。

### Information Contract

- 当前主供应商显示「当前主模型」与实际模型 ID；当前配置为 `智谱 / glm-5.3-flash` 时，智谱卡片必须显示这一状态。
- 已加入路由的其他供应商按真实顺序显示「备用 N」与实际模型 ID；当前 DeepSeek 必须显示「备用 1 / deepseek-v4-flash」。
- 未加入路由的供应商显示「未配置」与中性的服务说明；不得再把 DeepSeek 或 Gemini 的角色写死为「默认」「主翻译引擎」或「备用」。
- 在常规设置中调整主备路由时，模型页状态立即同步；保存与刷新后保持一致。
- 源码新安装/恢复默认仍为 `DeepSeek / deepseek-v4-flash`，本轮只消除“安装默认”和“当前主模型”的文案混淆。

### Verification

- Real Chrome: Reload 后模型页显示智谱为当前主模型、DeepSeek 为备用 1；常规设置仍显示同一路由，Key 保持已填写且全程不读取明文。
- Automated: 在扩展上下文预置智谱主路由后，断言四个供应商标题按实际主备状态渲染，且页面不存在旧的 DeepSeek 静态默认文案。
- Visual: 桌面与 390px 设置页无水平溢出，状态标签不换行挤压标题。
- Commands:

```bash
npx playwright test test/ui-extension-pages.spec.js
npm run test:jest
npm run test:unit
npm run test:regression
npm run package:extension
git diff --check
```

### Done Means

- [x] 智谱卡片准确显示当前主模型 `glm-5.3-flash`。
- [x] DeepSeek 卡片准确显示备用 1，而不是默认主引擎。
- [x] 主备调整、保存与刷新后的状态一致。
- [x] 桌面/移动视觉证据、自动化测试、安装包、本机 Reload 与 GitHub 发布完成。

## 2026-08-27：YouTube 字幕跟随主模型

### Scope

- Target: 设置页「YouTube 字幕 → 翻译引擎」、字幕请求路由与用量记录。
- User job: 主模型选择「智谱 / glm-5.3-flash」后，YouTube 字幕默认使用同一路由；无需再配置第二次，也不改动已保存的 API Key。
- Files: `shinkansen/lib/storage.js`、`background.js`、`content-youtube.js`、`options/*`、版本与对应测试；不清除或改写历史用量。

### Interaction Contract

- YouTube 引擎第一项显示「跟随主模型（推荐）」并作为新安装默认值。
- 旧版默认组合 `DeepSeek + 空字幕模型 + 默认计价` 一次性迁移为「跟随主模型」；其他供应商、显式字幕模型或独立计价保持原值。
- 选择「跟随主模型」时，字幕请求使用当前主路由的真实供应商与模型；主路由为智谱时必须发送 `glm-5.3-flash`。
- 显式选择 DeepSeek、SenseNova、智谱、Gemini 或 Google Translate 时继续只使用该字幕专用路由。
- 用量记录写入请求实际返回的 `engine` 与 `model`，不得根据旧的页面配置猜测；旧记录保持历史事实，不追溯改名。

### Verification

- Real Chrome: Reload 后 YouTube 引擎显示「跟随主模型（推荐）」；主模型仍为 `智谱 / glm-5.3-flash`，智谱 Key 仍存在且连接检测正常。
- Automated: 默认值、旧配置一次性迁移、显式路由保留、字幕主路由解析与真实用量字段均有回归覆盖。
- Commands:

```bash
npm run test:jest
npm run test:unit
npm run test:regression
npm run package:extension
git diff --check
```

### Done Means

- [x] YouTube 字幕默认只配置一次主模型即可工作。
- [x] 旧版默认配置升级后自动跟随主模型，Key 不变。
- [x] 新字幕用量显示实际的 `glm-5.3-flash`；历史 `v4-flash` 记录不被篡改。
- [x] 真实 Chrome Reload、自动化测试、安装包与 GitHub 发布均完成。

## 2026-08-27：智谱 GLM-5.3-Flash 接入

### Scope

- Target: 设置页 API Key 区、模型路由与测试连接；翻译运行时沿用现有 OpenAI-compatible 通道。
- User job: 选择“智谱”与 `glm-5.3-flash` 后，只需填入智谱 API Key 即可完成配置并开始翻译。
- Files: `shinkansen/options/*`、provider/storage/background 适配、manifest 权限、版本与对应测试；不重做 Popup 或设置页视觉设计。

### Configuration Contract

- 设置页新增独立“智谱 API Key”密码框、显示/隐藏与连接测试；Key 只存 `chrome.storage.local`，不进入同步设置、发布包、日志或 Git。
- Base URL 固定为官方标准端点所属根地址 `https://open.bigmodel.cn/api/paas/v4`，页面不显示可编辑 Base URL，用户无需填写。
- 智谱 provider 的内置模型固定包含 `glm-5.3-flash`；模型路由和快捷预设可以选择该 provider/model，不依赖先请求远端模型目录。
- 已有 DeepSeek、SenseNova、Gemini Key、模型路由和快捷键配置保持原值；升级不得把既有主模型自动切换到智谱。
- 本机升级后可预先选择智谱 `glm-5.3-flash`，但在用户填入 Key 前必须给出准确缺 Key 提示，不发送无鉴权请求。

### Runtime Contract

- 请求使用官方 `POST /chat/completions`、`Authorization: Bearer <API_KEY>` 与模型代码 `glm-5.3-flash`。
- GLM-5.3-Flash 请求必须使用 `thinking.type: enabled`（官方明确不支持关闭）；翻译场景固定使用允许的最低档 `reasoning_effort: low`，并使用官方 `temperature: 1`、`top_p: 0.95`，不发送会报错的 `disabled`、`none` 或 `minimal`。
- 响应继续执行完整性、分段协议、重试、超时、缓存与用量记录检查；不得因为新增 provider 降低现有失败保护。
- Manifest 仅新增官方 API 域名权限；不增加与本功能无关的权限或后台网络请求。

### Verification

- Options desktop/mobile: 智谱 Key 控件可见且有可访问名称；无 Base URL 输入；provider/model 下拉可选 `智谱 / glm-5.3-flash`；无水平溢出。
- Automated: storage local-only、旧设置迁移、URL/请求体/Bearer 鉴权、provider 路由、缺 Key、模型目录/连接测试与版本断言。
- Real Chrome: 原加载目录覆盖后 Reload，设置页显示新 provider；保存选择后刷新仍保留；用户只需粘贴 Key。
- Commands:

```bash
npm run test:jest
npm run test:unit
npm run test:regression
npm run package:extension
git diff --check
```

### Done Means

- [x] 官方模型名、端点、鉴权与专属参数均有代码测试；翻译请求使用最低可用思考等级 `low`。
- [x] 用户界面只要求 Key，Base URL 已固定且不可编辑。
- [x] 旧配置和三家既有 provider 行为不变。
- [x] 桌面、390px 设置页和真实已加载扩展完成可见验收。
- [x] 新版本 ZIP、SHA-256、GitHub 提交/Release 与本机原路径升级完成。

## Scope

- Project: LHFY Chrome 网页翻译扩展
- Target screens: `popup/popup.html`、`options/options.html` 与页面内翻译交互层
- Files likely to change: `shinkansen/popup/*`、`shinkansen/options/*`、`shinkansen/content.css`、必要的 UI 状态脚本
- User job: 快速判断当前翻译状态、选择可靠的翻译路径、完成配置，并能看懂覆盖率与成本反馈

## Reference

- Primary reference: 2026-07-11 本地源码预览的现有 LHFY 界面
- Secondary references: 现有绿色品牌色、圆角、单栏表单与左侧导航语言
- Keep: 轻量、克制、个人工具感；设置页分区；Popup 一键翻译入口
- Do not copy: 新的外部产品样式、营销模块、与翻译无关的仪表盘组件

## Information Structure

- Must keep: 翻译/还原、自动翻译、YouTube、术语表、缓存/费用、设置；设置页现有八个导航分区
- Must improve: 主操作与状态的优先级、翻译可信度/覆盖度/成本信息的可读性、保存和错误反馈、键盘可达性
- Must not add: 新翻译供应商、账号系统、云同步、主题切换、双语模式或与本轮目标无关的功能

## Visual Rules

- Layout density: Popup 保持单列且无需横向滚动；设置页桌面保持侧栏，窄屏改为紧凑且可横向浏览的导航，不让品牌图占满首屏
- Spacing: 使用一致的 4/8px 节奏；相关控件靠近，模块间距大于控件内距
- Typography: 正文至少 13px；辅助信息仍需清晰可读；标题层级不只依赖颜色
- Color: 保留现有深绿色为主色；状态颜色同时配合文字或图形，不只靠颜色表达
- Borders/shadows: 低对比边框和轻量阴影；避免为每一行增加重卡片感
- Icon/button style: 主按钮唯一突出；次要/危险操作弱化但保持可发现；交互目标至少 36px 高

## Interaction Rules

- Required interactions: 翻译/还原状态切换；白名单、字幕、术语表开关；缓存清除；设置导航与保存
- Hover/focus/active states: 所有按钮、链接、表单控件必须有可见的 `:focus-visible`；禁用、加载、成功、警告、错误状态可区分
- Mobile behavior: 390x844 下无水平溢出，设置页首屏可同时看到导航与页面标题；表单从多列收敛为单列
- Empty/loading/error states: 加载时给出具体对象；失败信息说明失败层和可执行下一步；空用量/空术语表有明确说明

## Verification

- Browser target: `http://127.0.0.1:4173`
- Viewports:
  - Desktop: 1280x800
  - Mobile: 390x844
  - Popup: 360x640
- Required screenshots: Popup；设置页桌面；设置页 390px 窄屏
- Required DOM checks: 无水平溢出；导航和主操作可聚焦；状态区域具备 live-region 语义；表单具备可访问名称
- Console/network requirements: 无新增 console error；不产生页面加载时的无关网络请求
- Commands:

```bash
npm run test:jest
npm run test:unit
npm run test:regression
```

## Done Means

- [x] UI 符合上述信息结构，且未扩大功能范围。
- [x] Popup、桌面设置页和 390px 设置页均有浏览器证据。
- [x] 关键控件具备焦点、加载、成功与错误反馈。
- [x] 桌面与移动端均无水平溢出。
- [x] 自动化测试通过，真实扩展上下文控制台没有由本轮改动引入的错误。

---

## 2026-08-23：YouTube 字幕触发可靠性

### Scope

- Target: `https://www.youtube.com/watch` 的 LHFY 字幕专用翻译通道与 Popup 开关。
- User job: Popup 显示字幕翻译开启时，字幕模块必须真的处于运行状态；YouTube CC 开启后，动态字幕持续显示专用译文。
- Files: `content-youtube.js`、字幕与普通网页识别边界、对应回归测试；不改 Popup/Options 的视觉设计。

### Interaction Contract

- `ytSubtitle.autoTranslate` 未写入 storage 时按产品默认值 `true` 处理，首次进入和 SPA 切换语义一致。
- 自动启动、SPA 重启和 Popup 显式开启都必须幂等；重复的“启动”调用不得反向停止字幕翻译。
- 普通整页翻译不得把 `.ytp-caption-segment` 当作静态网页文本翻译，避免出现单帧中文但字幕模块实际未运行的假象。
- 字幕专用翻译仍以 YouTube CC 已开启、播放器实际提供字幕轨道为前提；无字幕轨道时给出可执行提示。
- 同一影片重复发出的 `yt-navigate-finish` 不得停止刚启动的字幕会话；真正切换影片时才重置。
- MAIN world 在 isolated world 尚未就绪前抓到的整轨字幕必须可重播，启动不得依赖下一次 CC 请求。
- 自动启动不增加固定 500/800ms 等待；整轨 API 全部完成前，播放器字幕区持续显示“正在预翻译全部字幕 N%…”。
- YouTube 滚动字幕把完整原句逐词扩展到 DOM 时，只要该完整原句的译文已缓存，当前部分片段也必须命中同一译文；同一字幕帧不得出现一行中文、一行英文。
- 部分片段匹配必须限定为至少 3 个词、完整原句的词边界前缀，并优先当前播放时间附近的字幕；不得跨视频或对任意相似句做模糊猜测。

### Two-stage Timeline Contract

- 字幕模式采用“两级时间轴缓冲”：拿到完整 timedtext 后，先翻译当前播放点起至少 30 秒的连续字幕；首缓冲完整就绪后立即恢复播放，不等待整条视频。
- 首缓冲准备期间隐藏 YouTube 原字幕并暂停视频；播放器字幕区显示“正在准备前 30 秒字幕 N%…”。如果准备期间发生播放请求，记住播放意图但继续暂停。
- 首缓冲译文先写入 staging map；只有首缓冲全部成功且仍是同一视频会话时，才一次性发布这段连续时间轴并恢复原有播放意图。
- 恢复播放后立即在后台并发翻译剩余全轨，结果继续写入独立 staging map；剩余全轨全部成功后一次性合并到正式时间轴，不逐句发布。
- 若播放即将越过已发布覆盖范围而剩余全轨仍未就绪，必须在边界前暂停并显示后台进度；不得退回英文字幕，剩余全轨就绪后自动无缝恢复。
- 字幕显示必须由扩展按当前时间轴渲染一个完整译文帧；YouTube 原生 `.ytp-caption-segment` 始终隐藏，禁止逐个 DOM 片段替换。一个可见帧要么是完整译文，要么暂时不显示，不得中英混排。
- 任一后台批次失败时不得发布该批或部分剩余译文；保留已完整发布的首缓冲，并在覆盖边界暂停且给出可执行错误。
- 用户主动关闭字幕翻译或切换视频时，使当前两阶段任务失效、移除扩展字幕层并恢复播放器；迟到结果不得写入新会话。

### Verification

- Real Chrome: Popup 开关显示开启、YouTube CC 开启；内部状态 `active=true`、`rawCount>0`、`captionMapSize>0`，后续字幕持续更新。
- Regression: 缺省 storage 的 SPA 导航会启动；连续启动两次仍保持 active；普通网页扫描排除 YouTube 字幕节点。
- First screen: 同一影片重复导航后 `active=true` 且整轨字幕不丢；字幕缓存可在模块晚启动时重播；首批译文完成前状态提示可见。
- Timeline renderer: YouTube 同帧出现多个滚动 DOM 片段时，原生字幕全部隐藏；扩展字幕层只按 `video.currentTime` 输出完整译文帧，帧内不存在英文残留。
- Initial buffer: 30 秒首缓冲未完整时正式 `captionMap.size===0` 且视频保持暂停；首缓冲完整后立即恢复播放，不等待剩余全轨。
- Background handoff: 剩余批次部分完成时不逐句并入正式映射；全部完成后一次性合并，seek 与正常播放均复用完整时间轴且不再发请求。
- Boundary guard: 后台翻译慢于播放时在已发布覆盖边界前暂停，不能显示英文；后台完成后自动恢复。
- Commands:

```bash
npx playwright test test/regression/youtube-spa-navigate.spec.js
npm run test:jest -- --runInBand
git diff --check
```

### Done Means

- [x] 首次/升级用户不再需要先关再开一次 Popup 开关。
- [x] 重复自动启动不会把字幕翻译关掉。
- [x] 普通网页翻译不再伪装成字幕专用翻译。
- [x] 扩展时间轴字幕层在滚动字幕、多 DOM 片段和 seek 场景下均无中英混排。
- [x] 30 秒首缓冲完成后立即播放，剩余全轨后台原子接入。
- [x] 后台翻译落后时边界暂停/自动恢复通过自动化回归。
- [ ] 两级时间轴字幕通过真实 Chrome 复验。
- [ ] 修改后源码的真实 Chrome 复验（目标回归已通过；受保护扩展页需要手动 Reload）。

---

## 2026-07-21：站点顶栏短导航翻译

### Scope

- Target: `https://thqnordic.com/company/about` 的桌面顶栏主导航。
- Reference: `/var/folders/l0/csgxpbrj3l515hg8d0g4jv740000gn/T/TemporaryItems/NSIRD_screencaptureui_OWu9jA/截屏2026-07-21 23.25.41.png`。
- User job: 翻译正文时，顶栏中的 `GAMES`、`STORE`、`NEWS`、`LIMITED PRINT RUNS`、`CAREER`、`PRESS`、`CONTENT CREATORS`、`COMPANY`、`CONTACT` 也必须被翻译。
- Files: `shinkansen/content-detect.js` 与对应回归测试；不改网站布局或扩展视觉样式。

### Boundaries

- Keep: 现有正文、CTA、页脚和媒体区域翻译行为。
- Include: 位于站点主导航/次导航容器中的 2–19 字符短链接。
- Exclude: 面包屑，以及正文中既不是主导航也不是按钮式 CTA 的普通短链接。
- Must not add: 站点专属域名判断、THQ 文案硬编码或全局降低所有链接的长度门槛。

### Verification

- Desktop reference viewport: 2048px 宽截图；真实 Chrome 当前桌面窗口复验。
- DOM: 上述 9 个链接全部进入翻译候选并获得 `data-shinkansen-translated`；面包屑和普通短链接不进入候选。
- Runtime: 页面翻译完成，无 `翻译部分失败` 误报；顶栏点击与布局保持可用。
- Commands:

```bash
npm run test:jest -- --runInBand
npx playwright test test/regression/detect-nav-anchor-threshold.spec.js test/regression/detect-nav-content.spec.js
```

### Done Means

- [x] 9 个 THQ Nordic 顶栏标签在真实页面中显示中文。
- [x] 面包屑与普通正文短链接回归测试仍保持排除。
- [x] 自动化测试与真实扩展页面验收通过。

---

## 2026-08-10：常访页面翻译识别覆盖

### Scope

- Target: 当前 Chrome 高频访问形态的本地、公开页面代表样本；浏览历史的具体 URL、标题、账号与内容仅用于本机抽样，不进入仓库或验收产物。
- User job: 一次翻译后，首屏、滚动加载、弹层、SPA 更新与组件内部仍可见的可翻文本都应继续被发现；Popup 不得把“已发现单元全部成功”误写成“页面没有残留外文”。
- Site archetypes: 虚拟化信息流、组件/设计库、本地 SPA、后台控制台、媒体列表、代码托管、Web 邮件/文档、长文章。
- Files: 文本发现、注入、动态观察、frame manifest、Popup 覆盖摘要及对应测试；不重做 Popup/Options 视觉设计。

### Coverage Contract

- Initial DOM: 正文、站点页脚、面包屑、导航、短按钮/控件、表单标签、下拉选项，以及 `placeholder`、`title`、`aria-label`、`alt` 等安全展示属性进入候选。
- Dynamic DOM: 新增短文本、纯 Text node、隐藏到显示、可翻属性变化、重复文案的新节点，以及单次超过 50 个新单元的队列都能持续排空。
- Component boundaries: 顶层 light DOM、递归 open shadow root 和匹配权限的子 frame 均运行识别链；扩展自己的 shadow host 必须排除。
- Restore safety: 还原原文时同时恢复文本与属性；不得修改文本输入框/编辑器里的用户值，不得破坏按钮、媒体、链接或表单控件。
- Mixed language: 简中界面中仍存在英文、日文、韩文等候选时继续翻译；只有候选为零时才提示无需翻译。
- Honest status: 覆盖摘要包含可识别残留、截断、失败和结构警告；存在任一项时不得显示“覆盖与结构检查通过”。

### Boundaries

- Best effort only: closed shadow root、Canvas/WebGL 绘制文字、图片内文字、Chrome 内部页和站点主动禁止访问的 frame 不宣称已覆盖。
- Do not transmit: 私有历史记录、私有后台内容、邮件/文档正文和本地验收明细不上传、不提交、不写入公开截图。
- Do not add: OCR、远程爬虫、站点域名硬编码、新翻译供应商、降低隐私/权限边界或翻译用户输入值。

### Verification

- Automated fixtures: footer/breadcrumb/widget；混合语言；安全属性注入与恢复；open shadow；same-origin/srcdoc frame；短动态 Text node；显隐/属性变化；120 个动态单元；重复文案节点。
- Real Chrome: 从本地源码目录加载并 Reload；在公开代表页面检查初次翻译、滚动加载、SPA 跳转和 Popup 覆盖摘要；保留页面交互可用且无新增 console error。
- Required evidence: 自动化测试结果；公开页面或不含私密内容的本地 fixture 截图；扩展版本与加载目录；Git diff/远端提交。
- Commands:

```bash
npm run test:jest
npm run test:all
git diff --check
```

### Done Means

- [x] 识别层回归覆盖上述 initial/dynamic/component/attribute 场景。
- [x] 完整测试通过，公开真实页面和本地结构 fixture 均无可复现的合约内漏译。
- [x] Chrome 实际加载的是本轮源码版本，Popup 如实显示残留与边界。
- [x] 浏览历史及私密页面信息未进入 Git diff、截图或 GitHub。
