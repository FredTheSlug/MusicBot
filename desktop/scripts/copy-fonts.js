#!/usr/bin/env node
'use strict';
/*
 * Copies the fonts the bot serves (src/main/resources/web/fonts/: fonts.css, a folder of woff2 files per font and each
 * font's licence) into the app's own files, desktop/ui/fonts/, where the mini-player loads ../fonts/fonts.css. The copy
 * is generated, not committed (.gitignore): `npm run dev`, `npm run build` and tauri build's beforeBuildCommand (the
 * release workflow's tauri-action) run this first. It deletes the old copy and copies the folder whole, so running it
 * twice leaves the same files, and a font the bot dropped goes from the app too. It writes desktop/ui/fonts/ and
 * nowhere else. No dependencies; works from any directory.
 *
 *   node scripts/copy-fonts.js        (from desktop/)
 */
const fs = require('node:fs');
const path = require('node:path');

const DESKTOP = path.resolve(__dirname, '..');
/** The bot's fonts, in the same checkout. */
const SOURCE = path.resolve(DESKTOP, '..', 'src', 'main', 'resources', 'web', 'fonts');
/** The app's copy: the only folder this script deletes or writes. */
const TARGET = path.join(DESKTOP, 'ui', 'fonts');

/** Copies the files and folders in from into the new folder to (not there yet); the number of files copied. */
function copyTree(from, to) {
  fs.mkdirSync(to);
  let files = 0;
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) files += copyTree(src, dest);
    else if (entry.isFile()) {
      fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
      files++;
    } else throw new Error(src + ' is neither a file nor a folder');
  }
  return files;
}

/**
 * Replaces target (which must be TARGET, desktop/ui/fonts) with a copy of source; the number of files copied. Throws,
 * having touched nothing, when target is anything else, when it is there but isn't a plain folder (a link, a junction,
 * a file), or when source has no fonts.css.
 */
function copyFonts(source, target) {
  const dest = path.resolve(target);
  if (dest !== TARGET) throw new Error('it writes ' + TARGET + ' only, not ' + dest);
  const from = path.resolve(source);
  if (!fs.existsSync(path.join(from, 'fonts.css'))) {
    throw new Error('no fonts.css in ' + from + ": the bot's fonts are missing (a full checkout has them)");
  }
  let old = null;
  try {
    old = fs.lstatSync(dest);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  if (old && !old.isDirectory()) throw new Error(dest + " is there but isn't a folder (a link or a file): delete it first");
  // a plain folder: its files and folders go with it (a link inside it is removed, never followed); retried, as on
  // Windows an open handle (a running tauri dev, an explorer window) can make one try fail with EBUSY or EPERM
  if (old) fs.rmSync(dest, { recursive: true, maxRetries: 5, retryDelay: 100 });
  return copyTree(from, dest);
}

if (require.main === module) {
  try {
    const files = copyFonts(SOURCE, TARGET);
    console.log('copy-fonts: ' + files + ' files from ' + path.relative(DESKTOP, SOURCE) + ' to '
      + path.relative(DESKTOP, TARGET));
  } catch (e) {
    console.error('copy-fonts: ' + e.message);
    process.exit(1);
  }
}

module.exports = { SOURCE, TARGET, copyFonts };
