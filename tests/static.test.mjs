import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => readFileSync(path.join(root, f), 'utf8');
const html = read('index.html');
const app = read('app.js');
const main = read('main.js');
const core = read('core.js');
const css = read('style.css');
const pkg = JSON.parse(read('package.json'));

test('brand laws: copyright present, no By-line, English UI', () => {
  for (const text of [html, read('README.md'), read('GUIDE.md')]) {
    assert.ok(!/By A\.R\.J/.test(text), 'must never show a By-line');
  }
  assert.ok(html.includes('&copy; A.R.J'));
  assert.ok(read('LICENSE').includes('A.R.J Proprietary License'));
  assert.equal(pkg.author, 'A.R.J');
  assert.equal(pkg.license, 'SEE LICENSE IN LICENSE');
});

test('three circular links in menu and fixed footer, exact targets', () => {
  const links = [...html.matchAll(/href="(https:[^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(links.sort(), [
    'https://arj-apps.pages.dev', 'https://arj-apps.pages.dev',
    'https://arj-donate.pages.dev', 'https://arj-donate.pages.dev',
    'https://github.com/ARJ-CODEX', 'https://github.com/ARJ-CODEX',
  ]);
  assert.ok(html.includes('class="arj-footer"'));
  assert.ok(html.includes('drawer-foot'));
  assert.match(css, /\.arj-footer\s*\{[^}]*position:\s*fixed/);
  assert.match(css, /\.arj-links a\s*\{[^}]*border-radius:\s*50%/);
  assert.match(css, /padding-bottom:\s*calc\(var\(--footer-h\)/);
});

test('main process: exact external allowlist, sandboxed, no hosts write', () => {
  assert.ok(main.includes('ALLOWED_EXTERNAL'));
  for (const url of ['https://github.com/ARJ-CODEX', 'https://arj-apps.pages.dev', 'https://arj-donate.pages.dev']) {
    assert.ok(main.includes(`'${url}'`), url);
  }
  assert.ok(!/openExternal\((?!url\))/.test(main), 'openExternal only with the allowlisted url');
  assert.match(main, /sandbox:\s*true/);
  assert.match(main, /contextIsolation:\s*true/);
  assert.match(main, /nodeIntegration:\s*false/);
  for (const src of [main, app, core]) {
    assert.ok(!/writeFile[^\n]*hosts|createWriteStream[^\n]*hosts/.test(src));
    assert.ok(!src.includes("'/etc/hosts'") && !src.includes('"/etc/hosts"'),
      'no code path may reference /etc/hosts as a file target');
  }
  assert.ok(app.includes('never writes /etc/hosts') || html.includes('never writes /etc/hosts'));
});

test('CSP is strict and there is no inline script or style', () => {
  assert.match(html, /Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'/);
  assert.ok(!/<script(?![^>]*src=)/.test(html), 'no inline script');
  assert.ok(!/\sstyle=/.test(html), 'no inline style attributes');
  assert.ok(!/\.style\./.test(app), 'renderer must not set inline styles (CSP)');
  assert.ok(!/innerHTML/.test(app), 'renderer builds DOM with textContent only');
  assert.ok(!/eval\(|new Function/.test(app + core + main));
});

test('guide exists in app and repository', () => {
  assert.ok(html.includes('id="view-guide"'));
  assert.ok(read('GUIDE.md').length > 1500);
  assert.ok(read('README.md').includes('GUIDE.md'));
});

test('all referenced local assets exist', () => {
  for (const f of ['core.js', 'app.js', 'style.css', 'main.js', 'preload.js',
    'icon-192.png', 'icon-512.png', 'arj-home.webp', 'arj-donate.webp',
    'LICENSE', 'GUIDE.md', 'README.md', 'CHANGELOG.md']) {
    assert.ok(existsSync(path.join(root, f)), f);
    assert.ok(statSync(path.join(root, f)).size > 0, f);
  }
  for (const ref of [...html.matchAll(/(?:src|href)="([^"#]+)"/g)].map(m => m[1])) {
    if (ref.startsWith('https:')) continue;
    assert.ok(existsSync(path.join(root, ref)), `index.html references ${ref}`);
  }
});

test('icons are distinct PNGs with no white pixels', () => {
  const out = execFileSync('python3', ['-c', `
from PIL import Image
import sys
for name, size in [('icon-512.png', 512), ('icon-192.png', 192)]:
    im = Image.open(name).convert('RGB')
    assert im.size == (size, size), (name, im.size)
    worst = max(min(p) for p in im.getdata())
    assert worst < 200, (name, worst)
    colors = len(set(im.resize((64, 64)).getdata()))
    assert colors > 200, (name, colors)
    print(name, 'ok', worst, colors)
`], { cwd: root, encoding: 'utf8' });
  assert.match(out, /icon-512\.png ok/);
});

test('package build config targets Linux AppImage and deb', () => {
  const targets = pkg.build.linux.target.map(t => t.target);
  assert.deepEqual(targets.sort(), ['AppImage', 'deb']);
  assert.equal(pkg.build.productName, 'ARJO Focus');
  assert.ok(pkg.build.files.includes('core.js'));
  assert.ok(pkg.scripts.test.includes('node --test'));
});

test('scroll and overflow guards are in the stylesheet', () => {
  assert.match(css, /overflow-x:\s*hidden/);
  assert.match(css, /\.code\s*\{[^}]*overflow:\s*auto/);
  assert.match(css, /\.table-scroll\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(css, /#drawer\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.match(css, /minmax\(0, 1/);
});
