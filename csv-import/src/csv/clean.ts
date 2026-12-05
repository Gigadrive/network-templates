import { once } from 'node:events';
import { Readable, type Writable } from 'node:stream';
import { parse, type CsvError, type Info } from 'csv-parse';
import { type CanonicalColumn, canonicalColumn, CANONICAL_COLUMNS, CHECKS, type Problem, PROBLEMS } from './rules.js';

/** The file cannot be imported at all, such as a missing header or no email column. */
export class CsvFormatError extends Error {}

export interface Progress {
  bytesRead: number;
  rowsRead: number;
  rowsValid: number;
  rowsInvalid: number;
  rowsDuplicate: number;
}

export interface ColumnMapping {
  /** The header as it appears in the upload. */
  input: string;
  /** The header in the cleaned file. */
  output: string;
  /** Whether the column was validated, or passed through trimmed. */
  checked: boolean;
}

export interface CleanResult extends Progress {
  delimiter: string;
  columns: ColumnMapping[];
  /** How many rows each problem rejected. A row with two problems counts for both. */
  problems: Partial<Record<Problem, number>>;
}

export interface CleanOptions {
  /** Called every PROGRESS_EVERY rows and once at the end. Throw to stop the run. */
  onProgress?: (progress: Progress) => Promise<void> | void;
}

const PROGRESS_EVERY = 5_000;
const DELIMITERS = [',', ';', '\t', '|'];

/**
 * Streams a contacts CSV row by row: validates and normalises each row, drops repeated emails,
 * and writes the clean rows to `cleaned` and every rejected row, with its reasons, to `errors`.
 * Memory grows only with the number of distinct emails, which are kept to find duplicates.
 */
export async function cleanCsv(
  input: AsyncIterable<Uint8Array>,
  cleaned: Writable,
  errors: Writable,
  options: CleanOptions = {}
): Promise<CleanResult> {
  const iterator = input[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done || first.value.byteLength === 0) throw new CsvFormatError('The file is empty.');

  const delimiter = sniffDelimiter(Buffer.from(first.value));
  const progress: Progress = { bytesRead: 0, rowsRead: 0, rowsValid: 0, rowsInvalid: 0, rowsDuplicate: 0 };
  const problems: Partial<Record<Problem, number>> = {};
  const count = (problem: Problem) => (problems[problem] = (problems[problem] ?? 0) + 1);

  async function* bytes() {
    progress.bytesRead += first.value!.byteLength;
    yield first.value!;
    for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
      progress.bytesRead += next.value.byteLength;
      yield next.value;
    }
  }

  // Rows the parser could not read at all, such as a stray quote. They go to the error report.
  const skipped: { line: number; message: string; raw: string }[] = [];
  const source = Readable.from(bytes());
  const parser = source.pipe(
    parse({
      delimiter,
      bom: true,
      info: true,
      raw: true,
      relax_column_count: true,
      skip_empty_lines: true,
      skip_records_with_error: true,
      max_record_size: 1_000_000,
      on_skip: (error: CsvError | undefined, raw: string | undefined) => {
        skipped.push({ line: Number(error?.lines ?? 0), message: error?.message ?? 'unreadable', raw: raw ?? '' });
        return undefined;
      },
    })
  );

  let header: string[] | undefined;
  let mapping: { index: number; output: string; check?: (raw: string) => ReturnType<(typeof CHECKS)['email']> }[] = [];
  let emailIndex = -1;
  const seen = new Map<string, number>();

  const write = async (stream: Writable, fields: readonly string[]) => {
    if (!stream.write(fields.map(quote).join(',') + '\r\n')) await once(stream, 'drain');
  };
  const reject = async (line: number, reasons: string, fields: readonly string[]) => {
    await write(errors, [String(line), reasons, ...fields]);
  };
  const flushSkipped = async () => {
    for (const row of skipped.splice(0)) {
      progress.rowsRead++;
      progress.rowsInvalid++;
      count(PROBLEMS.unreadable);
      await reject(row.line, `${PROBLEMS.unreadable}: ${row.message}`, [row.raw.trim()]);
    }
  };

  try {
    for await (const { record, info } of parser as AsyncIterable<{ record: string[]; info: Info }>) {
      if (!header) {
        header = record.map((name, index) => name.trim() || `column_${index + 1}`);
        ({ mapping, emailIndex } = mapColumns(header));
        await write(cleaned, mapping.map((column) => column.output));
        await write(errors, ['line', 'problem', ...header]);
        continue;
      }
      await flushSkipped();
      progress.rowsRead++;
      const line = info.lines;

      if (record.length !== header.length) {
        progress.rowsInvalid++;
        count(PROBLEMS.fieldCount);
        await reject(line, `${PROBLEMS.fieldCount}: expected ${header.length}, found ${record.length}`, record);
      } else {
        const values: string[] = [];
        const reasons: string[] = [];
        for (const column of mapping) {
          const raw = record[column.index] ?? '';
          if (!column.check) {
            values.push(raw.trim());
            continue;
          }
          const result = column.check(raw);
          if ('value' in result) {
            values.push(result.value);
          } else {
            count(result.problem);
            reasons.push(`${result.problem}: ${result.detail}`);
          }
        }

        if (reasons.length > 0) {
          progress.rowsInvalid++;
          await reject(line, reasons.join('; '), record);
        } else {
          const email = values[emailIndex]!;
          const firstLine = seen.get(email);
          if (firstLine !== undefined) {
            progress.rowsDuplicate++;
            count(PROBLEMS.duplicateEmail);
            await reject(line, `${PROBLEMS.duplicateEmail}: same as line ${firstLine}`, record);
          } else {
            seen.set(email, line);
            progress.rowsValid++;
            await write(cleaned, values);
          }
        }
      }

      if (progress.rowsRead % PROGRESS_EVERY === 0) await options.onProgress?.({ ...progress });
    }
  } finally {
    // Stops the download when the run ends early.
    source.destroy();
    void iterator.return?.().catch(() => undefined);
  }
  await flushSkipped();

  if (!header) throw new CsvFormatError('The file has no header row.');
  await options.onProgress?.({ ...progress });

  return {
    ...progress,
    delimiter,
    columns: mapping.map((column) => ({
      input: header![column.index]!,
      output: column.output,
      checked: Boolean(column.check),
    })),
    problems,
  };
}

