import {
  type ArgumentsHost,
  type CanActivate,
  Catch,
  type ExceptionFilter,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { isSignedIn } from './session.js';

/**
 * Lets only signed-in requests through; anything else gets a 401. A write to the JSON API must
 * also be sent as application/json, the only type its body is read from.
 */
@Injectable()
export class SignedInGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (!isSignedIn(req)) throw new UnauthorizedException('Sign in first.');
    if (req.method === 'POST' && req.path.startsWith('/api/') && !req.is('application/json')) {
      throw new UnsupportedMediaTypeException('Send the request as application/json.');
    }
    return true;
  }
}

/** On page routes, a 401 becomes a redirect to the sign-in form. */
@Catch(UnauthorizedException)
export class RedirectToSignIn implements ExceptionFilter {
  catch(_exception: UnauthorizedException, host: ArgumentsHost): void {
    host.switchToHttp().getResponse<Response>().redirect(303, '/sign-in');
  }
}
