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
for (const match of html.matchAll(/<script\\b([^>]*)>([\\s\\S]*?)<\\/script\\s*>/gi)) {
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
  'vercel.json',
  'public/errors/403.html',
  'public/errors/404.html',
  'public/errors/500.html'
]) {
  if (!fs.existsSync(path.join(root, file))) fail(`Required file is missing: ${file}`);
}

const robots = fs.readFileSync(path.join(root, 'public/robots.txt'), 'utf8');
if (!robots.includes('https://inkettattoo.online/sitemap.xml')) fail('robots.txt does not declare the production sitemap URL.');
const sitemap = fs.readFileSync(path.join(root, 'public/sitemap.xml'), 'utf8');
if (!sitemap.includes('<loc>https://inkettattoo.online/</loc>')) fail('sitemap.xml does not include the canonical homepage.');
const vercelConfig = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
const configuredHeaders = (vercelConfig.headers || []).flatMap(rule => rule.headers || []);
for (const key of ['Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy']) {
  if (!configuredHeaders.some(header => header.key === key)) fail('Missing Vercel response header: ' + key);
}
if (!(vercelConfig.headers || []).some(rule => rule.source === '/assets/(.*)' && (rule.headers || []).some(header => header.key === 'Cache-Control' && /immutable/.test(header.value)))) {
  fail('Long-lived immutable caching is not configured for static assets.');
}
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
for (const header of ['Strict-Transport-Security', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy']) {
  if (!server.includes(header)) fail(`Missing security header: ${header}`);
}
if (/service_role|SUPABASE_SERVICE_ROLE_KEY|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/i.test(html)) {
  fail('A private credential pattern was found in index.html.');
}
if (!html.includes('sb_publishable_')) fail('Expected browser-safe Supabase publishable key was not found.');

function luminance(hex) {
  const values = hex.replace('#', '').match(/.{2}/g).map(value => parseInt(value, 16) / 255);
  const linear = values.map(value => value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}
function contrastRatio(foreground, background) {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}
const contrastChecks = [
  ['light primary text', '#242321', '#F2EBDD'],
  ['light muted text', '#625C52', '#F2EBDD'],
  ['light accent text', '#785A24', '#F2EBDD'],
  ['dark primary text', '#F7F3E9', '#0B0B0B'],
  ['dark muted and accent text', '#D9C79E', '#0B0B0B'],
  ['primary button text', '#0B0B0B', '#A98A4D']
];
for (const [label, foreground, background] of contrastChecks) {
  const ratio = contrastRatio(foreground, background);
  if (ratio < 4.5) fail('Contrast below WCAG AA for ' + label + ': ' + ratio.toFixed(2) + ':1');
}
if (!html.includes('--acc-text:#785A24') || !html.includes('--acc-text:#D9C79E')) {
  fail('Accessible accent text tokens are missing from one or both themes.');
}

if (errors.length) {
  for (const error of errors) console.error(`FAIL: ${error}`);
  process.exitCode = 1;
} else {
  console.log(`Site checks passed: ${ids.size} unique IDs, ${inlineScriptCount} inline scripts parsed, local asset references resolved, SEO and error files present.`);
}
