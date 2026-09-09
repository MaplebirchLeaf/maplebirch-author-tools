export interface CliOptions {
  [key: string]: string | boolean | string[];
}

export function parseArgs(argv = Bun.argv.slice(2)): { args: string[]; options: CliOptions } {
  const args: string[] = [];
  const options: CliOptions = {};

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];

    if (!token.startsWith('--')) {
      args.push(token);
      continue;
    }

    const raw = token.slice(2);
    const eq = raw.indexOf('=');

    const key = (eq >= 0 ? raw.slice(0, eq) : raw).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
    const value = eq >= 0 ? raw.slice(eq + 1) : argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    const oldValue = options[key];

    if (oldValue === undefined) {
      options[key] = value;
    } else if (Array.isArray(oldValue)) {
      oldValue.push(String(value));
    } else {
      options[key] = [String(oldValue), String(value)];
    }
  }

  return { args, options };
}

export function flag(options: CliOptions, key: string): boolean {
  const value = options[key];
  return value === true || value === 'true';
}

export function opt(options: CliOptions, key: string): string | undefined {
  const value = options[key];
  if (value === undefined || typeof value === 'boolean') return undefined;
  return Array.isArray(value) ? value.at(-1) : value;
}

export function requireOpt(options: CliOptions, key: string): string {
  const value = opt(options, key);
  if (!value) throw new Error(`缺少必要参数 --${key.replace(/[A-Z]/g, ch => `-${ch.toLowerCase()}`)}`);
  return value;
}

export function printHelp(title: string, lines: string[]): void {
  console.log([title, '', ...lines].join('\n'));
}
