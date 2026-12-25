# Changelog

## 0.1.7 — 2026-12-26

- 补发 0.1.6 工作区候选中的 Agent 客户端身份、`--agent-client`/环境变量与 DSH 自动识别、模板优先 Skill 引导等改动；xinzhi-cli 与 xinzhi Skill 同升 0.1.7（minimumCompatible 保持 0.1.3）。
- 0.1.6 的已公开下载制品按同版本同制品合同保持原 SHA-256 不变，不再覆盖；新行为从 0.1.7 包开始生效。

## 0.1.6 — 2026-12-23

- 新增 `xiezuo templates versions <templateObjectId> [--limit n] [--cursor c] [--all] [--json]`：从对象 history 的 workflow-definition 修订列出结构版本、发布号、时间/发布人、`templatePublicationNote`（缺说明显示“未填写”）与 coverage，不复用原始 history document 作唯一入口。
- Agent 客户端身份第二批：`clientName` 放宽为 1–24 个 Unicode 字符并允许内部单个空格，服务端按 NFKC/去首尾空白/合并连续空白做别名归一（如 dsh→DSH、claude→Claude Code、workbuddy→WorkBuddy）；预置徽标表，未识别或未填显示 Agent。xinzhi-cli 移除默认「心织」：`--agent-client` / `XINZHI_AGENT_CLIENT`（兼容 `XINZHI_CLIENT_NAME`）/ 本机 `clientName` / DSH 环境自动识别 → 否则不发 clientName 并提示；xinzhi Skill 同步说明。
- 合并 0.1.5 的 clientName 短名（1–8 无空白）、百分号编码与 007 迁移；见下方 0.1.5。
- 新增公共操作目录 `GET /operations-catalog` 与 `xinzhi-cli api list|describe|call`；新增 tasks/templates/reports/records/rounds/history 只读快捷；read/analysis Skill 参考。
- blockedReason/blockedSince；report includeArchived 默认 active 与 scopeEcho；FORCED 完成后不再被重标为 AUTO_RULE；writebackGuide 2026-12-21.4（合并 0.1.5 clientName 规则与 blocked 规则）。
- 新增 `xiezuo workflow adopt-content <taskId> --all|--placements ... [--dry-run]` 显式采纳来源当前正文：以 expectedWorkflowRevision 与目标当前 contentRevision 原子更新指定 placement 的 pin，重复幂等、过期 409，旧 workflow 版本与历史 pin 保留；`xiezuo show` 用非阻断的 `steps[].contentAdoption` 展示“来源有新修订，当前流程未采用”与差异，不再输出泛化 pin 落后警告。`workflow-progress` 在同一次捕获里附带 placement 级 `contentAdoptions`，以 `(workflowObjectId, workflowRevision, placementId)` 区分嵌套流程复用；修复 `step content --sync-pin` 在正文已等于当前正文、仅 pin 落后时 patch NO_CHANGE 回执缺 workflow revision 的 INVALID_RESPONSE。writebackGuide 2026-12-24.1。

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
