#!/usr/bin/env node
// NO SURPRISE CHARGES check (owner rule, 2026-12-23; see AGENTS.md).
// Fails when the repository uses a package or an outside web address that is not on
// approved-services.json. Every entry there records what it is and what it costs; an
// entry that can cost money needs the owner's written approval before it is added.
//
//   node scripts/check-approved.mjs          check (part of the repository's tests)
//   node scripts/check-approved.mjs --init   write the list of what is used today
//                                            (maintainers only, after owner review)
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LIST = join(ROOT, 'approved-services.json');
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'venv', '.venv', 'site', 'coverage',
  '.gradle', 'Pods', 'release-staging', '__pycache__', '.turbo', 'out', 'site-packages', '.cache', 'playwright-report', 'test-results']);
const SOURCE = /\.(js|cjs|mjs|ts|tsx|jsx|py|vue|svelte|html|sh|ya?ml|toml|kt|java|swift|gradle|xml|plist|conf|env|example)$/i;
// Addresses that are never outside services: local, reserved test domains (RFC 2606/6761)
// and standards/namespace identifiers that appear in code but are not called.
const IGNORE = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|.*\.(test|invalid|example|localhost|local)|(.*\.)?example\.(com|org|net|edu)|www\.w3\.org|w3\.org|schemas\.[a-z.]+|ns\.adobe\.com|purl\.org|xmlns\.com|json-schema\.org|schema\.org)$/i;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    let s; try { s = statSync(full); } catch { continue; }
    if (s.isDirectory()) walk(full, out); else out.push(full);
  }
  return out;
}

// Tracked files only when this is a git checkout (untracked builds and scratch files don't ship).
let files;
try {
  files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    .split('\0').filter(Boolean).filter(p => !p.split('/').some(part => SKIP.has(part))).map(p => join(ROOT, p));
} catch { files = walk(ROOT); }
// Built, hashed bundles (e.g. assets/index-AbC123xy.js) repeat their sources and vendored libraries.
const BUILT = /(^|\/)(assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(js|css)|[^/]+\.min\.(js|css)|workbox-[a-f0-9]+\.js|sw\.js)$/;
const used = { packages: new Map(), hosts: new Map() };
const note = (map, key, where) => { if (!map.has(key)) map.set(key, where); };

for (const file of files) {
  const rel = relative(ROOT, file).split(sep).join('/');
  if (/(^|\/)package\.json$/.test(rel)) {
    let pkg; try { pkg = JSON.parse(readFileSync(file, 'utf8')); } catch { continue; }
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      for (const [name, version] of Object.entries(pkg[field] || {})) {
        if (/^(workspace|file|link):/.test(String(version))) continue;
        note(used.packages, name, rel);
      }
    }
  } else if (/(^|\/)requirements[^/]*\.txt$/.test(rel)) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const name = line.trim().split(/[=<>~!\[; ]/)[0];
      if (name && !name.startsWith('#') && !name.startsWith('-')) note(used.packages, `pypi:${name.toLowerCase()}`, rel);
    }
  }
  if (!SOURCE.test(rel) && !/(^|\/)\.env[\w.-]*$/.test(rel)) continue;
  if (BUILT.test(rel)) continue;
  if (/(^|\/)(package-lock\.json|approved-services\.json)$/.test(rel)) continue;
  let text; try { if (statSync(file).size > 2_000_000) continue; text = readFileSync(file, 'utf8'); } catch { continue; }
  for (const m of text.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d+)?(?=[/'"`\s)\]>,;?#]|$)/gim)) {
    const host = m[1].toLowerCase().replace(/\.$/, '');
    if (!IGNORE.test(host)) note(used.hosts, host, rel);
  }
}

