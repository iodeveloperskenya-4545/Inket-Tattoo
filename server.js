const express = require('express');
const fs = require('node:fs');
const path = require('node:path');

const app = express();
const rootDir = path.resolve(__dirname);
const publicDir = path.join(rootDir, 'public');
const errorDir = path.join(publicDir, 'errors');

const homepageHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const errorPages = {
  403: fs.readFileSync(path.join(errorDir, '403.html'), 'utf8'),
  404: fs.readFileSync(path.join(errorDir, '404.html'), 'utf8'),
  500: fs.readFileSync(path.join(errorDir, '500.html'), 'utf8')
};

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  if (process.env.VERCEL) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    const forwardedProto = String(req.get('x-forwarded-proto') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const hostname = String(req.hostname || '').toLowerCase();
    const canonicalHost = hostname === 'inkettattoo.online' || hostname === 'www.inkettattoo.online';
    if (forwardedProto === 'http' && canonicalHost) {
      return res.redirect(308, `https://${hostname}${req.originalUrl}`);
    }
  }

  next();
});

app.use(express.static(publicDir, {
  index: false,
  maxAge: '1y',
  immutable: true,
  setHeaders(res, filePath) {
    if (/\.(?:html|txt|xml)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    }
  }
}));

app.get('/favicon.ico', (_req, res) => {
  res.redirect(308, '/assets/aistudio/INKET_85ac222f.png');
});

app.get('/index.html', (_req, res) => {
  res.redirect(308, '/');
});

app.get('/', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(homepageHtml);
});

app.use((req, res) => {
  res.status(404).type('html').send(errorPages[404]);
});

app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err && (err.statusCode || err.status)) === 403 ? 403 : 500;
  console.error('Unhandled request error:', err && err.message ? err.message : 'Unknown error');
  res.status(status).type('html').send(errorPages[status]);
});

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  const HOST = '0.0.0.0';
  app.listen(PORT, HOST, () => {
    console.log(`Inket Tattoo Studio listening on http://${HOST}:${PORT}`);
  });
}

module.exports = app;
