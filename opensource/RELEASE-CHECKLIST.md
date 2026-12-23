# 开源发布前检查清单（AC-13 / AC-14；S10 → S11 → S12）

状态（S11，2026-12-18）：GitHub 组织 `WeiXinTech` / 公开仓库 <https://github.com/WeiXinTech/XinZhi_Tools> 已建立（干净公开导出），`repository.url` 已设置；独立 `npm ci`、build、test 与 `verify-open-source.mjs --release` 通过。2026-12-18 已从改名后的 main 重新发布 GitHub Release `v0.1.0`（旧 Release/tag 已删除；CLI sha256 `655dad19…`、Skill `566a7441…`）；2026-12-19 发布 `v0.1.2`（CLI `b08f5a04…`、Skill `531a99e5…`），站点/capabilities/GitHub/manifest 四面同哈希；`publish-npm` workflow 暂时 disabled。**2026-12-19 用户决定：npm 发布取消（没有 npm 账号，不发布 npm 包）**；本文件中的 npm 核对、trusted publisher、双包发布与 npm 发布后核对均不再执行（仅作历史资料）。

> **2026-12-19 更新：npm 发布取消。** 没有 npm 账号，不发布 npm 包。分发只保留「本站下载 + GitHub Release」两个渠道；第 3.2、3.3 节与第 4 节的 npm 相关内容不再适用。

## 0. 硬边界（每一步都适用）

- 本仓库只开源 xinzhi-cli（含随包 SDK）与 xinzhi Skill；心织桌面客户端在独立公开仓库 https://github.com/WeiXinTech/XinZhi_Desk 开源，源码不并入本仓库；服务端、Web、其他产品、业务数据、凭据、部署配置保持闭源。不能把整个 monorepo 或 CNB 内部仓库公开。
- GitHub 使用 GitHub Free 组织 + public repo；新建干净公开库（不携带内部 `.git` 历史，不导入内网记录），组织名与仓库名由用户确认，禁止自行命名。安装包走 GitHub Releases，不进 Git。
- npm 只发官方 registry `https://registry.npmjs.org`；TUNA/npmmirror 等只是下游只读镜像（延迟几分钟到数小时），不作发布目标，也不能据镜像判断最新版或需更新。
- 发布顺序：CNB 源仓库 XinZhi_Tools（`weixintech/XinZhi_Tools`）开发验证 → 稳定定版 → 同一批制品与 SHA256 → 本站下载 → **GitHub 最后一步**（tag/Release）；不做双向同步。AIGongZuoTai 只通过 git submodule 引用，不得从 AIGongZuoTai 的旧源码副本直接导出 GitHub。
- 连接页只保留“本站下载”和“GitHub Release”两个下载链接；不展示 GitHub 源码/克隆链接；两个入口都包含 `xinzhi-cli-<version>.tgz` 与 `xinzhi-SKILL.md`、SHA256 一致；npm 安装命令写在说明里。
- 两个包同版本 `0.1.3`；缺任一包、任一哈希不符，不得宣告 S12 完成。（npm 发布已取消；此条只用于 GitHub Release / 站点下载的同批制品要求。）
- 不把任何 token / 口令 / 真实凭据写进仓库、文档、日志或证据。

## 1. S06 已完成，可重复验证

```sh
node opensource/scripts/verify-open-source.mjs        # 许可/范围/workflow/扫描/pack；repository.url 为 PENDING
node opensource/scripts/scan-public-files.mjs         # 内网地址、凭据、私钥、禁止文件扫描
node opensource/scripts/check-package-contents.mjs    # npm publish 实际文件清单审计
npm test -w @weixintech/xinzhi-cli
npm test -w @weixintech/xinzhi-skill
TSX_TSCONFIG_PATH=apps/api/tsconfig.json node --import tsx --test tests/apps/api/collaboration/connection-guide-routes.mjs
npm run typecheck -w @weixintech/xinzhi-cli
```

改过 CLI 包内容（README、许可、元数据、源码）后，必须重建站点制品与哈希并重跑测试：

