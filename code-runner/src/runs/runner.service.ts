import { Injectable, Logger } from '@nestjs/common';
import {
  ApiError,
  AuthenticationError,
  MicroVM,
  MicroVmImageNotReadyError,
  MicroVmQuotaExceededError,
  MicroVmStartError,
} from '@gigadrive/sdk';
import { config, imageFor, type Language } from '../config.js';
import type { RunStatus } from './usage.service.js';

/** Where each language's snippet is written in the microVM, and how it is started. */
const PROGRAMS: Record<Language, { path: string; cmd: string; args: string[] }> = {
  python: { path: '/workspace/main.py', cmd: 'python3', args: ['-u', '/workspace/main.py'] },
  node: { path: '/workspace/main.js', cmd: 'node', args: ['/workspace/main.js'] },
  bash: { path: '/workspace/main.sh', cmd: 'bash', args: ['/workspace/main.sh'] },
};

export type RunEvent =
  | { type: 'status'; phase: 'starting'; image: string }
  | { type: 'status'; phase: 'running'; microvmId: string; bootMs: number }
  | { type: 'stdout' | 'stderr'; text: string }
  | { type: 'exit'; status: RunStatus; exitCode: number | null; signal: string | null; durationMs: number };

export interface RunOutcome {
  status: RunStatus;
  exitCode: number | null;
  durationMs: number;
}

/** An error whose message is safe and useful to show the person who started the run. */
export class RunError extends Error {}

/** The run never got a microVM, so it does not count toward the hourly limit. */
export class NotStartedError extends RunError {}

/**
 * Runs one snippet in a fresh microVM with outbound traffic turned off, streams its output,
 * and stops the microVM when the run ends, whatever ended it.
 */
@Injectable()
export class RunnerService {
  private readonly logger = new Logger(RunnerService.name);

  async run(
    language: Language,
    code: string,
    signal: AbortSignal,
    emit: (event: RunEvent) => void,
    onMicroVm: (microvmId: string) => Promise<void>,
  ): Promise<RunOutcome> {
    const image = imageFor(language);
    const program = PROGRAMS[language];
    emit({ type: 'status', phase: 'starting', image });

    const bootStartedAt = Date.now();
    const vm = await this.createMicroVm(image, language, signal);
    try {
      await onMicroVm(vm.id);
      emit({ type: 'status', phase: 'running', microvmId: vm.id, bootMs: Date.now() - bootStartedAt });
      await vm.files.write(program.path, code);

      // Stop the program early when it prints too much, or when the browser goes away.
      const outputLimit = new AbortController();
      // A backstop in case the microVM's own command timeout is never reported back.
      const hardTimeout = AbortSignal.timeout((config.runTimeoutSeconds + 15) * 1000);
      let streamedBytes = 0;
      const forward = (type: 'stdout' | 'stderr') => (text: string) => {
        if (outputLimit.signal.aborted) return;
        streamedBytes += Buffer.byteLength(text);
        emit({ type, text });
        if (streamedBytes > config.maxOutputBytes) outputLimit.abort();
      };

      const runStartedAt = Date.now();
      try {
        const result = await vm.run(program.cmd, program.args, {
          cwd: '/workspace',
          env: { PYTHONUNBUFFERED: '1' },
          timeout: config.runTimeoutSeconds * 1000,
          onStdout: forward('stdout'),
          onStderr: forward('stderr'),
          signal: AbortSignal.any([signal, outputLimit.signal, hardTimeout]),
        });
        const outcome: RunOutcome = {
          status: result.timedOut ? 'timed_out' : 'exited',
          exitCode: result.exitCode,
          durationMs: result.durationMs,
        };
        emit({ type: 'exit', ...outcome, signal: result.signal });
        return outcome;
      } catch (error) {
        const status: RunStatus | null = outputLimit.signal.aborted
          ? 'output_limit'
          : hardTimeout.aborted
            ? 'timed_out'
            : signal.aborted
              ? 'cancelled'
              : null;
        if (!status) throw error;
        const outcome: RunOutcome = { status, exitCode: null, durationMs: Date.now() - runStartedAt };
        emit({ type: 'exit', ...outcome, signal: 'SIGKILL' });
        return outcome;
      }
    } finally {
      // Stop the microVM on every path: success, error, timeout or a closed browser tab.
      // If this Function is gone before it gets here, the microVM's own timeout stops it.
      await vm.stop().catch((error: unknown) => this.logger.error(`Could not stop microVM ${vm.id}`, error));
    }
  }

  private async createMicroVm(image: string, language: Language, signal: AbortSignal): Promise<MicroVM> {
    const bootTimeout = AbortSignal.timeout(config.bootTimeoutSeconds * 1000);
    try {
      return await MicroVM.create({
        image,
        vcpus: 1,
        memoryMb: 1024,
        // Outbound internet off: the snippet can reach nothing outside its microVM.
        network: 'deny',
        // Covers boot and run, so a microVM outlives this request by at most a minute.
        timeout: (config.bootTimeoutSeconds + config.runTimeoutSeconds + 60) * 1000,
        metadata: { app: 'code-runner', language },
        // Aborting deletes the microVM if it was already accepted.
        signal: AbortSignal.any([signal, bootTimeout]),
      });
    } catch (error) {
      if (bootTimeout.aborted) {
        throw new NotStartedError(`The microVM did not start within ${config.bootTimeoutSeconds} seconds. Try again shortly.`);
      }
      if (signal.aborted) throw error;
      if (error instanceof AuthenticationError) {
        throw new NotStartedError('No Gigadrive credential was found. Locally, set the API key variables from .env.example.');
      }
      if (error instanceof MicroVmQuotaExceededError) {
        throw new NotStartedError('Every microVM slot of this organization is in use. Try again in a minute.');
      }
      if (error instanceof MicroVmImageNotReadyError) {
        throw new NotStartedError(`The image "${image}" is still building. Try again when its build has finished.`);
      }
      if (error instanceof MicroVmStartError) {
        throw new NotStartedError(`The microVM could not start (${error.stopReason ?? error.status}). Try again.`);
      }
      if (error instanceof ApiError && (error.status === 404 || error.status === 400)) {
        throw new NotStartedError(`The image "${image}" could not be used: ${error.message}`);
      }
      this.logger.error(`Creating a ${language} microVM failed`, error);
      throw new NotStartedError('The microVM could not be created. Try again.');
    }
  }
}
