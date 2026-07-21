#!/usr/bin/env bun
import { flag, opt, parseArgs, printHelp } from './cli';
import { parseCredentialPeriod } from './crypto';
import { injectZip } from './inject';
import { ask, pause } from './prompt';

const { args, options } = parseArgs();

if (flag(options, 'help')) {
  printHelp('[DMPT]-inject-zip', [
    '用法:',
    '  bun run inject --input mod.zip',
    '  bun run inject mod.zip --auto-auth',
    '  bun run inject mod.zip --credential maplebirch-auth...',
    '  bun run inject mod.zip --no-credential-password',
    '  bun run inject mod.zip --auto-auth --credential-period month --timezone Asia/Hong_Kong',
    '  bun run inject mod.zip --chunk-size 1048576',
    '',
    '只生成加密壳 zip 和报告，不生成 .modpack。',
    '使用 --auto-auth 时，如果缺少 auth.json，会自动生成密钥、凭证和 auth.json。'
  ]);
  process.exit(0);
}

const cliArgs = Bun.argv.slice(2);
const draggedZip = cliArgs.length === 1 && Boolean(args[0]?.toLowerCase().endsWith('.zip'));
const interactive = cliArgs.length === 0 || draggedZip;
const input = draggedZip ? args[0] : interactive ? await ask('输入 zip 文件') : opt(options, 'input') || args[0];
if (!input) throw new Error('缺少输入 zip 文件');

const noCredentialPassword =
  flag(options, 'noCredentialPassword') || (interactive ? (await ask('启用无凭证模式（内嵌密码，不弹凭证窗口）？y/N', 'N')).toLowerCase() === 'y' : false);
const encryptionPassword =
  opt(options, 'encryptionPassword') || (noCredentialPassword && interactive ? await ask('固定加密密码，留空则随机生成') : undefined);
const credential = interactive && !noCredentialPassword ? await ask('凭证内容') : opt(options, 'credential');
const autoAuth = flag(options, 'autoAuth') || draggedZip || (interactive ? (await ask('缺少 auth.json 时是否自动生成密钥？y/N', 'N')).toLowerCase() === 'y' : false);
const credentialPeriodInput =
  opt(options, 'credentialPeriod') || (autoAuth && interactive && !noCredentialPassword ? await ask('凭证刷新周期 none/day/month', 'day') : undefined);
const timezone = opt(options, 'timezone') || (credentialPeriodInput && credentialPeriodInput !== 'none' && interactive ? await ask('凭证时区', 'Asia/Hong_Kong') : undefined);
const out = opt(options, 'out') || input.replace(/\.zip$/i, '.injected.zip');
const reportOut = opt(options, 'report') || input.replace(/\.zip$/i, '.inject-report.json');
const chunkSize = opt(options, 'chunkSize') ? Number(opt(options, 'chunkSize')) : undefined;

try {
  const result = await injectZip({
    input,
    credential,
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

  await Bun.write(out, result.patchedZip);
  await Bun.write(reportOut, `${JSON.stringify(result.report, null, 2)}\n`);
  if (result.generated) {
    const base = input.replace(/\.zip$/i, '');
    await Bun.write(`${base}.keys.json`, `${JSON.stringify(result.generated.keys, null, 2)}\n`);
    if (result.generated.credential) await Bun.write(`${base}.credential.txt`, `${result.generated.credential}\n`);
  }
  console.log(`已生成注入模组包: ${out}`);
  console.log(`已生成注入报告: ${reportOut}`);
  if (result.generated) {
    console.log(`已生成密钥文件: ${input.replace(/\.zip$/i, '.keys.json')}`);
    if (result.generated.credential) console.log(`已生成凭证文件: ${input.replace(/\.zip$/i, '.credential.txt')}`);
  }
} catch (error: any) {
  console.error(`错误: ${error?.message || error}`);
  if (interactive) await pause();
  process.exit(1);
}

if (interactive) await pause();
