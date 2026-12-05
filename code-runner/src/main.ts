import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { sameOriginJsonOnly } from './auth/same-origin.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule);
// Room for a 64 KiB snippet once it is escaped as JSON.
app.useBodyParser('json', { limit: '256kb' });
app.disable('x-powered-by');
app.use(sameOriginJsonOnly);
// On Gigadrive Network the port is ignored: the runtime captures this server.
await app.listen(Number(process.env.PORT ?? 3000));
