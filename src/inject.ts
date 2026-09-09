// ./src/inject.ts

import AdmZip from 'adm-zip';
import { credentialDate, generateKeyPair, parseCredential, randomPassword, readPublicKeyFile, signCredential, type AuthConfig, type CredentialPeriod } from './crypto';
import { updateZipFile } from './modpack';

export interface InjectOptions {
  input: string;
  credential?: string;
  encryptionPassword?: string;
  noCredentialPassword?: boolean;
  auth?: string;
  authFile?: string;
  publicKey?: string;
  key?: string;
  subject?: string;
  name?: string;
  injectFile?: string;
  autoAuth?: boolean;
  credentialPeriod?: CredentialPeriod;
  timezone?: string;
  maplebirchVersion?: string;
  chunkSize?: number;
}

export interface InjectResult {
  modName: string;
  patchedZip: Buffer;
  generated?: {
    keysFileName: string;
    credentialFileName?: string;
    keys: Awaited<ReturnType<typeof generateKeyPair>>;
    credential?: string;
  };
  report: {
    changedFiles: string[];
    boot: {
      scriptFileListEarlyloadAdded: string;
      addonAuthPatched: boolean;
      dependenceInfoPatched: boolean;
    };
    auth: {
      found: boolean;
      file?: string;
      generated: boolean;
    };
  };
}

type LoaderPrompt = NonNullable<AuthConfig['prompt']> & {
  name: string;
};

interface EncryptedPayload {
  salt: Uint8Array;
  iv: Uint8Array;
  iterations: number;
  ciphertext: Buffer;
}

export async function injectZip(options: InjectOptions): Promise<InjectResult> {
  const zipBuffer = Buffer.from(await Bun.file(options.input).arrayBuffer());
  const zip = new AdmZip(zipBuffer);
  const bootEntry = zip.getEntry('boot.json');
  if (!bootEntry) throw new Error('zip 根目录缺少 boot.json');

  const boot = JSON.parse(bootEntry.getData().toString('utf8')) as any;
  const modName = readBootModName(boot);
  const injectFile = options.injectFile || 'maplebirch-auth-loader.js';
  const authFile = options.authFile || readBootAuthFile(boot) || 'auth.json';
  const loadedAuthConfig = await loadAuthConfig(options, zip, authFile, modName);
  const generated = loadedAuthConfig
    ? undefined
    : options.autoAuth
      ? await createGeneratedAuth(modName, options.key || 'main', !options.noCredentialPassword, options.credentialPeriod, options.timezone || 'UTC')
      : undefined;
  const authConfig = loadedAuthConfig || generated?.authConfig;

  if (!authConfig) throw new Error('缺少 auth.json。请提供 --auth，或使用 --auto-auth 自动生成。');

  const subject = authConfig.subject || modName;
  let password: string;
  if (options.noCredentialPassword) {
    password = options.encryptionPassword || randomPassword();
  } else {
    const credential = options.credential || generated?.credential;
    if (!credential) throw new Error('缺少凭证。加密转换需要凭证中的 password 作为加密密码。');
    const parsed = await parseCredential(credential, authConfig.publicKey);
    if (parsed.valid === false) throw new Error('凭证签名无效');
    if (parsed.payload.subject !== subject || parsed.payload.key !== authConfig.key) throw new Error('凭证与 auth.json 不匹配');
    password = parsed.payload.password;
  }

  const maplebirchVersion = options.maplebirchVersion || '>=3.0.0';
  const realZip = updateZipFile(zipBuffer, new Map([[authFile, `${JSON.stringify(authConfig, null, 2)}\n`]]));

  const encryptedPayload = await encryptProtectedPayload(authConfig, realZip, password);
  const chunkSize = Math.max(64 * 1024, Math.floor(options.chunkSize || 768 * 1024));
  const chunkPrefix = safeFileName(modName);

  const chunks = splitBuffer(encryptedPayload.ciphertext, chunkSize).map((chunk, index) => ({
    path: `${chunkPrefix}.${String(index).padStart(3, '0')}.crypt`,
    chunk
  }));

  const chunkFiles = chunks.map(chunk => chunk.path);
  const shellBoot = createShellBoot(boot, modName, injectFile, chunkFiles, maplebirchVersion);

  const prompt: LoaderPrompt = {
    ...authConfig.prompt,
    name: authConfig.name || modName
  };

  const shellZip = new AdmZip();
  for (const chunk of chunks) shellZip.addFile(chunk.path, chunk.chunk);

  shellZip.addFile(injectFile, Buffer.from(buildInjectScript(modName, injectFile, encryptedPayload, chunkFiles, prompt, options.noCredentialPassword ? password : undefined), 'utf8'));

  shellZip.addFile('boot.json', Buffer.from(`${JSON.stringify(shellBoot, null, 2)}\n`, 'utf8'));

  return {
    modName,
    patchedZip: shellZip.toBuffer(),
    generated: generated
      ? {
          keysFileName: `${modName}.keys.json`,
          credentialFileName: generated.credential ? `${modName}.credential.txt` : undefined,
          keys: generated.keys,
          credential: generated.credential
        }
      : undefined,
    report: {
      changedFiles: ['boot.json', injectFile, ...chunkFiles],
      boot: {
        scriptFileListEarlyloadAdded: injectFile,
        addonAuthPatched: false,
        dependenceInfoPatched: true
      },
      auth: {
        found: true,
        file: authFile,
        generated: Boolean(generated)
      }
    }
  };
}

