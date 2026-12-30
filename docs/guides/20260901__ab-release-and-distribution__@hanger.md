# AB 发布与分发

AB 以一个 Git revision 和一个 SemVer 版本同时发布 TypeScript SDK、macOS arm64 与 Linux x64 native runtime、Agent Skill。Git tag 是发布身份，npm 是程序库分发渠道，公开 GitHub 仓库是通用 Skill 分发渠道；三者不建立各自独立的版本线。

## 发布单元

| 单元 | 公共身份 | 用户入口 |
|---|---|---|
| Core SDK 与 Agent facade | `@hanger-source/ab` | `npm install @hanger-source/ab` |
| macOS arm64 runtime | `@hanger-source/ab-runtime-darwin-arm64` | SDK 的 exact-version optional dependency |
| Linux x64 runtime | `@hanger-source/ab-runtime-linux-x64` | SDK 的 exact-version optional dependency |
| Agent Skill | `skills/ab` | `npx skills add hanger-source/ab --skill ab` |

Skill 安装命令中的 `npx` 运行通用 `skills` CLI；AB Skill 本身从 GitHub 仓库读取，不额外发布一份 npm Skill 包。Skill 内置版本匹配的已编译 SDK、native runtime 与主题文档，因此 Agent 使用 Skill 时不依赖项目目录或全局 npm resolution。

## 版本与渠道

AB 只接受以下版本形式：

| SemVer | Git tag | npm dist-tag | 用途 |
|---|---|---|---|
| `0.3.0-alpha.1` | `v0.3.0-alpha.1` | `alpha` | 早期公开验证 |
| `0.3.0-beta.1` | `v0.3.0-beta.1` | `beta` | 功能基本收敛后的验证 |
| `0.3.0-rc.1` | `v0.3.0-rc.1` | `rc` | 稳定版候选 |
| `0.3.0` | `v0.3.0` | `latest` | 稳定发布 |

预发布序号必须显式递增。发布脚本不接受无渠道的自定义后缀，不把 prerelease 自动提升成稳定版，也不覆盖已经发布到 npm 的相同版本。

用户通过 dist-tag 选择风险等级：

```bash
npm install @hanger-source/ab@alpha
npm install @hanger-source/ab@beta
npm install @hanger-source/ab@rc
npm install @hanger-source/ab
```

## 准备一个版本

在干净的工作区给出目标版本，先同步 workspace、SDK、两个 native 包、Cargo、Skill metadata 和协议产物。

```bash
bun run release:prepare -- 0.3.0-alpha.1 --metadata-only
```

按下方双平台构建步骤生成同一版本的两个 runtime，再打包 SDK 和 Skill。运行 `bun run verify:ci` 校验发布内容。

准备完成后审阅变更并提交。Git tag 必须精确等于 `v` 加仓库版本；GitHub prerelease 标记必须与版本是否包含 `alpha`、`beta` 或 `rc` 一致。

## GitHub Release 与发布说明

发布说明是 GitHub Release 的正文，不是 `npm publish` 参数，也不是 CI 日志。仓库中的 `.github/release.yml` 定义自动生成说明的分类：Highlights、Fixes、Documentation、Maintenance 与 Other changes。GitHub 根据上一个 tag 以来合并的 pull request 和 commit 生成正文，maintainer 在真正发布前仍可审阅和补充兼容性、已知限制或迁移说明。

预发布版本创建为 GitHub prerelease：

```bash
gh release create v0.3.0-alpha.1 \
  --target main \
  --prerelease \
  --generate-notes \
  --title "AB 0.3.0-alpha.1"
```

稳定版不带 `--prerelease`：

```bash
gh release create v0.3.0 \
  --target main \
  --generate-notes \
  --title "AB 0.3.0"
```

`gh release create` 创建 tag 和公开 Release。Release 的 `published` 事件触发 npm workflow。公开 tag 固定指向发布提交。若要修改源码或包内容，提交改动并准备新版本。若只需修正 npm 授权，按下方步骤续发原版本。

## GitHub 自动化

`.github/workflows/ci.yml` 在 pull request 和 `main` push 上使用 macOS arm64 与 Linux x64 runner，验证：

- Rust format、Clippy 与 workspace tests；
- Node REPL host tests、TypeScript typecheck 与 benchmark typecheck；
- protocol 和 Agent 文档没有陈旧生成物；
- release native、SDK 和自包含 Skill 能从同一源码构建；
- npm tarball 内容、公共 package identity、Skill metadata、manifest 与两个 native binary 的 build id 完全一致；
- `skills` CLI 能从仓库发现 `skills/ab`。

登录态网站和持久 profile 的交互试验不在公共 CI 中运行。它们需要真实用户现场，属于发布前的本地复杂场景证据，不由无登录状态的 GitHub runner 冒充。

`.github/workflows/release.yml` 检出 Release 对应 tag，执行校验并根据 SemVer 计算 npm dist-tag。Ubuntu 先发布 Linux x64 runtime。它成功后，macOS 依次发布 arm64 runtime 和 SDK。两个 runtime 都取自该 tag 下的 `skills/ab/runtime/native/`。任一 runtime 发布失败时，SDK 发布会被跳过。

