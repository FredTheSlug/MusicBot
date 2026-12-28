'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { panelFunction } = require('./panel-source.js');

const PANEL = fs.readFileSync(path.join(__dirname, '../../main/resources/web/index.html'), 'utf8');

/** The panel's inline scripts (the ones written in the page, not loaded from /web/…). */
function inlineScripts(html) {
  const found = [];
  const pattern = /<script>([\s\S]*?)<\/script>/g;
  let match;
  while ((match = pattern.exec(html)) !== null) found.push(match[1]);
  return found;
}

test('everyInlineScriptOfThePanelParses', () => {
  // a stray quote in one string breaks the whole panel, and no other test would notice
  const scripts = inlineScripts(PANEL);
  assert.ok(scripts.length >= 2, 'found the panel scripts');
  assert.ok(scripts.some((code) => code.includes('function applyCustomTheme(')), 'the theme code is among them');
  scripts.forEach((code, i) => {
    assert.doesNotThrow(() => new vm.Script(code, { filename: 'index.html inline script ' + i }));
  });
});

test('theCheckCatchesABrokenString', () => {
  // the kind of slip it is there for: an apostrophe inside a single-quoted string
  assert.throws(() => new vm.Script("var x = '<div>Couldn't upload</div>';"), SyntaxError);
});

/** The panel's own sources: its scripts, its page and the Node tests that read them. */
function panelSourceFiles() {
  const web = path.join(__dirname, '../../main/resources/web');
  const pick = (dir, keep) => fs.readdirSync(dir).filter(keep).map((name) => path.join(dir, name));
  return pick(web, (name) => name.endsWith('.js') || name === 'index.html')
    .concat(pick(__dirname, (name) => name.endsWith('.js')));
}

/**
 * [{line, codePoint}] for every literal mark, embedding, override or isolate that changes text direction: U+061C,
 * U+200E/F, U+202A-202E, U+2066-2069 (as the desktop guard in desktop/ui/mini-player/view.test.js).
 */
function literalBidiControls(text) {
  const found = [];
  text.split(String.fromCharCode(10)).forEach((line, i) => {
    for (const ch of line) {
      const c = ch.codePointAt(0);
      if (c === 0x061C || c === 0x200E || c === 0x200F || (c >= 0x202A && c <= 0x202E) || (c >= 0x2066 && c <= 0x2069)) {
        found.push({ line: i + 1, codePoint: 'U+' + c.toString(16).toUpperCase().padStart(4, '0') });
      }
    }
  });
  return found;
}

test('noLiteralBidiControlsInPanelSources', () => {
  // invisible characters in code can make it read differently from what it does (and from what a reviewer sees)
  const root = path.join(__dirname, '../..');
  const problems = [];
  panelSourceFiles().forEach((file) => {
    literalBidiControls(fs.readFileSync(file, 'utf8')).forEach((hit) => {
      problems.push(path.relative(root, file).split(path.sep).join('/') + ':' + hit.line + ': ' + hit.codePoint);
    });
  });
  assert.deepEqual(problems, [], 'write these as unicode escapes in the source, not as the characters themselves');
});

test('theBidiCheckSeesACharacterItIsThereFor', () => {
  const rlo = String.fromCharCode(0x202E);
  const isolate = String.fromCharCode(0x2068);
  assert.deepEqual(literalBidiControls('fine' + String.fromCharCode(10) + 'a' + rlo + 'b' + isolate),
    [{ line: 2, codePoint: 'U+202E' }, { line: 2, codePoint: 'U+2068' }]);
  assert.deepEqual(literalBidiControls('plain text, and a middle dot: ' + String.fromCharCode(0xB7)), []);
  // the Arabic letter mark changes direction too, as the desktop guard knows
  assert.deepEqual(literalBidiControls('x' + String.fromCharCode(0x061C)), [{ line: 1, codePoint: 'U+061C' }]);
});

function fakeRoot() {
  const attrs = {};
  const has = (n) => Object.prototype.hasOwnProperty.call(attrs, n);
  return {
    setAttribute: (n, v) => { attrs[n] = String(v); },
    removeAttribute: (n) => { delete attrs[n]; },
    hasAttribute: has,
    toggleAttribute: (n, force) => {
      const on = force === undefined ? !has(n) : !!force;
      if (on) attrs[n] = '';
      else delete attrs[n];
      return on;
    }
  };
}

test('theReduceMotionSwitchSetsTheHookOnThePage', () => {
  const head = inlineScripts(PANEL.replace(/\r/g, ''))[0];
  // the tiny script in the head runs before the first paint, so nothing moves even for a moment
  for (const [saved, system, expected] of [['1', false, true], ['0', true, false], [null, true, true], [null, false, false]]) {
    const root = fakeRoot();
    vm.runInNewContext(head, {
      localStorage: { getItem: (k) => (k === 'jmusicbot_reduce_motion_v1' ? saved : null), setItem: () => {} },
      document: { documentElement: root },
      window: { matchMedia: () => ({ matches: system }) }
    });
    assert.equal(root.hasAttribute('data-reduce-motion'), expected, 'head script: saved ' + saved + ', system ' + system);
  }
  // the switch in the Panels menu, and the page as it starts
  const root = fakeRoot();
  const store = {};
  const context = vm.createContext({
    reduceMotion: null,
    REDUCE_MOTION_STORAGE_KEY: 'jmusicbot_reduce_motion_v1',
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
    window: { matchMedia: () => ({ matches: false }) },
    document: { documentElement: root },
    themeBackdropData: null,
    themeKit: null,
    themeCreator: null
  });
  ['readReduceMotion', 'setReduceMotion', 'applyReduceMotionAttribute'].forEach((name) => {
    vm.runInContext(panelFunction(name), context);
  });
  vm.runInContext('setReduceMotion(true)', context);
  assert.equal(root.hasAttribute('data-reduce-motion'), true, 'on');
  vm.runInContext('setReduceMotion(false)', context);
  assert.equal(root.hasAttribute('data-reduce-motion'), false, 'off');
  store.jmusicbot_reduce_motion_v1 = '1';
  vm.runInContext('reduceMotion = null; applyReduceMotionAttribute()', context);
  assert.equal(root.hasAttribute('data-reduce-motion'), true, 'from what was saved');
  assert.match(panelFunction('initTheme'), /applyReduceMotionAttribute\(\)/, 'the page applies it as it starts');
});

/* <html> with attributes and an inline style, as far as the theme code uses them. */
function fakeHtml() {
  const root = fakeRoot();
  const attrs = {};
  const props = {};
  root.setAttribute = (n, v) => { attrs[n] = String(v); };
  root.removeAttribute = (n) => { delete attrs[n]; };
  root.hasAttribute = (n) => Object.prototype.hasOwnProperty.call(attrs, n);
  root.getAttribute = (n) => (root.hasAttribute(n) ? attrs[n] : null);
  root.style = {
    setProperty: (n, v) => { props[n] = String(v); },
    removeProperty: (n) => { delete props[n]; },
    getPropertyValue: (n) => props[n] || ''
  };
  root.attrs = attrs;
  root.props = props;
  return root;
}

