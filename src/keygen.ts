#!/usr/bin/env bun

import { flag, opt, parseArgs, printHelp } from './cli';
import { generateKeyPair, parseCredentialPeriod, randomPassword } from './crypto';
import { ask, pause } from './prompt';

const { options } = parseArgs();

if (flag(options, 'help')) {
  printHelp('[DMPT]-keygen', [
    '用法:',
    '  bun run keygen [--out keys.json]',
    '  bun run keygen --out keys.json --auth-out auth.json --name MyMod --key main',
    '  bun run keygen --out keys.json --auth-out auth.json --credential-period month --timezone Asia/Hong_Kong',
    '  bun run keygen --password secret',
    '',
    '生成作者私有 keys.json，也可以同时生成放入模组的 auth.json。',
    'keys.json 包含私钥和模组加密密码，请妥善保存，不要公开。',
    'auth.json 只包含公开验证信息，不包含私钥和加密密码。'
  ]);
  process.exit(0);
}

if (Bun.argv.slice(2).length === 0) {
  console.log('[DOL Mod Protection Tools] 公私密钥生成器\n');
  const name = await ask('模组名', 'modName');
  const key = await ask('授权 key', 'main');
  const credentialPeriod = parseCredentialPeriod(await ask('凭证刷新周期（none/day/month）', 'day'));
  const timezone = credentialPeriod ? await ask('凭证时区', 'Asia/Hong_Kong') : undefined;
  const passwordInput = await ask('模组加密密码，留空则随机生成');
  const password = passwordInput || randomPassword();
  const out = await ask('密钥文件输出路径', 'keys.json');
  const authOut = await ask('auth.json 输出路径', 'auth.json');
  const keyPair = await generateKeyPair();
  await Bun.write(
    out,
    `${JSON.stringify(
      {
        ...keyPair,
        subject: name,
        key,
        name,
        password,
        credentialPeriod,
        timezone
      },
      null,
      2
    )}\n`
  );

  await Bun.write(
    authOut,
    `${JSON.stringify(
      {
        key,
        subject: name,
        name,
        publicKey: keyPair.publicKeySpki,
        date: credentialPeriod
          ? {
              period: credentialPeriod,
              timezone
            }
          : undefined
      },
      null,
      2
    )}\n`
  );

  console.log(`\n已生成密钥文件: ${out}`);
  console.log(`已生成 auth.json: ${authOut}`);
  console.log('请妥善保存 keys.json，它包含私钥和模组加密密码。');
  await pause();
  process.exit(0);
}

const keyPair = await generateKeyPair();
const out = opt(options, 'out');
const name = opt(options, 'name') || opt(options, 'subject') || 'my-mod';
const key = opt(options, 'key') || 'main';
const credentialPeriod = parseCredentialPeriod(opt(options, 'credentialPeriod'));
const timezone = credentialPeriod ? opt(options, 'timezone') || 'UTC' : undefined;
const password = opt(options, 'password') || randomPassword();
const keysText = `${JSON.stringify(
  {
    ...keyPair,
    subject: name,
    key,
    name,
    password,
    credentialPeriod,
    timezone
  },
  null,
  2
)}\n`;

if (out) {
  await Bun.write(out, keysText);
  console.log(`已生成密钥文件: ${out}`);
} else {
  console.log(keysText);
}

const authOut = opt(options, 'authOut');
if (authOut) {
  const auth = {
    key,
    subject: name,
    name,
    publicKey: keyPair.publicKeySpki,
    date: credentialPeriod
      ? {
          period: credentialPeriod,
          timezone
        }
      : undefined
  };
  await Bun.write(authOut, `${JSON.stringify(auth, null, 2)}\n`);
  console.log(`已生成 auth.json: ${authOut}`);
}
