#!/usr/bin/env bun
import { flag, opt, parseArgs, printHelp } from './cli';
import { parseCredentialPeriod } from './crypto';
import { injectZip } from './inject';
import { createModPackFromZip } from './modpack';
import { ask, pause } from './prompt';

const { args, options } = parseArgs();

if (flag(options, 'help')) {
  printHelp('[DMPT]-modpack', [
    '用法:',
    '  bun run modpack --input mod.zip --out mod.modpack',
    '  bun run modpack --input mod.zip --zip-out mod.injected.zip',
    '  bun run modpack mod.zip --auto-auth',
    '  bun run modpack --input mod.zip --auth auth.json --credential maplebirch-auth... --public-key keys.public.json',
    '  bun run modpack --input mod.zip --auth auth.json --no-credential-password',
    '  bun run modpack mod.zip --auto-auth --credential-period month --timezone Asia/Hong_Kong',
    '  bun run modpack --input mod.zip --chunk-size 1048576',
    '',
    '把模组 zip 加密成 .crypt 分片，并生成只含 earlyload 解密器的 .modpack 壳包。',
    'auth.json、boot.json 和模组自身文件会进入加密 payload，不直接暴露在壳包里。',
    '使用 --auto-auth 且缺少 auth.json 时，会自动生成密钥、凭证和 auth.json。'
  ]);
  process.exit(0);
}

const cliArgs = Bun.argv.slice(2);
const draggedZip = cliArgs.length === 1 && Boolean(args[0]?.toLowerCase().endsWith('.zip'));
const interactive = cliArgs.length === 0 || draggedZip;
const input = draggedZip ? args[0] : interactive ? await ask('输入 zip 文件') : opt(options, 'input') || args[0];
if (!input) throw new Error('缺少输入 zip 文件。可使用 --input mod.zip，或把 zip 拖到转换工具上。');
const noCredentialPassword =
  flag(options, 'noCredentialPassword') || (interactive ? (await ask('启用无凭证模式（内嵌密码，不弹凭证窗口）？y/N', 'N')).toLowerCase() === 'y' : false);
const encryptionPassword =
  opt(options, 'encryptionPassword') || (noCredentialPassword && interactive ? await ask('固定加密密码，留空则随机生成') : undefined);
const credentialFromPrompt = interactive && !noCredentialPassword ? await ask('凭证内容，使用 --auto-auth 可留空') : undefined;
const autoAuth = flag(options, 'autoAuth') || draggedZip || (interactive ? (await ask('缺少 auth.json 时是否自动生成密钥？Y/n', 'Y')).toLowerCase() !== 'n' : false);
const credentialPeriodInput =
  opt(options, 'credentialPeriod') || (autoAuth && interactive && !noCredentialPassword ? await ask('凭证刷新周期 none/day/month', 'day') : undefined);
const timezone = opt(options, 'timezone') || (credentialPeriodInput && credentialPeriodInput !== 'none' && interactive ? await ask('凭证时区', 'Asia/Hong_Kong') : undefined);
const writeTestZip = interactive ? (await ask('是否同时生成注入测试 zip？Y/n', 'Y')).toLowerCase() !== 'n' : draggedZip;
const out = opt(options, 'out') || input.replace(/\.zip$/i, '.modpack');
const defaultZipOut = input.replace(/\.zip$/i, '.injected.zip');
const zipOut = opt(options, 'zipOut') || (writeTestZip ? defaultZipOut : undefined);
const chunkSize = opt(options, 'chunkSize') ? Number(opt(options, 'chunkSize')) : undefined;
const injected = await injectZip({
  input,
  credential: opt(options, 'credential') || credentialFromPrompt,
  encryptionPassword,
  noCredentialPassword,
  credentialPeriod: parseCredentialPeriod(credentialPeriodInput),
  timezone,
  auth: opt(options, 'auth'),
  authFile: opt(options, 'authFile'),
  publicKey: opt(options, 'publicKey'),
  key: opt(options, 'key'),
  subject: opt(options, 'subject'),
  name: opt(options, 'name'),
  injectFile: opt(options, 'injectFile'),
  nonce: opt(options, 'nonce'),
  chunkSize,
  autoAuth
});

const patchedZip = injected.patchedZip;
if (zipOut) {
  await Bun.write(zipOut, patchedZip);
  console.log(`已生成注入模组包: ${zipOut}`);
}
const modPack = createModPackFromZip(injected.modName, patchedZip);
await Bun.write(out, modPack);
console.log(`已生成 modpack: ${out}`);

if (injected.generated) {
  const base = input.replace(/\.zip$/i, '');
  const keysOut = opt(options, 'keysOut') || `${base}.keys.json`;
  const credentialOut = opt(options, 'credentialOut') || `${base}.credential.txt`;
  await Bun.write(keysOut, `${JSON.stringify(injected.generated.keys, null, 2)}\n`);
  if (injected.generated.credential) await Bun.write(credentialOut, `${injected.generated.credential}\n`);
  console.log(`已生成密钥文件: ${keysOut}`);
  if (injected.generated.credential) console.log(`已生成凭证文件: ${credentialOut}`);
}

if (interactive) await pause();
