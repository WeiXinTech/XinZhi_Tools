# 开源发布前检查清单（AC-13 / AC-14；S10 → S11 → S12）

状态（S11，2026-12-18）：GitHub 组织 `WeiXinTech` / 公开仓库 <https://github.com/WeiXinTech/XinZhi_Tools> 已建立（干净公开导出），`repository.url` 已设置；独立 `npm ci`、build、test 与 `verify-open-source.mjs --release` 通过。2026-12-18 已从改名后的 main 重新发布 GitHub Release `v0.1.0`（旧 Release/tag 已删除；CLI sha256 `655dad19…`、Skill `566a7441…`；当前站点下载仍旧、待重新部署后再核对同哈希；`publish-npm` workflow 暂时 disabled）。npmjs 账号 / `@weixintech` 组织 / 2FA / 包名现场核对尚未确认；尚未 npm publish（S12）。

## 0. 硬边界（每一步都适用）

- 本仓库只开源 xinzhi-cli（含随包 SDK）与 xinzhi Skill；心织桌面客户端在独立公开仓库 https://github.com/WeiXinTech/XinZhi_Desk 开源，源码不并入本仓库；服务端、Web、其他产品、业务数据、凭据、部署配置保持闭源。不能把整个 monorepo 或 CNB 内部仓库公开。
- GitHub 使用 GitHub Free 组织 + public repo；新建干净公开库（不携带内部 `.git` 历史，不导入内网记录），组织名与仓库名由用户确认，禁止自行命名。安装包走 GitHub Releases，不进 Git。
- npm 只发官方 registry `https://registry.npmjs.org`；TUNA/npmmirror 等只是下游只读镜像（延迟几分钟到数小时），不作发布目标，也不能据镜像判断最新版或需更新。
- 发布顺序：CNB 开发验证 → 稳定定版 → 同一批制品与 SHA256 → 本站下载 → **GitHub 最后一步**（tag/Release）；不做双向同步。
- 连接页只保留“本站下载”和“GitHub Release”两个下载链接；不展示 GitHub 源码/克隆链接；两个入口都包含 `xinzhi-cli-<version>.tgz` 与 `xinzhi-SKILL.md`、SHA256 一致；npm 安装命令写在说明里。
- 两个包同版本 `0.1.0`；缺任一包、任一哈希不符，不得宣告 S12 完成。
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

- [ ] 确认 S10 已完成且候选稳定；记录候选 commit 与版本 `0.1.0`。
- [ ] 与用户确认 GitHub 组织名、仓库名、Owner；只用 GitHub Free 组织，不用 GitHub Enterprise。
- [ ] 核对 npmjs：`@weixintech` scope/组织归属当前账号；2FA 已开启；两个包在官方 registry 尚不存在（`npm view @weixintech/xinzhi-cli version`、`npm view @weixintech/xinzhi-skill version` 应为 404；若已存在，停止并重新确认）。
- [ ] 创建/确认公开 GitHub 仓库（干净新库）；把 `opensource/workflows/publish-npm.yml` 放到公开仓库 `.github/workflows/publish-npm.yml`，文件名必须是 `publish-npm.yml`。
- [ ] 运行 `node opensource/scripts/set-repository.mjs https://github.com/OWNER/REPO`，更新两个 `package.json` 的 `repository.url` 与 `opensource/open-source-config.json`；再运行 `node opensource/scripts/verify-open-source.mjs --release`，必须 0 pending / 0 fail。
- [ ] 在公开仓库（或干净导出）执行 `npm ci`、两个包的 test、build；确认只包含公开范围，未带入 apps/ 及内部文件；记录结果。
- [ ] S11 只做“核对与准备”：**不要在此时配置 trusted publisher**（新建配置 48 小时内未成功发布即过期）。
- [ ] 记录证据（不含凭据）：组织/仓库 URL、npm scope 归属、包名查询结果、2FA 状态、workflow 文件名。

## 3. S12 最终发布（最后一步）

### 3.1 定版与同一批制品

- [ ] 确认两个包的 `version` 与 Skill frontmatter `version` 都是 `0.1.0`；`node opensource/scripts/verify-open-source.mjs --release` PASS。
- [ ] 跑完整相关测试、typecheck；记录准确 commit、时间、输出摘要。
- [ ] 生成同批制品并保存 SHA256：`node opensource/scripts/build-release-artifacts.mjs --out-dir <发布目录>`。产物为 `xinzhi-cli-0.1.0.tgz`、`xinzhi-SKILL.md`、`SHA256SUMS`、`release-manifest.json`。核对：三份站点副本一致；contract 的 sha256/size 一致；CLI 包内 SKILL.md 与站点一致。
- [ ] 先更新本站下载（三份 Web 静态文件与 capabilities 哈希），核对与 SHA256SUMS 一致。
- [ ] 准备 GitHub Release 附件：同一份 tgz、`xinzhi-SKILL.md`、`SHA256SUMS`；GitHub 自动生成源码 zip/tar.gz 供审计（仅审计）。GitHub tag / Release 是最后一步。