/**
 * Known columns first, in canonical order and under their canonical names; every other column
 * after them, in upload order, under its own name.
 */
function mapColumns(header: string[]) {
  const known = new Map<CanonicalColumn, number>();
  header.forEach((name, index) => {
    const column = canonicalColumn(name);
    if (!column) return;
    const previous = known.get(column);
    if (previous !== undefined) {
      throw new CsvFormatError(`Both "${header[previous]}" and "${name}" would become the ${column} column.`);
    }
    known.set(column, index);
  });

  if (!known.has('email')) {
    throw new CsvFormatError(
      `No email column. The header row reads: ${header.slice(0, 12).join(', ')}${header.length > 12 ? ', ...' : ''}`
    );
  }

  const mapping = [
    ...CANONICAL_COLUMNS.filter((column) => known.has(column)).map((column) => ({
      index: known.get(column)!,
      output: column as string,
      check: CHECKS[column],
    })),
    ...header
      .map((name, index) => ({ index, output: name }))
      .filter(({ index }) => ![...known.values()].includes(index)),
  ];
  return { mapping, emailIndex: mapping.findIndex((column) => column.output === 'email') };
}

/** The candidate that appears most often in the header line, outside quotes. */
function sniffDelimiter(chunk: Buffer): string {
  const text = chunk.toString('utf8', 0, Math.min(chunk.length, 64 * 1024));
  const counts = new Map(DELIMITERS.map((candidate) => [candidate, 0]));
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted && counts.has(char)) counts.set(char, counts.get(char)! + 1);
  }
  let best = ',';
  for (const [candidate, found] of counts) if (found > counts.get(best)!) best = candidate;
  return best;
}

function quote(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
