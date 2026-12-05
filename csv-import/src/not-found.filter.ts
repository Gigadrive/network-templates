import { type ArgumentsHost, Catch, type ExceptionFilter, NotFoundException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { isSignedIn } from './auth/session.js';
import { notFoundPage } from './views/pages.js';

/**
 * A missing page, job or file answers with an HTML page in the app's own look, such as a job page
 * the browser reloads after the job was deleted. The JSON API under /api keeps its JSON answer.
 */
@Catch(NotFoundException)
export class NotFoundPage implements ExceptionFilter {
  catch(exception: NotFoundException, host: ArgumentsHost): void {
    const req = host.switchToHttp().getRequest<Request>();
    const res = host.switchToHttp().getResponse<Response>();
    if (req.path.startsWith('/api/')) {
      res.status(404).json(exception.getResponse());
      return;
    }
    // Routes that do not exist at all come with NestJS's own "Cannot GET /path".
    const message = /^Cannot [A-Z]+ /.test(exception.message) ? 'There is no page at this address.' : exception.message;
    res.status(404).set('cache-control', 'no-store').type('html').send(notFoundPage(message, isSignedIn(req)));
  }
}
