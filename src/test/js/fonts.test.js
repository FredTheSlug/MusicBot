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
const Colors = require('./css-colors.js');

const WEB = path.join(__dirname, '../../main/resources/web');
const FONTS_DIR = path.join(WEB, 'fonts');
const THEME_FILE = fs.readFileSync(
  path.join(__dirname, '../../main/java/com/jagrosh/jmusicbot/theme/ThemeFile.java'), 'utf8');
/* The desktop app: its mini-player (desktop/ui/), its Rust side and the script that copies the bot's fonts into it. */
const DESKTOP = path.join(__dirname, '../../../desktop');
const DESKTOP_UI = path.join(DESKTOP, 'ui');
const MINI_PLAYER = path.join(DESKTOP_UI, 'mini-player');
const COPY_FONTS = path.join(DESKTOP, 'scripts', 'copy-fonts.js');

/* The 23, in the order of the creator's pickers. */
const FONTS = ['Inter', 'DM Sans', 'Outfit', 'Syne', 'Fraunces', 'IBM Plex Mono', 'Noto Sans JP', 'Shippori Mincho',
  'Poppins', 'Montserrat', 'Space Grotesk', 'Manrope', 'Rubik', 'Bebas Neue', 'Bungee', 'Righteous', 'Orbitron',
  'Permanent Marker', 'Pacifico', 'Playfair Display', 'Cinzel', 'Press Start 2P', 'Space Mono'];
/* Google's one Apache-licensed font among them (google/fonts apache/permanentmarker): its licence is LICENSE.txt. */
const APACHE = ['Permanent Marker'];

const LINK = '<link rel="stylesheet" href="/web/fonts/fonts.css">';

/* The computer's own Japanese fonts a stack naming a Japanese font must also name: the bot serves no Japanese
   subsets, so kana and kanji come from these (else from whatever the browser picks, maybe a Chinese-style face). */
const SYSTEM_JAPANESE = {
  'Noto Sans JP': "'Yu Gothic', 'Hiragino Sans'",
  'Shippori Mincho': "'Yu Mincho', 'Hiragino Mincho ProN'"
};

/* The subsets scripts/fonts.js keeps where Google has them for a font (latin always): song titles in Vietnamese,
   Cyrillic or Greek render in the theme's font. */
const SUBSETS = ['latin', 'latin-ext', 'vietnamese', 'cyrillic', 'cyrillic-ext', 'greek', 'greek-ext'];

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

/* Whether a rule's unicode-range takes in the code point. */
function covers(body, codePoint) {
  const range = /unicode-range:\s*([^;]+);/.exec(body);
  assert.ok(range, 'a rule without a unicode-range: ' + body);
  return range[1].split(',').some((item) => {
    const [from, to] = item.trim().replace(/^U\+/, '').split('-').map((hex) => parseInt(hex, 16));
    return codePoint >= from && codePoint <= (to === undefined ? from : to);
  });
}

