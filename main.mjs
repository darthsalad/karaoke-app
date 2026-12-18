import { app, BrowserWindow, ipcMain, dialog, protocol, net } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseFile } from 'music-metadata';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PY = path.join(ROOT, 'py', '.venv', 'Scripts', 'python.exe');
const PIPELINE = path.join(ROOT, 'py', 'pipeline.py');
const MODELS = path.join(ROOT, 'py', 'models');
const SEP_MODEL = process.env.KP_SEP_MODEL || 'UVR_MDXNET_KARA_2.onnx';
const WHISPER_MODEL = process.env.KP_WHISPER || 'small';
const AUDIO_EXT = new Set(['.mp3', '.flac', '.wav', '.m4a', '.ogg', '.opus', '.aac', '.wma']);
const UA = 'KaraokeParty/0.1 (personal desktop app)';

let LIB;
let win;
const songs = new Map();

protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

// ------------------------------------------------------------------ library

const songDir = (id) => path.join(LIB, id);

async function save(song) {
  await fsp.writeFile(path.join(songDir(song.id), 'meta.json'), JSON.stringify(song, null, 2));
}

function update(song, patch, { persist = true } = {}) {
  Object.assign(song, patch);
  if (persist) save(song).catch((e) => console.error('save failed', e));
  win?.webContents.send('song:update', song);
}

async function loadLibrary() {
  await fsp.mkdir(LIB, { recursive: true });
  for (const id of await fsp.readdir(LIB)) {
    try {
      const song = JSON.parse(await fsp.readFile(path.join(LIB, id, 'meta.json'), 'utf8'));
      songs.set(song.id, song);
      if (song.status === 'working' || song.status === 'queued') {
        song.status = 'queued';
        song.stage = 'Waiting';
        enqueue(song.id);
      }
    } catch {
      /* not a song folder */
    }
  }
}

function guessFromFilename(file) {
  const base = path.basename(file, path.extname(file)).replace(/^\d{1,3}[\s.\-_]+/, '').replace(/_/g, ' ');
  const parts = base.split(/\s+[-–—]\s+/);
  return parts.length >= 2 ? { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() } : { artist: '', title: base.trim() };
}

async function collectAudio(p, out = []) {
  const st = await fsp.stat(p);
  if (st.isDirectory()) {
    for (const f of await fsp.readdir(p)) await collectAudio(path.join(p, f), out);
  } else if (AUDIO_EXT.has(path.extname(p).toLowerCase())) {
    out.push(p);
  }
  return out;
}