```sh
npm run build -w @weixintech/xinzhi-cli
node packages/xinzhi-cli/scripts/sync-local-tools-release.mjs --pack
# 然后重跑 connection-guide-routes.mjs、两个包的 test 与 verify-open-source.mjs
```

判定：所有检查 PASS；`repository.url` 已设置，`--release` 0 pending / 0 fail。

## 2. S10 结束后到 S11（账号/组织/仓库核对；不配置 trusted publisher）

- [ ] 确认 S10 已完成且候选稳定；记录候选 commit 与版本 `0.1.3`。
- [ ] 与用户确认 GitHub 组织名、仓库名、Owner；只用 GitHub Free 组织，不用 GitHub Enterprise。
- [ ] 核对 npmjs：`@weixintech` scope/组织归属当前账号；2FA 已开启；两个包在官方 registry 尚不存在（`npm view @weixintech/xinzhi-cli version`、`npm view @weixintech/xinzhi-skill version` 应为 404；若已存在，停止并重新确认）。
- [ ] 创建/确认公开 GitHub 仓库（干净新库）；把 `opensource/workflows/publish-npm.yml` 放到公开仓库 `.github/workflows/publish-npm.yml`，文件名必须是 `publish-npm.yml`。
- [ ] 运行 `node opensource/scripts/set-repository.mjs https://github.com/OWNER/REPO`，更新两个 `package.json` 的 `repository.url` 与 `opensource/open-source-config.json`；再运行 `node opensource/scripts/verify-open-source.mjs --release`，必须 0 pending / 0 fail。
- [ ] 在公开仓库（或干净导出）执行 `npm ci`、两个包的 test、build；确认只包含公开范围，未带入 apps/ 及内部文件；记录结果。
- [ ] S11 只做“核对与准备”：**不要在此时配置 trusted publisher**（新建配置 48 小时内未成功发布即过期）。
- [ ] 记录证据（不含凭据）：组织/仓库 URL、npm scope 归属、包名查询结果、2FA 状态、workflow 文件名。

## 3. S12 最终发布（最后一步）

### 3.1 定版与同一批制品

- [ ] 确认两个包的 `version` 与 Skill frontmatter `version` 都是 `0.1.3`；`node opensource/scripts/verify-open-source.mjs --release` PASS。
- [ ] 跑完整相关测试、typecheck；记录准确 commit、时间、输出摘要。
- [ ] 生成同批制品并保存 SHA256：`node opensource/scripts/build-release-artifacts.mjs --out-dir <发布目录>`。产物为 `xinzhi-cli-0.1.3.tgz`、`xinzhi-SKILL.md`、`SHA256SUMS`、`release-manifest.json`。核对：三份站点副本一致；contract 的 sha256/size 一致；CLI 包内 SKILL.md 与站点一致。
- [ ] 先更新本站下载（三份 Web 静态文件与 capabilities 哈希），核对与 SHA256SUMS 一致。
- [ ] 准备 GitHub Release 附件：同一份 tgz、`xinzhi-SKILL.md`、`SHA256SUMS`；GitHub 自动生成源码 zip/tar.gz 供审计（仅审计）。GitHub tag / Release 是最后一步。

### 3.2 首次建包 + trusted publisher（已取消，仅历史）

