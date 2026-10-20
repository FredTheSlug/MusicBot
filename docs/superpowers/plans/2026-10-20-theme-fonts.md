# Theme Fonts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 23 self-hosted fonts, and custom themes that set a title font, a main font and a font per panel.

**Architecture:** A one-off Node script downloads the fonts into `src/main/resources/web/fonts/` with one `fonts.css`;
every page links it instead of Google. `ThemeFile` gains `titleFont` and `panelFonts`; the panel applies them as inline
variables plus two `<html>` attributes that switch on `!important` font rules for the title and each pane; the creator
edits them; the desktop build copies the same font files into the app.

**Tech Stack:** Java 11 / Maven / JUnit 4 (bot), vanilla JS + Node `node:test` (panel, creator, mini-player), Rust /
Tauri 2 (desktop).

**Spec:** `docs/superpowers/specs/2026-10-20-theme-fonts-design.md`

## Global Constraints

- The 23 fonts, in this order everywhere: Inter, DM Sans, Outfit, Syne, Fraunces, IBM Plex Mono, Noto Sans JP,
  Shippori Mincho, Poppins, Montserrat, Space Grotesk, Manrope, Rubik, Bebas Neue, Bungee, Righteous, Orbitron,
  Permanent Marker, Pacifico, Playfair Display, Cinzel, Press Start 2P, Space Mono.
- Pane ids (and creator labels): `lyrics` Lyrics, `now-playing` Now Playing, `add-music` Add Music, `history` History,
  `frequent` Most played, `playlists` Playlists, `queue` Queue — the order of `PANE_IDS_ORDER` in index.html.
- No `fonts.googleapis.com` / `fonts.gstatic.com` reference anywhere in `src/main/resources/web/` or `desktop/ui/`.
- Built-in themes look exactly as today: `node scripts/theme-golden.js --check` stays clean.
- Old theme files (no `titleFont` / `panelFonts`) read and look as today.
- Suites: `mvn -o -q test`, `node --test "src/test/js/*.test.js"`, desktop `npm run -s test:js`, `cargo test` in
  `desktop/src-tauri` when Rust changes.
- Never kill processes by image name (stop only processes you started, by PID); no push/tag/deploy; `\u` escapes stay
  escapes (verify by code point); `gh` always with `--repo FredTheSlug/MusicBot`.
- Commits end with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A font file that doesn't load (static dev server, a 404, offline desktop) → text falls back to the stack's next
   family; nothing breaks. Pinned in Task 1 (`fontsCssUsesRelativeUrlsOnly`, every stack ends in a generic family).
2. Switching from a custom theme with title/panel fonts to a built-in or another custom theme → no title or pane font
   left behind. Pinned in Task 3 (`clearingACustomThemeRemovesItsFonts`, `aThemeWithoutPanelFontsLeavesNone`).
3. A starting theme's own `font-family` rule inside a pane beating the pane font (specificity, `@media`, guards) → the
   pane font must win everywhere. Pinned in Task 3 (`onlyTheFontRulesUseImportant`, plus the controller's computed
   check on all 17 bases).
4. A 0.7.0 desktop app receiving themes with the new fields or a new main font → ignores the fields, shows Inter for
   an unknown font. Pinned in Task 2 (the 0.6.0/0.7.0 reading-rules test extended).
5. Reopening a saved theme in the creator and saving it untouched → title and panel fonts unchanged (no "Main font"
   panel silently becoming explicit or vice versa). Pinned in Task 4 (`reopenAndSaveKeepsFonts`).

---

### Task 1: Font files and one font list

**Files:**
- Create: `scripts/fonts.js`, `src/main/resources/web/fonts/**` (generated, committed), `src/test/js/fonts.test.js`
- Modify: `src/main/resources/web/index.html` (lines 33-38: the six `@import`s), `src/main/resources/web/mini-preview.html`
  (lines 15-16), `src/main/resources/web/theme-apply.js` (`FONT_STACKS`, line 23),
  `src/main/java/com/jagrosh/jmusicbot/theme/ThemeFile.java` (`FONTS`, line 55)
- Test: `src/test/js/fonts.test.js`, `src/test/java/com/jagrosh/jmusicbot/theme/ThemeFileTest.java`

**Interfaces:**
- Produces: `ThemeFile.FONTS` (23, the order above); `ThemeApply.FONT_STACKS` (23 keys, same order);
  `ThemeApply.FONT_IDS` (`{ 'Inter': 'inter', 'DM Sans': 'dm-sans', …, 'Press Start 2P': 'press-start-2p' }` — lower
  case, spaces → `-`); `/web/fonts/fonts.css`.