const PIECES = JSON.parse(fs.readFileSync(path.join(__dirname, '../../main/resources/web/theme-pieces.json'), 'utf8'));
const PICTURE = '/theme-images/' + '9f2c'.repeat(8) + '.webp';

/* The panel's own theme functions, run against a fake page with the real ThemeApply and ThemePalette. */
function themePage(pieces) {
  const root = fakeHtml();
  const backdrops = [];
  const context = vm.createContext({
    document: { documentElement: root },
    window: { ThemePalette: require('../../main/resources/web/theme-palette.js') },
    themeKit: require('../../main/resources/web/theme-apply.js'),
    themePieces: pieces,
    themeLocalPicture: null,
    customApplied: [],
    customThemes: { list: null, activeId: '', activeName: '', activeJson: '' },
    themeShown: 'nebula',
    themeBase: '',
    getComputedStyle: () => ({ getPropertyValue: () => '12px' }),
    setThemeBackdrop: (back) => backdrops.push(back)
  });
  ['setBaseThemeAttribute', 'setCustomProperty', 'clearCustomTheme', 'applyCustomTheme'].forEach((name) => {
    vm.runInContext(panelFunction(name), context);
  });
  return {
    root: root,
    backdrops: backdrops,
    apply: (theme) => { context.theme = theme; vm.runInContext('applyCustomTheme(theme)', context); },
    clear: () => vm.runInContext('clearCustomTheme()', context)
  };
}

function customTheme(extra) {
  return Object.assign({
    id: 'k3j9x0q2m7ab', name: 'Midnight Drive', owner: { id: '1', name: 'fred' }, visibility: 'public', hiddenByOwner: false,
    mine: true, version: 2, base: 'revival', decorationsOff: ['rays', 'record'],
    colors: {
      bgPrimary: '#0b0d14', bgSecondary: '#10131c', bgCard: '#161a26', bgElevated: '#1c2131', bgHover: '#262c42',
      accent: '#1e3a8a', accentLight: '#a08bff', accent2: '#22d3ee', textPrimary: '#eef0f8', textSecondary: '#9aa0b8',
      textTertiary: '#646a82', border: '#ffffff12', borderLight: '#ffffff1f', success: '#34d399', glass: '#10131ce0',
      decoExtra: '#dc2626'
    },
    radiusScale: 100, font: 'Outfit', background: null, mini: null
  }, extra);
}

test('applyCustomThemeSetsDecoOff', () => {
  const page = themePage(PIECES);
  page.apply(customTheme());
  assert.equal(page.root.getAttribute('data-theme'), 'revival');
  assert.equal(page.root.getAttribute('data-custom-theme'), 'k3j9x0q2m7ab');
  assert.equal(page.root.getAttribute('data-deco-off'), 'rays record');
  assert.equal(page.root.hasAttribute('data-custom-picture'), false);
  assert.equal(page.root.props['--deco-extra'], '#dc2626');
  assert.equal(page.root.props['--on-accent'], '#ffffff', 'white on the dark blue accent');

  // a picture: the background pieces go too, and the page knows there is a picture (the ambient glow goes)
  page.apply(customTheme({ background: { url: PICTURE, dim: 40, blur: 0, fit: 'cover' } }));
  assert.equal(page.root.getAttribute('data-deco-off'), 'rays record sunrise');
  assert.equal(page.root.hasAttribute('data-custom-picture'), true);
  assert.equal(page.backdrops[page.backdrops.length - 1].url, PICTURE);

  // every piece on and no picture: no attribute at all, nothing left from the theme before
  page.apply(customTheme({ base: 'ember', decorationsOff: [] }));
  assert.equal(page.root.hasAttribute('data-deco-off'), false);
  assert.equal(page.root.hasAttribute('data-custom-picture'), false);
  assert.equal(page.root.getAttribute('data-theme'), 'ember');

  // back to a built-in look: everything a custom theme set is taken back
  page.apply(customTheme({ background: { url: PICTURE, dim: 40, blur: 0, fit: 'cover' } }));
  page.clear();
  for (const name of ['data-deco-off', 'data-custom-picture', 'data-custom-theme']) {
    assert.equal(page.root.hasAttribute(name), false, name);
  }
  assert.deepEqual(Object.keys(page.root.props), []);

  // the old plain switch is gone for good
  assert.equal(PANEL.includes('data-custom-plain'), false);
  assert.equal(PANEL.includes('theme.effects'), false);
});

const ThemeApply = require('../../main/resources/web/theme-apply.js');
const FONT_VAR = /^--(title-font|pane-font-)/;

/* The custom properties a theme's title and panel fonts set, by name. */
function fontVars(root) {
  return Object.keys(root.props).filter((name) => FONT_VAR.test(name)).sort();
}

test('applyCustomThemeSetsFonts', () => {
  const page = themePage(PIECES);
  // the server's object comes in hash order: the page's order is what counts
  page.apply(customTheme({ titleFont: 'Bebas Neue', panelFonts: { queue: 'Space Mono', lyrics: 'Pacifico' } }));
  assert.equal(page.root.getAttribute('data-title-font'), '');
  assert.equal(page.root.getAttribute('data-pane-fonts'), 'lyrics queue');
  assert.equal(page.root.props['--title-font'], ThemeApply.FONT_STACKS['Bebas Neue']);
  assert.equal(page.root.props['--pane-font-queue'], ThemeApply.FONT_STACKS['Space Mono']);
  assert.equal(page.root.props['--pane-font-lyrics'], ThemeApply.FONT_STACKS['Pacifico']);
  assert.deepEqual(fontVars(page.root), ['--pane-font-lyrics', '--pane-font-queue', '--title-font']);
  assert.equal(page.root.props['--font-family'], ThemeApply.FONT_STACKS.Outfit, 'the main font as before');

  // the next theme has a title font only: nothing of the panels is left
  page.apply(customTheme({ titleFont: 'Cinzel', panelFonts: {} }));
  assert.equal(page.root.getAttribute('data-title-font'), '');
  assert.equal(page.root.hasAttribute('data-pane-fonts'), false);
  assert.deepEqual(fontVars(page.root), ['--title-font']);
  assert.equal(page.root.props['--title-font'], ThemeApply.FONT_STACKS.Cinzel);

  // panels only, one of them unknown to this page
  page.apply(customTheme({ panelFonts: { history: 'Orbitron', sidebar: 'Inter', queue: 'Comic Sans' } }));
  assert.equal(page.root.hasAttribute('data-title-font'), false);
  assert.equal(page.root.getAttribute('data-pane-fonts'), 'history');
  assert.deepEqual(fontVars(page.root), ['--pane-font-history']);

  // a theme in the old shape (no titleFont, no panelFonts): the main font only, as before
  page.apply(customTheme());
  assert.equal(page.root.hasAttribute('data-title-font'), false);
  assert.equal(page.root.hasAttribute('data-pane-fonts'), false);
  assert.deepEqual(fontVars(page.root), []);
  assert.equal(page.root.props['--font-family'], ThemeApply.FONT_STACKS.Outfit);
});