- [ ] bootstrap：用有权限的当前认证用户交互式 2FA，或创建临时限权 granular token（只限这两个包、最短有效期），给两个包各发布一次同版本（`npm publish --access public`）；**bootstrap 不算最终完成**。不要默认使用长期 automation token；不要把 token 写进仓库、日志或证据。
- [ ] 立即在两个包的 npmjs.com → Settings → Trusted publishing 配置 GitHub Actions：Organization/user=确认后的 GitHub 组织；Repository=公开仓库名；Workflow filename=`publish-npm.yml`（逐字一致，含 `.yml`）；Allowed actions 显式允许 `npm publish`（只允许 npm stage publish 不算全自动）；管理 dist-tag 无需开启。若使用 GitHub environment，名称必须与 npm 配置一致。
- [ ] 新建 trusted publisher 后 **48 小时内**必须完成首次成功发布（成功发布后才验证绑定）；若 bootstrap 已用掉最终版本，则发布下一个 patch 版本，确保两个包与 GitHub Release 同版本、同批制品。
- [ ] 由有权限的人在 GitHub UI 创建 GitHub Release（非 GITHUB_TOKEN 身份，GITHUB_TOKEN 创建的 Release 不会触发新 workflow）；或用 tag push / 人工 workflow_dispatch 触发 `publish-npm.yml`。
- [ ] workflow 必须：`id-token: write`、GitHub-hosted runner、npm CLI ≥ 11.5.1、Node ≥ 22.14、官方 registry、两个包都 `npm publish --access public`、发布后读官方 registry 验证版本；不依赖镜像同步。
- [ ] 发布后立即删除临时 token；在两个包的 Package settings → Publishing access 选“Require two-factor authentication and disallow tokens”；2FA 保持开启。

### 3.3 npm 发布后核对（已取消，仅历史）

- [ ] 官方 npm registry 可查、可安装（不要用镜像结果代替）：

```sh
npm view @weixintech/xinzhi-cli@0.1.2 version dist.tarball dist.integrity dist.attestations --json
npm view @weixintech/xinzhi-skill@0.1.2 version dist.tarball dist.integrity dist.attestations --json
tmp="$(mktemp -d)"; npm install --prefix "$tmp" -g @weixintech/xinzhi-cli@0.1.2; "$tmp/bin/xinzhi-cli" --version
```

- [ ] 两个包的 provenance 可查（`dist.attestations` 非空；public repo + public package + trusted publishing 会自动生成）；没有 provenance 不得宣告完成。
- [ ] 下载 GitHub Release 附件并核对：`xinzhi-cli-0.1.2.tgz`、`xinzhi-SKILL.md`、`SHA256SUMS` 与本站下载、本地发布目录逐字节/SHA256 一致；GitHub 自动源码归档存在（仅审计）。
- [ ] 对账 npm tarball：用 `npm pack @weixintech/xinzhi-cli@0.1.2` 等下载的 tarball 与 `SHA256SUMS` 比较（或核对官方 `dist.integrity`），两个包都通过。
- [ ] 国内镜像（npmmirror 等）只提示延迟，不决定成功；镜像未同步时，用本站或 GitHub Release 的同哈希 tgz 兜底。
- [ ] 记录：两个包的 npm URL / 版本 / SHA256、tag、commit、GitHub Release URL、镜像提示、验证命令与时间；归档显式，不自动。

**S12 完成判据**：两个包都在官方 npm registry 同版本可查可安装，provenance 可查；GitHub Release 附件与本站下载哈希一致且为同一批制品；缺任一包或任一哈希不符不得宣告 S12 完成；S12 收尾记录完整（两个包、tag、commit、Release URL、SHA256、镜像提示），归档显式。

## 4. 当前未完成 / 需后续步骤的事项

| 事项 | 归属 | 说明 |
|---|---|---|
| GitHub 组织/仓库确认与创建、公开仓库导出（干净历史） | S11 | 未做；仓库名不得自定 |
| `repository.url` 设置与 `--release` 检查 | S11 | 未做；确认 URL 后运行 set-repository.mjs |
| npmjs 账号/组织/2FA/包名现场核对 | S11 | 已取消（没有 npm 账号，不发布 npm 包） |
| trusted publisher 配置、bootstrap、首次 OIDC 发布 | S12 | 已取消，不再执行 |
| 双包实际发布、provenance/哈希/安装核对、S12 收尾记录 | S12 | 已取消（npm 发布取消，不再执行） |
| 公开仓库的独立构建配置（devDependencies、tsconfig、测试对 apps/ 的依赖） | S11 | 见 OPEN-SOURCE-SCOPE.md 的注意事项；不得导出内部 contracts/apps |
| 把代码复制到 CNB 私有工作仓库 `XinZhi_OpenTools` | S11（建议） | 它目前是 docs-only 指针仓库；本轮未搬代码。若迁入，先按公开范围只放两包，再做秘密/许可复查；不要整仓搬运 |

