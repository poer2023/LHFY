# LHFY v1.0.12

## 安装或原位升级

1. 下载并解压 `LHFY-v1.0.12.zip`。
2. 已安装用户不要删除 Chrome 中的 LHFY；用新版文件覆盖原来已加载的 `LHFY/` 文件夹，并保持文件夹路径不变。
3. 回到 `chrome://extensions/`，在 LHFY 卡片上点击“重新加载”。

原位升级会继续使用原扩展 ID，保留历史设置、缓存和本机 API Key。发布包不包含任何 API Key 或用户数据。

## 本版修复

- 将智谱 `glm-5.3-flash` 的思考等级从 `max` 降为官方 API 允许的最低档 `low`，减少翻译场景不必要的推理延迟与 Token 消耗。
- `thinking.type` 仍为 `enabled`：智谱官方明确说明该模型不支持关闭思考，传入 `disabled` 会报错；`reasoning_effort` 也不接受 `none` 或 `minimal`。
- 主模型、固定 Base URL、YouTube“跟随主模型”、已保存的智谱 API Key 与历史用量记录均保持不变。

## 验证

- Jest：134 项通过。
- Playwright：单元 94 项、回归 76 项、版本检查 1 项、扩展页 UI 3 项全部通过。
- 真实 Chrome：原加载目录 Reload 后显示 v1.0.12；主模型仍为 `智谱 / glm-5.3-flash`，已保存 Key 保留且连接检测正常。
- 真实字幕后台探针返回 `engine=zhipu`、`model=glm-5.3-flash` 与正常译文；Network 请求体确认 `thinking.type=enabled`、`reasoning_effort=low`，接口返回 HTTP 200。

SHA-256 校验值见附件 `LHFY-v1.0.12.zip.sha256`。
