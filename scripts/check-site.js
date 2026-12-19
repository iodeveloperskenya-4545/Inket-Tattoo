const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const htmlPath = path.join(root, 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const errors = [];

function fail(message) {
  errors.push(message);
}

const ids = new Set();
const duplicateIds = new Set();
for (const match of html.matchAll(/\bid=["']([^"']+)["']/g)) {
  if (ids.has(match[1])) duplicateIds.add(match[1]);
  ids.add(match[1]);
}
for (const id of duplicateIds) fail(`Duplicate HTML id: ${id}`);

const appRoutes = new Set([
  'home', 'work', 'styles', 'sizes', 'reviews', 'book',
  'account', 'mine', 'studio', 'privacy', 'terms',
  'profile', 'reset-password'
]);
for (const match of html.matchAll(/\bhref=["']#([^"']*)["']/g)) {
  const target = decodeURIComponent(match[1].split('?')[0]);
  if (!target || ids.has(target) || appRoutes.has(target) || target.startsWith('style/')) continue;
  fail(`Broken in-page link target: #${target}`);
}

function checkAsset(url) {
  const clean = url.split(/[?#]/)[0];
  if (!clean.startsWith('/assets/')) return;
  const file = path.join(root, 'public', clean.slice(1));
  if (!fs.existsSync(file)) fail(`Missing local asset: ${clean}`);
}
for (const match of html.matchAll(/\b(?:src|href|poster)=["']([^"']+)["']/g)) checkAsset(match[1]);
for (const match of html.matchAll(/\bsrcset=["']([^"']+)["']/g)) {
  for (const item of match[1].split(',')) checkAsset(item.trim().split(/\s+/)[0]);
}

let inlineScriptCount = 0;
for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
  const attrs = match[1];
  const source = match[2];
  if (/\bsrc\s*=/.test(attrs)) continue;
  const type = (attrs.match(/\btype=["']([^"']+)["']/i) || [])[1] || '';
  if (type && !/(?:javascript|ecmascript|module)/i.test(type)) continue;
  inlineScriptCount += 1;
  try {
    new vm.Script(source, { filename: `index.html inline script ${inlineScriptCount}` });
  } catch (error) {
    fail(`Inline JavaScript ${inlineScriptCount} failed to parse: ${error.message}`);
  }
}

for (const file of [
  'public/robots.txt',
  'public/sitemap.xml',
  'errors/403.html',
  'errors/404.html',
  'errors/500.html'
]) {
  if (!fs.existsSync(path.join(root, file))) fail(`Required file is missing: ${file}`);
}

const robots = fs.readFileSync(path.join(root, 'public/robots.txt'), 'utf8');
if (!robots.includes('https://inkettattoo.online/sitemap.xml')) fail('robots.txt does not declare the production sitemap URL.');
const sitemap = fs.readFileSync(path.join(root, 'public/sitemap.xml'), 'utf8');
if (!sitemap.includes('<loc>https://inkettattoo.online/</loc>')) fail('sitemap.xml does not include the canonical homepage.');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
for (const header of ['Strict-Transport-Security', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy']) {
  if (!server.includes(header)) fail(`Missing security header: ${header}`);
}
if (/service_role|SUPABASE_SERVICE_ROLE_KEY|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/i.test(html)) {
  fail('A private credential pattern was found in index.html.');
}
if (!html.includes('sb_publishable_')) fail('Expected browser-safe Supabase publishable key was not found.');

if (errors.length) {
  for (const error of errors) console.error(`FAIL: ${error}`);
  process.exitCode = 1;
} else {
  console.log(`Site checks passed: ${ids.size} unique IDs, ${inlineScriptCount} inline scripts parsed, local asset references resolved, SEO and error files present.`);
}
