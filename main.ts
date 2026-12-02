import { copyFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const source = resolve(process.env.MAKEFUN_BOT_DIR || '/bot', 'POST.json');
const destinationDirectory = resolve(process.env.MAKEFUN_OUTPUT_DIR || '/output');
const destination = resolve(destinationDirectory, 'POST.json');

mkdirSync(destinationDirectory, { recursive: true });

try {
  if (source === destination) throw new Error('source and destination are the same file');
  copyFileSync(source, destination);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Unable to copy POST.json: ${message}`);
  process.exitCode = 1;
}
