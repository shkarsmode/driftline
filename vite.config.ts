import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Dev-only endpoint so the running game can save evidence to the repo:
 * screenshots, telemetry runs and recordings land in docs/showcase or docs/telemetry.
 * POST /__dev/save?file=docs/showcase/name.png with the raw bytes as the body.
 */
function devSavePlugin(): Plugin {
  const allowed = ['docs/showcase/', 'docs/telemetry/'];
  return {
    name: 'driftline-dev-save',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/save', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        const url = new URL(req.url ?? '', 'http://localhost');
        const rel = (url.searchParams.get('file') ?? '').replace(/\\/g, '/');
        if (!allowed.some((a) => rel.startsWith(a)) || rel.includes('..')) {
          res.statusCode = 400;
          res.end('bad path');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const abs = path.resolve(process.cwd(), rel);
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, Buffer.concat(chunks));
          res.end('ok');
        });
      });
    },
  };
}

export default defineConfig({
  server: { port: 5173, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 6000, assetsInlineLimit: 0 },
  plugins: [devSavePlugin()],
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 60000 },
} as any);
