#!/usr/bin/env node
/**
 * Простой статический сервер собранного сайта (без зависимостей) — для просмотра и e2e.
 *   node scripts/serve.mjs [--port 8832] [--prefix /site/] [--dir dist]
 * Каталог отдаёт свой index.html; путь каталога без «/» перенаправляется на путь со «/» (как backend).
 */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json',
};

export function startServer({ dir, port = 0, prefix = '/' } = {}) {
  const root = path.resolve(dir ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist'));
  const base = prefix.endsWith('/') ? prefix : `${prefix}/`;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let p;
    try {
      p = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (base !== '/' && p === base.slice(0, -1)) {
      res.writeHead(308, { location: base }).end();
      return;
    }
    if (!p.startsWith(base)) {
      res.writeHead(404).end('not found');
      return;
    }
    const file = path.resolve(root, `.${p.slice(base.length - 1)}`);
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    let target = file;
    if (existsSync(target) && statSync(target).isDirectory()) {
      if (!p.endsWith('/')) {
        res.writeHead(308, { location: `${p}/${url.search}` }).end();
        return;
      }
      target = path.join(target, 'index.html');
    }
    if (!existsSync(target) || !statSync(target).isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('404');
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(target)] ?? 'application/octet-stream' });
    createReadStream(target).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const arg = (name, def) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : def;
  };
  const server = await startServer({ dir: arg('dir'), port: Number(arg('port', 8832)), prefix: arg('prefix', '/') });
  const { port } = server.address();
  console.log(`Сайт: http://127.0.0.1:${port}${arg('prefix', '/')}`);
}