test('clearingACustomThemeRemovesItsFonts', () => {
  const page = themePage(PIECES);
  const every = {};
  ThemeApply.PANES.forEach((pane) => { every[pane] = 'Press Start 2P'; });
  page.apply(customTheme({ titleFont: 'Bebas Neue', panelFonts: every }));
  assert.equal(page.root.getAttribute('data-pane-fonts'), ThemeApply.PANES.join(' '));
  assert.equal(fontVars(page.root).length, 8);
  page.clear();
  assert.equal(page.root.hasAttribute('data-title-font'), false);
  assert.equal(page.root.hasAttribute('data-pane-fonts'), false);
  assert.deepEqual(fontVars(page.root), []);
  assert.deepEqual(Object.keys(page.root.props), []);

  // every font variable goes, even one the page lost track of
  page.apply(customTheme({ titleFont: 'Bebas Neue', panelFonts: { lyrics: 'Pacifico' } }));
  page.root.style.setProperty('--title-font', 'serif');
  ThemeApply.PANES.forEach((pane) => page.root.style.setProperty('--pane-font-' + pane, 'serif'));
  page.clear();
  assert.deepEqual(fontVars(page.root), []);

  // a theme with only a queue font after one with a lyrics font: no lyrics font left behind
  page.apply(customTheme({ titleFont: 'Bebas Neue', panelFonts: { lyrics: 'Pacifico', queue: 'Space Mono' } }));
  page.apply(customTheme({ panelFonts: { queue: 'Space Mono' } }));
  assert.equal(page.root.getAttribute('data-pane-fonts'), 'queue');
  assert.equal(page.root.hasAttribute('data-title-font'), false);
  assert.equal('--pane-font-lyrics' in page.root.props, false);
  assert.equal('--title-font' in page.root.props, false);
  assert.deepEqual(fontVars(page.root), ['--pane-font-queue']);

  // a built-in theme from a page whose theme scripts didn't load (applyTheme clears too): nothing breaks
  const bare = fakeHtml();
  const context = vm.createContext({
    document: { documentElement: bare },
    themeKit: null,
    customApplied: [],
    customThemes: { activeId: '', activeName: '', activeJson: '' },
    themeBase: ''
  });
  vm.runInContext(panelFunction('clearCustomTheme'), context);
  assert.doesNotThrow(() => vm.runInContext('clearCustomTheme()', context));
});

const TC = require('../../main/resources/web/theme-creator.js');

/* The creator's live preview (tcPreviewNow, through applyCustomTheme) against a fake page. */
function creatorPreviewPage() {
  const root = fakeHtml();
  const backdrops = [];
  const context = vm.createContext({
    document: { documentElement: root },
    window: { ThemePalette: require('../../main/resources/web/theme-palette.js'), ThemeCreator: TC },
    themeKit: require('../../main/resources/web/theme-apply.js'),
    themePieces: PIECES,
    themeLocalPicture: null,
    customApplied: [],
    customThemes: { list: null, activeId: '', activeName: '', activeJson: '' },
    themeShown: 'nebula',
    themeBase: '',
    themeCreator: null,
    clearTimeout: clearTimeout,
    getComputedStyle: () => ({ getPropertyValue: () => '12px' }),
    setThemeBackdrop: (back) => backdrops.push(back)
  });
  ['setBaseThemeAttribute', 'setCustomProperty', 'clearCustomTheme', 'applyCustomTheme', 'tcPreviewNow'].forEach((name) => {
    vm.runInContext(panelFunction(name), context);
  });
  return {
    root: root,
    backdrops: backdrops,
    context: context,
    preview: (state) => {
      context.s = { state: state, blobUrl: '', aside: '', previewTimer: 0 };
      vm.runInContext('themeCreator = s; tcPreviewNow(s)', context);
    },
    clear: () => vm.runInContext('clearCustomTheme()', context)
  };
}

test('theCreatorPreviewSetsDecoOff', () => {
  // the creator's live preview goes through applyCustomTheme like a saved theme: its pieces reach <html data-deco-off>
  const page = creatorPreviewPage();
  const root = page.root;
  const backdrops = page.backdrops;
  const context = page.context;
  const preview = page.preview;
  // Fred's case: Revival with Nebula's colors, the record on and the rays off
  const fred = TC.useColoursFrom(TC.setPiece(TC.startState('revival'), 'rays', false, PIECES), 'nebula');
  preview(fred);
  assert.equal(root.getAttribute('data-theme'), 'revival');
  assert.equal(root.getAttribute('data-deco-off'), 'rays');
  assert.equal(root.props['--accent'], TC.BASE_PALETTES.nebula.colors.accent);
  assert.equal(root.props['--deco-extra'], TC.BASE_PALETTES.nebula.colors.decoExtra);
  assert.equal(context.themeShown, 'nebula', 'the rest of the page keeps believing in the real theme');
  // a picture: the background pieces go on the page, the saved list stays as it is
  const withPicture = Object.assign({}, fred, { picture: 'saved', savedPictureUrl: PICTURE });
  preview(withPicture);
  assert.equal(root.getAttribute('data-deco-off'), 'rays sunrise');
  assert.equal(root.hasAttribute('data-custom-picture'), true);
  assert.equal(backdrops[backdrops.length - 1].url, PICTURE);
  assert.deepEqual(withPicture.decorationsOff, ['rays']);
  // every piece on, no picture: no attribute
  preview(TC.allPieces(fred, true, PIECES));
  assert.equal(root.hasAttribute('data-deco-off'), false);
  preview(TC.allPieces(fred, false, PIECES));
  assert.equal(root.getAttribute('data-deco-off'), PIECES.revival.pieces.map((p) => p.id).join(' '));
});

