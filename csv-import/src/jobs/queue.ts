import { queue } from '@gigadrive/sdk';
import { JOB_ID } from './jobs.store.js';

export interface JobMessage {
  jobId: string;
}

/**
 * The push queue declared in gigadrive.yaml. Inside a deployed Function it needs no setup: it
 * sends with the Function's own credential and checks deliveries against the signing secret
 * the platform injects. A payload that is not a job id is dead-lettered, since retrying cannot
 * fix it.
 */
export const jobQueue = queue<JobMessage>('csv-jobs', {
  validate: (payload) => {
    const jobId = (payload as Partial<JobMessage> | null)?.jobId;
    if (typeof jobId !== 'string' || !JOB_ID.test(jobId)) throw new Error('Expected { jobId: <uuid> }');
    return { jobId };
  },
});
