# Theme fonts: more fonts, a title font and a font per panel — Design

Decided with Fred (2026-10-20). Fonts are part of **custom themes** (not a personal setting), the font files **ship inside
the bot** (no Google Fonts), and the **mini-player gets the new fonts in a desktop release** (0.8.0).

## 1. Today

- A custom theme has one `font`, one of 8 (`ThemeFile.FONTS`: Inter, DM Sans, Outfit, Syne, Fraunces, IBM Plex Mono,
  Noto Sans JP, Shippori Mincho). The panel sets it as `--font-family`; the same list is in `theme-apply.js`
  (`FONT_STACKS`), `desktop/ui/mini-player/view.js` (`FONT_STACKS`) and `desktop/src-tauri/src/theme.rs` (`FONTS`;
  an unknown font falls back to Inter in both the Rust and the JS side).
- Fonts load from Google Fonts: six `@import`s in `index.html`, a `<link>` in `mini-preview.html` and in the
  mini-player's `index.html`.
- Built-in themes also set fonts of their own on some text (Revival's serif headings, Victory's Syne song title, Sumi's
  Shippori Mincho headings, Cipher/Signal's IBM Plex Mono parts, Steel's monospace numbers). A custom theme keeps those
  today: its `font` only changes `--font-family`.
- The header's title is `.header .logo` ("Clout Kings Music Bot", top left). The 7 panels are
  `.layout-pane[data-pane-id=…]`: `lyrics` (Lyrics), `now-playing` (Now Playing), `add-music` (Add Music), `history`
  (History), `frequent` (Most played), `playlists` (Playlists), `queue` (Queue).

## 2. Fonts

