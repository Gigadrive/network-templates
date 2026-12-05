import { Module } from '@nestjs/common';
import { AuthController } from './auth/auth.controller.js';
import { PageController } from './page.controller.js';
import { RunnerService } from './runs/runner.service.js';
import { RunsController } from './runs/runs.controller.js';
import { UsageService } from './runs/usage.service.js';

@Module({
  controllers: [PageController, AuthController, RunsController],
  providers: [RunnerService, UsageService],
})
export class AppModule {}
