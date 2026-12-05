import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import { Injectable, Logger } from '@nestjs/common';
import { cleanCsv, CsvFormatError, type Progress } from '../csv/clean.js';
import { BUCKET, gigadrive, inEnvironment } from '../storage.js';
import { JobsStore } from './jobs.store.js';

/** The run should stop and leave the job as it is: it was deleted, or another delivery took it over. */
class Superseded extends Error {}

/** The run failed in a way a retry cannot fix. */
export class JobFailed extends Error {}

/** Leave this much of the delivery's lease for uploading the results and answering. */
const SAFETY_MARGIN_MS = 10 * 60_000;
/** Write progress to the database at most this often. */
const PROGRESS_INTERVAL_MS = 2_000;

/** A signed URL lasts at most one day. */
const MAX_URL_SECONDS = 86_400;

/**
 * Runs one job: streams the upload out of the bucket, cleans it row by row into two files under
 * the temporary directory, and uploads both next to the input. The files are removed afterwards.
 */
@Injectable()
export class ProcessorService {
  private readonly logger = new Logger(ProcessorService.name);

  constructor(private readonly jobs: JobsStore) {}

  /**
   * @param deadline when the queue stops waiting for this delivery, in Unix milliseconds, or null
   *   locally. The run gives up SAFETY_MARGIN_MS before it rather than being retried from zero.
   * @throws JobFailed for problems a retry cannot fix; any other error is worth a retry.
   */
  async run(jobId: string, deadline: number | null): Promise<void> {
    const claimed = await this.jobs.claim(jobId);
    if (!claimed) {
      this.logger.log(`Job ${jobId} is finished, deleted or not uploaded yet; nothing to do`);
      return;
    }
    const { job, attempt } = claimed;
    this.logger.log(`Job ${job.id} attempt ${attempt}: ${job.fileName}, ${job.size} bytes`);

    const workDir = await mkdtemp(join(tmpdir(), `csv-${job.id}-`));
    try {
      const files = gigadrive().storage;
      const input = await files.objects.getByKey(BUCKET, job.inputKey, inEnvironment());
      if (!input) throw new JobFailed('The uploaded file is no longer in the bucket.');

      // The URL stays valid until the run's own deadline (eight hours locally), so the download
      // never outlives it.
      const runSeconds = Math.ceil(((deadline ?? Date.now() + 8 * 3_600_000) - Date.now()) / 1000);
      const access = await files.objects.getAccessUrl(BUCKET, input.id, {
        expiresInSeconds: Math.min(MAX_URL_SECONDS, Math.max(60, runSeconds)),
        ...inEnvironment(),
      });
      const response = await fetch(access.url);
      if (!response.ok || !response.body) throw new Error(`Reading the upload answered HTTP ${response.status}`);

      const stem = job.fileName.replace(/\.(csv|txt|tsv)$/i, '');
      const outputs = {
        cleaned: { path: join(workDir, 'cleaned.csv'), key: `jobs/${job.id}/${safe(stem)}.cleaned.csv` },
        errors: { path: join(workDir, 'errors.csv'), key: `jobs/${job.id}/${safe(stem)}.errors.csv` },
      };
      const cleanedFile = createWriteStream(outputs.cleaned.path);
      const errorsFile = createWriteStream(outputs.errors.path);

      let lastWrite = 0;
      const onProgress = async (progress: Progress) => {
        if (deadline !== null && Date.now() > deadline - SAFETY_MARGIN_MS) {
          throw new JobFailed('The job ran out of time. Split the file, or raise the time limits in gigadrive.yaml.');
        }
        if (Date.now() - lastWrite < PROGRESS_INTERVAL_MS) return;
        lastWrite = Date.now();
        if (!(await this.jobs.progress(job.id, attempt, progress))) throw new Superseded();
      };

      let result;
      try {
        result = await cleanCsv(response.body, cleanedFile, errorsFile, { onProgress });
      } finally {
        cleanedFile.end();
        errorsFile.end();
        await Promise.allSettled([finished(cleanedFile), finished(errorsFile)]);
      }

      if (!(await this.jobs.saving(job.id, attempt, result))) throw new Superseded();
      for (const output of Object.values(outputs)) {
        await files.upload({
          bucket: BUCKET,
          key: output.key,
          path: output.path,
          contentType: 'text/csv; charset=utf-8',
          waitForCompletion: { timeoutMs: 10 * 60_000 },
          ...inEnvironment(),
        });
      }

      await this.jobs.complete(job.id, attempt, {
        cleanedKey: outputs.cleaned.key,
        cleanedSize: (await stat(outputs.cleaned.path)).size,
        errorsKey: outputs.errors.key,
        errorsSize: (await stat(outputs.errors.path)).size,
      });
      this.logger.log(
        `Job ${job.id} done: ${result.rowsValid} clean, ${result.rowsInvalid} rejected, ${result.rowsDuplicate} duplicates`
      );
    } catch (error) {
      if (error instanceof Superseded) {
        this.logger.log(`Job ${job.id} attempt ${attempt} stopped: the job was deleted or taken over`);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      // Record every failure, so the page shows it even while the queue retries. A retry claims
      // the job again and clears it.
      await this.jobs.fail(job.id, attempt, message);
      if (error instanceof CsvFormatError) throw new JobFailed(message);
      throw error;
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }
}

/** One path segment: no slashes or control characters, and not too long. */
function safe(name: string): string {
  return name.replace(/[\\/\u0000-\u001f\u007f]/g, '-').slice(0, 150) || 'import';
}
