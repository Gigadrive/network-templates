import { Module } from '@nestjs/common';
import { JobsController } from './jobs/jobs.controller.js';
import { JobsStore } from './jobs/jobs.store.js';
import { ProcessorService } from './jobs/processor.service.js';
import { QueueController } from './jobs/queue.controller.js';
import { PagesController } from './pages.controller.js';

@Module({
  controllers: [PagesController, JobsController, QueueController],
  providers: [JobsStore, ProcessorService],
})
export class AppModule {}
