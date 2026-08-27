# LHFY v1.0.10

## 安装

1. 下载并解压 `LHFY-v1.0.10.zip`。
2. 打开 `chrome://extensions/`，启用“开发者模式”。
3. 点击“加载已解压的扩展程序”，选择解压后的 `LHFY/` 文件夹。
4. 在扩展设置页填写自己要使用的 API Key。

发布包只包含扩展源码，不包含任何用户配置、翻译缓存、API Key 或本机环境文件。

## 从旧版本升级且保留配置

1. **不要删除 Chrome 中现有的 LHFY 扩展。**
2. 解压新版 ZIP，用其中的文件覆盖原来已经加载的 `LHFY/` 文件夹，并保持文件夹路径不变。
3. 回到 `chrome://extensions/`，在 LHFY 卡片上点击“重新加载”。

原位升级会继续使用原扩展 ID，从而保留历史设置和本机 API Key。

## 本版重点

- 新增智谱 `glm-5.3-flash`，支持网页、划词、快捷翻译、术语提取和 YouTube 字幕链路。
- 内置智谱官方标准 API Base URL：`https://open.bigmodel.cn/api/paas/v4`，设置页只需填写 API Key。
- 按官方模型文档固定开启思考，并使用 `reasoning_effort=max`、`temperature=1`、`top_p=0.95` 与 `clear_thinking=false`。
- 智谱 API Key 仅保存在本机 `chrome.storage.local`，不会进入同步设置或发布包。
- 保留既有模型路由、设置、缓存与其他服务的 API Key。

## 官方资料

- [GLM-5.3-Flash 模型文档](https://docs.bigmodel.cn/cn/guide/models/vlm/glm-5.3-flash)
- [Chat Completions API 文档](https://docs.bigmodel.cn/api-reference/%E6%A8%A1%E5%9E%8B-api/%E5%AF%B9%E8%AF%9D%E8%A1%A5%E5%85%A8)
- [API Key 管理](https://bigmodel.cn/usercenter/proj-mgmt/apikeys)

## 验证

- Playwright：171 项通过。
- Jest：133 项通过。
- 真实 Chrome：原加载目录保留、扩展 ID 不变，Reload 后显示 v1.0.10；桌面与 390px 设置页均完成可见验收。

SHA-256 校验值见附件 `LHFY-v1.0.10.zip.sha256`。
