import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: process.cwd(),
  outputFileTracingExcludes: {
    '*': ['work/**/*', 'data/**/*'],
  },
  images: { unoptimized: true },
  async headers() {
    return [
      {
        source: '/game.html',
        headers: [{ key: 'Cache-Control', value: 'no-cache' }],
      },
      ...['/app.js', '/rules.js', '/styles.css'].map((source) => ({
        source,
        headers: [{
          key: 'Cache-Control',
          value: 'public, max-age=0, must-revalidate',
        }],
      })),
      {
        source: '/assets/:path*',
        headers: [{
          key: 'Cache-Control',
          value: 'public, max-age=604800, stale-while-revalidate=2592000',
        }],
      },
    ];
  },
};

export default nextConfig;
