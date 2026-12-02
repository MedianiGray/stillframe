# 代码签名：把「未知发布者」这条去掉

现状：`Stillframe_0.4.0_x64-setup.exe` 是**未签名**的裸包——`tools/signature-check.mjs` 实测证书表 `offset=0 size=0`。Windows 上首次运行会被 SmartScreen 拦一道，双击显示「未知发布者」。

签名要解决的就是这一条：安装器与可执行文件的发布者能被系统认出来。但**签名不会立刻消掉 SmartScreen**：SmartScreen 看的是「这个签名者对这批文件的下载量/用户举报」，新证书照样会提示，只是文案从「未知发布者」变成「发布者 X，未被广泛下载」。要立竿见影只有 EV 证书。

---

## 一、先看三条路，别急着买

| 路线 | 价格 | 证书主体（用户在 Windows 上看到的名字） | 能不能在 CI 里自动签 | 适合谁 |
| --- | --- | --- | --- | --- |
| **SignPath Foundation（OSS 免费）** | 0 | `SignPath Foundation` | 能，官方 GitHub Action，私钥在它的 HSM | 本仓库这种 MIT 开源项目，最省事 |
| **Certum Open Source Code Signing in the Cloud** | €49 净/年（另有 €25 的卡片版） | `Open Source Developer <你的名字>` | 取决于它的云签客户端，一般要一台 Windows 常驻 | 想让发布者写自己名字、且接受手动签 |
| **Azure Artifact Signing（原 Trusted Signing）** | 约 $9.99/月 | 你的身份/组织 | 能，云 HSM | **中国个人暂不适用**（见下） |
| OV / EV 证书（Sectigo、DigiCert 等） | €200–600+/年，EV 更贵 | 你的名字/组织 | **不能**：OV/EV 私钥在 USB 令牌里，导不出去，只能在本机签 | 要 EV 的即时信誉 |

三条硬事实（都是查过官方页面的）：
1. **CA/Browser 论坛从 2023 年起要求 OV/EV 代码签名证书的私钥存放在硬件模块里**，实体令牌不能导出。所以「买了 OV 证书丢进 GitHub Actions 自动签」这条路本身不成立——CI 拿不到私钥。这也是云签服务存在的原因。
2. **Azure Artifact Signing 有地域限制**：组织限美国、加拿大、欧盟、英国；**个人开发者目前只限美国和加拿大**。中国内地的个人账号走不通，官方文档明确让这类开发者去用 OV 证书。
3. **Certum 的 OSS 证书限个人、限非商业用途**，且它的条款里「被用于商业分发」会被吊销——本项目是 MIT 开源、自己发 Release，符合；但如果哪天做成付费产品，这条就踩线了。

结论：**先申请 SignPath 的 OSS 计划**。它是本项目最合适的：免费、私钥不落本地、有 GitHub Action、审核对象是「公开仓库 + OSI 许可 + 持续维护 + 无闭源组件」，本仓库四条都满足。

---

## 二、SignPath 这条路怎么走（你只需要做前两步）

我不能替你完成实名与授权，下面第 1、2 步必须你本人操作；第 3 步起代码侧我已经写好。

### 1. 申请（你操作，约 10 分钟填表）

- 入口：`https://signpath.io/open-source`（SignPath Foundation 的 OSS 计划）。
- 要准备的材料：仓库地址 `https://github.com/MedianiGray/stillframe`、许可证（MIT，`LICENSE` 已在仓库根）、一句话说明（Windows 截图/长图/录屏工具，Tauri 2 桌面端）、你的联系方式。
- 审核口径来自 `https://signpath.org/terms.html`：OSI 认可的开源许可、公开仓库、活跃维护、不含闭源组件、不含恶意代码。仓库里 `desktop/` 是自研 Tauri 壳、`extension/` 是 MV3 扩展，没有引入闭源二进制（FFmpeg 是独立进程调用的系统库，按 GPL 聚合处理并已写进 `NOTICE.md`）。
- 通过后会给你四样东西：`organization-id`、`project-slug`、`signing-policy-slug`、`artifact-configuration-slug`。这四个名字必须用控制台里的真实值。

