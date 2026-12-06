// Gigadrive Network delivers every workflow message here (see gigadrive.yaml). This route is the
// Workflow SDK's own handler, which `withWorkflow` generates at /.well-known/workflow/v1/flow on
// every build, with one addition: `maxDuration`. A Next.js route without one is cut off after 30
// seconds. A delivery normally takes well under that, but the queue's visibility timeout (60
// seconds) is the real limit for a delivery, and the docs ask for it to stay below the Function's
// maximum duration, which this sets.
//
// It is a .js file because the handler it re-exports is generated JavaScript.
export { POST } from '../../.well-known/workflow/v1/flow/route.js';

export const maxDuration = 90;
