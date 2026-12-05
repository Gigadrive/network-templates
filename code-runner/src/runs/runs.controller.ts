import { BadRequestException, Body, Controller, Logger, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentSession, SessionGuard } from '../auth/session.guard.js';
import { clientIp, hashIp, type Session } from '../auth/session.js';
import { config, LANGUAGES, type Language } from '../config.js';
import { NotStartedError, RunError, type RunEvent, RunnerService } from './runner.service.js';
import { UsageService } from './usage.service.js';

function parseRunInput(body: unknown): { language: Language; code: string } {
  const { language, code } = (body ?? {}) as { language?: unknown; code?: unknown };
  if (typeof language !== 'string' || !LANGUAGES.includes(language as Language)) {
    throw new BadRequestException(`Choose a language: ${LANGUAGES.join(', ')}.`);
  }
  if (typeof code !== 'string' || code.trim().length === 0) {
    throw new BadRequestException('Write some code to run.');
  }
  if (Buffer.byteLength(code) > config.maxCodeBytes) {
    throw new BadRequestException(`Code is limited to ${config.maxCodeBytes / 1024} KiB.`);
  }
  return { language: language as Language, code };
}

@Controller('api')
@UseGuards(SessionGuard)
export class RunsController {
  private readonly logger = new Logger(RunsController.name);

  constructor(
    private readonly runner: RunnerService,
    private readonly usage: UsageService,
  ) {}

  /**
   * Starts a run and streams it back as server-sent events: `status`, `stdout`, `stderr`,
   * then `exit` or `error`. Limits are checked before the stream opens, so a refused run is
   * a plain JSON error with its status code.
   */
  @Post('run')
  async run(@Req() req: Request, @Res() res: Response, @Body() body: unknown, @CurrentSession() session: Session) {
    const { language, code } = parseRunInput(body);
    const runId = await this.usage.startRun(session.id, hashIp(clientIp(req)), language);

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    });
    const send = (event: string, data: object) => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    // A closed tab or a stopped run in the browser ends the request; stop the program with it.
    const disconnected = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) disconnected.abort();
    });

    try {
      const outcome = await this.runner.run(
        language,
        code,
        disconnected.signal,
        ({ type, ...data }: RunEvent) => send(type, data),
        (microvmId) => this.usage.attachMicroVm(runId, microvmId),
      );
      await this.usage.finishRun(runId, outcome.status, outcome.exitCode, outcome.durationMs);
    } catch (error) {
      const cancelled = disconnected.signal.aborted;
      if (!cancelled && !(error instanceof RunError)) this.logger.error(`Run ${runId} failed`, error);
      const status = error instanceof NotStartedError ? 'not_started' : cancelled ? 'cancelled' : 'failed';
      await this.usage.finishRun(runId, status, null, null).catch(() => undefined);
      send('error', { message: error instanceof RunError ? error.message : 'The run failed. Try again.' });
    }

    send('usage', await this.usage.usage(session.id, hashIp(clientIp(req))).catch(() => ({})));
    res.end();
  }
}