### 2. 授权与配置（你操作，约 5 分钟）

- 在 GitHub 上安装 **SignPath GitHub App**，只授权 `MedianiGray/stillframe` 这一个仓库（它要读 Release 工件、收 webhook）。
- 控制台里建 Project（连到这个仓库）→ 建 Authenticode 签名策略（指向 `.exe`）→ 建 Artifact Configuration（一个 `nsis-installer`，匹配 `Stillframe_*.exe`）。
- 仓库 Settings → Secrets and variables → Actions，加两个 secret：
  - `SIGNPATH_API_TOKEN`（控制台里生成，权限只要 submit signing request）
  - `SIGNPATH_ORGANIZATION_ID`
- **只要 `SIGNPATH_API_TOKEN` 不存在，`.github/workflows/release.yml` 的签名段整段跳过**，出未签名包，构建不会红。

### 3. 我已经接好的部分（`.github/workflows/release.yml`）

顺序是「打包 → 上传未签名工件 → SignPath 签 → 把签名版覆盖回 bundle → 判签名 → 算哈希 → 写发布说明 → 发 Release」。几个刻意的设计：

- **先签后算哈希**：签名会改变文件字节，哈希必须在签名之后算，否则用户核对的是签名前的哈希，永远对不上。
- **签名状态是硬判据**：`Signature status` 这一步跑 `tools/signature-check.mjs` 读 PE 证书表。没签名退出码 2、有签名但链崩退出码 1、可信 0。配了签名却出未签名包 → 这一步直接 `throw`，不让裸包发出去。
- **发布说明自动分版**：签上了就写「已做 Authenticode 签名」，没签就写「未签名，会被 SmartScreen 拦」——同一份文案不能既说签了又说没签。
- 你要改的只有三个 placeholder：`project-slug: stillframe`、`signing-policy-slug: release-signing`、`artifact-configuration-slug: nsis-installer`，换成控制台里的实际值即可（action 的输入名已对着 `signpath/github-action-submit-signing-request@v1` 的 `action.yml` 核过）。

---

## 三、验证签名（不用装 Windows 也能判）

本地 / CI 两侧都能用：

```bash
# 有没有签名（0 已签、1 签名坏、2 未签）
node tools/signature-check.mjs Stillframe_0.4.0_x64-setup.exe

# 期望已签名，没签就非零退出（CI 用这个口径）
node tools/signature-check.mjs Stillframe_0.4.0_x64-setup.exe --expect signed
```

原理是读 PE 头的数据目录索引 4（Security Directory）——没签名时这个字段恒为 0。这套判据有单测钉着（`tests/pe-signature.test.ts`，5 条），因为偏移量一旦写错，脚本会对所有文件都说「没签名」，而 CI 是静默的。

Windows 上再用系统口径复核一次（这条才是用户真实体验）：

```powershell
Get-AuthenticodeSignature .\Stillframe_0.4.0_x64-setup.exe | Format-List Status, SignerCertificate
# 期望 Status = Valid；SignerCertificate.Subject 里能看到 SignPath Foundation 或你的名字
```

Linux 上想连证书链一起验，`apt install osslsigncode` 后 `osslsigncode verify -in <文件>`（缺根证书时会报 Failed，属正常，加 `--allow-untrusted` 只判存在性）。

---

## 四、如果 SignPath 不给过

按顺序退：**Certum 云签（€49/年）** → 自己买 **OV 证书**，但 OV 只能本机签，那就走「手动签 + 手动传」：Windows 上 `signtool sign /tr http://timestamp.digicert.com /td sha256 /fd sha256 /a <文件>`，签完把 exe 与重新算的 `SHA256SUMS.txt` 传进 Release。EV 只在「必须立刻没有 SmartScreen 提示」时才值得多花几倍的钱。

无论哪条路，时间戳服务器都别省：`/tr http://timestamp.digicert.com /td sha256`（RFC3161）。没有时间戳，证书一到期，之前发的包全部变成「签名过期」。
