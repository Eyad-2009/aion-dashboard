// Personal Command Center — Zero-dependency local HTTP server (Supabase REST backend)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// Load local .env and .env.local if present (without overriding existing process.env)
for (const name of ['.env', '.env.local']) {
  const envFile = path.join(__dirname, name);
  if (!fs.existsSync(envFile)) continue;
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!(k in process.env)) process.env[k] = v;
    }
  }
}

// Local-only: read Windows media session (Apple Music / device media)
let localMedia = null;
if (process.platform === 'win32') {
  try { localMedia = require('./local-media'); } catch { localMedia = null; }
}

const { handleApiRequest } = require('./router');

const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUB = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    let rawBody = '';
    for await (const chunk of req) rawBody += chunk;
    const isHttps = req.headers['x-forwarded-proto'] === 'https';
    const result = await handleApiRequest({
      method: req.method,
      pathname: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: req.headers,
      rawBody,
      isHttps,
      localMedia
    });
    res.writeHead(result.status, result.headers);
    res.end(result.body);
    return;
  }

  let f = path.normalize(path.join(PUB, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    f = path.join(PUB, 'index.html');
  }
  res.writeHead(200, { 'Content-Type': (MIME[path.extname(f)] || 'application/octet-stream') + '; charset=utf-8' });
  fs.createReadStream(f).pipe(res);
}).listen(PORT, HOST, () => console.log(`Command Center running → http://localhost:${PORT}  (Supabase REST + /api)`));
