# LHFY v1.0.11

## 安装或原位升级

1. 下载并解压 `LHFY-v1.0.11.zip`。
2. 已安装用户不要删除 Chrome 中的 LHFY；用新版文件覆盖原来已加载的 `LHFY/` 文件夹，并保持文件夹路径不变。
3. 回到 `chrome://extensions/`，在 LHFY 卡片上点击“重新加载”。

原位升级会继续使用原扩展 ID，保留历史设置、缓存和本机 API Key。发布包不包含任何 API Key 或用户数据。

## 本版修复

- 修复“主模型已选智谱 `glm-5.3-flash`，YouTube 字幕仍走 `deepseek-v4-flash`”的问题。
- YouTube 字幕引擎新增并默认选择“跟随主模型（推荐）”；以后只需配置一次主模型。
- 旧版默认的 `DeepSeek + 空字幕模型 + 默认计价` 配置会一次性迁移为“跟随主模型”；其他字幕供应商、显式模型或独立计价保持不变。
- 字幕用量记录改为采用实际 API 响应返回的供应商和模型，不再根据设置页旧值推测。
- 历史用量记录保持不变；升级后的新字幕请求才会显示实际使用的 `glm-5.3-flash`。
- 智谱 Base URL 仍固定为 `https://open.bigmodel.cn/api/paas/v4`，API Key 仍只保存在本机。

## 验证

- Jest：134 项通过。
- Playwright：单元 94 项、回归 76 项、版本检查 1 项、扩展页 UI 3 项全部通过。
- 真实 Chrome：原加载目录 Reload 后显示 v1.0.11；主模型仍为 `智谱 / glm-5.3-flash`，YouTube 显示“跟随主模型（推荐）”，已保存 Key 保留。
- 真实字幕后台探针返回 `engine=zhipu`、`model=glm-5.3-flash` 与正常译文；探针未写入用量明细。

SHA-256 校验值见附件 `LHFY-v1.0.11.zip.sha256`。
