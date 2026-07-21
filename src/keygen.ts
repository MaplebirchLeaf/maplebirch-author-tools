#!/usr/bin/env bun
import { parseArgs, printHelp, flag, opt } from './cli';
import { generateKeyPair, parseCredentialPeriod } from './crypto';
import { ask, pause } from './prompt';

const { options } = parseArgs();

if (flag(options, 'help')) {
  printHelp('[DMPT]-keygen', [
    '用法:',
    '  bun run keygen [--out keys.json]',
    '  bun run keygen --out keys.json --auth-out auth.json --name MyMod --key main',
    '  bun run keygen --out keys.json --auth-out auth.json --credential-period month --timezone Asia/Hong_Kong',
    '',
    '生成公私钥文件，也可以同时生成可放进模组 zip 的 auth.json。',
    '请妥善保存私钥文件，不要把 keys.json 发给别人。'
  ]);
  process.exit(0);
}

if (Bun.argv.slice(2).length === 0) {
  console.log('[DOL Mod Protection Tools] 公私密钥生成器\n');
  const name = await ask('模组名', 'modName');
  const key = await ask('授权 key', 'main');
  const credentialPeriod = parseCredentialPeriod(await ask('凭证刷新周期（none/day/month）', 'day'));
  const timezone = credentialPeriod ? await ask('凭证时区', 'Asia/Hong_Kong') : undefined;
  const out = await ask('密钥文件输出路径', 'keys.json');
  const authOut = await ask('auth.json 输出路径', 'auth.json');
  const keyPair = await generateKeyPair();
  await Bun.write(out, `${JSON.stringify({ ...keyPair, subject: name, key, name, credentialPeriod, timezone }, null, 2)}\n`);
  await Bun.write(
    authOut,
    `${JSON.stringify(
      {
        key,
        name,
        publicKey: keyPair.publicKeySpki,
        date: credentialPeriod ? { period: credentialPeriod, timezone } : undefined
      },
      null,
      2
    )}\n`
  );
  console.log(`\n已生成密钥文件: ${out}`);
  console.log(`已生成 auth.json: ${authOut}`);
  await pause();
  process.exit(0);
}

const keyPair = await generateKeyPair();
const out = opt(options, 'out');
const name = opt(options, 'name') || opt(options, 'subject') || 'my-mod';
const key = opt(options, 'key') || 'main';
const credentialPeriod = parseCredentialPeriod(opt(options, 'credentialPeriod'));
const timezone = credentialPeriod ? opt(options, 'timezone') || 'UTC' : undefined;
const text = `${JSON.stringify({ ...keyPair, subject: name, key, name, credentialPeriod, timezone }, null, 2)}\n`;

if (out) {
  await Bun.write(out, text);
  console.log(`已生成密钥文件: ${out}`);
} else {
  console.log(text);
}

const authOut = opt(options, 'authOut');
if (authOut) {
  const auth = {
    key,
    name,
    publicKey: keyPair.publicKeySpki,
    date: credentialPeriod ? { period: credentialPeriod, timezone } : undefined
  };
  await Bun.write(authOut, `${JSON.stringify(auth, null, 2)}\n`);
  console.log(`已生成 auth.json: ${authOut}`);
}