test('theCreatorPreviewShowsPanelFonts', () => {
  // the title and panel fonts picked in the creator reach the page behind it at once, as the colors do
  const page = creatorPreviewPage();
  const root = page.root;
  const start = TC.startState('revival');
  page.preview(TC.setPanelFont(start, 'queue', 'Space Mono'));
  assert.equal(root.getAttribute('data-pane-fonts'), 'queue');
  assert.equal(root.props['--pane-font-queue'], ThemeApply.FONT_STACKS['Space Mono']);
  assert.equal(root.hasAttribute('data-title-font'), false, "the title keeps the starting theme's own");
  assert.deepEqual(fontVars(root), ['--pane-font-queue']);
  // Revival, the title in Bebas Neue, the queue in Space Mono, every other panel on the main font
  const fred = TC.setTitleFont(TC.setPanelFont(start, 'queue', 'Space Mono'), 'Bebas Neue');
  page.preview(fred);
  assert.equal(root.getAttribute('data-theme'), 'revival');
  assert.equal(root.getAttribute('data-title-font'), '');
  assert.equal(root.props['--title-font'], ThemeApply.FONT_STACKS['Bebas Neue']);
  assert.equal(root.getAttribute('data-pane-fonts'), 'queue');
  assert.equal(root.props['--font-family'], ThemeApply.FONT_STACKS.Inter, 'the main font');
  assert.equal(page.context.themeShown, 'nebula', 'the rest of the page keeps believing in the real theme');
  // Apply to all panels: all seven, in the page order; All follow main font: none
  page.preview(TC.applyFontToAllPanels(fred, 'Orbitron'));
  assert.equal(root.getAttribute('data-pane-fonts'), ThemeApply.PANES.join(' '));
  assert.equal(root.props['--pane-font-lyrics'], ThemeApply.FONT_STACKS.Orbitron);
  page.preview(TC.allPanelsFollowMain(fred));
  assert.equal(root.hasAttribute('data-pane-fonts'), false);
  assert.deepEqual(fontVars(root), ['--title-font']);
  // "Starting theme's own" again: no title font
  page.preview(TC.setTitleFont(fred, null));
  assert.equal(root.hasAttribute('data-title-font'), false);
  assert.deepEqual(fontVars(root), ['--pane-font-queue']);
  // leaving the creator puts the page's own theme back: nothing of the fonts is left
  page.preview(fred);
  page.clear();
  assert.equal(root.hasAttribute('data-title-font'), false);
  assert.equal(root.hasAttribute('data-pane-fonts'), false);
  assert.deepEqual(fontVars(root), []);
});

/*
 * Enough of the DOM for the creator's small builders (plEl, tcFontPicker): elements with attributes, children, click
 * listeners and an inline style, and a document that knows which element has the focus.
 */
function fakeDocument() {
  const doc = { activeElement: null, getElementById: () => null };
  doc.createElement = (tag) => {
    const attrs = {};
    const styles = {};
    const clicks = [];
    const el = {
      tagName: tag.toUpperCase(), className: '', textContent: '', hidden: false, disabled: false, type: '', id: '',
      children: [],
      styles: styles,
      style: { setProperty: (n, v) => { styles[n] = String(v); }, removeProperty: (n) => { delete styles[n]; } },
      appendChild: (child) => { el.children.push(child); return child; },
      setAttribute: (n, v) => { attrs[n] = String(v); },
      getAttribute: (n) => (Object.prototype.hasOwnProperty.call(attrs, n) ? attrs[n] : null),
      removeAttribute: (n) => { delete attrs[n]; },
      addEventListener: (type, fn) => { if (type === 'click') clicks.push(fn); },
      click: () => clicks.forEach((fn) => fn({})),
      focus: () => { doc.activeElement = el; },
      scrollIntoView: () => {}
    };
    return el;
  };
  return doc;
}

test('theFontPickerListsEveryFontInItsOwnFaceOneListAtATime', () => {
  const doc = fakeDocument();
  const picks = [];
  const cancelled = [];
  const context = vm.createContext({
    document: doc,
    window: { ThemeCreator: TC },
    themeKit: ThemeApply,
    themeCreator: { aside: '', confirmEl: null },
    tcFontPickerOpen: null,
    tcFontPickerSeq: 0,
    tcCancel: () => cancelled.push(true),
    pick: (who, value) => picks.push([who, value])
  });
  ['plEl', 'tcPress', 'tcFontChoices', 'tcFontPicker', 'tcOnKey'].forEach((name) => {
    vm.runInContext(panelFunction(name), context);
  });
  vm.runInContext([
    'var title = tcFontPicker(null, tcFontChoices("Starting theme\'s own"), function (v) { pick("title", v); }, { name: "Title" });',
    'var queue = tcFontPicker(null, tcFontChoices("Main font"), function (v) { pick("queue", v); }, { name: "Queue" });',
    'var all = tcFontPicker(null, tcFontChoices(null), function (v) { pick("all", v); }, { label: "Apply to all panels" });'
  ].join('\n'), context);
  const title = context.title;
  const queue = context.queue;
  const all = context.all;
  const face = (picker) => picker.button.children[0];
  const escape = () => {
    context.e = { key: 'Escape', preventDefault: () => {}, stopPropagation: () => {} };
    vm.runInContext('tcOnKey(e)', context);
  };

  // shut, showing the choice: "Starting theme's own" in the creator's own font
  assert.equal(title.button.tagName, 'BUTTON');
  assert.equal(title.list.hidden, true);
  assert.equal(title.button.getAttribute('aria-expanded'), 'false');
  assert.equal(title.button.getAttribute('aria-controls'), title.list.id);
  assert.equal(face(title).textContent, "Starting theme's own");
  assert.equal('font-family' in face(title).styles, false);
  // its list: the first choice, then the 23, each a button written in its own font (the first in the creator's)
  const choices = title.list.children;
  assert.deepEqual(choices.map((b) => b.textContent), ["Starting theme's own", ...TC.FONTS]);
  for (const b of choices) {
    assert.equal(b.tagName, 'BUTTON', b.textContent);
    assert.equal(b.type, 'button', b.textContent);
  }
  assert.equal('font-family' in choices[0].styles, false, "the creator's own font");
  TC.FONTS.forEach((font, i) => assert.equal(choices[i + 1].styles['font-family'], ThemeApply.FONT_STACKS[font], font));
  assert.deepEqual(queue.list.children.map((b) => b.textContent), ['Main font', ...TC.FONTS]);
  assert.deepEqual(all.list.children.map((b) => b.textContent), [...TC.FONTS]);

  // open: the list shows, with the focus on the chosen one
  title.button.click();
  assert.equal(title.list.hidden, false);
  assert.equal(title.button.getAttribute('aria-expanded'), 'true');
  assert.equal(choices[0].getAttribute('aria-pressed'), 'true');
  assert.equal(doc.activeElement, choices[0]);
  // one list at a time: opening another shuts the first
  queue.button.click();
  assert.equal(title.list.hidden, true);
  assert.equal(title.button.getAttribute('aria-expanded'), 'false');
  assert.equal(queue.list.hidden, false);
  assert.equal(context.tcFontPickerOpen, queue);
  // Escape shuts it and gives the focus back to its button; the creator stays
  escape();
  assert.equal(queue.list.hidden, true);
  assert.equal(queue.button.getAttribute('aria-expanded'), 'false');
  assert.equal(doc.activeElement, queue.button);
  assert.equal(context.tcFontPickerOpen, null);
  assert.deepEqual(cancelled, []);
  // with no list open, Escape is the creator's again
  escape();
  assert.deepEqual(cancelled, [true]);
  // its button shuts it too
  queue.button.click();
  queue.button.click();
  assert.equal(queue.list.hidden, true);

  // a pick shuts the list, hands over the font and gives the focus back to the button
  queue.button.click();
  const spaceMono = queue.list.children[TC.FONTS.indexOf('Space Mono') + 1];
  spaceMono.click();
  assert.deepEqual(picks, [['queue', 'Space Mono']]);
  assert.equal(queue.list.hidden, true);
  assert.equal(doc.activeElement, queue.button);
  // the button then shows it, in its font
  queue.update('Space Mono');
  assert.equal(face(queue).textContent, 'Space Mono');
  assert.equal(face(queue).styles['font-family'], ThemeApply.FONT_STACKS['Space Mono']);
  assert.equal(spaceMono.getAttribute('aria-pressed'), 'true');
  assert.equal(queue.list.children[0].getAttribute('aria-pressed'), 'false');
  queue.update(null);
  assert.equal(face(queue).textContent, 'Main font');
  assert.equal('font-family' in face(queue).styles, false);
  // picking what is already chosen just shuts the list
  title.button.click();
  choices[0].click();
  assert.equal(picks.length, 1);
  assert.equal(title.list.hidden, true);

  // Apply to all panels always says so, and every pick counts
  assert.equal(face(all).textContent, 'Apply to all panels');
  all.button.click();
  assert.equal(doc.activeElement, all.list.children[0]);
  all.list.children[0].click();
  all.button.click();
  all.list.children[0].click();
  assert.deepEqual(picks.slice(1), [['all', 'Inter'], ['all', 'Inter']]);
  assert.equal(face(all).textContent, 'Apply to all panels');
  assert.equal(doc.activeElement, all.button);
});

