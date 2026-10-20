'use strict';
/*
 * The fonts custom themes can use: one list (the server's ThemeFile.FONTS, the panel's ThemeApply.FONT_STACKS and
 * FONT_IDS), and the files the bot serves for them (web/fonts/, written by scripts/fonts.js) in place of Google Fonts.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ThemeApply = require('../../main/resources/web/theme-apply.js');

const WEB = path.join(__dirname, '../../main/resources/web');
const FONTS_DIR = path.join(WEB, 'fonts');
const THEME_FILE = fs.readFileSync(
  path.join(__dirname, '../../main/java/com/jagrosh/jmusicbot/theme/ThemeFile.java'), 'utf8');

/* The 23, in the order of the creator's pickers. */
const FONTS = ['Inter', 'DM Sans', 'Outfit', 'Syne', 'Fraunces', 'IBM Plex Mono', 'Noto Sans JP', 'Shippori Mincho',
  'Poppins', 'Montserrat', 'Space Grotesk', 'Manrope', 'Rubik', 'Bebas Neue', 'Bungee', 'Righteous', 'Orbitron',
  'Permanent Marker', 'Pacifico', 'Playfair Display', 'Cinzel', 'Press Start 2P', 'Space Mono'];
/* Google's one Apache-licensed font among them (google/fonts apache/permanentmarker): its licence is LICENSE.txt. */
const APACHE = ['Permanent Marker'];

const LINK = '<link rel="stylesheet" href="/web/fonts/fonts.css">';

/* The computer's own Japanese fonts a stack naming a Japanese font must also name: the bot serves only the latin
   subsets, so kana and kanji come from these (else from whatever the browser picks, maybe a Chinese-style face). */
const SYSTEM_JAPANESE = {
  'Noto Sans JP': "'Yu Gothic', 'Hiragino Sans'",
  'Shippori Mincho': "'Yu Mincho', 'Hiragino Mincho ProN'"
};

function javaList(name) {
  const m = new RegExp('List<String> ' + name + ' = list\\(([^;]*)\\);').exec(THEME_FILE);
  assert.ok(m, 'ThemeFile.' + name + ' not found');
  return m[1].match(/"[^"]*"/g).map((s) => s.slice(1, -1));
}

function fontId(name) {
  return name.toLowerCase().replace(/ /g, '-');
}

function fontsCss() {
  return fs.readFileSync(path.join(FONTS_DIR, 'fonts.css'), 'utf8');
}

/* The bodies of fonts.css's @font-face rules. */
function fontFaces() {
  return [...fontsCss().matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
}

function filesUnder(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full));
    else out.push(full);
  }
  return out;
}

test('theListIsTheSameEverywhere', () => {
  assert.equal(FONTS.length, 23);
  assert.deepEqual(Object.keys(ThemeApply.FONT_STACKS), FONTS);
  assert.deepEqual(javaList('FONTS'), FONTS);
  assert.ok(ThemeApply.FONT_IDS, 'ThemeApply.FONT_IDS');
  assert.deepEqual(Object.keys(ThemeApply.FONT_IDS), FONTS);
  for (const name of FONTS) assert.equal(ThemeApply.FONT_IDS[name], fontId(name), name);
  assert.equal(ThemeApply.FONT_IDS['Press Start 2P'], 'press-start-2p');
});

test('everyFontHasItsFilesAndLicence', () => {
  const faces = fontFaces();
  for (const name of FONTS) {
    const id = fontId(name);
    const own = faces.filter((body) => body.includes("font-family: '" + name + "';"));
    assert.ok(own.length >= 1, name + ' has no @font-face');
    assert.ok(own.some((body) => /unicode-range:\s*U\+0000-00FF,/.test(body)), name + ' has no latin rule');
    for (const body of own) {
      const urls = [...body.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]);
      assert.ok(urls.length >= 1, name + ': a rule without a file');
      for (const url of urls) {
        assert.ok(url.startsWith(id + '/'), name + ': ' + url + ' is not in its own folder');
        const file = path.join(FONTS_DIR, url);
        assert.ok(fs.existsSync(file), name + ': ' + url + ' is missing');
        assert.equal(fs.readFileSync(file).subarray(0, 4).toString('latin1'), 'wOF2', url + ' is not woff2');
      }
    }
    const apache = APACHE.includes(name);
    const licence = path.join(FONTS_DIR, id, apache ? 'LICENSE.txt' : 'OFL.txt');
    assert.ok(fs.existsSync(licence), name + ': no ' + path.relative(WEB, licence));
    assert.match(fs.readFileSync(licence, 'utf8'), apache ? /Apache License\s+Version 2\.0/ : /SIL Open Font License/,
      name + "'s licence");
  }
  // nothing else: one folder per font
  const folders = fs.readdirSync(FONTS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  assert.deepEqual(folders.sort(), FONTS.map(fontId).sort());
});

