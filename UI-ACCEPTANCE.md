# LHFY UI Acceptance Contract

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
