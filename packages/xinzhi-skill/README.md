# xinzhi Skill（@weixintech/xinzhi-skill）

心织协作任务的 Agent Skill：**xinzhi Skill**，标识/目录 `xinzhi`。它与 `xinzhi-cli` 各自使用独立 SemVer；当前两者都是 `0.1.2`；**当前不发布 npm 包**（2026-12-19 用户决定：没有 npm 账号，npm 发布取消），分发走本站下载与 GitHub Release。

## 规范源与产物

- 规范源（本目录）：
  - `SKILL.md`：入口，frontmatter 带 `name: xinzhi` 与独立 `version`；
  - `references/*.md`：按领域拆分的参考（写回/任务简报、模板、恢复与收尾），不拆成多个独立 Skill。
- 生成的自包含单文件：`xinzhi-SKILL.md`（入口 + 全部 `references`，固定生成器 `scripts/build-skill.mjs` 产出）。文件头注释列 `skillVersion`、`sourceHash` 与每个源文件的 SHA-256。
  - 三个 Web app 的静态下载 `/collaboration/local-tools/xinzhi-SKILL.md` 与 `packages/xinzhi-cli/SKILL.md`（CLI 包内的 `SKILL.md`）都是同一份生成产物。
- npm 包 `@weixintech/xinzhi-skill` 同版本包含**原样的** `SKILL.md` 与 `references/**`（逐文件 SHA-256 与规范源一致）。
- 本站、GitHub Release 同版本、同构建；平台/GitHub 下载 `xinzhi-SKILL.md`。npm 发布已取消（没有 npm 账号，不发布 npm 包）。
- 安装位置：`skills/xinzhi/SKILL.md`（`references/` 同目录）。旧目录 `skills/xinzhi-xiezuo` 或旧文件 `xinzhi-xiezuo-SKILL.md` 是旧称：迁移到 `skills/xinzhi/SKILL.md` 后删除旧副本，避免重复加载。

## 生成与检查

```sh
node packages/xinzhi-skill/scripts/build-skill.mjs --check   # 校验生成文件是否与规范源一致
node packages/xinzhi-skill/scripts/build-skill.mjs --write   # 重新生成自包含单文件与 CLI 包的 SKILL.md
```

在公开仓库中 `SKILL_APPS` 为空：只校验 CLI 包内的 `SKILL.md`，不包含内部 Web 站点副本；平台站点的本地工具同步脚本属于内部发布流程，不在本仓库。

`sourceHash` 的算法：对按路径排序的 `SKILL.md`、`references/*.md` 取 `"<path> <sha256>"` 行，再对整段做 SHA-256。生成器会拒绝缺少 `name: xinzhi`/`version`、入口引用了不存在的参考、或存在未被入口引用的参考。

## 版本与更新

- Skill 版本在 `SKILL.md` frontmatter `version`；`/capabilities.localTools.releases.skill` 公布 `latest`、`minimumCompatible` 与下载文件 `{name,url,sha256,size}`。`schemaDigest` 与 `writebackGuide.version` 是另外两个概念，不能当 Skill 版本。
- 开始任务前运行 `xinzhi-cli doctor --json`（优先读 24h 本地缓存，不每次都联网）。`doctor.skill.path` 与 `doctor.updateCommands.skill` 给出当前 SKILL.md 的地址与可直接执行的 `xinzhi-cli upgrade --skill --skill-file <path>` 命令；不要猜目录。
- `xinzhi-cli upgrade --skill --skill-file <path> [--yes]` 会先提示来源和 SHA-256，下载校验后原子替换文件；不加 `--yes` 会要求确认，不会静默覆盖。git 源码安装不自动覆盖。
- 低于 `minimumCompatible` 的旧 Skill 版本会被服务端在写入口拒绝（`CLIENT_UPGRADE_REQUIRED`）；旧客户端没有版本头时不阻断（保留兼容）。
- npm 来源只读官方 `registry.npmjs.org`（当前没有 npm 包，仅保留为可选兼容来源；镜像同步延迟只提示）。

## 来源

- 平台连接页「本地工具」：`xinzhi-cli` 与 `xinzhi-SKILL.md` 下载、SHA-256、最低兼容。
- GitHub Release：本仓库 <https://github.com/WeiXinTech/XinZhi_Tools> 的 Releases 将发布同版本的同批制品（待 S12 发布）。
- npm：已取消，不发布（没有 npm 账号）。

## 许可

- 文档与 Skill 文本（`SKILL.md`、`references/*.md`、`README.md`）：**CC-BY-4.0**，全文见 `LICENSE`。
- 源码中的构建与测试脚本：**Apache-2.0**，全文见 `LICENSE-APACHE-2.0`。
- 版权与许可范围汇总见 `NOTICE.md`；第三方声明见 `THIRD_PARTY_NOTICES.md`；商标使用说明见 `TRADEMARK.md`。
