const express = require('express');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');

app.use((req, res, next) => {
  const rel = req.path.toLowerCase();
  if (
    rel.endsWith('.sql') ||
    rel.startsWith('/.env') ||
    rel.startsWith('/.git') ||
    rel === '/package.json' ||
    rel === '/package-lock.json' ||
    rel === '/server.js'
  ) {
    return res.status(404).send('Not found');
  }
  next();
});

app.use(express.static(__dirname, { index: 'index.html' }));

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Inket Tattoo Studio server listening on http://${HOST}:${PORT}`);
});
