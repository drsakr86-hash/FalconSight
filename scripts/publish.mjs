// GitHub Pages serves the repository root, so the built page is copied there.
// The security policy allows only the exact script that was built: code typed into a
// field could not run even if it were ever printed without escaping.
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';

let page = readFileSync('dist/index.html', 'utf8');
const scripts = [...page.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
if (scripts.length !== 1) throw new Error(`Expected one inline script, found ${scripts.length}`);
const hash = createHash('sha256').update(scripts[0]).digest('base64');
const server = process.env.VITE_SUPABASE_URL ? ` ${new URL(process.env.VITE_SUPABASE_URL).origin}` : '';
const csp = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'${server}; worker-src 'self'; base-uri 'none'; form-action 'none'`;
if (!page.includes('%CSP%')) throw new Error('CSP placeholder missing');
page = page.replace('%CSP%', () => csp);
writeFileSync('index.html', page);
copyFileSync('dist/sw.js', 'sw.js');
