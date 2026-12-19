const express = require('express');
const path = require('node:path');

const app = express();
const rootDir = path.resolve(__dirname);

app.disable('x-powered-by');

app.use((req, res, next) => {
  const rel = req.path.toLowerCase();
  if (
    rel.endsWith('.sql') ||
    rel.startsWith('/.env') ||
    rel.startsWith('/.git') ||
    rel.startsWith('/supabase') ||
    rel === '/package.json' ||
    rel === '/package-lock.json' ||
    rel === '/bun.lock' ||
    rel === '/server.js'
  ) {
    return res.status(404).send('Not found');
  }
  next();
});

app.use(express.static(path.join(rootDir, 'public')));

app.use(express.static(rootDir, { index: 'index.html' }));

app.get('*', (_req, res) => {
  res.sendFile(path.join(rootDir, 'index.html'));
});

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  const HOST = '0.0.0.0';
  app.listen(PORT, HOST, () => {
    console.log(`Inket Tattoo Studio listening on http://${HOST}:${PORT}`);
  });
}

module.exports = app;