## 5. 同版本防线、manifest 来源与四面同哈希核验（2026-12-19 补充）

- **同一版本只能对应同一套制品。** 已公开可下载（本站下载 / GitHub Release）的 SHA-256 记在 `opensource/scripts/released-artifacts.json`（含 0.1.0 两渠道、0.1.2 站点的观测值；只追加不改历史）。`node opensource/scripts/build-release-artifacts.mjs` 与 `node opensource/scripts/verify-open-source.mjs --release` 会用这份账本核对当前候选制品：同版本 SHA-256 不同直接 FAIL 并提示 bump 版本（如 `0.1.2 → 0.1.2`），不要覆盖已发版本或同版本换 hash 重发。新版本没有账本记录时正常通过；发布并四面核对通过后可用 `verify-release-surfaces.mjs --record` 把本次指纹记入账本。
- **manifest 来源字段（LEGACY-05）：** `release-manifest.json` 必须同时写清 `gitHead`（公开 GitHub 仓库可查的提交）与 `publicRepository`；CNB 内部事实另记 `sourceRepository` / `sourceCommit`。`sourceRepository` 必须是唯一源码仓 `weixintech/XinZhi_Tools`，`sourceCommit` 必须是该仓 main 可达的提交；不得把 `AIGongZuoTai` 写成 sourceRepository。CNB checkout 里构建时必须传 `--public-commit <公开 GitHub 提交 SHA>`（或换到公开 GitHub 仓库 checkout 构建），未提供直接 FAIL —— 不再把 CNB 内部提交冒充 `gitHead`。可覆盖 `--source-repository`、`--source-commit`、`--public-repository`；不得把凭据写进 URL。
- **发布后四面同哈希（LEGACY-01）：** 站点下载实际字节 / `capabilities.localTools` 声明 / GitHub Release 附件 / `release-manifest.json` 都要同哈希。四面上线后运行：

```sh
node opensource/scripts/verify-release-surfaces.mjs \
  --api-base <协作 API 基址，例如 https://<部署域名>/<部署路径>/api/collaboration/v1> \
  --repository WeiXinTech/XinZhi_Tools --tag v<版本> \
  --manifest <发布目录>/release-manifest.json --json --out <report.json>
# 省略 --manifest 时读取 GitHub Release 的 release-manifest.json 附件；--site-base 可显式指定站点根（默认从 api-base 推导）
```

  该脚本也支持 `--github-api-base`（默认 GitHub 公共 API）、`--token-env`（默认 `GITHUB_TOKEN`）、`--access-token-env`（平台 capabilities 需授权时用，默认 `XINZHI_ACCESS_TOKEN`；只从环境读取、不打印）与 `--timeout-ms`。任一面缺失或 SHA-256/size 不一致即退出 1；四面全部一致时退出 0，加 `--record` 才写账本（若 ledger 已有同版本不同指纹会失败、不写账本）。切勿在四面不一致时宣告发布完成。
- **CLI 安装指纹（BUG-02 自检提示）：** CLI 在配置目录 `artifact-fingerprints.json` 记录当前版本制品的 SHA-256（首次确认当前版本及每次 `upgrade` 成功后写入）；之后 `check` / `doctor` 发现同版本清单 SHA-256 与记录不同会给出「同版本制品已变」提示（`state=update-available`、`artifactChanged=true`），`upgrade` 会重新下载校验后安装，不再因 `current` 早退。同版本同 hash 不提示、仍为 `current`。`doctor --json` 的 `doctor.artifactFingerprintPath` 可查指纹文件位置。
- **BUG-04 部署授权：** `organizations.enterprise_code` 的列级 `SELECT` 授权、`has_column_privilege` 读回与 `COLLABORATION_TASK_CODE_GRANT_REQUIRED` 启动报错见内部部署 runbook 的「智能空间协作迁移」授权清单；迁移后也须用实际运行角色读回。
