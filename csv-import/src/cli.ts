/**
 * Runs the same cleaning a job does, on a file on your machine, with no database or bucket:
 *
 *   pnpm clean-file contacts.csv
 *
 * writes contacts.cleaned.csv and contacts.errors.csv next to it.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import { cleanCsv } from './csv/clean.js';

const input = process.argv[2];
if (!input) {
  console.error('Usage: pnpm clean-file <file.csv>');
  process.exit(1);
}

const stem = input.replace(/\.(csv|txt|tsv)$/i, '');
const cleaned = createWriteStream(`${stem}.cleaned.csv`);
const errors = createWriteStream(`${stem}.errors.csv`);
const started = Date.now();

const result = await cleanCsv(createReadStream(input), cleaned, errors, {
  onProgress: (progress) => {
    process.stderr.write(`\r${progress.rowsRead} rows`);
  },
});
cleaned.end();
errors.end();
await Promise.all([finished(cleaned), finished(errors)]);

process.stderr.write('\n');
console.log(JSON.stringify({ ...result, seconds: (Date.now() - started) / 1000 }, null, 2));
