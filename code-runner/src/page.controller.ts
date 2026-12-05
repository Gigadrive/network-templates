import { Controller, Get, Header } from '@nestjs/common';
import { readFileSync } from 'node:fs';

// public/ is packaged with the Function through `includeFiles` in gigadrive.yaml.
const page = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

@Controller()
export class PageController {
  @Get()
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-store')
  index(): string {
    return page;
  }
}
