// ビルド成果物を /whales/ の下で配信する。GitHub Pages のようなサブパスでの公開を再現する
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

const BASE = '/whales/';
const ROOT = join(import.meta.dirname, '..', 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

createServer(async (request, response) => {
  const pathname = URL.parse(request.url, 'http://localhost')?.pathname;
  if (pathname?.startsWith(BASE)) {
    const file = normalize(join(ROOT, pathname.slice(BASE.length) || 'index.html'));
    if (file.startsWith(ROOT + sep)) {
      try {
        const body = await readFile(file);
        response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
        response.end(body);
        return;
      } catch {}
    }
  }
  response.writeHead(404);
  response.end();
}).listen(Number(process.env.PORT ?? 4317), '127.0.0.1');
