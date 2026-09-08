import AdmZip from 'adm-zip';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const rootDir = path.join(import.meta.dir, '..');
const releaseDir = path.join(rootDir, 'release');
const packageDir = path.join(releaseDir, 'dol-mod-protection-tools');

await rm(packageDir, { recursive: true, force: true });
await mkdir(packageDir, { recursive: true });

await Bun.$`bun build --compile src/keygen.ts --outfile dist/[DMPT]-keygen.exe`.quiet();
await Bun.$`bun build --compile src/credential.ts --outfile dist/[DMPT]-credential.exe`.quiet();
await Bun.$`bun build --compile src/zip-to-modpack.ts --outfile dist/[DMPT]-modpack.exe`.quiet();

const files = [
  ['dist/[DMPT]-keygen.exe', '[DMPT]-keygen.exe'],
  ['dist/[DMPT]-credential.exe', '[DMPT]-credential.exe'],
  ['dist/[DMPT]-modpack.exe', '[DMPT]-modpack.exe']
] as const;

for (const [from, to] of files) {
  await Bun.write(path.join(packageDir, to), Bun.file(path.join(rootDir, from)));
}

await Bun.write(
  path.join(packageDir, 'README.txt'),
  [
    'DOL Mod Protection Tools',
    '',
    '1. [DMPT]-keygen.exe',
    '   双击运行。生成 keys.json 和 auth.json。',
    '',
    '2. [DMPT]-credential.exe',
    '   双击运行。生成或解析凭证。推荐直接使用 keys.json。',
    '',
    '3. [DMPT]-modpack.exe',
    '   把其它作者的模组 .zip 拖到它上面，或双击后按提示选择加密模式。',
    '   会生成 .modpack，也会生成用于检查的注入测试 zip。',
    '   如果拖拽转换时缺少 auth.json，会自动生成密钥、凭证、auth.json 和 modpack。',
    '   拖拽转换时可直接选择是否启用无凭证密码模式，以及自动生成凭证时使用日刷新或月刷新。',
    '   命令行转换可使用 --no-credential-password 启用无凭证密码模式；仍会加密 payload，但不再要求玩家输入带 password 的凭证。',
    '   可配合 --encryption-password 指定固定 payload 密码；未指定时会随机生成。',
    '',
    'auth.json 完整示例:',
    '{',
    '  "key": "main",',
    '  "subject": "MyMod",',
    '  "name": "My Mod",',
    '  "publicKey": "BASE64_SPKI_PUBLIC_KEY",',
    '  "prompt": {',
    '    "title": "授权验证",',
    '    "label": "请输入 My Mod 的授权凭证",',
    '    "placeholder": "maplebirch-auth.<payload>.<signature>",',
    '    "hint": "请粘贴作者提供的完整授权凭证。"',
    '  },',
    '  "date": {',
    '    "period": "day",',
    '    "timezone": "Asia/Hong_Kong",',
    '    "graceDays": 0',
    '  }',
    '}',
    '',
    'auth.json 字段:',
    '- key: 必填，必须和签发凭证时的 key 一致。',
    '- subject: 可选，凭证绑定对象；未填写时使用模组名。',
    '- name: 可选，显示名称；也可作为签发工具读取的默认模组名。',
    '- publicKey: 必填，SPKI Base64 公钥或 WebCrypto JWK 对象。',
    '- prompt.title / label / placeholder / hint: 可选，授权弹窗文案。',
    '- date.period: 可选，day 为日凭证，month 为月凭证，默认 day。',
    '- date.timezone: 可选，日期凭证使用的时区，默认 UTC。',
    '- date.graceDays: 可选，日期宽限天数，默认 0。',
    '',
    '如果启用了 date 配置，凭证必须包含 date 字段；日凭证格式为 YYYY-MM-DD，月凭证格式为 YYYY-MM。',
    '可使用 --credential-period day|month 和 --timezone 选择刷新周期与时区。',
    '如果凭证包含 expiresAt，过期后会拒绝解锁。',
    '',
    '发布包不包含源代码。',
    ''
  ].join('\r\n')
);

const zip = new AdmZip();
await addDir(packageDir, '');
const zipPath = path.join(releaseDir, 'dol-mod-protection-tools.zip');
zip.writeZip(zipPath);
await rm(packageDir, { recursive: true, force: true });
console.log(`已生成发布包: ${zipPath}`);

async function addDir(dir: string, base: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = `${base}/${entry.name}`;
    if (entry.isDirectory()) {
      await addDir(full, rel);
      continue;
    }
    if ((await stat(full)).isFile()) zip.addFile(rel, Buffer.from(await Bun.file(full).arrayBuffer()));
  }
}
