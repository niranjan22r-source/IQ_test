#!/usr/bin/env node
/* ============================================================================
 * Cortexa build — inlines CSS and JS into a single portable HTML file.
 *   node build.js
 *   -> "Cortexa — IQ Assessment.html"
 * ==========================================================================*/
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const OUT = path.join(ROOT, 'Cortexa — IQ Assessment.html');

function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

let html = read('index.html');

html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (m, href) => {
  return '<style>\n' + read(href).trim() + '\n</style>';
});

html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, src) => {
  const code = read(src).trim().replace(/<\/script>/gi, '<\\/script>');
  return '<script>\n/* ' + src + ' */\n' + code + '\n</script>';
});

fs.writeFileSync(OUT, html, 'utf8');

const kb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
console.log('✓ built ' + path.basename(OUT) + ' (' + kb + ' KB)');
