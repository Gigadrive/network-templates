import 'reflect-metadata';
import { fileURLToPath } from 'node:url';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { sameOriginOnly } from './auth/session.js';
import { NotFoundPage } from './not-found.filter.js';

// rawBody keeps the exact bytes of each request next to the parsed body: the queue signature
// is computed over them.
const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
app.useBodyParser('urlencoded', { extended: false, limit: '16kb' });
app.useStaticAssets(fileURLToPath(new URL('../public', import.meta.url)), { prefix: '/assets', maxAge: '1h' });
app.disable('x-powered-by');
app.use(sameOriginOnly);
app.useGlobalFilters(new NotFoundPage());
// On Gigadrive Network the port is ignored: the runtime captures this server.
await app.listen(Number(process.env.PORT ?? 3000));
