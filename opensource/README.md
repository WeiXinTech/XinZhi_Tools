# xinzhi 开源发布资料（S11）

本目录是 **xinzhi-cli（含随包 SDK）与 xinzhi Skill** 的开源许可、范围说明、发布清单和检查脚本。它不是完整的产品文档。GitHub 公开仓库已建立：<https://github.com/WeiXinTech/XinZhi_Tools>；2026-12-18 已重发 GitHub Release `v0.1.0`（CLI sha256 `655dad19…`、Skill `566a7441…`）；2026-12-19 发布 `v0.1.2`（CLI sha256 `b08f5a04…`、Skill `531a99e5…`），与线上站点、capabilities 和 release-manifest 四面同哈希。**npm 发布已取消**（2026-12-19 用户决定：没有 npm 账号，不发布 npm 包）；原 npm 相关待办已撤回。

## 公开什么

| 公开物 | 源目录 | npm 包 | 版本 | 主许可 |
|---|---|---|---|---|
| xinzhi-cli（含随包 SDK） | `packages/xinzhi-cli/` | `@weixintech/xinzhi-cli` | 0.1.3 | Apache-2.0（代码）；文档与 Skill 文本 CC-BY-4.0 |
| xinzhi Skill | `packages/xinzhi-skill/` | `@weixintech/xinzhi-skill` | 0.1.3 | CC-BY-4.0（Skill 文本与文档）；脚本 Apache-2.0 |

服务端、Web、其它产品、业务数据、凭据、部署配置**不开源**；心织桌面客户端在独立公开仓库 [WeiXinTech/XinZhi_Desk](https://github.com/WeiXinTech/XinZhi_Desk) 开源，源码不并入本仓库。完整边界、导出注意事项与发布顺序见 `OPEN-SOURCE-SCOPE.md`；机器可读范围见 `open-source-config.json`。

## 目录

| 文件 | 用途 |
|---|---|
| `LICENSE` / `LICENSE-CC-BY-4.0` | Apache-2.0（代码）与 CC-BY-4.0（文档、Skill 文本）全文 |
| `NOTICE.md` | 版权、双许可范围与署名示例 |
| `THIRD_PARTY_NOTICES.md` | 第三方依赖（无运行时依赖；构建/测试工具不随包分发） |
| `TRADEMARK.md` | 商标和名称使用说明 |
| `OPEN-SOURCE-SCOPE.md` | 公开/闭源范围、发布顺序、S11/S12 注意事项 |
| `RELEASE-CHECKLIST.md` | S10→S11→S12 检查清单（含 trusted publishing、48 小时窗口、发布后对账） |
| `open-source-config.json` | 公开包清单、公开/闭源目录、许可与发布配置（`githubRepositoryUrl` 已设置为 WeiXinTech/XinZhi_Tools） |
| `workflows/publish-npm.yml` | S12 公开仓库 `.github/workflows/publish-npm.yml` 的模板 |
| `scripts/` | 开源就绪检查、敏感扫描、npm pack 审计、发布制品 SHA256、设置 repository.url |

两个 npm 包目录内也有相同内容的 `LICENSE`、`NOTICE.md`、`THIRD_PARTY_NOTICES.md`、`TRADEMARK.md` 副本（以及另一种许可全文），随 npm tarball 分发。

## 现在就能跑的检查

```sh
node opensource/scripts/verify-open-source.mjs      # 全套：元数据/许可/声明/范围/workflow/扫描/pack
node opensource/scripts/scan-public-files.mjs       # 内网地址、凭据、私钥、禁止文件扫描
node opensource/scripts/check-package-contents.mjs  # 两个包 npm pack 的实际文件清单
node opensource/scripts/build-release-artifacts.mjs --out-dir .tmp/open-source-release
node opensource/scripts/verify-open-source.mjs --release   # S11 设置 repository.url 之后的发布前门禁
```

- `repository.url` 已按用户确认的地址设置为 `https://github.com/WeiXinTech/XinZhi_Tools`；`verify-open-source.mjs --release` 要求 0 pending / 0 fail，当前已通过。
- 如仓库地址变更，重新运行 `node opensource/scripts/set-repository.mjs https://github.com/OWNER/REPO`。
- `build-release-artifacts.mjs` 只收集并校验站点已生成的同批制品（`xinzhi-cli-<version>.tgz`、`xinzhi-SKILL.md`），写出 `SHA256SUMS` 与 `release-manifest.json`，不发布任何东西。它会读取 AIGongZuoTai 的候选契约和三个 Web 站点副本：在 AIGongZuoTai 的 `xinzhi-tools` 子模块里运行会自动定位父仓；其他 checkout 用 `--aig-root <AIG root>` 或 `XINZHI_AIG_ROOT`。`verify-open-source.mjs --release` 的内部指纹核对同样如此（未找到父仓时只做源代码仓自检）。

## 当前状态（S11）

- [x] 两个包的 `private: true` / `UNLICENSED` 已移除；`license` 分别为 `Apache-2.0` / `CC-BY-4.0`；`publishConfig.access = public`；`files` 带上许可与声明。
- [x] Apache-2.0 / CC-BY-4.0 全文、`NOTICE.md`、`THIRD_PARTY_NOTICES.md`、`TRADEMARK.md`；包目录与 `opensource/` 副本一致。
- [x] `files`/`npm pack` 审计：两个包含许可声明与包内容，不含源码、测试、环境文件、构建脚本或内部文件。
- [x] 敏感扫描：公开范围（两个包 + `opensource/`）无内网地址、凭据、私钥、真实内部 ID 或禁止的构建/环境文件。
- [x] `repository.url`：已设置为 <https://github.com/WeiXinTech/XinZhi_Tools>。
- [x] GitHub 组织 `WeiXinTech` 的公开仓库 `XinZhi_Tools` 已建立，公开范围以干净导出导入（无内部 Git 历史）。
- [x] 公开导出已通过独立 `npm ci`、build、test 与 `verify-open-source.mjs --release`。
- [x] **npm 发布已取消**（2026-12-19 用户决定：没有 npm 账号，不发布 npm 包）；npmjs 账号、trusted publisher、npm publish 均不再执行。
- [x] 站点下载与 GitHub Release 两个入口继续有效。

npm 相关已撤回（历史清单与已取消标注见 `RELEASE-CHECKLIST.md` 顶部说明）。
