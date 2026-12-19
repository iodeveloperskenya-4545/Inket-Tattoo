const express = require('express');
const path = require('node:path');

const app = express();
const rootDir = path.resolve(__dirname);
const publicDir = path.join(rootDir, 'public');
const errorDir = path.join(publicDir, 'errors');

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

    if (forwardedProto === 'http') {
      return res.redirect(308, `https://${req.hostname}${req.originalUrl}`);
    }
  }

  next();
});

// Only the public asset directory is exposed. Project files, SQL, and server
// source remain private to the deployment.
app.use(express.static(publicDir, {
  index: false,
  maxAge: '1y',
  immutable: true,
  setHeaders(res, filePath) {
    if (/.(?:html|txt|xml)$/i.test(filePath)) {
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
  res.sendFile(path.join(rootDir, 'index.html'));
});

app.use((req, res) => {
  res.status(404).sendFile(path.join(errorDir, '404.html'));
});

app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err && (err.statusCode || err.status)) === 403 ? 403 : 500;
  const page = status === 403 ? '403.html' : '500.html';
  console.error('Unhandled request error:', err && err.message ? err.message : 'Unknown error');
  res.status(status).sendFile(path.join(errorDir, page), sendError => {
    if (sendError && !res.headersSent) res.status(status).send('The request could not be completed.');
  });
});

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  const HOST = '0.0.0.0';
  app.listen(PORT, HOST, () => {
    console.log(`Inket Tattoo Studio listening on http://${HOST}:${PORT}`);
  });
}

module.exports = app;
