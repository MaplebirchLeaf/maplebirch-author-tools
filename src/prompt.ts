import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

export async function ask(question: string, fallback = ''): Promise<string> {
  const rl = createInterface({ input, output });
  try {
    const suffix = fallback ? ` [${fallback}]` : '';
    const answer = (await rl.question(`${question}${suffix}: `)).trim();
    return answer || fallback;
  } finally {
    rl.close();
  }
}

export async function pause(): Promise<void> {
  await ask('按回车退出');
}