test('withoutThePiecesListACustomThemeKeepsItsSavedPiecesOff', () => {
  const page = themePage(null);
  page.apply(customTheme({ background: { url: PICTURE, dim: 40, blur: 0, fit: 'cover' } }));
  assert.equal(page.root.getAttribute('data-deco-off'), 'rays record');
  assert.equal(page.root.hasAttribute('data-custom-picture'), true, 'the ambient glow still goes under the picture');
});

/* Timers the test runs by hand: { fn, ms, cleared } each. */
function handTimers() {
  const timers = [];
  return {
    timers: timers,
    setTimeout: (fn, ms) => timers.push({ fn: fn, ms: ms, cleared: false }),
    clearTimeout: (id) => {
      if (timers[id - 1]) timers[id - 1].cleared = true;
    }
  };
}

/* Lets the page's promises run. */
async function settle() {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
}

/* The panel's custom-theme loading, run against a fake page; fetch answers the pieces list. */
function themesPage(theme, fetch, timers) {
  const root = fakeHtml();
  const context = vm.createContext({
    Promise: Promise,
    JSON: JSON,
    document: { documentElement: root },
    window: { ThemePalette: require('../../main/resources/web/theme-palette.js') },
    themeKit: require('../../main/resources/web/theme-apply.js'),
    themePieces: null,
    themePiecesLoading: null,
    themeLocalPicture: null,
    themeLoadSeq: 0,
    themeChoice: 'custom:' + theme.id,
    themeActedOn: '',
    customApplied: [],
    customThemes: { list: null, me: null, limit: null, hidden: [], activeId: '', activeName: '', activeJson: '' },
    themeShown: 'revival',
    themeBase: 'revival',
    fetch: fetch,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    authFetch: () => Promise.resolve({ ok: true }),
    readApiJson: () => Promise.resolve({ themes: [theme], me: { id: '1', isOwner: false }, limit: { max: 10, used: 1 } }),
    getComputedStyle: () => ({ getPropertyValue: () => '12px' }),
    setThemeBackdrop: () => {},
    rebuildThemePicker: () => {},
    syncThemePicker: () => {},
    storeThemeChoice: () => {},
    readStoredThemeBase: () => 'revival',
    themeCreatorHoldsPage: () => false,
    themeCreator: null,
    plToast: () => {}
  });
  ['setBaseThemeAttribute', 'setCustomProperty', 'clearCustomTheme', 'applyCustomTheme', 'applyThemeChoice',
    'reconcileThemeChoice', 'loadThemePieces', 'retryThemePieces', 'waitForThemePieces'].forEach((name) => {
    vm.runInContext(panelFunction(name), context);
  });
  vm.runInContext('async ' + panelFunction('loadCustomThemes'), context);
  return { root: root, context: context, load: () => vm.runInContext('loadCustomThemes()', context) };
}

test('aPiecesListThatHangsDoesNotHoldUpTheCustomThemes', async () => {
  // theme-pieces.json never answers (a fetch has no time limit): after a short wait the list of custom themes is applied
  // without it, the picture theme with its saved pieces off; when the pieces list comes after all, the theme is
  // applied anew with it, so the picture's background pieces go
  const theme = customTheme({ background: { url: PICTURE, dim: 40, blur: 0, fit: 'cover' } });
  let answer = null;
  const hand = handTimers();
  const page = themesPage(theme, () => new Promise((resolve) => { answer = resolve; }), hand);
  const loading = page.load();
  await settle();
  assert.equal(hand.timers.length, 1, 'a wait for the pieces list');
  assert.ok(hand.timers[0].ms >= 1000 && hand.timers[0].ms <= 5000, 'a short one: ' + hand.timers[0].ms + ' ms');
  assert.equal(page.root.getAttribute('data-custom-theme'), null, 'the list waits for the pieces a moment');
  hand.timers[0].fn();
  await loading;
  assert.equal(page.root.getAttribute('data-custom-theme'), theme.id, 'then it is applied without them');
  assert.equal(page.root.getAttribute('data-deco-off'), 'rays record', 'the saved pieces only');
  assert.equal(page.context.themePieces, null);
  // the late answer
  answer({ ok: true, json: () => Promise.resolve(PIECES) });
  await settle();
  assert.deepEqual(page.context.themePieces, PIECES);
  assert.equal(page.root.getAttribute('data-deco-off'), 'rays record sunrise', 'applied anew with the pieces list');

  // a list that answers in time is waited for, and the wait ends with it
  const quick = handTimers();
  const inTime = themesPage(theme, () => Promise.resolve({ ok: true, json: () => Promise.resolve(PIECES) }), quick);
  await inTime.load();
  assert.equal(inTime.root.getAttribute('data-deco-off'), 'rays record sunrise', 'applied with its pieces the first time');
  assert.equal(quick.timers.length, 1);
  assert.equal(quick.timers[0].cleared, true, 'no wait left running');
});

