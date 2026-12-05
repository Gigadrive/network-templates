import type { NextConfig } from 'next';

// On Gigadrive Network this `images` block becomes the deployment's image policy:
// the edge resizes and re-encodes only to the widths, qualities and formats listed here.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  images: {
    // Widths for full-width and large images. Together with imageSizes they are every width
    // the edge will produce; any other width is refused with 400.
    deviceSizes: [640, 828, 1080, 1280, 1600, 1920, 2400],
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