- [ ] **Step 1: Write `scripts/fonts.js`** — a Node script (no dependencies) run by hand: `node scripts/fonts.js`. For
  each font it fetches `https://fonts.googleapis.com/css2?family=<query>&display=swap` with a current desktop Chrome
  `User-Agent` (so Google answers with woff2), keeps only the `/* latin */`, `/* latin-ext */`, `/* vietnamese */`,
  `/* cyrillic */`, `/* cyrillic-ext */`, `/* greek */` and `/* greek-ext */` `@font-face` blocks the font has (final
  review, ruling F-a; originally latin and latin-ext only), downloads each distinct file URL once to `src/main/resources/web/fonts/<font-id>/<font-id>-<subset>-<style><weight|var>.woff2`,
  rewrites the `src: url(…)` to `<font-id>/<file>` (relative to fonts.css), downloads
  `https://raw.githubusercontent.com/google/fonts/main/ofl/<googleDir>/OFL.txt` to `<font-id>/OFL.txt`, and writes
  all kept blocks, in the list's order, to `src/main/resources/web/fonts/fonts.css` (header comment: generated by
  scripts/fonts.js, don't edit). It exits non-zero if a font yields no `latin` block or its licence 404s. The queries
  (`<googleDir>` = the name lower-cased without spaces):

  | Font | query |
  |---|---|
  | Inter | `Inter:wght@300..800` |
  | DM Sans | `DM+Sans:ital,opsz,wght@0,9..40,400..700;1,9..40,400` |
  | Outfit | `Outfit:wght@400..800` |
  | Syne | `Syne:wght@400..800` |
  | Fraunces | `Fraunces:ital,opsz,wght@0,9..144,400..700;1,9..144,400..700` |
  | IBM Plex Mono | `IBM+Plex+Mono:wght@400;500;600;700` |
  | Noto Sans JP | `Noto+Sans+JP:wght@300..700` |
  | Shippori Mincho | `Shippori+Mincho:wght@400;500;600;700` |
  | Poppins | `Poppins:wght@400;500;600;700` |
  | Montserrat | `Montserrat:wght@400..800` |
  | Space Grotesk | `Space+Grotesk:wght@400..700` |
  | Manrope | `Manrope:wght@400..800` |
  | Rubik | `Rubik:wght@400..800` |
  | Bebas Neue | `Bebas+Neue` |
  | Bungee | `Bungee` |
  | Righteous | `Righteous` |
  | Orbitron | `Orbitron:wght@400..800` |
  | Permanent Marker | `Permanent+Marker` |
  | Pacifico | `Pacifico` |
  | Playfair Display | `Playfair+Display:wght@400..800` |
  | Cinzel | `Cinzel:wght@400..800` |
  | Press Start 2P | `Press+Start+2P` |
  | Space Mono | `Space+Mono:wght@400;700` |

  IBM Plex Mono's licence lives in `ofl/ibmplexmono`; if a `<googleDir>` 404s, check `google/fonts` for the real folder
  and put the exception in the script's table.

- [ ] **Step 2: Run it** — `node scripts/fonts.js`. Expected: 23 folders, each with woff2 files and `OFL.txt`;
  `fonts.css` with `@font-face` for all 23 families; total under 8 MB (`du -sh src/main/resources/web/fonts`). If the
  machine can't reach Google, run it on the Linux box (`cloutkings@10.0.0.43`, in a scratch folder) and copy the folder
  back with `scp -r`.

- [ ] **Step 3: Write the failing tests** in `src/test/js/fonts.test.js`:
  - `theListIsTheSameEverywhere` — `Object.keys(ThemeApply.FONT_STACKS)` equals the 23 in order; the names parsed
    from `ThemeFile.java`'s `FONTS = list(…)` equal them; `Object.keys(ThemeApply.FONT_IDS)` too.
  - `everyFontHasItsFilesAndLicence` — for each font, `fonts.css` has ≥ 1 `@font-face` whose `font-family` is the
    quoted name and whose `src` files all exist under `web/fonts/`, and `web/fonts/<font-id>/OFL.txt` exists and
    contains "SIL Open Font License".
  - `fontsCssUsesRelativeUrlsOnly` — every `url(…)` in fonts.css matches `^[a-z0-9-]+/[a-z0-9-]+\.woff2$`; every
    rule has `font-display: swap`.
  - `everyStackEndsInAGenericFamily` — each stack ends in `sans-serif`, `serif`, `monospace` or `cursive`; Noto Sans JP's
    contains `'Yu Gothic', 'Hiragino Sans'` and Shippori Mincho's `'Yu Mincho', 'Hiragino Mincho ProN'`.
  - `noGoogleFontsLeft` — no file under `src/main/resources/web/` (html, css, js) contains `fonts.googleapis.com` or
    `fonts.gstatic.com`; index.html and mini-preview.html link `/web/fonts/fonts.css`.
  - Java `ThemeFileTest.everyListedFontIsAccepted` — each of the 23 saves and reads back; `"Comic Sans"` is refused.

