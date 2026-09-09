# DOL Mod Protection Tools

秋枫白桦框架配套的 DOL 模组加密工具。

本工具需要搭配 [秋枫白桦框架](https://github.com/MaplebirchLeaf/SCML-DOL-maplebirchFramework) 使用。

## 工具

发布包按平台分别提供。Windows x64 包含：

- `[DMPT]-keygen.exe`：生成公私钥和 `auth.json`。
- `[DMPT]-credential.exe`：读取 `keys.json`，使用私钥签发授权凭证。
- `[DMPT]-modpack.exe`：将模组 `.zip` 转换为加密壳 `.modpack`。

Linux x64 包含相同的三个原生独立可执行文件，以及便于启动的：

- `[DMPT]-keygen.sh`
- `[DMPT]-credential.sh`
- `[DMPT]-modpack.sh`

Linux 首次解压后执行 `chmod +x ./*.sh`，再运行对应的 `.sh`。启动脚本会调用同目录内已编译的原生程序，不需要另外安装 Bun。

## 工作流程

1. 运行 `[DMPT]-keygen.exe`（Linux 使用 `[DMPT]-keygen.sh`），生成 `keys.json` 和 `auth.json`。
2. 运行 `[DMPT]-credential.exe`（Linux 使用 `[DMPT]-credential.sh`），读取 `keys.json` 生成授权凭证。
3. 将 `auth.json` 放入原始模组 zip 根目录，或在转换时通过参数提供。
4. Windows 可将模组 `.zip` 拖到 `[DMPT]-modpack.exe` 上；Linux 运行 `[DMPT]-modpack.sh` 并按提示选择，生成加密后的 `.modpack`。

拖拽转换时可以直接在命令行里选择是否启用无凭证密码模式、是否指定固定 payload 密码，以及自动生成凭证时使用日刷新或月刷新。也可以在命令行转换时使用 `--no-credential-password` 启用无凭证密码模式。该模式仍会加密 payload，但加密密码会写入 earlyload 解密器，不再要求转换时提供带 `password` 的凭证。可通过 `--encryption-password` 指定固定 payload 密码；未指定时会随机生成。

转换后的 `.modpack` 是一个壳模组：

- 壳包根目录只包含假的 `boot.json`、earlyload 解密器和若干 `.crypt` 分片。
- 原始 `boot.json`、`auth.json`、脚本、资源等都会进入加密 payload。
- 凭证模式下，玩家首次加载时输入授权凭证，框架验证通过后解密真实模组；无凭证模式下，earlyload 解密器会直接用内嵌密码解密。解密后的真实模组都会通过 ModLoader 懒加载接口注入。
- 凭证验证失败或关闭弹窗时，框架会禁用该加密模组。

模组名始终读取 zip 内的 `boot.json.name`。
发布包不包含源代码，也不需要安装 Bun。凭证只能由私钥签发，不能从凭证反推出私钥。

## auth.json

`auth.json` 用于声明加密模组的公钥和凭证校验信息。转换后它会被放入加密 payload，不会直接暴露在壳包根目录。签发凭证不需要读取 `auth.json`，`[DMPT]-credential.exe` 会从 `keys.json` 读取私钥、模组名和授权 key。

完整示例：

```json
{
  "key": "main",
  "subject": "MyMod",
  "name": "My Mod",
  "publicKey": "BASE64_SPKI_PUBLIC_KEY",
  "prompt": {
    "title": "模组加密",
    "label": "My Mod 凭证",
    "placeholder": "输入凭证",
    "hint": "请输入作者提供的授权凭证。"
  },
  "date": {
    "period": "day",
    "timezone": "Asia/Hong_Kong",
    "graceDays": 0
  }
}
```

字段说明：

| 字段                 | 必填 | 说明                                                                             |
| :------------------- | :--- | :------------------------------------------------------------------------------- |
| `key`                | 是   | 凭证标识，必须和签发凭证时的 `key` 一致。                                        |
| `publicKey`          | 是   | 用于校验凭证签名的公钥，支持 SPKI Base64 字符串或 WebCrypto JWK 对象。           |
| `subject`            | 否   | 凭证绑定对象，默认使用 `boot.json.name`。签发凭证时的 `subject` 必须与这里一致。 |
| `name`               | 否   | 弹窗中显示的模组名称。                                                           |
| `prompt.title`       | 否   | 弹窗标题。                                                                       |
| `prompt.label`       | 否   | 输入框上方文案。                                                                 |
| `prompt.placeholder` | 否   | 输入框占位文案。                                                                 |
| `prompt.hint`        | 否   | 弹窗提示文案。                                                                   |
| `date.period`        | 否   | 凭证刷新周期：`day` 为日凭证，`month` 为月凭证；默认 `day`。                     |
| `date.timezone`      | 否   | 日期凭证使用的时区，默认 `UTC`。                                                 |
| `date.graceDays`     | 否   | 日期宽限天数，默认 `0`。                                                         |

最小配置：

```json
{
  "key": "main",
  "publicKey": "BASE64_SPKI_PUBLIC_KEY"
}
```

如果启用了 `date` 配置，凭证必须包含 `date` 字段。日凭证格式为 `YYYY-MM-DD`，月凭证格式为 `YYYY-MM`。若凭证包含 `expiresAt`，过期后会被拒绝。

生成时可选择刷新周期：

```powershell
bun run keygen --out keys.json --auth-out auth.json --credential-period month --timezone Asia/Hong_Kong
bun run credential issue --keys keys.json
```

`credential` 会默认沿用 `keys.json` 中的刷新周期和时区，也可使用 `--credential-period day|month` 和 `--timezone` 临时覆盖。

## 说明

加密壳用于减少模组内容被直接查看的可能性，但它不能提供绝对保护。框架和前端运行环境都是玩家可访问的，真正敏感的私钥必须只保存在作者本地，不要放进模组或发布包。