The 8 fonts stay and 15 join them, 23 in all, in this order (the creator's pickers show them in it):

| Kind | Fonts |
|---|---|
| Today's 8 | Inter, DM Sans, Outfit, Syne, Fraunces, IBM Plex Mono, Noto Sans JP, Shippori Mincho |
| Clean sans | Poppins, Montserrat, Space Grotesk, Manrope, Rubik |
| Display | Bebas Neue, Bungee, Righteous, Orbitron |
| Hand-written | Permanent Marker, Pacifico |
| Serif | Playfair Display, Cinzel |
| Retro and mono | Press Start 2P, Space Mono |

- Each font has a CSS stack with sensible fallbacks (sans → `'Inter', -apple-system, BlinkMacSystemFont, sans-serif`;
  serif → `Georgia, 'Times New Roman', serif`; mono → `ui-monospace, 'Cascadia Code', 'Consolas', monospace`; hand-written
  and display → their kind's fallback). Noto Sans JP's stack adds `'Yu Gothic', 'Hiragino Sans'` and Shippori Mincho's
  `'Yu Mincho', 'Hiragino Mincho ProN'` before the generic family, so Japanese text uses the computer's Japanese font.
- Every font is offered for every choice (title, main, panels); readability is the creator's call.

## 3. Font files

- A script (`scripts/fonts.js`, run by hand, not at build) downloads each font once from Google Fonts' open-source
  releases as `woff2`, the `latin`, `latin-ext`, `vietnamese`, `cyrillic`, `cyrillic-ext`, `greek` and `greek-ext`
  subsets wherever Google offers them for a font (every font has `latin`; a font without one of the others simply
  doesn't get it; no Japanese subsets, see §2's system Japanese fonts), in the weights the panel uses (400, 500, 600,
  700, plus 300 and 800 where a theme uses them today; one file per subset when the font is variable; its single
  weight for single-weight fonts such as Bebas Neue, Bungee, Righteous, Pacifico, Permanent Marker, Press Start 2P).
  It writes `src/main/resources/web/fonts/<font-id>/…woff2`, each font's licence (`OFL.txt`) next to its files, and
  one stylesheet `src/main/resources/web/fonts/fonts.css` of `@font-face` rules (`font-display: swap`, the subsets'
  `unicode-range`, so a browser fetches a Vietnamese, Cyrillic or Greek file only when such text is on screen). The
  files are committed; a deploy carries them in the jar (about 2 MB).
- The panel, the creator's mini preview and the mini-player load `fonts.css` instead of Google: no
  `fonts.googleapis.com` / `fonts.gstatic.com` reference remains anywhere. Browsers fetch a font file only when text on
  screen uses it; the creator's pickers show each font name in its own face, which fetches them once.

## 4. A theme's fonts

- **Main font** (`font`, as today, now any of the 23): everything that has no choice of its own — the header's
  controls, menus, dialogs, and every panel that follows it. Panels that follow the main font keep the starting theme's
  own font touches (Revival's serif headings, Victory's Syne title, …), exactly as today.
- **Title font** (`titleFont`, new, optional): the font of `.header .logo`. Absent = "Starting theme's own" (today's
  look); otherwise one of the 23.
- **Panel fonts** (`panelFonts`, new, optional): `{ "<pane id>": "<font>" }` for the panels that differ; a panel not
  listed follows the main font. A panel with a font of its own uses it for **all** its text, the starting theme's font
  touches inside it included.
- **Server** (`ThemeFile`, `ThemeRoutes`): `titleFont` must be one of the 23 when present; `panelFonts` must be an
  object whose keys are the 7 pane ids and whose values are among the 23 (anything else is refused with a 400, like
  other bad values). A panel given the same font as the main font keeps it as its own (all its text in it, the
  starting theme's touches included); only "Main font" in the picker means "follow". Themes saved before this have neither
  field and look as they do today; they are written in the new form on their next save. The API always sends
  `panelFonts` (`{}` when no panel has a font of its own) and leaves `titleFont` out when it is absent ("Starting
  theme's own"); clients read a missing `titleFont` as absent.
- **Mini-player version**: uses the main font (`font`), as today.

## 5. Creator

The Fine-tune step's single font list becomes a **Fonts** section:

- **Title**: a picker — "Starting theme's own" and the 23 fonts.
- **Main font**: a picker of the 23 fonts.
- **Panels**: 7 rows (Lyrics, Now Playing, Add Music, History, Most played, Playlists, Queue), each a picker of
  "Main font" and the 23 fonts; under them **"Apply to all panels"** (pick one font, every panel gets it) and **"All
  follow main font"** (clears them).
- Each font's name in the pickers is written in that font. The page behind the creator follows every pick live, as it
  does for colours and decorations, and leaving the creator puts the page's own theme back.
- Editing a theme reopens it with its title, main and panel fonts.

## 6. Mini-player (desktop 0.8.0)

- The desktop build copies `src/main/resources/web/fonts/` into the app's UI files (a copy step Tauri runs before
  every `tauri dev` and `tauri build`, `npm run dev` and the release build included; the copy isn't committed), and
  the mini-player loads its `fonts.css`.
- `view.js` `FONT_STACKS` and `theme.rs` `FONTS` know all 23; a custom version uses its theme's main font.
- A 0.7.0 app shows Inter for a font it doesn't know (both its Rust and its JS side already fall back), so a new bot
  breaks nothing there. "Match the panel" passes the panel's font stack as today.

## 7. Testing

- **One list**: the 23 fonts (names, order) are the same in `ThemeFile.FONTS`, `theme-apply.js`, the creator,
  `view.js` and `theme.rs`; the stacks are the same in `theme-apply.js` and `view.js`. Every font has `@font-face`
  rules in `fonts.css`, every file a rule names exists, every font folder has its `OFL.txt`, and no Google Fonts URL is
  left in the panel, `mini-preview.html` or the mini-player.
- **Server**: unknown fonts and pane ids refused; old theme files read and
  re-save unchanged in look; a round trip keeps title and panel fonts; the 0.7.0 app's reading rules still hold for the
  API output (the existing test, extended to themes with the new fields).
- **Creator**: title / main / panel pickers, "Apply to all panels", "All follow main font", reopening a theme with
  its fonts, the live preview and the restore on leaving.
- **Look**: on each of the 17 starting themes, a panel with its own font computes that font on every text element
  inside it (the starting theme's font touches included) and a panel following the main font computes exactly what it
  does today; the title font reaches `.logo`; the golden colour and shape checks stay clean (built-in themes
  unchanged).
- **By eye**: the controller in the preview, then Fred on the real panel.

## 8. Shipping

Branch `theme-fonts`. The bot deploys first (safe with 0.7.0 apps), then desktop 0.8.0. Patch note entry for both
("Fonts for your themes", app 0.8.0).
