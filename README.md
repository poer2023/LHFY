# LHFY

个人自用版 Chrome 网页翻译扩展。目标很简单：把外语网页、YouTube 英文字幕、以及繁体中文内容翻译成自然的简体中文，并尽量保留原页面排版。

## 从 GitHub Release 安装

1. 在 GitHub Releases 下载 `LHFY-v1.0.13.zip`
2. 解压 ZIP，得到包含 `manifest.json` 的 `LHFY/` 文件夹
3. 打开 Chrome，进入 `chrome://extensions/`
4. 打开右上角“开发者模式”
5. 点击“加载已解压的扩展程序”，选择解压后的 `LHFY/` 文件夹
6. 打开扩展设置页，填入需要使用的 API Key

### 升级并保留设置与 API Key

当前 Release 是“加载已解压扩展”安装方式。Chrome 会按照扩展 ID 隔离存储；普通设置位于 `chrome.storage.sync`，API Key 位于本机的 `chrome.storage.local`，这些用户数据都不会被打进发布 ZIP。

现有用户升级时必须：

1. 不要在 `chrome://extensions/` 删除 LHFY
2. 解压新版 ZIP，用新版文件覆盖原来已经加载的 `LHFY/` 文件夹，保持文件夹路径不变
3. 回到扩展管理页，对 LHFY 点击“重新加载”

这样会继续使用原扩展 ID，历史设置、缓存和本机 API Key 都会保留。不要把每个版本解压到不同目录后重新“加载已解压的扩展程序”；Chrome 会把不同目录视为不同的开发版扩展。删除扩展也会清除该扩展的本地存储。

## 从源码安装

1. 打开 Chrome，进入 `chrome://extensions/`
2. 打开右上角“开发者模式”
3. 点击“加载已解压的扩展程序”
4. 选择本仓库里的 `shinkansen/` 文件夹
5. 打开扩展设置页，填入所选服务的 API Key

## 发布打包

```bash
npm run package:extension
```

命令只打包 `shinkansen/` 中的扩展源码，产物写入 `dist/`：

- `LHFY-v<version>.zip`
- `LHFY-v<version>.zip.sha256`

ZIP 中不包含浏览器配置、翻译缓存、API Key、测试结果或本机环境文件。

## 常用功能

- 三组翻译快捷键：`Alt+A`、`Alt+S`、`Alt+D`
- DeepSeek、SenseNova、智谱 GLM-5.3-Flash、Gemini 与 Google Translate 翻译引擎
- 智谱官方 Base URL 与 GLM-5.3-Flash 参数已内置，只需填写 API Key；该模型不能关闭思考，翻译请求固定使用官方允许的最低等级 `low`
- YouTube 字幕默认跟随主模型，切换到 GLM-5.3-Flash 后无需重复选择字幕引擎
- 自动跳过简体中文页面和简体中文段落
- 繁体中文页面会作为翻译候选，转为简体中文
- YouTube 字幕翻译
- 固定术语表与自动术语提取
- 本地翻译缓存与用量记录

## 开发验证

```bash
npm run test:jest
```

Playwright 回归测试需要先安装浏览器二进制：

```bash
npx playwright install
npm run test:regression
```

## 授权

本项目保留原始项目的 [Elastic License 2.0 (ELv2)](LICENSE) 授权。个人学习、修改和自用可以；不要把它包装成托管服务或受管理服务提供给第三方。
