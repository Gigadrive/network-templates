import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { readSession, type Session, type SessionRequest } from './session.js';

/** Lets a request through only with a valid session cookie. */
@Injectable()
export class SessionGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<SessionRequest>();
    const session = readSession(req);
    if (!session) throw new UnauthorizedException('Sign in to run code');
    req.session = session;
    return true;
  }
}

export const CurrentSession = createParamDecorator((_data: unknown, context: ExecutionContext): Session => {
  const session = context.switchToHttp().getRequest<SessionRequest>().session;
  if (!session) throw new UnauthorizedException('Sign in to run code');
  return session;
});
