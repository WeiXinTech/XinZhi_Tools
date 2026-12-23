# 开源范围（AC-13 U/V）

> 2026-12-18 补充：心织桌面客户端已在独立公开仓库 <https://github.com/WeiXinTech/XinZhi_Desk> 开源（Apache-2.0 / CC-BY-4.0）；本仓库公开范围仍是下面的 CLI / Skill 与 opensource/ 发布资料。

状态（S11，2026-12-18）：GitHub 公开仓库 <https://github.com/WeiXinTech/XinZhi_Tools> 已建立（干净公开导出，无内部历史）；许可与发布前检查已准备；**npm 发布已取消**（2026-12-19 用户决定：没有 npm 账号，不发布 npm 包）；原 npm 相关待办已撤回。

## 本期只开源两件

| 公开物 | 仓库内源目录 | npm 包 | 版本 | 许可 |
|---|---|---|---|---|
| xinzhi-cli（含随包 SDK） | `packages/xinzhi-cli/` | `@weixintech/xinzhi-cli` | 0.1.3 | 代码 Apache-2.0；文档/Skill 文本 CC-BY-4.0 |
| xinzhi Skill | `packages/xinzhi-skill/` | `@weixintech/xinzhi-skill` | 0.1.3 | Skill 文本/文档 CC-BY-4.0；构建与测试脚本 Apache-2.0 |

CLI 与 SDK 同包：`packages/xinzhi-cli/` 的 `src/` 与 `dist/` 就是 `xinzhi-cli` 可执行入口和 SDK，不单独发布 SDK 包，也不单独承诺独立 SDK 的兼容性。

## 公开范围（允许导出与发布）

1. `packages/xinzhi-cli/`：CLI/SDK 源码、测试、README、自包含 SKILL.md、许可与声明；
2. `packages/xinzhi-skill/`：Skill 规范源（`SKILL.md` + `references/*.md`）、生成器与测试、README、许可与声明；
3. `opensource/`：许可与声明、本文、检查清单、检查脚本、发布 workflow 模板；
4. 同版本的构建制品：`xinzhi-cli-0.1.3.tgz`、`xinzhi-SKILL.md`。它们由构建生成，走本站下载与 GitHub Releases，**不进入 Git 源码树**。

公开仓库导出从以上范围取文件；导出时不带内部 `.git` 历史或内部记录。S11 已确认保持 `packages/xinzhi-cli/`、`packages/xinzhi-skill/` 与 `opensource/` 的目录布局，并在公开导出根增加最小 `package.json`、`package-lock.json`、`tsconfig.base.json`、根 README、`.github/workflows/publish-npm.yml`。

`packages/xinzhi-cli/dist/` 同样是构建产物：不进 Git 源码树，但在 `npm publish`/`npm pack` 时由 `prepack` 重新构建并只把 `dist/**`（连同 README、SKILL 与许可声明）放进 npm 包。公开仓库不要提交 `dist`、tarball 或 `node_modules`。

> 公开导出采用独立构建配置：根 `package.json` 带开发依赖（`typescript`、`tsx`、`@types/node`）与 workspace 脚本，`tsconfig.base.json` 提供编译配置。公开副本不导出 `apps/` 或内部 `packages/contracts`；`packages/xinzhi-cli/scripts/generate-schema-digest.mjs`、`sync-local-tools-release.mjs` 和两个 `project.json` 是 monorepo 内部集成脚本/配置，不随公开导出。为了不依赖内部站点副本，公开副本的 `packages/xinzhi-skill/scripts/build-skill.mjs` 把 `SKILL_APPS` 置空，只校验 CLI 包内的 `SKILL.md`。

## 保持闭源（明确不公开）

- 平台服务端与 Web：`apps/**`（API、Web、平台管理、intelligent-space-web、platform-account-web 等）、`packages/contracts`、`packages/intelligent-space*`、`packages/platform-*`、`packages/web-*`、其余 `packages/**`；
- 心织桌面客户端的内部开发记录与未导出的内部资料（客户端公开源码在独立仓库 https://github.com/WeiXinTech/XinZhi_Desk ）；
- 部署与运维：`deploy/**`、`config/**`、`.cnb.yml`、`Dockerfile`、compose 文件、`.env*`、`_wtx_ops/**`、`scripts/**`、`tools/**`；
- 测试/内部文档：`tests/**`、`docs/**`、`integration/**`、根 `README.md`、`.agents`、`.codex`、`.opencode` 等；
- 任何业务数据、真实组织/用户/任务/正文、凭据、token、内部 URL、部署配置、测试数据、`.artifacts`、`.desktop-build`、`node_modules`、构建缓存；
- 其他产品不开源。`@weixintech/xinzhi-skill` 只含 xinzhi Skill，不含平台规范全文或服务端代码。

机器可读清单见 `opensource/open-source-config.json` 的 `publicRoots` / `closedRoots` / `closedPackages`。

## 发布顺序与边界（U-01/U-06/V-11）

1. CNB 源仓库 XinZhi_Tools（`weixintech/XinZhi_Tools`）内开发、验证（S06→S10），稳定后定版；AIGongZuoTai 仅通过 git submodule 引用；
2. 生成同一批带版本制品与 SHA256（`opensource/scripts/build-release-artifacts.mjs`）；
3. 先更新本站下载；
4. S11 只核对/确认 GitHub Free 组织（public repo）与公开仓库；npm 发布已取消（没有 npm 账号，不发布 npm 包）；
5. S12 最后一步创建/推送干净的 GitHub 公开仓库、tag、GitHub Release；**不做 npm 发布**；GitHub 不可达不影响正常使用，**不做双向同步**，不在 GitHub 日常开发；
6. 连接页只显示两个下载入口（本站下载、GitHub Release），不显示 GitHub 源码/克隆链接。

`repository.url` 已按用户确认地址设置为 <https://github.com/WeiXinTech/XinZhi_Tools>；运行 `node opensource/scripts/set-repository.mjs <https://github.com/OWNER/REPO>` 可再次写入，并用 `verify-open-source.mjs --release` 复核。

## 版权与许可

- 代码 Apache-2.0（`LICENSE`）；文档与 Skill 文本 CC-BY-4.0（`LICENSE-CC-BY-4.0`）；
- 各包根目录的 `LICENSE` 与其 `package.json` 的 `license` 字段对齐：CLI 主许可 Apache-2.0，Skill 包主许可 CC-BY-4.0；两个包都同时附上另一种许可全文与声明；
- 版权方：重庆未心科技有限公司（2026）。见 `NOTICE.md`、`THIRD_PARTY_NOTICES.md`、`TRADEMARK.md`。
