import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Keep `next dev` from writing an AGENTS.md into the project, where it would be committed and deployed.
  agentRules: false,
  images: {
    // Product photos live in the public `photos` bucket. On Gigadrive Network this list is also
    // the edge's image policy: it resizes nothing from any other host.
    remotePatterns: [{ protocol: 'https', hostname: '*.public.gigadriveuserstorage.com' }],
    // Locally, photos are served by the app itself from .local-photos/.
    localPatterns: [{ pathname: '/local-photos/**' }],
    deviceSizes: [640, 828, 1080, 1280, 1600, 2000],
    imageSizes: [96, 160, 256, 384],
    qualities: [75],
    formats: ['image/avif', 'image/webp'],
  },
  experimental: {
    agentUpgrade: false,
    // The admin form resizes a photo in the browser before it sends it, to at most 2000 pixels on
    // the longer side, which stays well under this.
    serverActions: { bodySizeLimit: '6mb' },
  },
};

export default nextConfig;
