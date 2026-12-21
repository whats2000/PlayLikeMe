// PlayLikeMe - renders social-preview.html to social-preview.png (1280x640)
// Run from the repo root: node assets/social/render.mjs
// SPDX-License-Identifier: GPL-3.0-or-later
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../../panel/package.json'));
const { chromium } = require('@playwright/test');

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  await page.goto(pathToFileURL(path.join(here, 'social-preview.html')).href);
  await page.evaluate(() => document.fonts.ready);

  // Layout check: every block stays inside a 40px safe border and no two blocks overlap.
  const problems = await page.evaluate(() => {
    const els = [...document.querySelectorAll('.brand, .tagline, .points, .foot, .node')];
    const rects = els.map(e => ({ name: e.className + ':' + e.textContent.trim().slice(0, 20), r: e.getBoundingClientRect() }));
    const out = [];
    for (const { name, r } of rects)
      if (r.left < 40 || r.top < 40 || r.right > 1240 || r.bottom > 600) out.push('outside safe area: ' + name);
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r, b = rects[j].r;
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
          out.push('overlap: ' + rects[i].name + ' / ' + rects[j].name);
      }
    return out;
  });
  if (problems.length) console.warn(problems.join('\n'));

  await page.screenshot({ path: path.join(here, 'social-preview.png') });
  console.log('wrote assets/social/social-preview.png');
} finally {
  await browser.close();
}
