# LHFY

个人自用版 Chrome 网页翻译扩展。目标很简单：把外语网页、YouTube 英文字幕、以及繁体中文内容翻译成自然的简体中文，并尽量保留原页面排版。

## 本地安装

1. 打开 Chrome，进入 `chrome://extensions/`
2. 打开右上角“开发者模式”
3. 点击“加载已解压的扩展程序”
4. 选择本仓库里的 `shinkansen/` 文件夹
5. 打开扩展设置页，填入 DeepSeek API Key

## 常用功能

- 三组翻译快捷键：`Alt+A`、`Alt+S`、`Alt+D`
- DeepSeek、Gemini 与 Google Translate 翻译引擎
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
