import type { NextConfig } from 'next';
import { withWorkflow } from 'workflow/next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Keep `next dev` from writing an AGENTS.md into the project, where it would be committed and deployed.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default withWorkflow(nextConfig);