- [ ] **Step 4: Run them** — `node --test src/test/js/fonts.test.js`; expected FAIL (lists have 8, Google imports left).

- [ ] **Step 5: Implement** — `ThemeFile.FONTS` = the 23; `ThemeApply.FONT_STACKS` = the 23 with stacks per spec §2
  (today's 8 unchanged except the two Japanese additions; sans → `'<Name>', 'Inter', -apple-system,
  BlinkMacSystemFont, sans-serif`; Bebas Neue, Bungee, Righteous, Orbitron → sans fallback; Permanent Marker, Pacifico
  → `'<Name>', cursive`; Playfair Display, Cinzel → `'<Name>', Georgia, 'Times New Roman', serif`; Press Start 2P,
  Space Mono → mono fallback) and export `FONT_IDS`; index.html: replace the six `@import`s with
  `<link rel="stylesheet" href="/web/fonts/fonts.css">` before the `<style>`; mini-preview.html: replace its two Google
  lines with `<link rel="stylesheet" href="/web/fonts/fonts.css">`. Existing tests that pin 8 fonts (theme-creator,
  theme-apply, ThemeFileTest) are updated to the 23.

- [ ] **Step 6: Verify** — all suites green; `node scripts/theme-golden.js --check` clean.

- [ ] **Step 7: Commit** — `themes: 23 fonts served by the bot`.

### Task 2: Title and panel fonts on the server

**Files:**
- Modify: `src/main/java/com/jagrosh/jmusicbot/theme/ThemeFile.java`, `src/main/java/com/jagrosh/jmusicbot/web/ThemeRoutes.java`
  (`themeJson` ~367 and the form/JSON reading)
- Test: `ThemeFileTest.java`, `ThemeRoutesTest.java`

**Interfaces:**
- Consumes: `ThemeFile.FONTS` (Task 1).
- Produces: `ThemeFile.PANES` (`list("lyrics", "now-playing", "add-music", "history", "frequent", "playlists",
  "queue")`); `getTitleFont() -> String` (null = starting theme's own), `setTitleFont(String)`;
  `getPanelFonts() -> Map<String,String>` (unmodifiable, insertion order = `PANES` order),
  `setPanelFonts(Map<String,String>)`; JSON fields `titleFont` (string, omitted when null) and `panelFonts` (object,
  `{}` when none) in the file and the API.

- [ ] **Step 1: Failing tests** — `ThemeFileTest`: `titleFontMustBeAListedFont` (`"Bebas Neue"` ok, `"Wingdings"` →
  IllegalArgumentException "Unknown font"), `panelFontsOnlyForKnownPanes` (`{"queue":"Space Mono"}` ok, `{"sidebar":
  "Inter"}` and `{"queue":"Wingdings"}` refused), `panelFontsKeepPaneOrder` (`{"queue":…,"lyrics":…}` reads back as
  lyrics, queue), `aPanelMayUseTheMainFont` (`font` Inter + `panelFonts {"queue":"Inter"}` keeps the entry),
  `oldThemesHaveNoTitleOrPanelFonts` (a file without both fields → null and `{}`; written back with `panelFonts: {}`
  and no `titleFont`), `roundTripKeepsFonts`. `ThemeRoutesTest`: `titleAndPanelFontsAreSavedAndSent`, a 400 for a bad
  `panelFonts` (not an object, unknown pane, unknown font) with the message `"Unknown font"` / `"Unknown panel"`, and
  `theZeroSixAppStillReadsTheList` extended with a theme that has `titleFont`, `panelFonts` and `font: "Bebas Neue"`.
- [ ] **Step 2: Run** — `mvn -o -q test -Dtest=ThemeFileTest,ThemeRoutesTest`; expected FAIL.
- [ ] **Step 3: Implement** in ThemeFile (read/write/validate, `PANES`) and ThemeRoutes (parse from the saved payload
  the same way as `decorationsOff`; `themeJson` sends both). `titleFont: null` in a payload = absent.
- [ ] **Step 4: Run** all Java tests; expected PASS.
- [ ] **Step 5: Commit** — `themes: a title font and a font per panel on the server`.

### Task 3: The panel applies title and panel fonts

**Files:**
- Modify: `src/main/resources/web/theme-apply.js`, `src/main/resources/web/index.html` (`applyCustomTheme` ~6735,
  `clearCustomTheme`, CSS after the last theme block)
- Test: `src/test/js/theme-apply.test.js`, `src/test/js/panel-scripts.test.js`, `src/test/js/fonts.test.js`

**Interfaces:**
- Consumes: `FONT_STACKS` (Task 1); the API's `titleFont`, `panelFonts` (Task 2).
- Produces: `ThemeApply.PANES` (the 7 ids, in order); `ThemeApply.fontSettings(theme) -> { vars: {name: value},
  title: boolean, panes: string[] }` — `vars` holds `--title-font` (when `titleFont` is a known font) and
  `--pane-font-<id>` for each known pane with a known font; `panes` the ids in `PANES` order; unknown fonts/panes are
  skipped. `<html data-title-font>` (present when `title`) and `<html data-pane-fonts="id id">`.

- [ ] **Step 1: Failing tests** — theme-apply: `fontSettingsReadsTitleAndPanels` (`{titleFont:'Bebas Neue',
  panelFonts:{queue:'Space Mono', lyrics:'Pacifico'}}` → vars `--title-font`: Bebas's stack, `--pane-font-queue`,
  `--pane-font-lyrics`; panes `['lyrics','queue']`; title true), `fontSettingsSkipsUnknowns`, `aThemeWithoutPanelFontsLeavesNone`
  (old shape → vars `{}`, panes `[]`, title false), `panesMatchThePage` (`ThemeApply.PANES` equals index.html's
  `PANE_IDS_ORDER` and the names in `ThemeFile.java`'s `PANES = list(…)`). panel-scripts (vm, like `applyCustomThemeSetsDecoOff`): `applyCustomThemeSetsFonts` (attributes +
  inline vars), `clearingACustomThemeRemovesItsFonts` (attributes and every `--title-font` / `--pane-font-*` var gone;
  then applying a theme with only `panelFonts.queue` leaves no `--pane-font-lyrics`). fonts.test: `theFontRulesCoverTitleAndEveryPane`
  — the stylesheet has, for each pane id, a rule whose selector list contains
  `html[data-custom-theme][data-pane-fonts~="<id>"] .layout-pane[data-pane-id="<id>"]`, the same with ` *`,
  ` *::before` and ` *::after`, with `font-family: var(--pane-font-<id>) !important`; and
  `html[data-custom-theme][data-title-font] .header .logo` with `font-family: var(--title-font) !important`;
  `onlyTheFontRulesUseImportant` — no other declaration in index.html's `<style>` has `font-family … !important`.
- [ ] **Step 2: Run** — expected FAIL.
- [ ] **Step 3: Implement** `PANES`, `fontSettings` in theme-apply.js; in `applyCustomTheme` set the vars with
  `setCustomProperty`, set/remove the two attributes; `clearCustomTheme` removes them and every var `fontSettings` can
  name (iterate `PANES`); add the 8 CSS rules once, after the last theme block. The creator's preview goes through
  `applyCustomTheme`, so it follows too.
- [ ] **Step 4: Run** all JS suites and the golden check; expected PASS / clean.
- [ ] **Step 5: Commit** — `themes: the panel shows title and panel fonts`.

### Task 4: Creator — title, main and panel fonts

**Files:**
- Modify: `src/main/resources/web/theme-creator.js` (state, `lookFields`, reopen, `buildValues`, actions),
  `src/main/resources/web/index.html` (the Fine-tune "Font" group ~7860 and its CSS ~6184-6196)
- Test: `src/test/js/theme-creator.test.js`, `src/test/js/panel-scripts.test.js`

**Interfaces:**
- Consumes: `ThemeApply.FONT_STACKS`, `ThemeApply.PANES` (Tasks 1, 3).
- Produces: state `titleFont: string|null`, `panelFonts: {[pane]: font}`; actions `setTitleFont(state, font|null)`,
  `setFont(state, font)` (exists), `setPanelFont(state, pane, font|null)` (null = follow main),
  `applyFontToAllPanels(state, font)`, `allPanelsFollowMain(state)`; `buildValues` writes `titleFont` (omitted when
  null) and `panelFonts` (in `PANES` order). Choosing a starting theme resets `titleFont` to null and `panelFonts` to
  `{}`; "Use colors from" leaves fonts alone.

- [ ] **Step 1: Failing tests** — `titleFontStartsAsTheStartingThemesOwn`, `setPanelFontAndFollowMain`,
  `applyFontToAllPanelsSetsEverySeven`, `allPanelsFollowMainClears`, `unknownFontsAndPanesAreIgnored`,
  `buildValuesWritesTitleAndPanelFonts`, `reopenAndSaveKeepsFonts` (a saved theme with `titleFont`, `panelFonts
  {queue:'Inter'}` and main `Inter` reopens and builds the same values — the queue entry stays), `choosingAStartingThemeResetsFonts`,
  the purity test extended to the new actions; panel-scripts: `theCreatorPreviewShowsPanelFonts` (vm: after
  `setPanelFont(queue, 'Space Mono')` the page has `data-pane-fonts="queue"`).
- [ ] **Step 2: Run** — expected FAIL.
- [ ] **Step 3: Implement** the state and actions; the UI: replace the "Font" group with a **Fonts** group:
  - **Title** — a picker button showing the current choice in its font ("Starting theme's own" in the creator's
    font); it opens an inline list of "Starting theme's own" + the 23, each written in its own font; a pick closes it.
  - **Main font** — the existing card grid (`.tc-fonts`), now 23 cards.
  - **Panels** — 7 rows (label + the same picker, choices "Main font" + the 23), then two buttons **Apply to all
    panels** (opens the same list; the pick goes to all 7) and **All follow main font**.
  - The picker list is one shared helper (`tcFontPicker(current, choices, onPick)`) in index.html; only one list is
    open at a time; Escape closes it.
- [ ] **Step 4: Run** all suites; expected PASS.
- [ ] **Step 5: Commit** — `themes: the creator picks a title font, a main font and panel fonts`.

### Task 5: Desktop — the same fonts in the app

**Files:**
- Create: `desktop/scripts/copy-fonts.js`
- Modify: `desktop/package.json` (`dev`, `build`), `desktop/src-tauri/tauri.conf.json` (`build.beforeBuildCommand`),
  `.gitignore` (`desktop/ui/fonts/`), `desktop/ui/mini-player/index.html` (lines 7-9: Google), `desktop/ui/mini-player/view.js`
  (`FONT_STACKS`), `desktop/src-tauri/src/theme.rs` (`FONTS`, the `custom_minis_know_only_the_eight_fonts…` test)
- Test: `desktop/ui/mini-player/view.test.js`, `src/test/js/fonts.test.js`, Rust tests in theme.rs

**Interfaces:**
- Consumes: `src/main/resources/web/fonts/` and `ThemeApply.FONT_STACKS` (Task 1).

- [ ] **Step 1: Failing tests** — view.test: `fontStacksMatchThePanel` (`FONT_STACKS` deep-equals theme-apply.js's);
  `aNewFontReachesTheMini` (`customVars({font:'Bebas Neue', …})['--font-family']` is Bebas's stack). fonts.test:
  `theDesktopKnowsTheSameFonts` (the names in theme.rs's `FONTS` array equal the 23); `noGoogleFontsInTheApp` (no
  `fonts.googleapis.com`/`fonts.gstatic.com` under `desktop/ui/`; mini-player index.html links `../fonts/fonts.css`).
  Rust: rename the eight-fonts test to `custom_minis_know_the_23_fonts`; an unknown font still falls back to Inter.
- [ ] **Step 2: Run** — expected FAIL.
- [ ] **Step 3: Implement** — `copy-fonts.js` (no dependencies) mirrors `../src/main/resources/web/fonts/` into
  `ui/fonts/` (delete then copy); `"dev": "node scripts/copy-fonts.js && tauri dev"`, `"build": "node
  scripts/copy-fonts.js && tauri build"`, `beforeBuildCommand: "node scripts/copy-fonts.js"` (the release workflow
  runs `tauri build` through tauri-action); the 23 stacks in view.js; `FONTS` in theme.rs. Check
  `.github/workflows/desktop-release.yml` still needs no change (the checkout is the whole repo).
- [ ] **Step 4: Run** desktop `npm run -s test:js`, `cargo test`, `node --test "src/test/js/*.test.js"`; expected PASS.
  Run `node desktop/scripts/copy-fonts.js` from `desktop/` once and confirm `ui/fonts/fonts.css` exists and is ignored by git.
- [ ] **Step 5: Commit** — `desktop: the mini-player uses the bot's 23 fonts`.

### Task 6: Patch note

- [ ] New FIRST `patch-notes.json` entry, in the file's style: id = the local date when written (`-N` if taken), title
  "Fonts for your themes", `app` "0.8.0"; items: 15 new fonts (name a few); a custom theme can set a title font; a font
  per panel with "Apply to all panels"; fonts now come from the bot itself; the mini-player uses your theme's font
  (needs the updated app, 0.8.0). `PatchNotesFileTest` + Node green → commit `patch notes: fonts for your themes`.