function readBootModName(boot: any): string {
  if (typeof boot?.name !== 'string' || !boot.name) throw new Error('boot.json 缺少有效的 name 字段');
  return boot.name;
}

function readBootAuthFile(boot: any): string | undefined {
  const addon = Array.isArray(boot.addonPlugin) ? boot.addonPlugin.find((item: any) => item?.modName === 'maplebirch' && item?.addonName === 'maplebirchAddon') : undefined;

  const auth = addon?.params?.auth;
  return auth && typeof auth === 'object' && !Array.isArray(auth) && typeof auth.file === 'string' && auth.file.trim() ? auth.file.trim().replace(/\\/g, '/') : undefined;
}

async function loadAuthConfig(options: InjectOptions, zip: AdmZip, authFile: string, modName: string): Promise<AuthConfig | undefined> {
  if (options.auth) return JSON.parse(await Bun.file(options.auth).text()) as AuthConfig;
  const authEntry = zip.getEntry(authFile);
  if (authEntry) return JSON.parse(authEntry.getData().toString('utf8')) as AuthConfig;
  if (!options.publicKey && !options.key) return undefined;
  if (!options.publicKey || !options.key) throw new Error('未提供 auth.json 时，--public-key 和 --key 必须同时使用');

  return {
    key: options.key,
    subject: options.subject || modName,
    name: options.name,
    publicKey: await readPublicKeyFile(options.publicKey)
  };
}

async function createGeneratedAuth(modName: string, key: string, issueCredential: boolean, credentialPeriod?: CredentialPeriod, timezone = 'UTC') {
  const keys = await generateKeyPair();
  const password = randomPassword();
  const authConfig: AuthConfig = {
    key,
    subject: modName,
    name: modName,
    publicKey: keys.publicKeySpki,
    date: credentialPeriod
      ? {
          period: credentialPeriod,
          timezone
        }
      : undefined
  };
  const credential = issueCredential
    ? await signCredential(
        {
          subject: modName,
          key,
          password,
          date: credentialPeriod ? credentialDate(timezone, credentialPeriod) : undefined
        },
        keys.privateKey
      )
    : undefined;
  return {
    keys: {
      ...keys,
      subject: modName,
      key,
      name: modName,
      password,
      credentialPeriod,
      timezone: credentialPeriod ? timezone : undefined
    },
    authConfig,
    credential
  };
}

function patchDependenceInfo(boot: any, version: string): boolean {
  const list = Array.isArray(boot.dependenceInfo) ? boot.dependenceInfo : [];
  boot.dependenceInfo = list;
  const existing = list.find((item: any) => String(item?.modName || '').toLowerCase() === 'maplebirch');

  if (existing) {
    if (!existing.version) existing.version = version;
    return false;
  }

  list.push({
    modName: 'maplebirch',
    version
  });

  return true;
}

function buildInjectScript(modName: string, injectFile: string, payload: EncryptedPayload, chunks: string[], prompt: LoaderPrompt, embeddedPassword?: string): string {
  const source = createReadableInjectSource(modName, payload, chunks, prompt, embeddedPassword).trim();

  const key = `dol-mod-protection-tools:${modName}:${injectFile}`;
  const encoded = xorBase64(source, key);
  return `(()=>{const d=${JSON.stringify(encoded)},k=new TextEncoder().encode(${JSON.stringify(key)}),b=Uint8Array.from(atob(d),c=>c.charCodeAt(0));for(let i=0;i<b.length;i++)b[i]^=k[i%k.length];return new Function("return "+new TextDecoder().decode(b))()})();`;
}

