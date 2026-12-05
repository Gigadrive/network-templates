import {
  Body,
  Controller,
  Get,
  Header,
  Logger,
  NotFoundException,
  Param,
  Post,
  Redirect,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiError } from '@gigadrive/sdk';
import type { Request, Response } from 'express';
import { isSignedIn, passwordConfigured, signIn, signOut } from './auth/session.js';
import { RedirectToSignIn, SignedInGuard } from './auth/signed-in.guard.js';
import { config } from './config.js';
import { JOB_ID, JobsStore } from './jobs/jobs.store.js';
import { BUCKET, gigadrive, inEnvironment } from './storage.js';
import { homePage, jobPage, signInPage } from './views/pages.js';

@Controller()
export class PagesController {
  private readonly logger = new Logger(PagesController.name);

  constructor(private readonly jobs: JobsStore) {}

  @Get('sign-in')
  @Header('cache-control', 'no-store')
  signInForm(@Req() req: Request, @Res() res: Response): void {
    if (isSignedIn(req)) return res.redirect(303, '/');
    res.type('html').send(signInPage({ configured: passwordConfigured() }));
  }

  @Post('sign-in')
  async signIn(@Req() req: Request, @Res() res: Response, @Body() body: { password?: unknown }): Promise<void> {
    const password = typeof body?.password === 'string' ? body.password : '';
    if (await signIn(req, res, password)) return res.redirect(303, '/');
    res
      .status(401)
      .type('html')
      .send(signInPage({ configured: passwordConfigured(), error: 'That password is not right.' }));
  }

  @Post('sign-out')
  signOut(@Req() req: Request, @Res() res: Response): void {
    signOut(req, res);
    res.redirect(303, '/sign-in');
  }

  @Get()
  @UseGuards(SignedInGuard)
  @UseFilters(RedirectToSignIn)
  @Header('cache-control', 'no-store')
  async home(@Res() res: Response): Promise<void> {
    res.type('html').send(homePage(await this.jobs.list(), config.maxUploadBytes));
  }

  @Get('jobs/:id')
  @UseGuards(SignedInGuard)
  @UseFilters(RedirectToSignIn)
  @Header('cache-control', 'no-store')
  async job(@Param('id') id: string, @Res() res: Response): Promise<void> {
    const job = JOB_ID.test(id) ? await this.jobs.get(id) : null;
    if (!job) throw new NotFoundException('This job does not exist. It may have been deleted.');
    res.type('html').send(jobPage(job));
  }

  /**
   * The download link is the app's own URL: each click mints a signed URL that lasts one minute
   * and redirects to it, so a link copied from the page is useless once that minute is over.
   */
  @Get('jobs/:id/download/:kind')
  @UseGuards(SignedInGuard)
  @UseFilters(RedirectToSignIn)
  @Header('cache-control', 'no-store')
  async download(@Param('id') id: string, @Param('kind') kind: string, @Res() res: Response): Promise<void> {
    const job = JOB_ID.test(id) ? await this.jobs.get(id) : null;
    const key =
      kind === 'cleaned' ? job?.cleanedKey : kind === 'errors' ? job?.errorsKey : kind === 'original' ? job?.inputKey : null;
    if (!job || !key) throw new NotFoundException('This job has no such file.');

    const files = gigadrive().storage;
    const object = await files.objects.getByKey(BUCKET, key, inEnvironment());
    if (!object) throw new NotFoundException('The file is no longer stored. Delete the job and import it again.');
    const access = await files.objects.getAccessUrl(BUCKET, object.id, { expiresInSeconds: 60, ...inEnvironment() });
    res.redirect(302, access.url);
  }

  /**
   * Moves the job's files to the bucket's trash and removes the job. A run still in progress
   * notices within a few seconds that its job is gone, and stops.
   */
  @Post('jobs/:id/delete')
  @UseGuards(SignedInGuard)
  @UseFilters(RedirectToSignIn)
  @Redirect('/', 303)
  async delete(@Param('id') id: string): Promise<void> {
    const job = JOB_ID.test(id) ? await this.jobs.get(id) : null;
    if (!job) return;
    await this.jobs.delete(job.id);

    for (const key of [job.inputKey, job.cleanedKey, job.errorsKey]) {
      if (!key) continue;
      try {
        const files = gigadrive().storage;
        const object = await files.objects.getByKey(BUCKET, key, inEnvironment());
        if (object) await files.objects.delete(BUCKET, object.id, inEnvironment());
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) this.logger.warn(`Could not trash ${key}: ${String(error)}`);
      }
    }
  }
}