test('fontsCssUsesRelativeUrlsOnly', () => {
  const css = fontsCss();
  const urls = [...css.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]);
  assert.ok(urls.length >= FONTS.length, 'urls: ' + urls.length);
  for (const url of urls) assert.match(url, /^[a-z0-9-]+\/[a-z0-9-]+\.woff2$/);
  const faces = fontFaces();
  assert.equal(faces.length, (css.match(/@font-face/g) || []).length, 'every @font-face rule parsed');
  for (const body of faces) assert.match(body, /font-display:\s*swap;/, body);
  assert.doesNotMatch(css, /https?:|\/\/|@import/);
});

test('everyStackEndsInAGenericFamily', () => {
  for (const name of FONTS) {
    const stack = ThemeApply.FONT_STACKS[name];
    assert.ok(stack.startsWith("'" + name + "', "), stack);
    assert.match(stack, /, (sans-serif|serif|monospace|cursive)$/, stack);
    assert.equal(ThemeApply.fontStack(name), stack, name);
  }
  assert.ok(ThemeApply.FONT_STACKS['Noto Sans JP'].includes("'Yu Gothic', 'Hiragino Sans'"));
  assert.ok(ThemeApply.FONT_STACKS['Shippori Mincho'].includes("'Yu Mincho', 'Hiragino Mincho ProN'"));
});

test('japaneseStacksNameTheComputersJapaneseFonts', () => {
  // the built-in themes' own stacks (Sumi's text and titles) and the custom themes' stacks
  const index = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
  const builtIn = [...index.matchAll(/(?:--font-family|font-family)\s*:\s*([^;{}]+);/g)].map((m) => m[1].trim());
  const stacks = builtIn.concat(Object.values(ThemeApply.FONT_STACKS))
    .filter((stack) => Object.keys(SYSTEM_JAPANESE).some((font) => stack.includes("'" + font + "'")));
  assert.ok(stacks.length >= 4, 'stacks naming a Japanese font: ' + stacks.length);
  for (const stack of stacks) {
    // the stack's Japanese face is the first of the two it names
    const named = Object.keys(SYSTEM_JAPANESE).filter((font) => stack.includes("'" + font + "'"))
      .sort((a, b) => stack.indexOf("'" + a + "'") - stack.indexOf("'" + b + "'"));
    const system = SYSTEM_JAPANESE[named[0]];
    const at = stack.indexOf(system);
    assert.ok(at > stack.indexOf("'" + named[0] + "'"), stack + ' names ' + system + ' after ' + named[0]);
    assert.match(stack.slice(at + system.length), /, (sans-serif|serif)$/, stack + ': before the generic family');
  }
});

test('noGoogleFontsLeft', () => {
  const checked = filesUnder(WEB).filter((file) => /\.(html|css|js)$/.test(file));
  assert.ok(checked.some((file) => file.endsWith('index.html')), 'index.html was checked');
  assert.ok(checked.some((file) => file.endsWith('fonts.css')), 'fonts.css was checked');
  for (const file of checked) {
    const google = /fonts\.googleapis\.com|fonts\.gstatic\.com/.exec(fs.readFileSync(file, 'utf8'));
    assert.equal(google, null, path.relative(WEB, file) + ' names ' + (google && google[0]));
  }
  const index = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
  assert.ok(index.includes(LINK), 'index.html links ' + LINK);
  assert.ok(index.indexOf(LINK) < index.indexOf('<style>'), "index.html links the fonts before its <style>");
  const preview = fs.readFileSync(path.join(WEB, 'mini-preview.html'), 'utf8');
  assert.ok(preview.includes(LINK), 'mini-preview.html links ' + LINK);
});
