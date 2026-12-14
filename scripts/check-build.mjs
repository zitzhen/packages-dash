import { existsSync, readFileSync } from 'node:fs';

const requiredPages = [
  'dist/index.html',
  'dist/login/index.html',
  'dist/dashboard/index.html',
  'dist/admin/index.html',
  'dist/docs/api/index.html',
  'dist/404.html',
];

for (const page of requiredPages) {
  const full = new URL(`../${page}`, import.meta.url);
  if (!existsSync(full)) {
    throw new Error(`Missing built page: ${page}`);
  }
  const html = readFileSync(full, 'utf8');
  if (html.includes('localhost:')) {
    throw new Error(`Unexpected localhost reference in ${page}`);
  }
}

console.log(`Build OK (${requiredPages.length} pages verified)`);