function createReadableInjectSource(modName: string, payload: EncryptedPayload, chunks: string[], prompt: LoaderPrompt, embeddedPassword?: string): string {
  return `
    (async () => {
      const modName = ${JSON.stringify(modName)};
      const chunks = ${JSON.stringify(chunks)};
      const prompt = ${JSON.stringify(prompt)};
      const embeddedPassword = ${JSON.stringify(embeddedPassword)};
      const cache = embeddedPassword ? undefined : { subject: "maplebirch-encrypted:" + modName, key: "payload" };
      const salt = ${JSON.stringify(encodeBase64(payload.salt))};
      const iv = ${JSON.stringify(encodeBase64(payload.iv))};
      const iterations = ${payload.iterations};
      const modUtils = window.modUtils;

      async function fail(reason, error) {
        console.warn("[maplebirch crypt]", modName, reason, error || "");
        return false;
      }

      try {
        if (!modUtils) return await fail("modUtils not found");
        const pluginManager = modUtils.getAddonPluginManager?.();
        const addon = pluginManager?.getAddonPlugin?.(
          "maplebirch",
          "maplebirchAddon"
        );
        const loadCrypt = addon?.loadCrypt?.bind(addon);

        if (!loadCrypt) {
          return await fail("maplebirchAddon.loadCrypt not found", {
            hasPluginManager: Boolean(pluginManager),
            hasAddon: Boolean(addon)
          });
        }

        const modLoader = modUtils.getModLoader?.();
        const modZip = modLoader?.getModZip?.(modName);
        if (!modZip?.zip) return await fail("shell mod zip not found");

        const b64 = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
        const concat = parts => {
          const total = parts.reduce(
            (sum, part) => sum + part.length,
            0
          );

          const out = new Uint8Array(total);
          let offset = 0;
          for (const part of parts) {
            out.set(part, offset);
            offset += part.length;
          }
          return out;
        };
        const derive = async password => {
          const keyMaterial = await crypto.subtle.importKey(
            "raw",
            new TextEncoder().encode(password),
            "PBKDF2",
            false,
            ["deriveKey"]
          );
          return await crypto.subtle.deriveKey(
            {
              name: "PBKDF2",
              salt: b64(salt),
              iterations,
              hash: "SHA-256"
            },
            keyMaterial,
            {
              name: "AES-GCM",
              length: 256
            },
            false,
            ["decrypt"]
          );
        };
        const readChunk = async file => {
          const entry = modZip.zip.file?.(file);
          if (!entry) throw new Error("missing encrypted chunk: " + file);
          return await entry.async("uint8array");
        };
        const openPayload = async password => {
          const cipher = concat(await Promise.all(chunks.map(readChunk)));

          const plain = new Uint8Array(
            await crypto.subtle.decrypt(
              {
                name: "AES-GCM",
                iv: b64(iv)
              },
              await derive(password),
              cipher
            )
          );

          const view = new DataView(
            plain.buffer,
            plain.byteOffset,
            plain.byteLength
          );

          const headerLength = view.getUint32(0, true);
          const headerStart = 4;
          const headerEnd = headerStart + headerLength;

          const auth = JSON.parse(
            new TextDecoder().decode(
              plain.subarray(headerStart, headerEnd)
            )
          );

          return {
            auth,
            zip: plain.subarray(headerEnd)
          };
        };

        return await loadCrypt({
          modName,
          cache,
          prompt,
          password: embeddedPassword,
          decrypt: async password => {
            const opened = await openPayload(password);
            return {
              auth: opened.auth,
              data: opened.zip
            };
          }
        });
      } catch (error) {
        return await fail("unexpected error", error);
      }
    })();
  `;
}

async function encryptProtectedPayload(auth: AuthConfig, zipBuffer: Buffer, password: string): Promise<EncryptedPayload> {
  const iterations = 210000;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const header = new TextEncoder().encode(JSON.stringify(auth));
  const plain = new Uint8Array(4 + header.length + zipBuffer.length);
  new DataView(plain.buffer).setUint32(0, header.length, true);
  plain.set(header, 4);
  plain.set(zipBuffer, 4 + header.length);
  const keyMaterial = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256'
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: 256
    },
    false,
    ['encrypt']
  );
  const ciphertext = Buffer.from(
    await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv
      },
      key,
      plain
    )
  );
  return {
    salt,
    iv,
    iterations,
    ciphertext
  };
}

function splitBuffer(buffer: Buffer, chunkSize: number): Buffer[] {
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < buffer.length; offset += chunkSize) chunks.push(buffer.subarray(offset, Math.min(buffer.length, offset + chunkSize)));
  return chunks;
}

function createShellBoot(sourceBoot: any, modName: string, loaderFile: string, chunks: string[], version: string) {
  const boot: any = {
    name: modName,
    version: sourceBoot.version,
    nickName: sourceBoot.nickName,
    alias: sourceBoot.alias,
    styleFileList: [],
    scriptFileList: [],
    tweeFileList: [],
    imgFileList: [],
    additionFile: [],
    scriptFileList_earlyload: [loaderFile],
    additionBinaryFile: chunks,
    dependenceInfo: Array.isArray(sourceBoot.dependenceInfo) ? [...sourceBoot.dependenceInfo] : []
  };
  patchDependenceInfo(boot, version);
  for (const key of Object.keys(boot)) if (boot[key] === undefined) delete boot[key];
  return boot;
}

function safeFileName(value: string): string {
  return (
    [...value]
      .map(char => (/[<>:"/\\|?*]/.test(char) || char.charCodeAt(0) < 32 ? '_' : char))
      .join('')
      .replace(/\s+/g, '_')
      .replace(/^_+|_+$/g, '') || 'payload'
  );
}

function encodeBase64(value: Uint8Array): string {
  return Buffer.from(value).toString('base64');
}

function xorBase64(value: string, key: string): string {
  const bytes = new TextEncoder().encode(value);
  const keyBytes = new TextEncoder().encode(key);
  for (let i = 0; i < bytes.length; i++) bytes[i] ^= keyBytes[i % keyBytes.length];
  return Buffer.from(bytes).toString('base64');
}
