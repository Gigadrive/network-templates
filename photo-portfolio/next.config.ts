import type { NextConfig } from 'next';

// On Gigadrive Network this `images` block becomes the deployment's image policy:
// the edge resizes and re-encodes only to the widths, qualities and formats listed here.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Keep `next dev` from writing AGENTS.md and agent rule files into the project.
  agentRules: false,
  experimental: { agentUpgrade: false },
  images: {
    // Widths for full-width and large images. Together with imageSizes they are every width
    // the edge will produce; any other width is refused with 400.
    // The originals in photos/ are 2000 px on their longer side, so 2000 is the largest width.
    deviceSizes: [640, 828, 1080, 1280, 1600, 2000],
    // Widths for images that fill part of the screen, such as grid tiles.
    imageSizes: [256, 384, 480],
    // 70 for grids and series pages, 85 for the single-photo view.
    qualities: [70, 85],
    // AVIF first for browsers that accept it, then WebP.
    formats: ['image/avif', 'image/webp'],
    // The photos are imported, so their URLs carry a content hash and never change in place.
    minimumCacheTTL: 31536000,
  },
};

export default nextConfig;