// Known services that can cost money. --init labels them; anything marked NOT APPROVED fails
// the check until it is removed or the owner approves it in writing.
const APPROVED_PAID_AI = 'PAID, APPROVED: Anthropic API for users\' chat (Claude Haiku 5.5), per token, with a spending limit in the Claude Console';
const HITPAY = 'PAID, APPROVED: HitPay payments, fee per sale only, no monthly fee';
const KNOWN = [
  [/^(api\.anthropic\.com|@anthropic-ai\/sdk)$/, APPROVED_PAID_AI],
  [/^((api|api\.sandbox|checkout\.sandbox)\.hit-pay\.com|sandbox\.hitpay\.link|docs\.hitpayapp\.com)$/, HITPAY],
  [/^(generativelanguage\.googleapis\.com|@google\/genai|@google\/generative-ai|pypi:google-genai|pypi:google-generativeai)$/, 'NOT APPROVED: Google Gemini API, free only up to a limit, then paid'],
  [/^(api\.minimax\.io|api\.minimaxi\.com)$/, 'NOT APPROVED: MiniMax API, paid per token'],
  [/^(translation\.googleapis\.com|@google-cloud\/translate)$/, 'NOT APPROVED: Google Cloud Translation, free up to 500,000 characters a month, then paid'],
  [/^(firebase|firebase-admin|@firebase\/.*|firebaseio\.com|firebasestorage\.googleapis\.com|.*\.firebaseapp\.com)$/, 'NOT APPROVED: Firebase (Google Cloud), free only up to a limit, then paid'],
  [/^(@revenuecat\/.*|api\.revenuecat\.com)$/, 'NOT APPROVED: RevenueCat, free only up to a revenue limit, then a percentage'],
  [/^(youtube-search-api|yt-search|duck-duck-scrape|duckduckgo-images-api|googlethis)$/, 'NOT APPROVED: search scraper, breaks the provider\'s terms'],
  [/^(api\.openai\.com|openai|api\.deepseek\.com|api\.groq\.com|api\.moonshot\.cn|api\.perplexity\.ai|integrate\.api\.nvidia\.com)$/, 'CHECK: AI provider. Allowed only as a user\'s or organisation\'s own key, billed to them, never an owner-paid key'],
];
KNOWN.push(
  [/^((.*\.)?archetiq\.(com|ai)|(.*\.)?startupos\.my)$/, 'our own domain, served from our server, no extra cost'],
  [/^(fonts\.googleapis\.com|fonts\.gstatic\.com)$/, 'Google Fonts, free, no account or key'],
  [/^(github\.com|www\.github\.com|raw\.githubusercontent\.com)$/, 'link only, no cost'],
);
const known = key => KNOWN.find(([re]) => re.test(key))?.[1];

function licenceOf(name) {
  for (const base of [ROOT, ...files.filter(f => f.endsWith(`${sep}package.json`)).map(dirname)]) {
    const p = join(base, 'node_modules', name, 'package.json');
    if (existsSync(p)) { try { const j = JSON.parse(readFileSync(p, 'utf8')); return typeof j.license === 'string' ? j.license : j.license?.type || 'see package'; } catch {} }
  }
  return 'see package';
}

if (process.argv.includes('--init')) {
  const old = existsSync(LIST) ? JSON.parse(readFileSync(LIST, 'utf8')) : { packages: {}, hosts: {} };
  const out = {
    rule: 'NO SURPRISE CHARGES (AGENTS.md). Add an entry only with what it is and its cost. Anything that costs money, or is free only up to a limit or for a trial, needs the owner\'s written approval first.',
    packages: Object.fromEntries([...used.packages.keys()].sort().map(k => [k, old.packages?.[k] || known(k) || (k.startsWith('pypi:') ? 'open source, free' : `open source, free (${licenceOf(k)})`)])),
    hosts: Object.fromEntries([...used.hosts.keys()].sort().map(k => [k, old.hosts?.[k] || known(k) || 'CHECK: outside address, describe it and its cost'])),
  };
  writeFileSync(LIST, `${JSON.stringify(out, null, 2)}\n`);
  console.log(`approved-services.json: ${Object.keys(out.packages).length} packages, ${Object.keys(out.hosts).length} outside addresses`);
  process.exit(0);
}

if (!existsSync(LIST)) { console.error('approved-services.json is missing.'); process.exit(1); }
const approved = JSON.parse(readFileSync(LIST, 'utf8'));
const bad = note => /^(NOT APPROVED|CHECK)\b/.test(String(note || ''));
const missing = [
  ...[...used.packages].filter(([k]) => !Object.hasOwn(approved.packages || {}, k)).map(([k, w]) => `package ${k} (${w})`),
  ...[...used.hosts].filter(([k]) => !Object.hasOwn(approved.hosts || {}, k)).map(([k, w]) => `outside address ${k} (${w})`),
  ...[...used.packages].filter(([k]) => bad(approved.packages?.[k])).map(([k, w]) => `package ${k} (${w}): ${approved.packages[k]}`),
  ...[...used.hosts].filter(([k]) => bad(approved.hosts?.[k])).map(([k, w]) => `outside address ${k} (${w}): ${approved.hosts[k]}`),
];
if (missing.length) {
  console.error('NO SURPRISE CHARGES: not on approved-services.json:');
  for (const m of missing) console.error(`  - ${m}`);
  console.error('Check what it is and whether it can ever cost money. If it can, stop and ask the owner. Otherwise add it with what it is and its cost.');
  process.exit(1);
}
console.log(`approved-services: ${used.packages.size} packages and ${used.hosts.size} outside addresses, all approved.`);
