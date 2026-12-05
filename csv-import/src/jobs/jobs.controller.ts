import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  PayloadTooLargeException,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ApiError } from '@gigadrive/sdk';
import { SignedInGuard } from '../auth/signed-in.guard.js';
import { config } from '../config.js';
import { BUCKET, gigadrive, inEnvironment } from '../storage.js';
import { type Job, JOB_ID, jobState, JobsStore } from './jobs.store.js';
import { JobFailed, ProcessorService } from './processor.service.js';
import { jobQueue } from './queue.js';

/** What the browser polls while a job runs. */
export function jobSummary(job: Job) {
  return {
    id: job.id,
    status: jobState(job),
    percent: job.size > 0 ? Math.min(100, Math.round((job.bytesRead / job.size) * 100)) : 0,
    bytesRead: job.bytesRead,
    size: job.size,
    rowsRead: job.rowsRead,
    rowsValid: job.rowsValid,
    rowsInvalid: job.rowsInvalid,
    rowsDuplicate: job.rowsDuplicate,
    attempt: job.attempt,
    error: job.error,
  };
}

@Controller('api/jobs')
@UseGuards(SignedInGuard)
export class JobsController {
  private readonly logger = new Logger(JobsController.name);

  constructor(
    private readonly jobs: JobsStore,
    private readonly processor: ProcessorService
  ) {}

  /**
   * Opens an upload session for one CSV. The browser sends the bytes straight to the URL this
   * returns, so they never pass through this Function. The session is good for exactly this key,
   * this size and this SHA-256, for 15 minutes.
   */
  @Post()
  async create(@Body() body: unknown) {
    const { name, size, sha256 } = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
    const fileName = typeof name === 'string' ? name.trim() : '';
    if (!fileName || fileName.length > 200) throw new BadRequestException('The file needs a name of at most 200 characters.');
    if (!/\.(csv|txt|tsv)$/i.test(fileName)) throw new BadRequestException('Choose a .csv, .tsv or .txt file.');
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 1) throw new BadRequestException('The file is empty.');
    if (size > config.maxUploadBytes) {
      throw new PayloadTooLargeException(`Files can be at most ${Math.round(config.maxUploadBytes / 1048576)} MB.`);
    }
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw new BadRequestException('The checksum is not a SHA-256 hex digest.');
    }

    // The server picks the key, so an upload can never overwrite another job's files.
    const id = this.jobs.newId();
    const inputKey = `jobs/${id}/${fileName.replace(/[\\/\u0000-\u001f\u007f]/g, '-')}`;
    await this.jobs.create({ id, fileName, size, inputKey });

    try {
      const { session, upload } = await gigadrive().storage.uploadSessions.create(
        BUCKET,
        { key: inputKey, contentLength: size, checksumSha256: sha256, contentType: 'text/csv' },
        inEnvironment()
      );
      if (!upload) throw new Error('File Storage returned no upload URL.');
      await this.jobs.setUploadSession(id, session.id, Date.parse(session.expiresAt));
      return { id, uploadUrl: upload.url, expiresAt: session.expiresAt };
    } catch (error) {
      await this.jobs.delete(id);
      this.logger.error(`Could not open an upload session: ${String(error)}`);
      throw new ServiceUnavailableException(
        error instanceof ApiError ? `File Storage refused the upload: ${error.message}` : 'Could not start the upload.'
      );
    }
  }

  /**
   * Called by the browser once its upload finished. The browser saying so is not proof, so this
   * reads the upload session back before it queues the job.
   */
  @Post(':id/start')
  @HttpCode(202)
  async start(@Param('id') id: string) {
    const job = JOB_ID.test(id) ? await this.jobs.get(id) : null;
    if (!job || !job.uploadSessionId) throw new NotFoundException('No such job.');
    if (job.status !== 'uploading') return jobSummary(job);

    const session = await gigadrive().storage.uploadSessions.get(BUCKET, job.uploadSessionId, inEnvironment());
    if (session.state !== 'completed') throw new ConflictException(`The upload is ${session.state}, not completed.`);
    if (!(await this.jobs.markQueued(job.id))) return jobSummary((await this.jobs.get(job.id)) ?? job);

    if (config.queueSigningSecret) {
      try {
        // The key makes a double click, or a retried request, queue the job only once.
        await jobQueue.send({ jobId: job.id }, { deduplicationKey: `job:${job.id}` });
      } catch (error) {
        await this.jobs.unqueue(job.id);
        this.logger.error(`Could not queue job ${job.id}: ${String(error)}`);
        throw new ServiceUnavailableException('Could not queue the job. Try again in a moment.');
      }
    } else {
      // On your machine no push delivery can arrive, so the job runs in this process instead.
      void this.processor.run(job.id, null).catch((error: unknown) => {
        if (!(error instanceof JobFailed)) this.logger.error(`Job ${job.id} failed: ${String(error)}`);
      });
    }
    return jobSummary((await this.jobs.get(job.id)) ?? job);
  }

  @Get(':id')
  async status(@Param('id') id: string) {
    const job = JOB_ID.test(id) ? await this.jobs.get(id) : null;
    if (!job) throw new NotFoundException('No such job.');
    return jobSummary(job);
  }
}
