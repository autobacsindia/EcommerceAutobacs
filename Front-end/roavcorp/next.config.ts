import type { NextConfig } from 'next';

/**
 * Fully static site: `next build` writes plain HTML to ./out, which Vercel serves
 * from its CDN. No server, no database, nothing to go down at night.
 */
const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: false,
  images: { unoptimized: true },
  poweredByHeader: false,
  reactStrictMode: true,
  devIndicators: false,
};

export default nextConfig;
