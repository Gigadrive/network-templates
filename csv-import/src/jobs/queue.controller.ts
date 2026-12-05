import { Controller, Logger, Post, type RawBodyRequest, Req, Res } from '@nestjs/common';
import { NonRetryableError } from '@gigadrive/sdk';
import type { Request, Response } from 'express';
import { JobFailed, ProcessorService } from './processor.service.js';
import { jobQueue } from './queue.js';

/**
 * The push consumer for the `csv-jobs` queue. Gigadrive Network POSTs each message here and
 * waits for the answer, up to the queue's visibility timeout, so one delivery is one whole job.
 *
 * `jobQueue.handler` verifies the signature, decodes the payload and turns the outcome into the
 * answer the queue expects: returning acknowledges the message, NonRetryableError dead-letters it,
 * and any other error has it retried with backoff. It speaks the Fetch API, so this controller
 * converts the Express request and response.
 */
@Controller('api/queues')
export class QueueController {
  private readonly logger = new Logger(QueueController.name);

  constructor(private readonly processor: ProcessorService) {}

  @Post('csv-jobs')
  async deliver(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers.set(name, value);
      else if (Array.isArray(value)) for (const item of value) headers.append(name, item);
    }
    // When the queue stops waiting for this delivery. The run stops itself before then.
    const deadline = Number(headers.get('x-gigadrive-queue-deadline')) || null;

    const handle = jobQueue.handler(async ({ jobId }, { attempt, messageId }) => {
      this.logger.log(`Delivery ${messageId} (attempt ${attempt}) for job ${jobId}`);
      try {
        await this.processor.run(jobId, deadline);
      } catch (error) {
        // A file that cannot be imported will not get better on a retry.
        if (error instanceof JobFailed) throw new NonRetryableError(error.message);
        throw error;
      }
    });

    const response = await handle(
      new Request(new URL(req.originalUrl, 'http://localhost'), {
        method: 'POST',
        headers,
        body: req.rawBody ?? Buffer.alloc(0),
      })
    );
    res.status(response.status);
    response.headers.forEach((value, name) => res.setHeader(name, value));
    res.send(Buffer.from(await response.arrayBuffer()));
  }
}
