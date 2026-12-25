## 模板任务

`writebackGuide` 中关于模板与任务的规则优先。这里只记操作边界：

- 新建任务前先看可用任务模板：有合适的优先按准确版本采用，没有匹配再用系统默认流程；不强制，不为了套模板硬凑。
- 模板只写**默认计划、三类正文模板/说明与提示**；不要把某次执行的 `status`、`progress`、证据、实际结果写进模板对象/模板正文/模板提示。
- 已有任务采用/重组模板优先用 `workflow adopt` 的 `createSteps`：CLI 便捷入口为 `xinzhi-cli xiezuo workflow adopt --task <taskId> --template <templateObjectId> --create-steps`，自动带模板 placements；先 `--preview` 看 `wouldCreateSteps` 和 `warnings`，确认后再写入。新步骤自动 `ownerObjectId`=根/父 placement 对象、`accessMode=INHERIT`、`PRIVATE`，不需要先裸 `create`；`KEEP` 不接受 `createSteps`，结构变更用 `APPLY`。若必须普通 `create`，必须带 `ownerObjectId`=父步骤/根任务对象 ID；不要先裸 `create` 再 adopt。`adopt`/`patch` 出现 `STEP_NOT_OWNED` 警告表示有顶层独立任务被复用为步骤（合法但会单独出现在任务列表），修复请用受控的 `workflow.repair-step-ownership` 预览→确认流程，不要改 `ownerObjectId`（不可变）。
- 系统内置默认模板只读。自定义模板的提示和版本要看权限：编辑模板正文/名称需相应编辑权限；发布版本、改提示需相应模板编辑/发布权限，服务端逐次核验，界面和 CLI 不是授权来源。
- 修改模板用现有通用命令/结构化命令，不假设有专门的模板高层 CLI。常用路径：`xiezuo workflow create --file template-draft.json` 复用 publish-draft（draft 的 role 为 `TEMPLATE`），或 `xiezuo command --file command.json` 调现有 `workflow` / `publish-template-version`；改提示在 workflow patch 的 `fieldHints` 里按 `task` / `step` 覆盖（`null` 清除覆盖并回退平台默认）。模板上的 workflow patch 由服务端同时要求根对象 EDIT、CONTROL、SHARE 及引用步骤相应权限；权限不足时不要绕过界面或换入口，请找有权限的人处理。
- 发布新版本不改旧任务、旧版本正文/提示/状态；读者仍从原版本和原任务事实读。新任务只继承它所采用的模板版本。
- 模板提示是默认提示，不是任务正文；不要把提示写进任务正文替代正文，也不要复制平台默认提示到模板副本。默认提示始终从平台 `writebackGuide` / 生效 `fieldHints` 读取。
- 旧模板没有 `fieldHints` 时自然回退平台默认；旧版本没有该字段不报错、不迁移、不回填。