test('songTitlesInOtherScriptsUseTheFont', () => {
  // every rule is one of the kept subsets, and its file is named for it
  const rules = [...fontsCss().matchAll(/\/\* ([^,*]+), ([a-z-]+) \*\/\s*@font-face\s*\{([^}]*)\}/g)];
  assert.equal(rules.length, fontFaces().length, 'every @font-face rule says its font and subset');
  for (const [, name, subset, body] of rules) {
    assert.ok(FONTS.includes(name), name);
    assert.ok(SUBSETS.includes(subset), name + ': ' + subset);
    for (const [, url] of body.matchAll(/url\(([^)]*)\)/g)) {
      assert.ok(url.startsWith(fontId(name) + '/' + fontId(name) + '-' + subset + '-'), name + ': ' + url);
    }
  }
  // Inter, the default font, has all seven: a Vietnamese, Russian or Greek title is written in it, letter by letter
  const inter = rules.filter(([, name]) => name === 'Inter');
  assert.deepEqual(inter.map(([, , subset]) => subset).sort(), SUBSETS.slice().sort());
  for (const letter of ['\u1EA1', '\u1EEA', '\u0111', '\u0416', '\u0451', '\u03BB', '\u03A9', '\u1F00']) {
    assert.ok(inter.some(([, , , body]) => covers(body, letter.codePointAt(0))), "Inter doesn't cover " + letter);
  }
  // no Japanese: kana and kanji come from the computer (SYSTEM_JAPANESE)
  for (const letter of ['\u3042', '\u30AB', '\u6F22']) {
    assert.ok(!rules.some(([, , , body]) => covers(body, letter.codePointAt(0))), 'a rule covers ' + letter);
  }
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
  // the built-in themes' own stacks (Sumi's text and titles), in the panel and in the mini-player's skins, and the
  // custom themes' stacks
  const japanese = (stack) => Object.keys(SYSTEM_JAPANESE).some((font) => stack.includes("'" + font + "'"));
  const stacksIn = (css) => [...css.matchAll(/(?:--font-family|--title-font|--meta-font|font-family)\s*:\s*([^;{}]+);/g)]
    .map((m) => m[1].trim()).filter(japanese);
  const builtIn = stacksIn(fs.readFileSync(path.join(WEB, 'index.html'), 'utf8'));
  const mini = stacksIn(fs.readFileSync(path.join(MINI_PLAYER, 'themes.css'), 'utf8'));
  assert.ok(mini.length >= 2, "the mini-player's Sumi stacks (text and title): " + mini.length);
  const stacks = builtIn.concat(mini, Object.values(ThemeApply.FONT_STACKS).filter(japanese));
  assert.ok(stacks.length >= 6, 'stacks naming a Japanese font: ' + stacks.length);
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

/* The panel's own font rules: a panel with a font of its own (all its text, the starting theme's touches included),
   and the title. */
function paneSelectors(id) {
  const pane = 'html[data-custom-theme][data-pane-fonts~="' + id + '"] .layout-pane[data-pane-id="' + id + '"]';
  return [pane, pane + ' *', pane + ' *::before', pane + ' *::after'];
}
const TITLE_SELECTOR = 'html[data-custom-theme][data-title-font] .header .logo';

/* The font rules as [{ selectors, decl }] the stylesheet should have: one per pane, and the title's. */
function fontRules() {
  return ThemeApply.PANES.map((id) => ({ selectors: paneSelectors(id), value: 'var(--pane-font-' + id + ')' }))
    .concat([{ selectors: [TITLE_SELECTOR], value: 'var(--title-font)' }]);
}

test('theFontRulesCoverTitleAndEveryPane', () => {
  assert.ok(Array.isArray(ThemeApply.PANES) && ThemeApply.PANES.length === 7, 'ThemeApply.PANES');
  const rules = Colors.parseCss(Colors.panelCss()).filter((r) => r.type === 'style');
  const lastTheme = rules.reduce((last, r, i) => (r.selectors.some((s) => {
    const n = Colors.normalizeSelector(s);
    return Colors.themeOfSelector(n) !== null || Colors.customThemeOf(n) !== null;
  }) ? i : last), -1);
  for (const want of fontRules()) {
    const found = rules.map((r, i) => ({ r: r, i: i })).filter(({ r }) => {
      const selectors = r.selectors.map(Colors.normalizeSelector);
      return want.selectors.every((s) => selectors.includes(s));
    });
    assert.equal(found.length, 1, want.selectors[0] + ': one rule with ' + want.selectors.join(', '));
    const { r, i } = found[0];
    assert.deepEqual(r.at, [], want.selectors[0] + ': not inside @media');
    assert.deepEqual(r.decls, [{ prop: 'font-family', value: want.value, important: true }], want.selectors[0]);
    assert.ok(i > lastTheme, want.selectors[0] + ': after the last theme block');
  }
});

