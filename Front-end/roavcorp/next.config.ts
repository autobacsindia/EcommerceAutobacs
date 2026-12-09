import type { NextConfig } from 'next';

/**
 * Fully static site: `next build` writes plain HTML to ./out, which Hostinger
 * serves from public_html (see public/.htaccess). No server, no database.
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
