// Gigadrive Network delivers every workflow message here (see gigadrive.yaml). This route is the
// Workflow SDK's own handler, which `withWorkflow` generates at /.well-known/workflow/v1/flow on
// every build, with one addition: `maxDuration`. A Next.js route without one is cut off after 30
// seconds, and a delivery runs workflow steps until its time budget (WORKFLOW_V2_TIMEOUT_MS) is
// spent. It stays below the queue's visibility timeout, so a delivery still running is never
// handed to a second Function.
//
// It is a .js file because the handler it re-exports is generated JavaScript.
export { POST } from '../../.well-known/workflow/v1/flow/route.js';

export const maxDuration = 120;
