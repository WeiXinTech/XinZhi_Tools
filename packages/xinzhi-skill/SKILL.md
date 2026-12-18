---
name: xinzhi
version: 0.1.0
description: 使用心织官方 xinzhi-cli 接续协作任务：从平台 writebackGuide 和任务状态全景恢复事实，按需读取单步正文，并在开始、有变化、完成时安全写回。适用于接手、继续、回报进展、更新正文/状态、跳过步骤及维护模板的任务。平台规范永远以 capabilities.writebackGuide 为准。
---

# xinzhi Skill — 心织协作任务写回

> 标识：**xinzhi Skill**，技能目录与标识 `xinzhi`。旧目录 `skills/xinzhi-xiezuo` 请迁移到 `skills/xinzhi/SKILL.md` 并删除旧副本，避免重复加载；`xinzhi-xiezuo-SKILL.md` 是旧文件名。

平台级重要决策与记录概念：要人选择 → decision-request（由 Agent 创建，不要在进展里干等）；Agent 问题 → issue；提交成果 → attempt；人验收 → acceptance（PASS 必须逐项确认该 attempt 的全部成果）；补充意见 → intervention。不要替人写决定或验收，也不使用旧的「参与/更新/提交/确认」四组协作动作分组。

这份 Skill 只规定**工作流程和命令选择**，不内嵌平台规范全文，也不复制根任务的 AC、步骤或状态。每次实际执行前先从平台读取最新 `writebackGuide`；两者不一致时以平台为准。

## 先做版本自检（优先读 24h 本地缓存，不每次联网）

开始或继续协作任务前，先运行：

```sh
xinzhi-cli doctor --json
```

- `doctor` 读取本地 24 小时版本缓存；只有缓存缺失/过期、手动 `check`/`upgrade` 或 `--refresh` 时才联网。网络失败、超时、5xx 都只显示旧缓存或 `unknown`，不阻塞正常命令，也不能把它当成「需要更新」。
- 看 `products.cli.state` 与 `products.skill.state`：`upgrade-required` 表示低于最低兼容版本，必须先按 `update` 的命令升级（服务端会以 `CLIENT_UPGRADE_REQUIRED` / schema 漂移错误阻止不兼容写入）；`update-available` 只是有新版且仍兼容，可以继续；`current` / `unknown` 继续正常命令。
- Skill 自己旧了：`doctor` 的 `doctor.updateCommands.skill` 已带当前 SKILL.md 路径可直接执行（路径来自 `doctor.skill.path` / `skill.candidates`）；不要猜本地目录。没有 `--yes` 时升级先显示计划和哈希再请求确认，不会静默覆盖。git 源码安装不会被自动覆盖（`doctor` 的 `installSource=git`）。
- 可用 `xinzhi-cli check --source platform|github-release|npm` 手动检查指定来源；npm 只读官方 registry，镜像延迟仅提示。
- 只有 `doctor` 提示 `upgrade-required`，或服务端返回 `CLIENT_UPGRADE_REQUIRED`、`SCHEMA_DIGEST_MISMATCH`、`SCHEMA_DRIFT_UPGRADE_REQUIRED` 时，才必须停下不兼容写入并升级。

## 开始或接手：先从服务端恢复

不要依赖上一个会话、记忆、本机缓存或“上次做到这里”的说法。

1. 确认本机已有 `xinzhi-cli` 与本机登录（没有就让本人在本机运行 `xinzhi-cli login --api-base <协作 API 基址>`；不要索取、复述或转交 token）。
2. 读规范：

   ```sh
   xinzhi-cli xiezuo guide --json
   ```

   它是 `capabilities.writebackGuide` 的唯一工作副本：包括规范正文、`fieldHints.task` / `fieldHints.step` 默认提示和生命周期提示。不要调用旧任务正文里的规范副本替代它。
3. 读任务状态全景：

   ```sh
   xinzhi-cli xiezuo show <taskObjectId> --json
   ```

   用返回的 `guideVersion`、`capturedAt`、`workflow`、`root`、`steps`、`links`、`dependencies` 与 `fieldHints` 恢复当前事实。每个步骤索引里已有：状态原码/语义/显示名、可用状态及语义、当前 `contentRevision` / `controlRevision`、pin 是否落后、三类正文是否已有及字节数、最新一条 `progress`。`warnings` 是事实提醒；`missingState` 表示该步事实当前不可读、不等于不存在。
4. 若 `show` 的 `workflow.revision` 在本轮读取中已变化、返回 404 / `BASELINE_RESET_REQUIRED` 或 `capturedAt` 已明显过期，丢弃旧拼接并重新 `show <task>`；不要拼新旧结构或拿旧 revision 继续写。
5. 只有需要某步正文时才单独读正文，不要拉全部步骤：

   ```sh
   xinzhi-cli xiezuo step show <stepObjectId> --category input
   xinzhi-cli xiezuo step show <stepObjectId> --category process --revision <contentRevision>
   xinzhi-cli xiezuo step show <stepObjectId> --category output --start <nextStart> --length <bytes>
   ```

   不传 `--category` 只读当前状态与最新进展。正文按 UTF-8 字节分页；返回 `range.nextStart` 时用 `--start` 接着读。完整多页使用同一次输出拼好后读取，不把别的步骤正文带进来。返回的 `status*`、`progress` 属于步骤当前事实，不要从正文文字自己推断状态。

`show` 是普通任务的 3 次批量读取（workflow、准确 revision 的 workflow-progress、根对象），不要改成按步骤循环读对象。`guide`、`show` 每轮开头各读一次即可。

## 对照规范后再行动

- 规范里的层级、Review、收尾、模板规则、写入对象与权限边界都按 `guide` 的最新内容执行；这里只是导航，不重述。
- 根任务负责目标、范围和 AC；某一步的具体目标/做法/交付物写在步骤的三类正文里。引用 AC 时写编号（如“对应根任务 AC-12”），不要把 AC 全文抄进步骤或进展；根任务执行方案不列 workflow 步骤/状态；步骤不重复全局目标。
- 可用状态以步骤当前 `defaults` / `workflow-progress` 的 `availableStatuses` 为准。`--status` 可传状态码或语义，语义如 `running` / `completed`（也可写 `done`）/ `cancelled`；CLI 会按语义解析成实际状态码并列出可用状态。
- 不使用 `next` / `lint`，不期待 `nextActions` / `writebackHints`，也不要自行计算“下一步必须是哪一步”。全景只摆事实；根据事实和用户当前目标决定是否继续、改道或询问。

## 领域参考（按需加载）

- [写回、进展与任务简报](references/writeback.md) — 写命令、pin 语义与 `taskBriefReview` 的 `KEEP` / `UPDATE` 规则。
- [模板任务](references/templates.md) — 模板默认计划、提示、发布版本与权限边界。
- [恢复、冲突与收尾](references/recovery.md) — 跳过/改道、依赖异常、409/结果未知/授权/schema 错误与每轮收尾。

`xinzhi-SKILL.md` 下载文件是生成器把这些参考合并后的自包含单文件；npm 包 `@weixintech/xinzhi-skill` 同版本包含入口 `SKILL.md` 与 `references/`。安装位置 `skills/xinzhi/SKILL.md`（references 同目录）。