async function addFile(file) {
  const st = await fsp.stat(file);
  const id = crypto.createHash('sha1').update(`${path.resolve(file)}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 12);
  if (songs.has(id)) return;
  let tags = {};
  try {
    const mm = await parseFile(file, { duration: true, skipCovers: true });
    tags = { title: mm.common.title, artist: mm.common.artist, album: mm.common.album, duration: mm.format.duration };
  } catch {
    /* unreadable tags: fall back to filename */
  }
  const guess = guessFromFilename(file);
  const song = {
    id,
    src: file,
    title: tags.title || guess.title,
    artist: tags.artist || guess.artist,
    album: tags.album || '',
    duration: tags.duration || 0,
    addedAt: Date.now(),
    status: 'queued',
    stage: 'Waiting',
    progress: 0,
    error: null,
    lyrics: null,
    lyricsTried: false,
    stems: false,
    timed: false,
    offset: 0,
  };
  await fsp.mkdir(songDir(id), { recursive: true });
  songs.set(id, song);
  await save(song);
  win?.webContents.send('song:update', song);
  enqueue(id);
}

async function addPaths(paths) {
  const files = [];
  for (const p of paths) {
    try {
      await collectAudio(p, files);
    } catch (e) {
      console.error('skip', p, e.message);
    }
  }
  for (const f of files) await addFile(f).catch((e) => console.error('add failed', f, e));
  return files.length;
}

// ------------------------------------------------------------------ lyrics (LRCLIB)

function parseLrc(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
    if (!stamps.length) continue;
    const body = raw.replace(/\[[^\]]*\]/g, '').replace(/<\d+:\d+(?:[.:]\d+)?>/g, '').trim();
    for (const m of stamps) out.push({ t: Number(m[1]) * 60 + parseFloat(m[2].replace(':', '.')), text: body });
  }
  return out.sort((a, b) => a.t - b.t);
}

function plainLines(text) {
  return text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map((s) => ({ t: null, text: s }));
}

async function lrclib(pathname, params = {}) {
  const u = new URL(pathname, 'https://lrclib.net');
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  const r = await net.fetch(u.toString(), { headers: { 'User-Agent': UA } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`LRCLIB ${r.status}`);
  return r.json();
}

const cleanTitle = (t = '') =>
  t.replace(/\s*[([][^)\]]*(remaster|live|version|edit|mono|stereo|feat|ft\.|bonus|deluxe|explicit)[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+.*(remaster|version|edit|live).*$/i, '')
    .trim();

function summarize(x) {
  return {
    id: x.id,
    title: x.trackName,
    artist: x.artistName,
    album: x.albumName,
    duration: x.duration,
    synced: !!x.syncedLyrics,
    instrumental: !!x.instrumental,
    preview: (x.plainLyrics || '').split('\n').filter(Boolean).slice(0, 2).join(' / '),
  };
}

function lyricsFrom(x) {
  if (x.syncedLyrics) {
    return { source: 'lrclib', lrclibId: x.id, label: `${x.artistName} – ${x.trackName}`, synced: true, lines: parseLrc(x.syncedLyrics) };
  }
  if (x.plainLyrics) {
    return { source: 'lrclib', lrclibId: x.id, label: `${x.artistName} – ${x.trackName}`, synced: false, lines: plainLines(x.plainLyrics) };
  }
  return null;
}

async function searchRaw({ q, title, artist }) {
  const res = q ? await lrclib('/api/search', { q }) : await lrclib('/api/search', { track_name: title, artist_name: artist });
  return (res || []).filter((x) => !x.instrumental && (x.syncedLyrics || x.plainLyrics));
}

function pickBest(list, duration) {
  let best = null;
  let bestScore = -Infinity;
  for (const x of list) {
    const diff = duration ? Math.abs((x.duration || 0) - duration) : 0;
    const score = (x.syncedLyrics ? 10 : 0) + (diff <= 3 ? 6 : -diff / 5);
    if (score > bestScore) [best, bestScore] = [x, score];
  }
  return best;
}

async function autoLyrics(song) {
  const title = cleanTitle(song.title);
  let list = title ? await searchRaw({ title, artist: song.artist }) : [];
  if (!list.length) list = await searchRaw({ q: `${song.artist} ${title}`.trim() });
  const best = pickBest(list, song.duration);
  return best ? lyricsFrom(best) : null;
}

// ------------------------------------------------------------------ processing queue

const queue = [];
let running = false;
let current = null; // { id, proc }

function enqueue(id) {
  if (!queue.includes(id) && current?.id !== id) queue.push(id);
  pump();
}

async function pump() {
  if (running) return;
  const id = queue.shift();
  if (!id) return;
  running = true;
  const song = songs.get(id);
  try {
    if (song) await runJob(song);
  } catch (e) {
    if (songs.has(id)) update(song, { status: 'error', stage: 'Failed', error: String(e.message || e).slice(0, 400) });
  }
  running = false;
  pump();
}

async function runJob(song) {
  const dir = songDir(song.id);
  update(song, { status: 'working', error: null, progress: 0 });

  if (!song.lyrics && !song.lyricsTried) {
    update(song, { stage: 'Finding lyrics' });
    try {
      song.lyrics = await autoLyrics(song);
    } catch (e) {
      console.error('lyrics lookup failed', e.message);
    }
    update(song, { lyricsTried: true });
  }

  if (!song.stems) {
    update(song, { stage: 'Removing vocals', progress: 0 });
    await runPy(song, ['separate', '--input', song.src, '--out', dir, '--models', MODELS, '--model', SEP_MODEL]);
    update(song, { stems: true });
  }

  if (!song.lyrics) {
    update(song, { status: 'needs-lyrics', stage: 'No lyrics found', progress: 0 });
    return;
  }

  update(song, { stage: 'Syncing words', progress: 0 });
  const lyricsPath = path.join(dir, 'lyrics.json');
  await fsp.writeFile(lyricsPath, JSON.stringify(song.lyrics));
  await runPy(song, ['align', '--vocals', path.join(dir, 'vocals.flac'), '--lyrics', lyricsPath, '--out', path.join(dir, 'timing.json'), '--model', WHISPER_MODEL]);
  update(song, { status: 'ready', stage: 'Ready', progress: 100, timed: true });
}

function runPy(song, args) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(PY)) return reject(new Error('Python env missing (py/.venv). See README.'));
    const log = fs.createWriteStream(path.join(songDir(song.id), 'log.txt'), { flags: 'a' });
    log.write(`\n=== ${new Date().toISOString()} ${args[0]}\n`);
    const proc = spawn(PY, ['-u', PIPELINE, ...args], {
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
      windowsHide: true,
    });
    current = { id: song.id, proc };
    let jsonErr = '';
    let stderrTail = '';
    let buf = '';
    proc.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        log.write(line + '\n');
        if (!line.startsWith('{')) continue;
        try {
          const m = JSON.parse(line);
          if (m.error) jsonErr = m.error;
          const patch = {};
          if (m.stage) patch.stage = m.stage;
          if (m.progress != null) patch.progress = m.progress;
          if (Object.keys(patch).length) update(song, patch, { persist: false });
        } catch {
          /* not ours */
        }
      }
    });
    proc.stderr.on('data', (d) => {
      const s = d.toString();
      log.write(s);
      const pct = [...s.matchAll(/(\d{1,3})%\|/g)].pop();
      if (pct) update(song, { progress: Math.min(99, Number(pct[1])) }, { persist: false });
      const lines = s.split(/[\r\n]+/).map((x) => x.trim()).filter((x) => x && !/%\|/.test(x));
      if (lines.length) stderrTail = lines.at(-1);
    });
    proc.on('error', (e) => {
      current = null;
      log.end();
      reject(e);
    });
    proc.on('close', (code) => {
      current = null;
      log.end();
      if (code === 0) resolve();
      else reject(new Error(jsonErr || stderrTail || `pipeline exited with ${code}`));
    });
  });
}

// ------------------------------------------------------------------ IPC

const sorted = () => [...songs.values()].sort((a, b) => b.addedAt - a.addedAt);

function registerIpc() {
  ipcMain.handle('env:status', () => ({ python: fs.existsSync(PY) }));
  ipcMain.handle('lib:list', () => sorted());
  ipcMain.handle('lib:add', (_e, paths) => addPaths(paths));
  ipcMain.handle('lib:pick', async () => {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: [...AUDIO_EXT].map((e) => e.slice(1)) }],
    });
    return r.canceled ? 0 : addPaths(r.filePaths);
  });
  ipcMain.handle('lib:retry', (_e, id) => {
    const s = songs.get(id);
    if (!s) return;
    if (!s.lyrics) s.lyricsTried = false;
    update(s, { status: 'queued', stage: 'Waiting', error: null });
    enqueue(id);
  });
  ipcMain.handle('lib:remove', async (_e, id) => {
    const i = queue.indexOf(id);
    if (i >= 0) queue.splice(i, 1);
    if (current?.id === id) current.proc.kill();
    songs.delete(id);
    await new Promise((r) => setTimeout(r, 300));
    await fsp.rm(songDir(id), { recursive: true, force: true }).catch(() => {});
    win?.webContents.send('song:removed', id);
  });
  ipcMain.handle('song:load', async (_e, id) => {
    const song = songs.get(id);
    if (!song) throw new Error('song not found');
    const timing = JSON.parse(await fsp.readFile(path.join(songDir(id), 'timing.json'), 'utf8'));
    return { song, timing };
  });
  ipcMain.handle('song:patch', (_e, id, patch) => {
    const s = songs.get(id);
    if (!s) return;
    const allowed = {};
    if (typeof patch.offset === 'number') allowed.offset = Math.max(-5, Math.min(5, patch.offset));
    update(s, allowed);
  });
  ipcMain.handle('lyrics:search', async (_e, query) => (await searchRaw(query)).slice(0, 20).map(summarize));
  ipcMain.handle('lyrics:choose', async (_e, id, lrclibId) => {
    const s = songs.get(id);
    const x = await lrclib(`/api/get/${encodeURIComponent(lrclibId)}`);
    const lyrics = x && lyricsFrom(x);
    if (!s || !lyrics) throw new Error('Could not load those lyrics');
    update(s, { lyrics, lyricsTried: true, timed: false, status: 'queued', stage: 'Waiting', error: null });
    enqueue(id);
  });
  ipcMain.handle('lyrics:paste', (_e, id, text) => {
    const s = songs.get(id);
    if (!s) return;
    const lrc = parseLrc(text);
    const lyrics = lrc.length >= 3
      ? { source: 'manual', label: 'Pasted lyrics', synced: true, lines: lrc }
      : { source: 'manual', label: 'Pasted lyrics', synced: false, lines: plainLines(text) };
    if (!lyrics.lines.length) throw new Error('No lyrics in that text');
    update(s, { lyrics, lyricsTried: true, timed: false, status: 'queued', stage: 'Waiting', error: null });
    enqueue(id);
  });
}

// ------------------------------------------------------------------ app

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 720,
    minHeight: 520,
    backgroundColor: '#0a0612',
    title: 'Karaoke Night',
    icon: path.join(ROOT, 'assets', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#cfc3e8', height: 40 },
    // keep lyrics animating even if another window covers this one (e.g. projector setups)
    webPreferences: { preload: path.join(ROOT, 'preload.cjs'), backgroundThrottling: false },
  });
  if (process.env.KP_MUTE) win.webContents.setAudioMuted(true); // dev/testing
  win.loadFile(path.join(ROOT, 'renderer', 'index.html'));
}

// own taskbar identity so Windows shows our icon instead of grouping under electron.exe
if (process.platform === 'win32') app.setAppUserModelId('karaoke-night');

app.whenReady().then(async () => {
  LIB = path.join(app.getPath('userData'), 'library');
  protocol.handle('media', async (req) => {
    const u = new URL(req.url);
    const file = path.normalize(path.join(LIB, decodeURIComponent(u.pathname)));
    if (!file.startsWith(LIB + path.sep)) return new Response('forbidden', { status: 403 });
    const res = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(res.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    return new Response(res.body, { status: res.status, headers });
  });
  registerIpc();
  await loadLibrary();
  createWindow();
});

app.on('window-all-closed', () => {
  current?.proc.kill();
  app.quit();
});