test('aPiecesListThatFailedIsAskedForAgainByThePollAndThenApplied', async () => {
  // /api/themes answers but theme-pieces.json does not: the picture theme shows with only its saved pieces off. The
  // next poll asks for the list again and applies the theme anew with it, so the background pieces go.
  const root = fakeHtml();
  const piecesAnswers = [() => Promise.reject(new Error('offline')),
    () => Promise.resolve({ ok: true, json: () => Promise.resolve(PIECES) })];
  const asked = [];
  const theme = customTheme({ background: { url: PICTURE, dim: 40, blur: 0, fit: 'cover' } });
  const hand = handTimers();
  const context = vm.createContext({
    setTimeout: hand.setTimeout,
    clearTimeout: hand.clearTimeout,
    Promise: Promise,
    JSON: JSON,
    document: { documentElement: root },
    window: { ThemePalette: require('../../main/resources/web/theme-palette.js') },
    themeKit: require('../../main/resources/web/theme-apply.js'),
    themePieces: null,
    themePiecesLoading: null,
    themeLocalPicture: null,
    themeLoadSeq: 0,
    themeChoice: 'custom:' + theme.id,
    themeActedOn: '',
    customApplied: [],
    customThemes: { list: null, me: null, limit: null, hidden: [], activeId: '', activeName: '', activeJson: '' },
    themeShown: 'revival',
    themeBase: 'revival',
    fetch: (url) => { asked.push(url); return piecesAnswers.shift()(); },
    authFetch: () => Promise.resolve({ ok: true }),
    readApiJson: () => Promise.resolve({ themes: [theme], me: { id: '1', isOwner: false }, limit: { max: 10, used: 1 } }),
    getComputedStyle: () => ({ getPropertyValue: () => '12px' }),
    setThemeBackdrop: () => {},
    rebuildThemePicker: () => {},
    syncThemePicker: () => {},
    storeThemeChoice: () => {},
    readStoredThemeBase: () => 'revival',
    themeCreatorHoldsPage: () => false,
    themeCreator: null,
    plToast: () => {}
  });
  ['setBaseThemeAttribute', 'setCustomProperty', 'clearCustomTheme', 'applyCustomTheme', 'applyThemeChoice',
    'reconcileThemeChoice', 'loadThemePieces', 'retryThemePieces', 'waitForThemePieces'].forEach((name) => {
    vm.runInContext(panelFunction(name), context);
  });
  assert.match(PANEL, /async function loadCustomThemes\(/);
  vm.runInContext('async ' + panelFunction('loadCustomThemes'), context);
  await vm.runInContext('loadCustomThemes()', context);
  assert.equal(root.getAttribute('data-custom-theme'), theme.id);
  assert.equal(root.getAttribute('data-deco-off'), 'rays record', 'the list failed: the saved pieces only');
  assert.equal(context.themePieces, null);

  await vm.runInContext('retryThemePieces()', context);
  assert.deepEqual(asked, ['/web/theme-pieces.json', '/web/theme-pieces.json']);
  assert.equal(root.getAttribute('data-deco-off'), 'rays record sunrise', 'the picture now has the background pieces off');

  // once the list is here, the poll asks for nothing more
  await vm.runInContext('retryThemePieces()', context);
  assert.equal(asked.length, 2);
  // and the poll is what calls it, while the list of themes is in but the pieces list is not
  assert.match(panelFunction('loadGuilds'), /retryThemePieces\(\)/);
});

test('thePanelLoadsThePiecesListOnceAndAgainAfterAFailure', async () => {
  const answers = [() => Promise.reject(new Error('offline')), () => Promise.resolve({ ok: false }),
    () => Promise.resolve({ ok: true, json: () => Promise.resolve(PIECES) })];
  const asked = [];
  const context = vm.createContext({
    themePieces: null,
    themePiecesLoading: null,
    Promise: Promise,
    fetch: (url) => { asked.push(url); return answers.shift()(); }
  });
  vm.runInContext(panelFunction('loadThemePieces'), context);
  assert.equal(await vm.runInContext('loadThemePieces()', context), null);
  assert.equal(await vm.runInContext('loadThemePieces()', context), null);
  const loaded = await vm.runInContext('loadThemePieces()', context);
  assert.deepEqual(loaded, PIECES);
  assert.deepEqual(context.themePieces, PIECES);
  await vm.runInContext('loadThemePieces()', context);
  assert.deepEqual(asked, ['/web/theme-pieces.json', '/web/theme-pieces.json', '/web/theme-pieces.json'], 'once it is here, no more asking');
  // two at once share one request
  const shared = vm.createContext({ themePieces: null, themePiecesLoading: null, Promise: Promise,
    fetch: () => { asked.push('again'); return Promise.resolve({ ok: true, json: () => Promise.resolve(PIECES) }); } });
  vm.runInContext(panelFunction('loadThemePieces'), shared);
  await vm.runInContext('Promise.all([loadThemePieces(), loadThemePieces()])', shared);
  assert.equal(asked.filter((u) => u === 'again').length, 1);
  // the list of custom themes waits for it, so a theme is first applied with its pieces
  const load = panelFunction('loadCustomThemes');
  assert.match(load, /loadThemePieces\(\)/);
  const wait = load.indexOf('await waitForThemePieces(pieces)');
  assert.ok(wait >= 0 && wait < load.indexOf('customThemes.list ='), 'pieces (or a short wait for them) before the list is used');
});

// ---- Live updates: the panel's WebSocket heals itself ----

/* A clock the test moves by hand: what setTimeout and setInterval were given runs when advance() gets to it. */
function handClock() {
  let now = 0;
  let nextId = 1;
  const pending = new Map();
  const add = (fn, ms, every) => {
    const id = nextId++;
    const wait = Math.max(0, ms || 0);
    pending.set(id, { at: now + wait, fn: fn, every: every ? Math.max(1, wait) : 0 });
    return id;
  };
  const clear = (id) => { pending.delete(id); };
  return {
    setTimeout: (fn, ms) => add(fn, ms, false),
    setInterval: (fn, ms) => add(fn, ms, true),
    clearTimeout: clear,
    clearInterval: clear,
    /** Runs what is due in the next ms, in time order. */
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const entry of pending) {
          if (entry[1].at <= end && (next === null || entry[1].at < next[1].at)) next = entry;
        }
        if (next === null) break;
        const [id, timer] = next;
        now = timer.at;
        if (timer.every) timer.at += timer.every;
        else pending.delete(id);
        timer.fn();
      }
      now = end;
    }
  };
}

/* The source of a listener the panel adds: from `start` to the "});" that closes it. */
function panelListener(start) {
  const text = PANEL.replace(/\r/g, '');
  const at = text.indexOf(start);
  assert.ok(at >= 0, start + ' not found');
  let depth = 0;
  for (let i = text.indexOf('{', at); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1) + ');';
  }
  throw new Error(start + ' never closes');
}

/*
 * The panel's live connection (ensureWebSocket, connectWS and its ws* helpers) against a fake page with server 100
 * picked. WebSocket is a fake that records what the page does with it; the clock moves by hand, and as it moves the
 * browser finishes the closes the page asked for (their onclose runs, if the page left one on).
 */
