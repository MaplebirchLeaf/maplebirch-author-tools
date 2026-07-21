export const TOKEN_PREFIX = 'maplebirch-auth';

export type CredentialPeriod = 'day' | 'month';

export interface AuthPayload {
  subject: string;
  key: string;
  password: string;
  date?: string;
  expiresAt?: number;
}

export interface AuthConfig {
  key: string;
  subject?: string;
  name?: string;
  publicKey: JsonWebKey | string;
  prompt?: {
    title?: string;
    label?: string;
    placeholder?: string;
    hint?: string;
  };
  date?: {
    period?: CredentialPeriod;
    timezone?: string;
    graceDays?: number;
  };
}

export interface CredentialParts {
  payload: AuthPayload;
  payloadPart: string;
  signaturePart: string;
  valid?: boolean;
}

export async function generateKeyPair(): Promise<{
  publicKey: JsonWebKey;
  privateKey: JsonWebKey;
  publicKeySpki: string;
  privateKeyPkcs8: string;
}> {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  return {
    publicKey: await crypto.subtle.exportKey('jwk', keyPair.publicKey),
    privateKey: await crypto.subtle.exportKey('jwk', keyPair.privateKey),
    publicKeySpki: encodeBase64(new Uint8Array(await crypto.subtle.exportKey('spki', keyPair.publicKey))),
    privateKeyPkcs8: encodeBase64(new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)))
  };
}

export async function signCredential(payload: AuthPayload, privateKeyInput: JsonWebKey | string): Promise<string> {
  const privateKey =
    typeof privateKeyInput === 'string'
      ? await crypto.subtle.importKey(
          'pkcs8',
          decodeBase64(privateKeyInput),
          { name: 'ECDSA', namedCurve: 'P-256' },
          false,
          ['sign']
        )
      : await crypto.subtle.importKey(
          'jwk',
          privateKeyInput,
          { name: 'ECDSA', namedCurve: 'P-256' },
          false,
          ['sign']
        );

  const normalizedPayload: AuthPayload = {
    subject: payload.subject,
    key: payload.key,
    password: payload.password
  };

  if (payload.date) normalizedPayload.date = payload.date;
  if (payload.expiresAt !== undefined) normalizedPayload.expiresAt = payload.expiresAt;

  const payloadBytes = new TextEncoder().encode(JSON.stringify(normalizedPayload));

  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      privateKey,
      toArrayBuffer(payloadBytes)
    )
  );

  return `${TOKEN_PREFIX}.${encodeBase64Url(payloadBytes)}.${encodeBase64Url(signature)}`;
}

export async function parseCredential(credential: string, publicKeyInput?: JsonWebKey | string): Promise<CredentialParts> {
  const [prefix, payloadPart, signaturePart, extraPart] = credential.trim().split('.');
  if (extraPart !== undefined || prefix !== TOKEN_PREFIX || !payloadPart || !signaturePart) throw new Error(`凭证格式无效，应为 ${TOKEN_PREFIX}.<payload>.<signature>`);

  const payloadBytes = decodeBase64Url(payloadPart);
  const signatureBytes = decodeBase64Url(signaturePart);

  let payload: AuthPayload;

  try {
    const raw = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<AuthPayload>;

    if (
      typeof raw.subject !== 'string' ||
      !raw.subject ||
      typeof raw.key !== 'string' ||
      !raw.key ||
      typeof raw.password !== 'string' ||
      !raw.password
    ) {
      throw new Error();
    }

    if (raw.date !== undefined && typeof raw.date !== 'string') {
      throw new Error();
    }

    if (raw.expiresAt !== undefined && (typeof raw.expiresAt !== 'number' || !Number.isFinite(raw.expiresAt))) {
      throw new Error();
    }

    payload = {
      subject: raw.subject,
      key: raw.key,
      password: raw.password
    };

    if (raw.date) payload.date = raw.date;
    if (raw.expiresAt !== undefined) payload.expiresAt = raw.expiresAt;
  } catch {
    throw new Error('凭证 payload 格式无效');
  }

  const result: CredentialParts = {
    payload,
    payloadPart,
    signaturePart
  };

  if (publicKeyInput) {
    const publicKey =
      typeof publicKeyInput === 'string'
        ? await crypto.subtle.importKey(
            'spki',
            decodeBase64(publicKeyInput),
            { name: 'ECDSA', namedCurve: 'P-256' },
            false,
            ['verify']
          )
        : await crypto.subtle.importKey(
            'jwk',
            publicKeyInput,
            { name: 'ECDSA', namedCurve: 'P-256' },
            false,
            ['verify']
          );

    result.valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      toArrayBuffer(signatureBytes),
      toArrayBuffer(payloadBytes)
    );
  }

  return result;
}

export function randomPassword(bytes = 24): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export const randomNonce = randomPassword;

export function today(timezone = 'UTC'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const year = parts.find(part => part.type === 'year')?.value;
  const month = parts.find(part => part.type === 'month')?.value;
  const day = parts.find(part => part.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

export function credentialDate(timezone = 'UTC', period: CredentialPeriod = 'day'): string {
  const date = today(timezone);
  return period === 'month' ? date.slice(0, 7) : date;
}

export function parseCredentialPeriod(value?: string): CredentialPeriod | undefined {
  if (!value || value === 'none') return undefined;
  if (value === 'day' || value === '日') return 'day';
  if (value === 'month' || value === '月') return 'month';
  throw new Error('凭证刷新周期必须是 none、day 或 month');
}

export async function readKeyFile(path: string): Promise<JsonWebKey | string> {
  const raw = (await Bun.file(path).text()).trim();
  try {
    return JSON.parse(raw) as JsonWebKey;
  } catch {
    return raw;
  }
}

export async function readPrivateKeyFile(path: string): Promise<JsonWebKey | string> {
  const value = await readKeyFile(path);
  if (typeof value === 'string') return value;
  return (value as any).privateKey || value;
}

export async function readPublicKeyFile(path: string): Promise<JsonWebKey | string> {
  const value = await readKeyFile(path);
  if (typeof value === 'string') return value;
  return (value as any).publicKey || value;
}

export function encodeBase64(value: Uint8Array): string {
  return Buffer.from(value).toString('base64');
}

export function decodeBase64(value: string): ArrayBuffer {
  const padded = value.padEnd(Math.ceil(value.length / 4) * 4, '=');
  const buffer = Buffer.from(padded, 'base64');
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

export function encodeBase64Url(value: Uint8Array): string {
  return encodeBase64(value)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function decodeBase64Url(value: string): Uint8Array {
  return new Uint8Array(decodeBase64(value.replace(/-/g, '+').replace(/_/g, '/')));
}

function toArrayBuffer(value: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(value.byteLength);
  new Uint8Array(buffer).set(value);
  return buffer;
}
