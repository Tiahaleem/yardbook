import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(here, '../../.env')); } catch { /* the host may set the values itself */ }

// The demo sends everything through the website's own address, so only one address is needed.
const demo = process.env.SITEBALANCE_DEMO === '1';

/** @type {import('next').NextConfig} */
export default {
  poweredByHeader: false,
  agentRules: false,
  devIndicators: false,
  experimental: { agentUpgrade: false },
  turbopack: { root: path.join(here, '../..') },
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL ?? '',
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    NEXT_PUBLIC_SUPABASE_KEY: process.env.NEXT_PUBLIC_SUPABASE_KEY ?? '',
  },
  ...(demo && {
    allowedDevOrigins: ['127.0.0.1', '*.app.github.dev'],
    async rewrites() {
      return [
        { source: '/v1/:path*', destination: 'http://127.0.0.1:4000/v1/:path*' },
        { source: '/demo-login/:path*', destination: 'http://127.0.0.1:54321/:path*' },
      ];
    },
  }),
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }];
  },
};