### 3.2 首次建包 + trusted publisher（S12，两步连续，注意 48 小时）

- [ ] bootstrap：用有权限的当前认证用户交互式 2FA，或创建临时限权 granular token（只限这两个包、最短有效期），给两个包各发布一次同版本（`npm publish --access public`）；**bootstrap 不算最终完成**。不要默认使用长期 automation token；不要把 token 写进仓库、日志或证据。
- [ ] 立即在两个包的 npmjs.com → Settings → Trusted publishing 配置 GitHub Actions：Organization/user=确认后的 GitHub 组织；Repository=公开仓库名；Workflow filename=`publish-npm.yml`（逐字一致，含 `.yml`）；Allowed actions 显式允许 `npm publish`（只允许 npm stage publish 不算全自动）；管理 dist-tag 无需开启。若使用 GitHub environment，名称必须与 npm 配置一致。
- [ ] 新建 trusted publisher 后 **48 小时内**必须完成首次成功发布（成功发布后才验证绑定）；若 bootstrap 已用掉最终版本，则发布下一个 patch 版本，确保两个包与 GitHub Release 同版本、同批制品。
- [ ] 由有权限的人在 GitHub UI 创建 GitHub Release（非 GITHUB_TOKEN 身份，GITHUB_TOKEN 创建的 Release 不会触发新 workflow）；或用 tag push / 人工 workflow_dispatch 触发 `publish-npm.yml`。
- [ ] workflow 必须：`id-token: write`、GitHub-hosted runner、npm CLI ≥ 11.5.1、Node ≥ 22.14、官方 registry、两个包都 `npm publish --access public`、发布后读官方 registry 验证版本；不依赖镜像同步。
- [ ] 发布后立即删除临时 token；在两个包的 Package settings → Publishing access 选“Require two-factor authentication and disallow tokens”；2FA 保持开启。

### 3.3 发布后核对（AC-14，必须两个包都做）

- [ ] 官方 npm registry 可查、可安装（不要用镜像结果代替）：

```sh
npm view @weixintech/xinzhi-cli@0.1.0 version dist.tarball dist.integrity dist.attestations --json
npm view @weixintech/xinzhi-skill@0.1.0 version dist.tarball dist.integrity dist.attestations --json
tmp="$(mktemp -d)"; npm install --prefix "$tmp" -g @weixintech/xinzhi-cli@0.1.0; "$tmp/bin/xinzhi-cli" --version
```

- [ ] 两个包的 provenance 可查（`dist.attestations` 非空；public repo + public package + trusted publishing 会自动生成）；没有 provenance 不得宣告完成。
- [ ] 下载 GitHub Release 附件并核对：`xinzhi-cli-0.1.0.tgz`、`xinzhi-SKILL.md`、`SHA256SUMS` 与本站下载、本地发布目录逐字节/SHA256 一致；GitHub 自动源码归档存在（仅审计）。
- [ ] 对账 npm tarball：用 `npm pack @weixintech/xinzhi-cli@0.1.0` 等下载的 tarball 与 `SHA256SUMS` 比较（或核对官方 `dist.integrity`），两个包都通过。
- [ ] 国内镜像（npmmirror 等）只提示延迟，不决定成功；镜像未同步时，用本站或 GitHub Release 的同哈希 tgz 兜底。
- [ ] 记录：两个包的 npm URL / 版本 / SHA256、tag、commit、GitHub Release URL、镜像提示、验证命令与时间；归档显式，不自动。

**S12 完成判据**：两个包都在官方 npm registry 同版本可查可安装，provenance 可查；GitHub Release 附件与本站下载哈希一致且为同一批制品；缺任一包或任一哈希不符不得宣告 S12 完成；S12 收尾记录完整（两个包、tag、commit、Release URL、SHA256、镜像提示），归档显式。

## 4. 当前未完成 / 需后续步骤的事项

| 事项 | 归属 | 说明 |
|---|---|---|
| GitHub 组织/仓库确认与创建、公开仓库导出（干净历史） | S11 | 未做；仓库名不得自定 |
| `repository.url` 设置与 `--release` 检查 | S11 | 未做；确认 URL 后运行 set-repository.mjs |
| npmjs 账号/组织/2FA/包名现场核对 | S11 | 未做 |
| trusted publisher 配置、bootstrap、首次 OIDC 发布 | S12 | 未做；48 小时窗口与顺序见上 |
| 双包实际发布、provenance/哈希/安装核对、S12 收尾记录 | S12 | 未做（AC-14 不能由本轮替代） |
| 公开仓库的独立构建配置（devDependencies、tsconfig、测试对 apps/ 的依赖） | S11 | 见 OPEN-SOURCE-SCOPE.md 的注意事项；不得导出内部 contracts/apps |
| 把代码复制到 CNB 私有工作仓库 `XinZhi_OpenTools` | S11（建议） | 它目前是 docs-only 指针仓库；本轮未搬代码。若迁入，先按公开范围只放两包，再做秘密/许可复查；不要整仓搬运 |