function livePage() {
  const clock = handClock();
  const sockets = [];
  const closing = [];
  const calls = { refreshAll: 0, loadGuilds: 0, renderNowPlaying: 0 };
  const listeners = {};
  class FakeSocket {
    constructor(url) {
      this.url = url;
      this.readyState = FakeSocket.CONNECTING;
      this.sent = [];
      this.closeCalls = 0;
      this.answersPings = false;
      sockets.push(this);
    }
    send(text) {
      if (this.readyState === FakeSocket.CONNECTING) throw new Error('InvalidStateError');
      if (this.readyState !== FakeSocket.OPEN) return;
      this.sent.push(text);
      if (text === 'ping' && this.answersPings) clock.setTimeout(() => this.hear('pong'), 50);
    }
    close() {
      this.closeCalls++;
      if (this.readyState === FakeSocket.CONNECTING || this.readyState === FakeSocket.OPEN) {
        this.readyState = FakeSocket.CLOSING;
        closing.push(this);
      }
    }
    /** The bot sends something; a socket that is closing hears nothing. */
    hear(data) {
      if (this.readyState === FakeSocket.OPEN && this.onmessage) this.onmessage({ data: data });
    }
  }
  Object.assign(FakeSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  function finishCloses() {
    closing.splice(0).forEach((s) => {
      s.readyState = FakeSocket.CLOSED;
      if (s.onclose) s.onclose({ code: 1005, reason: '' });
    });
  }
  const context = vm.createContext({
    WebSocket: FakeSocket,
    location: { protocol: 'https:', host: 'bot.example' },
    encodeURIComponent: encodeURIComponent,
    JSON: JSON,
    document: { visibilityState: 'visible', addEventListener: (type, fn) => { listeners[type] = fn; } },
    window: { addEventListener: (type, fn) => { listeners[type] = fn; } },
    currentGuild: '100',
    ws: null,
    lastWsGuildId: '',
    authToken: '',
    wsPingTimer: null,
    wsPongTimer: null,
    wsReconnectTimer: null,
    wsRefused: false,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    refreshAll: () => { calls.refreshAll++; },
    loadGuilds: () => { calls.loadGuilds++; },
    plRefreshAfterReconnect: () => {},
    scheduleThemesReload: () => {},
    likesRefreshSoon: () => {},
    renderNowPlaying: () => { calls.renderNowPlaying++; },
    renderQueue: () => {},
    renderHistory: () => {},
    renderFrequent: () => {},
    plOnPlaylistsMessage: () => {},
    plOnImportMessage: () => {},
    plOnLikesMessage: () => {},
    searchResults: { innerHTML: '' },
    escHtml: (s) => s
  });
  const text = PANEL.replace(/\r/g, '');
  (text.match(/^\s*var WS_[A-Z_]+_MS = \d+;$/gm) || []).forEach((line) => vm.runInContext(line, context));
  // the panel names its WebSocket helpers ws*
  const helpers = Array.from(text.matchAll(/function (ws[A-Z]\w*)\(/g), (m) => m[1]);
  ['ensureWebSocket', 'connectWS'].concat(helpers).forEach((name) => vm.runInContext(panelFunction(name), context));
  return {
    context: context,
    sockets: sockets,
    calls: calls,
    listeners: listeners,
    run: (code) => vm.runInContext(code, context),
    /** The page connects, as loadGuilds does once it knows the server. */
    connect: () => vm.runInContext('ensureWebSocket()', context),
    /** The socket opens. */
    open(sock) {
      sock.readyState = FakeSocket.OPEN;
      if (sock.onopen) sock.onopen({});
    },
    /** The bot or the network closes the socket (not the page); 1006 (connection lost) unless code says otherwise. */
    drop(sock, code) {
      sock.readyState = FakeSocket.CLOSED;
      if (sock.onclose) sock.onclose({ code: code || 1006, reason: '' });
    },
    advance(ms) {
      let left = ms;
      while (left > 0) {
        finishCloses();
        const step = Math.min(100, left);
        clock.advance(step);
        left -= step;
      }
      finishCloses();
    }
  };
}

const PLAYER_MESSAGE = JSON.stringify({ type: 'player', guildId: '100', data: { playing: true } });

test('aSilentSocketIsReplaced', () => {
  // the connection dies without a close (a network blip, the PC asleep, the bot dropping it): the page pings it, hears
  // nothing back and replaces it at once, which catches the page up; no 3 s reconnect loop follows
  const page = livePage();
  page.connect();
  const first = page.sockets[0];
  assert.equal(first.url, 'wss://bot.example/ws?guild=100');
  page.open(first);
  assert.equal(page.calls.refreshAll, 1, 'the page catches up when it connects');
  page.advance(24999);
  assert.deepEqual(first.sent, [], 'no ping before 25 s');
  page.advance(1);
  assert.deepEqual(first.sent, ['ping'], 'a ping every 25 s while it is open');
  page.advance(9999);
  assert.equal(page.sockets.length, 1, 'it has 10 s to answer');
  page.advance(1);
  assert.equal(page.sockets.length, 2, 'then a new socket, at once');
  assert.equal(page.sockets[1].url, 'wss://bot.example/ws?guild=100');
  assert.equal(first.closeCalls, 1, 'the silent one is closed');
  assert.equal(first.onclose, null, 'after its handlers are taken off, so its close schedules nothing');
  assert.equal(first.onmessage, null);
  const second = page.sockets[1];
  page.open(second);
  assert.equal(page.calls.refreshAll, 2, 'the new one catches the page up');
  second.answersPings = true;
  page.advance(60000);
  assert.equal(page.sockets.length, 2, 'no reconnect loop');
  assert.deepEqual(first.sent, ['ping'], "the old socket's heartbeat stopped with it");
  assert.deepEqual(second.sent, ['ping', 'ping'], 'the new one has its own, every 25 s');
  assert.equal(second.closeCalls, 0);
  assert.equal(page.context.WS_PING_MS, 25000);
  assert.equal(page.context.WS_PONG_WAIT_MS, 10000);
});

test('anyMessageKeepsTheSocket', () => {
  const page = livePage();
  page.connect();
  const sock = page.sockets[0];
  page.open(sock);
  page.advance(25000);
  assert.deepEqual(sock.sent, ['ping']);
  page.advance(2000);
  sock.hear('pong');
  assert.equal(page.calls.refreshAll, 1, 'a pong is no news: nothing is fetched again');
  page.advance(23000);
  assert.deepEqual(sock.sent, ['ping', 'ping'], 'the next ping, at 50 s');
  page.advance(3000);
  sock.hear(PLAYER_MESSAGE);
  assert.equal(page.calls.renderNowPlaying, 1, 'an update is shown as before');
  page.advance(21000);
  assert.equal(page.sockets.length, 1, 'an update counts as an answer too');
  assert.equal(sock.closeCalls, 0);
  sock.answersPings = true;
  page.advance(100000);
  assert.equal(page.sockets.length, 1);
  assert.equal(sock.closeCalls, 0);
  assert.equal(page.calls.refreshAll, 1, 'pongs are never news');
});

test('switchingServerDoesNotLoop', () => {
  // picking another server closes the old socket on purpose: its close must not schedule a reconnect, or every new
  // socket is replaced 3 s later, for good (each one's close scheduling the next)
  const page = livePage();
  page.connect();
  page.open(page.sockets[0]);
  page.context.currentGuild = '200'; // what the server picker does
  page.context.lastWsGuildId = '';
  page.connect();
  assert.equal(page.sockets.length, 2);
  assert.equal(page.sockets[1].url, 'wss://bot.example/ws?guild=200');
  assert.equal(page.sockets[0].closeCalls, 1, 'the old server\'s socket is closed');
  page.open(page.sockets[1]);
  page.sockets[1].answersPings = true;
  page.advance(30000);
  assert.equal(page.sockets.length, 2, 'the old socket and the new one, no more');
  assert.equal(page.sockets[1].closeCalls, 0);

  // a switch while a reconnect waits: one new socket, not one now and another when the wait ends
  const waiting = livePage();
  waiting.connect();
  waiting.open(waiting.sockets[0]);
  waiting.drop(waiting.sockets[0]);
  waiting.context.currentGuild = '200';
  waiting.context.lastWsGuildId = '';
  waiting.connect();
  assert.equal(waiting.sockets.length, 2);
  waiting.open(waiting.sockets[1]);
  waiting.sockets[1].answersPings = true;
  waiting.advance(30000);
  assert.equal(waiting.sockets.length, 2, 'the waiting reconnect was called off');
});

test('aSocketTheBotClosesComesBackAfterThreeSeconds', () => {
  // a close the page did not ask for reconnects after 3 s, as before
  const page = livePage();
  page.connect();
  const sock = page.sockets[0];
  page.open(sock);
  page.advance(1000);
  page.drop(sock);
  page.advance(2999);
  assert.equal(page.sockets.length, 1);
  page.advance(1);
  assert.equal(page.sockets.length, 2, 'again after 3 s');
  const second = page.sockets[1];
  page.open(second);
  second.answersPings = true;
  page.advance(60000);
  assert.equal(page.sockets.length, 2);
  // a heartbeat left running pings through the page's socket, which is now the new one: it would get two pings per 25 s
  assert.deepEqual(second.sent, ['ping', 'ping'], "the closed socket's heartbeat stopped: only the new one's, every 25 s");
});

test('comingBackIntoViewCatchesUp', () => {
  // the page comes back into view, or the network comes back: an open socket is checked at once and the page fetches
  // what it may have missed; a socket that isn't open is replaced now, not 25 + 10 s later
  const page = livePage();
  page.run(panelListener("document.addEventListener('visibilitychange'"));
  const online = PANEL.replace(/\r/g, '').match(/window\.addEventListener\('online', [^;]*\);/);
  assert.ok(online, 'the page listens for the browser coming back online');
  page.run(online[0]);
  page.connect();
  const sock = page.sockets[0];
  page.open(sock);
  page.advance(5000);
  page.context.document.visibilityState = 'hidden';
  page.listeners.visibilitychange();
  assert.deepEqual(sock.sent, [], 'going out of view does nothing');
  page.context.document.visibilityState = 'visible';
  page.listeners.visibilitychange();
  assert.deepEqual(sock.sent, ['ping'], 'back in view: a ping right away');
  assert.equal(page.calls.refreshAll, 2, 'and the view catches up');
  assert.equal(page.calls.loadGuilds, 1, 'the server list is read again, as before');
  page.advance(10000);
  assert.equal(page.sockets.length, 2, 'the same 10 s rule: no answer, a new socket');

  // back online with an open socket: the same check
  const second = page.sockets[1];
  page.open(second);
  page.listeners.online();
  assert.deepEqual(second.sent, ['ping']);
  assert.equal(page.calls.refreshAll, 4);
  second.hear('pong');
  page.advance(10000);
  assert.equal(page.sockets.length, 2, 'it answered');

  // not open (closed, its 3 s reconnect still waiting): a new socket now, and the waiting reconnect makes no other
  page.drop(second);
  page.listeners.online();
  assert.equal(page.sockets.length, 3, 'at once');
  page.open(page.sockets[2]);
  page.sockets[2].answersPings = true;
  page.advance(3000);
  assert.equal(page.sockets.length, 3, 'the 3 s reconnect was called off');
  page.context.document.visibilityState = 'visible';
  page.drop(page.sockets[2]);
  page.listeners.visibilitychange();
  assert.equal(page.sockets.length, 4, 'back in view with a closed socket: a new one at once');
});

test('aSocketTurnedAwayFor4401WaitsForTheSignIn', () => {
  // 4401: the page isn't signed in (after a logout, or a bot restart that lost the logins). Trying again every 3 s
  // would only be turned away again; the sign-in flow reconnects instead: a successful loadGuilds() calls
  // ensureWebSocket()
  const page = livePage();
  page.run(panelListener("document.addEventListener('visibilitychange'"));
  page.connect();
  const sock = page.sockets[0];
  page.open(sock);
  page.advance(1000);
  page.drop(sock, 4401);
  page.advance(60000);
  assert.equal(page.sockets.length, 1, 'no reconnect is scheduled');
  assert.deepEqual(sock.sent, [], 'and no heartbeat goes on');
  page.run('wsCatchUp()'); // back online
  page.listeners.visibilitychange(); // back in view (it reads the server list again too)
  assert.equal(page.sockets.length, 1, 'coming back does not try either');
  assert.equal(page.calls.loadGuilds, 1, 'the server list is read, which reconnects once signed in');
  page.connect(); // what a successful loadGuilds() does
  assert.equal(page.sockets.length, 2, 'signed in again: connected again');
  page.open(page.sockets[1]);
  page.drop(page.sockets[1]); // and a plain drop after that comes back after 3 s, as before
  page.advance(3000);
  assert.equal(page.sockets.length, 3);
  assert.match(panelFunction('loadGuilds'), /authRequired = false;[\s\S]*ensureWebSocket\(\)/,
    'loadGuilds reconnects once it gets in');
});

test('aConnectingSocketIsLeftToConnect', () => {
  // back in view or back online while the socket is still connecting (both fire on waking from sleep): it is left to
  // connect, rather than replaced by a second connection
  const page = livePage();
  page.run(panelListener("document.addEventListener('visibilitychange'"));
  page.connect();
  const sock = page.sockets[0];
  page.run('wsCatchUp()');
  page.listeners.visibilitychange();
  assert.equal(page.sockets.length, 1, 'still the one socket');
  assert.equal(sock.closeCalls, 0);
  assert.deepEqual(sock.sent, []);
  assert.equal(page.calls.refreshAll, 0, 'its onopen catches the page up');
  page.open(sock);
  assert.equal(page.calls.refreshAll, 1);
});
