# Changelog

## 0.1.5 — 2026-12-21

- `clientName` 收紧为 1–8 个 Unicode 字符（不含空白）；超限、含空白或非法字符返回 400 `INVALID_CLIENT_NAME`，并在 `facts` 中给出可操作指引。`clientDisplayName` 不受短名限制，`clientName` 仍可选；默认值改为 `心织`。
- `x-wxt-client-name` 请求头改用 UTF-8 百分号编码（`encodeURIComponent`）传输；服务端只解码一次，旧 ASCII 合规名兼容，坏转义/原始非 ASCII 头 fail-closed。
- 任务列表 `sm` 短标加宽，完整显示 2–3 个汉字的短品牌名；迁移 `20261221-007` 将历史 `xinzhi-cli` 改为 `心织` 并给三张表加 1–8 无空白约束，未知非法值由 guard 拒绝（`CLIENT_NAME_SHORT_MIGRATION_UNRESOLVED`）。
- writebackGuide 2026-12-21.2、Truth 与 Skill 同步短名与百分号编码约定。

## 0.1.4 — 2026-12-21

- xinzhi-cli / xinzhi Skill 同升 0.1.4（minimumCompatible 保持 0.1.3，旧 0.1.3 CLI 仍兼容）：客户端身份请求头（`x-wxt-client-name` / `x-wxt-client-version` / `x-wxt-client-instance-id`）与稳定实例 ID，旧 Agent 徽标身份退役；writebackGuide / Skill 同步新决策记录概念（deliverable / objection / review-verdict / manual-step）。
- 旧 `x-wxt-agent-*` 身份头被服务端忽略，不破坏 0.1.3 CLI 的写入。

## 0.1.3 — 未发布（工作区候选）

- xinzhi-cli / xinzhi Skill 同升 0.1.3（minimumCompatible 0.1.3），schemaDigest `aacca965…`；0.1.2 已发布指纹保留在 `opensource/scripts/released-artifacts.json` 账本。
- 步骤归属：`workflow.define` / `workflow.adopt` 支持 `createSteps` 内联创建正确归属步骤；adopt 预览与 adopt/patch 回执返回 `STEP_NOT_OWNED` 警告；任务目录增加引用标识；新增受控 `workflow.repair-step-ownership`（预览→确认、归档旧对象、备份清单）。
- xinzhi-cli：新增 `xiezuo workflow adopt --task ... --template ... --create-steps` 便捷入口；writebackGuide 2026-12-20.1 与 xinzhi Skill 同步步骤归属硬规则。

## 0.1.0 — 2026-12-18（源码已公开，npm 发布待定）

- 首次公开发布 xinzhi-cli（含随包 SDK）与 xinzhi Skill 的 0.1.0 源码。
- xinzhi-cli：任务读取、步骤读取/推进、回写命令、OAuth 登录、版本缓存与升级检查。
- xinzhi Skill：`SKILL.md` 与 `references/`，提供写回、模板、恢复与收尾规范。
- 开源门禁：Apache-2.0 / CC-BY-4.0 双许可、NOTICE / THIRD_PARTY_NOTICES / TRADEMARK、敏感内容扫描、npm pack 审计与独立构建配置。
- GitHub Release `v0.1.0` 已于 2026-12-18 从改名后的 main 重新发布（旧 Release/tag 已删除；xinzhi-cli tgz sha256 `655dad19…`、xinzhi-SKILL.md `566a7441…`、SHA256SUMS）。站点下载仍为上一批，待重新部署。
- 状态限制：npm 账号注册当前受 npm 官网访问风控阻塞（legacy 注册已停用）；**尚未发布到 npm，也未配置 trusted publisher**。npm workflow 暂时 disabled，待账号条件恢复后重新启用并发布。

## 0.1.2 — 2026-12-19

- xinzhi-cli / xinzhi Skill 同升 0.1.2（minimumCompatible 0.1.2），schemaDigest `44e030d8…`。
- 新增 AI/Agent 请求级身份（请求头、SDK 构造参数、CLI login 与环境变量、MCP OAuth metadata）与 sdk 调用渠道。
- 修复同版本不同 SHA-256 的发布制品防线（发布侧 ledger + CLI 提示）；CLI 升级不再因“已最新”提前跳过同版本制品变化。
- SDK/CLI 读取模板绑定生命周期（structureMode KEEP / APPLY 预览、unadopt）与新 writebackGuide（2026-12-19.1）。
- 本版以 GitHub Release `v0.1.2` 与线上站点同哈希（CLI sha256 `b08f5a04…`、Skill `531a99e5…`）分发；npm 发布已取消。
