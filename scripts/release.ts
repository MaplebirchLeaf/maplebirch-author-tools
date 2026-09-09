import AdmZip from 'adm-zip';
import { chmod, mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';

interface Tool {
  entrypoint: string;
  name: string;
  summary: string;
}

interface ReleaseTarget {
  bunTarget: Bun.Build.CompileTarget;
  directory: string;
  archive: string;
  executableSuffix: string;
  includeShellLaunchers: boolean;
}

const rootDir = path.join(import.meta.dir, '..');
const buildDir = path.join(rootDir, 'dist', 'release-build');
const releaseDir = path.join(rootDir, 'release');

const tools: Tool[] = [
  { entrypoint: 'src/keygen.ts', name: '[DMPT]-keygen', summary: '生成 keys.json 和 auth.json。' },
  { entrypoint: 'src/credential.ts', name: '[DMPT]-credential', summary: '读取 keys.json，生成或解析凭证。' },
  { entrypoint: 'src/zip-to-modpack.ts', name: '[DMPT]-modpack', summary: '把模组 zip 转换为加密的 .modpack。' }
];

const targets: ReleaseTarget[] = [
  {
    bunTarget: 'bun-windows-x64-baseline',
    directory: 'windows-x64',
    archive: 'dol-mod-protection-tools-windows-x64.zip',
    executableSuffix: '.exe',
    includeShellLaunchers: false
  },
  {
    bunTarget: 'bun-linux-x64-baseline',
    directory: 'linux-x64',
    archive: 'dol-mod-protection-tools-linux-x64.zip',
    executableSuffix: '',
    includeShellLaunchers: true
  }
];

await rm(buildDir, { recursive: true, force: true });
await mkdir(buildDir, { recursive: true });
await mkdir(releaseDir, { recursive: true });

for (const target of targets) await buildTarget(target);

await rm(buildDir, { recursive: true, force: true });

async function buildTarget(target: ReleaseTarget): Promise<void> {
  const packageDir = path.join(buildDir, target.directory, 'dol-mod-protection-tools');
  await mkdir(packageDir, { recursive: true });

  for (const tool of tools) {
    const executableName = `${tool.name}${target.executableSuffix}`;
    const executablePath = path.join(packageDir, executableName);
    const result = await Bun.build({
      entrypoints: [path.join(rootDir, tool.entrypoint)],
      compile: {
        target: target.bunTarget,
        outfile: executablePath,
        autoloadBunfig: false,
        autoloadDotenv: false,
        autoloadPackageJson: false
      },
      minify: true
    });
    if (!result.success) throw new AggregateError(result.logs, `${target.directory} 的 ${tool.name} 编译失败`);

    if (target.includeShellLaunchers) {
      const launcherPath = path.join(packageDir, `${tool.name}.sh`);
      await Bun.write(launcherPath, createShellLauncher(tool.name));
      await chmod(launcherPath, 0o755);
    }
  }

  await Bun.write(path.join(packageDir, 'README.txt'), createReleaseReadme(target));
  const archivePath = path.join(releaseDir, target.archive);
  await writeZip(packageDir, archivePath);
  console.log(`已生成发布包: ${archivePath}`);
}

function createShellLauncher(executableName: string): string {
  return `#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec "$SCRIPT_DIR/${executableName}" "$@"
`;
}

function createReleaseReadme(target: ReleaseTarget): string {
  const suffix = target.includeShellLaunchers ? '.sh' : '.exe';
  const launch = target.includeShellLaunchers ? '先执行 chmod +x ./*.sh，再运行对应的 .sh 文件。' : '双击运行，或在命令行中执行。';
  return [
    'DOL Mod Protection Tools',
    '',
    `平台: ${target.directory}`,
    launch,
    '',
    ...tools.flatMap((tool, index) => [`${index + 1}. ${tool.name}${suffix}`, `   ${tool.summary}`, '']),
    '典型流程:',
    `1. 运行 ${tools[0].name}${suffix}，妥善保存包含私钥和 payload 密码的 keys.json。`,
    `2. 运行 ${tools[1].name}${suffix}，使用同一 keys.json 签发凭证。`,
    `3. 运行 ${tools[2].name}${suffix}，将原始模组 zip 转换为 .modpack。`,
    '',
    '凭证必须以 maplebirch-auth 开头，并包含与模组加密密码一致的 password。',
    'keys.json 和私钥不得放进模组或公开发布。',
    '完整参数和 auth.json 字段说明请查看项目 README。',
    ''
  ].join(target.includeShellLaunchers ? '\n' : '\r\n');
}

async function writeZip(sourceDir: string, archivePath: string): Promise<void> {
  const zip = new AdmZip();
  await addDirectory(zip, sourceDir, 'dol-mod-protection-tools');
  zip.writeZip(archivePath);
}

async function addDirectory(zip: AdmZip, directory: string, archiveDirectory: string): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name));

  for (const entry of entries) {
    const sourcePath = path.join(directory, entry.name);
    const archivePath = path.posix.join(archiveDirectory, entry.name);
    if (entry.isDirectory()) await addDirectory(zip, sourcePath, archivePath);
    else if (entry.isFile()) {
      const sourceStat = await stat(sourcePath);
      const archiveMode = path.extname(archivePath) === '.txt' ? 0o644 : sourceStat.mode & 0o111 ? 0o755 : 0o644;
      zip.addFile(archivePath, Buffer.from(await Bun.file(sourcePath).arrayBuffer()), '', archiveMode);
    }
  }
}