test('onlyTheFontRulesUseImportant', () => {
  const allowed = new Set();
  fontRules().forEach((want) => want.selectors.forEach((s) => allowed.add(s + '|' + want.value)));
  const important = Colors.declarations(Colors.panelCss())
    .filter((d) => (d.decl.prop === 'font-family' || d.decl.prop === 'font') && d.decl.important);
  assert.equal(important.length, allowed.size, 'the font rules are there, every selector of them');
  for (const d of important) {
    assert.ok(allowed.has(d.selector + '|' + d.decl.value), d.selector + ' { ' + d.decl.prop + ': ' + d.decl.value + ' !important }');
  }
  // nor in a style attribute or a string of the page's scripts: the font rules' 8 declarations only
  const index = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
  const written = index.match(/(?<![-\w])font(?:-family)?\s*:[^;{}"]*!\s*important/gi) || [];
  assert.equal(written.length, fontRules().length, written.join('\n'));
  assert.doesNotMatch(index, /setProperty\(\s*['"]font[^\n]*['"]important['"]/);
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

// ---- The desktop app's mini-player: the same 23 fonts, from the bot's own files (desktop 0.8.0) ----

test('theDesktopKnowsTheSameFonts', () => {
  const rust = fs.readFileSync(path.join(DESKTOP, 'src-tauri', 'src', 'theme.rs'), 'utf8');
  const m = /pub const FONTS: \[&str; (\d+)\] =\s*\[([^\]]*)\];/.exec(rust);
  assert.ok(m, 'theme.rs FONTS not found');
  assert.deepEqual(m[2].match(/"[^"]*"/g).map((s) => s.slice(1, -1)), FONTS);
  assert.equal(Number(m[1]), FONTS.length);
  // the mini-player's stacks (view.test.js keeps them the panel's)
  const MiniView = require('../../../desktop/ui/mini-player/view.js');
  assert.deepEqual(Object.keys(MiniView.FONT_STACKS), FONTS);
  // "Match panel theme" hands the panel's --font-family to the app, which keeps a value only when it passes theme.rs's
  // valid_value: every one of the 23 stacks does
  const punctuation = /const VALUE_PUNCTUATION: &str = "((?:[^"\\]|\\.)*)";/.exec(rust)[1].replace(/\\(.)/g, '$1');
  const max = Number(/const MAX_VALUE_CHARS: usize = (\d+);/.exec(rust)[1]);
  assert.ok(punctuation.includes("'") && punctuation.includes(',') && max >= 100, punctuation + ' ' + max);
  for (const name of FONTS) {
    const stack = ThemeApply.FONT_STACKS[name];
    assert.ok([...stack].length <= max, name + ': ' + stack.length + ' characters');
    for (const c of stack) assert.ok(/[A-Za-z0-9]/.test(c) || punctuation.includes(c), name + ': ' + c);
    assert.doesNotMatch(stack.toLowerCase(), /url\(/);
  }
});

test('noGoogleFontsInTheApp', () => {
  const conf = path.join(DESKTOP, 'src-tauri', 'tauri.conf.json');
  const app = path.join(MINI_PLAYER, 'index.html');
  const checked = filesUnder(DESKTOP_UI).filter((file) => /\.(html|css|js|json)$/.test(file)).concat([conf]);
  for (const name of ['index.html', 'mini.css', 'themes.css', 'view.js', 'mini.js']) {
    assert.ok(checked.includes(path.join(MINI_PLAYER, name)), name + ' was checked');
  }
  for (const file of checked) {
    const google = /fonts\.googleapis\.com|fonts\.gstatic\.com/.exec(fs.readFileSync(file, 'utf8'));
    assert.equal(google, null, path.relative(DESKTOP, file) + ' names ' + (google && google[0]));
  }
  // the mini-player loads the copy of the bot's fonts.css (desktop/ui/fonts/, written by desktop/scripts/copy-fonts.js),
  // before its own stylesheets, and nothing from elsewhere
  const html = fs.readFileSync(app, 'utf8');
  const link = '<link rel="stylesheet" href="../fonts/fonts.css">';
  assert.ok(html.includes(link), 'the mini-player links ' + link);
  assert.ok(html.indexOf(link) < html.indexOf('<link rel="stylesheet" href="mini.css">'), 'before mini.css');
  assert.doesNotMatch(html, /<link[^>]*href="https?:/);
  assert.equal(path.resolve(MINI_PLAYER, '../fonts'), require(COPY_FONTS).TARGET, 'where copy-fonts.js writes');
});

/* Each file under dir as "relative/path sha256", sorted: the tree's names and contents. */
function tree(dir) {
  const crypto = require('node:crypto');
  return filesUnder(dir).map((file) => path.relative(dir, file).split(path.sep).join('/') + ' '
    + crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')).sort();
}

test('theDesktopCopiesTheBotsFonts', (t) => {
  // desktop/scripts/copy-fonts.js run as in a checkout (desktop/scripts/ and src/main/resources/web/fonts/ under one
  // root) but in a scratch one, so the real desktop/ui/fonts/ is left alone
  const { spawnSync } = require('node:child_process');
  const os = require('node:os');
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'copy-fonts-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'src', 'main', 'resources', 'web', 'fonts');
  const desktop = path.join(root, 'desktop');
  const target = path.join(desktop, 'ui', 'fonts');
  const script = path.join(desktop, 'scripts', 'copy-fonts.js');
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.copyFileSync(COPY_FONTS, script);
  fs.cpSync(FONTS_DIR, source, { recursive: true });
  // the app's other files, which the copy never touches, and an old copy with a font since dropped
  const neighbours = {
    'ui/mini-player/index.html': '<!doctype html>', 'ui/fonts.css': 'a file named like the folder',
    'ui/fonts-old/OFL.txt': 'not the copy', 'scripts/keep.js': '// kept'
  };
  for (const [rel, text] of Object.entries(neighbours)) {
    fs.mkdirSync(path.dirname(path.join(desktop, rel)), { recursive: true });
    fs.writeFileSync(path.join(desktop, rel), text);
  }
  fs.mkdirSync(path.join(target, 'old-font'), { recursive: true });
  fs.writeFileSync(path.join(target, 'old-font', 'old-font-latin.woff2'), 'wOF2');
  fs.writeFileSync(path.join(target, 'fonts.css'), '/* an old one */');
  const neighboursKept = (when) => {
    for (const [rel, text] of Object.entries(neighbours)) {
      assert.equal(fs.readFileSync(path.join(desktop, rel), 'utf8'), text, rel + ' ' + when);
    }
  };

  const want = tree(FONTS_DIR);
  assert.ok(want.length > 23 * 2, 'the bot\'s fonts: ' + want.length + ' files');
  const run = (cwd) => spawnSync(process.execPath, [script], { cwd: cwd, encoding: 'utf8' });
  // from desktop/ (tauri's beforeDevCommand and beforeBuildCommand) and from the root (by hand): the same files each time
  for (const cwd of [desktop, root, desktop]) {
    const done = run(cwd);
    assert.equal(done.status, 0, done.stderr);
    assert.deepEqual(tree(target), want, "ui/fonts/ is the bot's fonts/, whole and nothing else (run in " + cwd + ')');
    neighboursKept('after a run in ' + cwd);
  }
  // the licences went with the files
  assert.match(fs.readFileSync(path.join(target, 'inter', 'OFL.txt'), 'utf8'), /SIL Open Font License/);
  assert.match(fs.readFileSync(path.join(target, 'permanent-marker', 'LICENSE.txt'), 'utf8'), /Apache License/);

  // without the bot's fonts (a checkout of desktop/ alone) it says so and keeps the copy it has
  fs.rmSync(source, { recursive: true });
  const missing = run(desktop);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /fonts\.css/);
  assert.deepEqual(tree(target), want);

  // it writes desktop/ui/fonts/ and nowhere else
  const copy = require(script);
  assert.equal(copy.TARGET, target);
  assert.equal(copy.SOURCE, source);
  for (const elsewhere of [path.join(desktop, 'ui'), desktop, root, path.join(target, 'inter'), target + '-old',
    path.join(desktop, 'ui', 'mini-player'), path.join(target, '..', '..', 'ui', 'fonts', '..')]) {
    assert.throws(() => copy.copyFonts(FONTS_DIR, elsewhere), /only/, elsewhere);
  }
  assert.deepEqual(tree(target), want);
  neighboursKept('after the refusals');

  // the old copy's delete is retried: on Windows an open handle (a running tauri dev, an explorer window) makes a
  // single try fail with EBUSY or EPERM and stop the build
  const rmSync = fs.rmSync;
  const deletes = [];
  fs.rmSync = (file, options) => {
    deletes.push([file, options]);
    return rmSync(file, options);
  };
  try {
    copy.copyFonts(FONTS_DIR, target);
  } finally {
    fs.rmSync = rmSync;
  }
  assert.deepEqual(deletes, [[target, { recursive: true, maxRetries: 5, retryDelay: 100 }]]);
  assert.deepEqual(tree(target), want);
});
