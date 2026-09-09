#!/usr/bin/env bun

import { flag, opt, parseArgs, printHelp } from './cli';
import { credentialDate, parseCredential, parseCredentialPeriod, readPublicKeyFile, signCredential, type AuthPayload, type CredentialPeriod } from './crypto';
import { ask, pause } from './prompt';

interface KeyBundle {
  privateKey: JsonWebKey | string;
  publicKey?: JsonWebKey | string;
  subject?: string;
  key?: string;
  name?: string;
  password?: string;
  credentialPeriod?: CredentialPeriod;
  timezone?: string;
}

const rawArgv = Bun.argv.slice(2);

try {
  await main(rawArgv);
} catch (error: any) {
  console.error(`错误: ${error?.message || error}`);
  if (rawArgv.length === 0) await pause();
  process.exit(1);
}

async function main(rawArgv: string[]): Promise<void> {
  const { args, options } = parseArgs(rawArgv);
  const command = args[0] || 'help';
  if (rawArgv.length === 0) {
    console.log('[DOL Mod Protection Tools] 密钥凭证工具\n');
    const keysPath = await ask('密钥文件', 'keys.json');
    const keys = await readKeys(keysPath);
    const subject = await ask('模组名，留空则读取 keys.json');
    const key = await ask('授权 key，留空则读取 keys.json');
    const password = await ask('加密密码，留空则读取 keys.json');
    const credentialPeriod = parseCredentialPeriod(await ask('凭证刷新周期（none/day/month）', keys.credentialPeriod || 'day'));
    const timezone = keys.timezone || 'Asia/Hong_Kong';
    const date = await ask('凭证日期，输入 none 则不绑定日期', credentialPeriod ? credentialDate(timezone, credentialPeriod) : 'none');
    const out = await ask('凭证输出文件', 'credential.txt');
    const payload = createPayload(keys, {
      subject,
      key,
      password,
      date: date && date.toLowerCase() !== 'none' ? date : undefined
    });
    const credential = await signCredential(payload, keys.privateKey);
    await Bun.write(out, `${credential}\n`);
    console.log(`\n已生成凭证: ${out}`);
    await pause();
    return;
  }
  if (command === 'help' || flag(options, 'help')) {
    printHelp('[DMPT]-credential', [
      '用法:',
      '  bun run credential issue --keys keys.json',
      '  bun run credential issue --keys keys.json --subject MyMod --key main',
      '  bun run credential issue --keys keys.json --password secret',
      '  bun run credential parse --credential maplebirch-auth... [--public-key keys.json]',
      '',
      '说明:',
      '  issue 使用 keys.json 中保存的加密密码重新签发凭证。',
      '  --password 可临时覆盖 keys.json 中的 password。',
      '  不会自动生成新 password，避免新凭证无法解密已经生成的模组。',
      '  parse 仅供内部排查，会隐藏 password，不会反推出私钥。',
      '  --credential-period day|month 选择日/月刷新；--date today 会按所选周期生成日期。',
      '  --date 2026-05-12 或 --date 2026-05 可指定凭证日期，--out 可写入文件。'
    ]);
    return;
  }

  if (command === 'issue') {
    const keys = await readKeys(opt(options, 'keys') || opt(options, 'privateKey') || 'keys.json');
    const date = opt(options, 'date');
    const periodOption = opt(options, 'credentialPeriod') || opt(options, 'period');
    const credentialPeriod = parseCredentialPeriod(periodOption || keys.credentialPeriod || 'day');
    const timezone = opt(options, 'timezone') || keys.timezone || 'UTC';
    const useConfiguredDate = periodOption !== 'none' && Boolean(periodOption || keys.credentialPeriod);
    const expiresAt = opt(options, 'expiresAt');
    const payload = createPayload(keys, {
      subject: opt(options, 'subject'),
      key: opt(options, 'key'),
      password: opt(options, 'password'),
      date:
        periodOption === 'none' || date === 'none'
          ? undefined
          : date && date !== 'today'
            ? date
            : date === 'today' || useConfiguredDate
              ? credentialDate(timezone, credentialPeriod || 'day')
              : undefined,
      expiresAt: expiresAt ? parseExpiresAt(expiresAt) : undefined
    });
    const credential = await signCredential(payload, keys.privateKey);
    await writeOutput(options, `${credential}\n`);
    return;
  }

  if (command === 'parse') {
    const credential = opt(options, 'credential') || args[1];
    if (!credential) throw new Error('缺少凭证内容');
    const publicKeyPath = opt(options, 'publicKey');
    const publicKey = publicKeyPath ? await readPublicKey(publicKeyPath) : undefined;
    const parsed = await parseCredential(credential, publicKey);
    await writeOutput(
      options,
      `${JSON.stringify(
        {
          payload: {
            subject: parsed.payload.subject,
            key: parsed.payload.key,
            date: parsed.payload.date,
            expiresAt: parsed.payload.expiresAt,
            password: parsed.payload.password ? '[已隐藏]' : undefined
          },
          valid: parsed.valid
        },
        null,
        2
      )}\n`
    );
    return;
  }
  throw new Error(`未知命令: ${command}`);
}

async function readKeys(path: string): Promise<KeyBundle> {
  const raw = (await Bun.file(path).text()).trim();
  try {
    const json = JSON.parse(raw) as any;
    return {
      privateKey: json.privateKey || json.privateKeyPkcs8 || json,
      publicKey: json.publicKey || json.publicKeySpki,
      subject: typeof json.subject === 'string' ? json.subject : typeof json.name === 'string' ? json.name : undefined,
      key: typeof json.key === 'string' ? json.key : undefined,
      name: typeof json.name === 'string' ? json.name : undefined,
      password: typeof json.password === 'string' && json.password ? json.password : undefined,
      credentialPeriod: json.credentialPeriod === 'day' || json.credentialPeriod === 'month' ? json.credentialPeriod : undefined,
      timezone: typeof json.timezone === 'string' ? json.timezone : undefined
    };
  } catch {
    return { privateKey: raw };
  }
}

async function readPublicKey(path: string): Promise<JsonWebKey | string> {
  const keys = await readKeys(path);
  if (keys.publicKey) return keys.publicKey;
  return await readPublicKeyFile(path);
}

function createPayload(
  keys: KeyBundle,
  input: {
    subject?: string;
    key?: string;
    password?: string;
    date?: string;
    expiresAt?: number;
  }
): AuthPayload {
  const subject = input.subject || keys.subject || keys.name;
  const key = input.key || keys.key;
  const password = input.password || keys.password;
  if (!subject) throw new Error('缺少模组名。请在 keys.json 中提供 subject/name，或使用 --subject。');
  if (!key) throw new Error('缺少授权 key。请在 keys.json 中提供 key，或使用 --key。');
  if (!password) throw new Error('缺少加密密码。请使用包含 password 的 keys.json，或通过 --password 提供原加密密码。');
  const payload: AuthPayload = {
    subject,
    key,
    password
  };
  if (input.date) payload.date = input.date;
  if (input.expiresAt !== undefined) payload.expiresAt = input.expiresAt;
  return payload;
}

function parseExpiresAt(value: string): number {
  const timestamp = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new Error('--expires-at 参数无效');
  return timestamp;
}

async function writeOutput(options: Record<string, unknown>, text: string): Promise<void> {
  const out = typeof options.out === 'string' ? options.out : undefined;
  if (out) {
    await Bun.write(out, text);
    console.log(`已写入: ${out}`);
    return;
  }
  console.log(text);
}
