import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { config, imageFor, LANGUAGES } from '../config.js';
import { UsageService } from '../runs/usage.service.js';
import { clientIp, endSession, hashIp, passwordMatches, readSession, startSession } from './session.js';

@Controller('api')
export class AuthController {
  constructor(private readonly usage: UsageService) {}

  /** What the page needs to render: whether sign-in is possible, whether it happened, and the limits. */
  @Get('session')
  async session(@Req() req: Request) {
    const session = readSession(req);
    return {
      configured: config.password.length > 0,
      signedIn: session !== null,
      usage: session ? await this.usage.usage(session.id, hashIp(clientIp(req))) : null,
      limits: {
        runTimeoutSeconds: config.runTimeoutSeconds,
        maxCodeBytes: config.maxCodeBytes,
        runsPerHour: config.runsPerHour,
      },
      images: Object.fromEntries(LANGUAGES.map((language) => [language, imageFor(language)])),
    };
  }

  @Post('sign-in')
  @HttpCode(HttpStatus.NO_CONTENT)
  async signIn(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    if (!req.is('application/json')) throw new UnsupportedMediaTypeException('Send the request as application/json');
    if (!config.password) {
      throw new ServiceUnavailableException('Sign-in is turned off until RUNNER_PASSWORD is set for this app.');
    }
    const password = (body as { password?: unknown } | null)?.password;
    if (typeof password !== 'string' || password.length === 0 || password.length > 512) {
      throw new BadRequestException('Enter the access password.');
    }

    const ipHash = hashIp(clientIp(req));
    if (await this.usage.signInBlocked(ipHash)) {
      throw new HttpException('Too many wrong passwords. Try again in 15 minutes.', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!passwordMatches(password)) {
      await this.usage.recordSignInFailure(ipHash);
      throw new UnauthorizedException('That password is not right.');
    }
    startSession(req, res);
  }

  @Post('sign-out')
  @HttpCode(HttpStatus.NO_CONTENT)
  signOut(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    endSession(req, res);
  }
}