Skills.sh 不需要单独的 upload workflow。公开仓库和 `skills/ab/SKILL.md` 是分发事实；真实用户通过 `skills` CLI 安装后，skills.sh 根据其公开机制发现和统计该 Skill。

## npm 发布授权

GitHub Actions 使用 OIDC 短期身份。每个包独立设置 [npm Trusted Publisher](https://docs.npmjs.com/trusted-publishers/)。在下列三个包的 Settings 中分别确认 GitHub Actions 配置。

- [Linux x64 runtime](https://www.npmjs.com/package/@hanger-source/ab-runtime-linux-x64/access)
- [macOS arm64 runtime](https://www.npmjs.com/package/@hanger-source/ab-runtime-darwin-arm64/access)
- [TypeScript SDK](https://www.npmjs.com/package/@hanger-source/ab/access)

| 字段 | 值 |
|---|---|
| Organization or user | `hanger-source` |
| Repository | `ab` |
| Workflow filename | `release.yml`，只填文件名 |
| Environment | 留空，与当前 workflow 一致 |
| Allowed actions | 允许直接执行 `npm publish` |

新增平台时，维护者首次创建包后也要为该包完成上述配置。一次手动发布只能证明当前维护者有权限。只有工作流实际发布新版本才能验证该包的 OIDC 权限。

## 续发中断的版本

先看 Release 日志中失败的包名与步骤。若公开包的 `npm publish` 在 PUT 时收到 `E404`，核对该包的发布权限、仓库和工作流文件名。若有维护者账号，还可以在已登录的终端用 [`npm trust list`](https://docs.npmjs.com/cli/v11/commands/npm-trust/) 查询该包。

修正授权后重跑原 Release。脚本先比较已发布版本和本地 tarball 的 SHA-1。内容一致时跳过上传，内容不同则停止。重跑不会移动已存在版本的 dist-tag。

npm 接受上传后，版本、渠道标签和压缩包可能分时生效。脚本会等待目标版本出现在指定渠道，核对完整性信息，并匿名下载压缩包与本地文件逐字节比较。每个包最多等待 15 分钟。同步超时先检查 npm 状态和渠道指向，内容不一致时立即停止。两个 runtime 都通过后才继续发布 SDK。

如需由维护者本地续发，请使用原 tag 对应的 SDK 构建产物，并确认两个 `sdk/native/<平台>/bin/ab-runtime` 与该 tag 随 Skill 提交的文件逐字节一致。以下以 `rc` 渠道为例，从仓库根目录运行。

```bash
npm login --registry=https://registry.npmjs.org/ &&
bun run release:check &&
node scripts/publish-package.mjs ./sdk/native/linux-x64 rc &&
node scripts/publish-package.mjs ./sdk/native/darwin-arm64 rc &&
node scripts/publish-package.mjs ./sdk/ts rc
```

每步成功后再继续。按 npm 提示完成本人验证。不要将本地凭据提交到仓库。

## 发布后的事实检查

从工作区外的空目录检查三个包的 `rc` 都指向目标版本，然后仅安装 SDK。保持 npm 的 optional dependencies 开启。

```bash
npm view @hanger-source/ab-runtime-linux-x64@rc version --registry=https://registry.npmjs.org/
npm view @hanger-source/ab-runtime-darwin-arm64@rc version --registry=https://registry.npmjs.org/
npm view @hanger-source/ab@rc version optionalDependencies --json --registry=https://registry.npmjs.org/
npm install @hanger-source/ab@rc --registry=https://registry.npmjs.org/
platform=$(node -p 'process.platform + "-" + process.arch')
./node_modules/@hanger-source/ab-runtime-"$platform"/bin/ab-runtime --build-id
```

在 macOS arm64 和 Linux x64 上分别检查 npm 自动安装的 runtime，确保其 build ID 与目标版本的 `skills/ab/runtime/manifest.json` 一致。用 `npx skills add hanger-source/ab --skill ab` 验证公开 Skill 安装。再通过安装后的客户端连接 Chrome，在独立后台页验证点击、输入和滚动。

## Linux x64 与双平台 Skill 构建

Skill 现在同时包含 `runtime/native/darwin-arm64/bin/ab-runtime` 与
`runtime/native/linux-x64/bin/ab-runtime`。两个二进制必须来自同一源码 build ID；
不能只更换当前机器的可执行文件后提交不匹配的 Skill。

当版本或 runtime/SDK 源码改变时：

1. 按准备步骤同步目标版本。
2. 将源码提交到构建分支，运行 **Build native Skill runtimes** GitHub Actions
   （macOS arm64 和 Ubuntu 22.04 x64）。
3. 下载两个产物，分别将 `ab-runtime` 放到
   `sdk/native/darwin-arm64/bin/` 与 `sdk/native/linux-x64/bin/`，保持可执行权限。
4. 运行 `bun run build:sdk && bun run package:skill && bun run release:check`。
   打包脚本检查两份 runtime 与同一个 SDK、build ID 和版本一致。
5. 提交生成的完整 Skill，确认三个 npm 包的发布授权后创建 GitHub Release。
