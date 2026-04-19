const http = require('http');
const fs = require('fs');
const path = require('path');
const urlMod = require('url');

const PORT = process.env.PORT || 3004;
const API_URL = process.env.API_URL || 'https://erp.fortuna24.es/api/v1';
const API_KEY = process.env.API_KEY || '';

const MIME = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  // Quitar querystring (cache-busting ?v=5) y normalizar
  const pathname = urlMod.parse(req.url).pathname || '/';

  // Endpoint de configuración (inyecta API key desde el servidor)
  if (pathname === '/env.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-store' });
    res.end(`window.__ENV__={apiUrl:"${API_URL}",apiKey:"${API_KEY}"};`);
    return;
  }

  // Resolver fichero (con protección contra path traversal)
  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(__dirname, safePath === '/' ? 'index.html' : safePath);

  // Si NO existe: 404 para assets (.js/.css/etc), index.html solo para rutas sin extensión
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    const ext = path.extname(pathname);
    if (ext) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
      return;
    }
    filePath = path.join(__dirname, 'index.html');
  }

  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'text/plain' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, () => console.log(`Precio Fortuna PWA en http://localhost:${PORT}`));
