const kp = window.kp;
const $ = (s, root = document) => root.querySelector(s);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fmt = (t) => {
  t = Math.max(0, Math.floor(t || 0));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

function recall(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}
function store(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: fine */
  }
}

const state = {
  songs: new Map(),
  rows: new Map(),
  filter: '',
  queue: recall('kp.queue', []),
};

/* ================================================================ library */

const list = $('#songList');

function hue(str) {
  let h = 0;
  for (const c of str) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 360;
}

function makeRow(song) {
  const li = document.createElement('li');
  li.className = 'song';
  li.innerHTML = `
    <div class="vinyl"></div>
    <div class="meta"><div class="t"></div><div class="a"></div></div>
    <div class="state"><span class="chip"></span><div class="bar"><i></i></div></div>
    <div class="row-actions">
      <button class="btn ghost sm q" title="Add to the up-next queue">+ Queue</button>
      <button class="btn ghost sm fix">Lyrics</button>
      <button class="btn ghost sm retry">Retry</button>
      <button class="btn primary sm sing">Sing</button>
      <button class="icon-btn del" title="Remove from setlist (your file is not touched)">
        <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>`;
  $('.vinyl', li).style.setProperty('--c', `hsl(${hue(song.title + song.artist)} 90% 66%)`);
  $('.sing', li).onclick = () => openPlayer(song.id);
  $('.q', li).onclick = () => toggleQueue(song.id);
  $('.fix', li).onclick = () => openLyricsDialog(song.id);
  $('.retry', li).onclick = () => kp.retry(song.id);
  $('.del', li).onclick = () => {
    if (confirm(`Remove "${song.title}" from the setlist?`)) kp.remove(song.id);
  };
  li.addEventListener('dblclick', (e) => {
    if (!e.target.closest('button') && state.songs.get(song.id)?.status === 'ready') openPlayer(song.id);
  });
  return li;
}

function chipText(s) {
  switch (s.status) {
    case 'ready':
      return s.lyrics?.synced === false ? 'Ready · synced from plain lyrics' : 'Ready to sing';
    case 'working':
      return s.progress > 0 && s.progress < 100 ? `${s.stage} · ${Math.round(s.progress)}%` : s.stage;
    case 'needs-lyrics':
      return 'No lyrics found';
    case 'error':
      return 'Failed: hover for details';
    default:
      return 'Waiting in line';
  }
}

function paintRow(s) {
  let li = state.rows.get(s.id);
  if (!li) {
    li = makeRow(s);
    state.rows.set(s.id, li);
  }
  li.dataset.status = s.status;
  $('.t', li).textContent = s.title || 'Unknown title';
  $('.a', li).textContent = [s.artist || 'Unknown artist', s.duration ? fmt(s.duration) : ''].filter(Boolean).join(' · ');
  const chip = $('.chip', li);
  chip.textContent = chipText(s);
  chip.title = s.status === 'error' ? s.error || '' : s.lyrics?.label ? `Lyrics: ${s.lyrics.label}` : '';
  $('.bar i', li).style.setProperty('--p', `${clamp(s.progress || 0, 0, 100)}%`);
  const q = $('.q', li);
  const queued = state.queue.includes(s.id);
  q.classList.toggle('added', queued);
  q.textContent = queued ? `Queued #${state.queue.indexOf(s.id) + 1}` : '+ Queue';
  const match = !state.filter || `${s.title} ${s.artist}`.toLowerCase().includes(state.filter);
  li.classList.toggle('hidden', !match);
}

function renderLibrary() {
  const songs = [...state.songs.values()].sort((a, b) => b.addedAt - a.addedAt);
  songs.forEach((s, i) => {
    paintRow(s);
    const li = state.rows.get(s.id);
    if (list.children[i] !== li) list.insertBefore(li, list.children[i] || null);
  });
  $('#empty').classList.toggle('hidden', songs.length > 0);
  list.classList.toggle('hidden', songs.length === 0);
  const ready = songs.filter((s) => s.status === 'ready').length;
  const working = songs.filter((s) => s.status === 'working' || s.status === 'queued').length;
  const parts = [`${songs.length} song${songs.length === 1 ? '' : 's'}`, `${ready} ready`];
  if (working) parts.push(`${working} processing`);
  $('#libSummary').textContent = songs.length ? parts.join(' · ') : 'Nothing here yet.';
  renderQueue();
}

function renderQueue() {
  state.queue = state.queue.filter((id) => state.songs.get(id)?.status === 'ready');
  store('kp.queue', state.queue);
  const bar = $('#queueBar');
  bar.classList.toggle('hidden', state.queue.length === 0);
  const ol = $('#queueList');
  ol.innerHTML = '';
  state.queue.forEach((id, i) => {
    const s = state.songs.get(id);
    const li = document.createElement('li');
    li.innerHTML = `<b>${i + 1}</b><span></span><button title="Remove from queue">×</button>`;
    li.querySelector('span').textContent = s.title;
    li.querySelector('button').onclick = () => toggleQueue(id);
    ol.append(li);
  });
  for (const s of state.songs.values()) {
    const li = state.rows.get(s.id);
    if (!li) continue;
    const q = $('.q', li);
    const queued = state.queue.includes(s.id);
    q.classList.toggle('added', queued);
    q.textContent = queued ? `Queued #${state.queue.indexOf(s.id) + 1}` : '+ Queue';
  }
}

function toggleQueue(id) {
  const i = state.queue.indexOf(id);
  if (i >= 0) state.queue.splice(i, 1);
  else state.queue.push(id);
  renderQueue();
}

$('#startQueue').onclick = () => playNextInQueue();
$('#clearQueue').onclick = () => {
  state.queue = [];
  renderQueue();
};
$('#addBtn').onclick = () => kp.pick();
$('#emptyAdd').onclick = () => kp.pick();
$('#filter').addEventListener('input', (e) => {
  state.filter = e.target.value.trim().toLowerCase();
  renderLibrary();
});

kp.onUpdate((song) => {
  state.songs.set(song.id, song);
  renderLibrary();
});
kp.onRemoved((id) => {
  state.songs.delete(id);
  state.rows.get(id)?.remove();
  state.rows.delete(id);
  renderLibrary();
});

/* drag and drop anywhere */
let dragDepth = 0;
const overlay = $('#dropOverlay');
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  overlay.classList.remove('hidden');
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) overlay.classList.add('hidden');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  overlay.classList.add('hidden');
  const paths = [...e.dataTransfer.files].map((f) => kp.pathForFile(f)).filter(Boolean);
  if (paths.length) await kp.add(paths);
});

/* ================================================================ lyrics dialog */

const dlg = $('#lyricsDlg');
let dlgSongId = null;

function setTab(name) {
  dlg.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  dlg.querySelectorAll('.tab').forEach((t) => t.classList.toggle('hidden', t.dataset.tab !== name));
}
dlg.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
$('#dlgClose').onclick = () => dlg.close();

function openLyricsDialog(id) {
  const s = state.songs.get(id);
  dlgSongId = id;
  $('#dlgCurrent').textContent = s.lyrics ? `Using: ${s.lyrics.label}${s.lyrics.synced ? ' (synced)' : ' (plain)'}` : 'No lyrics yet. Search or paste them.';
  $('#dlgArtist').value = s.artist || '';
  $('#dlgTitle').value = s.title || '';
  $('#dlgText').value = '';
  $('#dlgResults').innerHTML = '';
  setTab('search');
  dlg.showModal();
  runSearch();
}

async function runSearch() {
  const artist = $('#dlgArtist').value.trim();
  const title = $('#dlgTitle').value.trim();
  const ul = $('#dlgResults');
  if (!artist && !title) return;
  ul.innerHTML = '<li class="msg">Searching…</li>';
  let results;
  try {
    results = await kp.searchLyrics(title ? { title, artist } : { q: artist });
    if (!results.length && title) results = await kp.searchLyrics({ q: `${artist} ${title}`.trim() });
  } catch (e) {
    ul.innerHTML = '';
    const li = document.createElement('li');
    li.className = 'msg';
    li.textContent = `Search failed: ${e.message}. Check the internet connection, or paste lyrics instead.`;
    ul.append(li);
    return;
  }
  const dur = state.songs.get(dlgSongId)?.duration || 0;
  ul.innerHTML = '';
  if (!results.length) {
    ul.innerHTML = '<li class="msg">Nothing found. Try a shorter title, or paste the lyrics.</li>';
    return;
  }
  results.sort((a, b) => (b.synced - a.synced) || Math.abs(a.duration - dur) - Math.abs(b.duration - dur));
  for (const r of results) {
    const li = document.createElement('li');
    const close = dur && Math.abs(r.duration - dur) <= 3;
    li.innerHTML = `<div class="r1"><span class="rt"></span>${r.synced ? '<span class="tag synced">Synced</span>' : '<span class="tag">Plain</span>'}${close ? '<span class="tag match">Length matches</span>' : ''}</div><div class="r2"></div>`;
    li.querySelector('.rt').textContent = `${r.artist} – ${r.title}`;
    li.querySelector('.r2').textContent = [r.album, fmt(r.duration), r.preview].filter(Boolean).join(' · ');
    li.onclick = async () => {
      li.style.opacity = 0.5;
      try {
        await kp.chooseLyrics(dlgSongId, r.id);
        dlg.close();
      } catch (e) {
        li.style.opacity = 1;
        alert(e.message);
      }
    };
    ul.append(li);
  }
}

$('#dlgSearchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  runSearch();
});
$('#dlgUse').onclick = async () => {
  const text = $('#dlgText').value.trim();
  if (!text) return;
  try {
    await kp.pasteLyrics(dlgSongId, text);
    dlg.close();
  } catch (e) {
    alert(e.message);
  }
};

/* ================================================================ player */

const P = {
  song: null,
  lines: [],
  bufs: null,
  nodes: [],
  playing: false,
  base: 0,
  startedAt: 0,
  dur: 0,
  focus: -1,
  raf: 0,
  beat: 0,
  token: 0,
};
let ctx;
let instGain;
let vocGain;
let analyser;
let freq;

function audio() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'playback' });
    instGain = ctx.createGain();
    vocGain = ctx.createGain();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.6;
    freq = new Uint8Array(analyser.frequencyBinCount);
    instGain.connect(ctx.destination);
    instGain.connect(analyser);
    vocGain.connect(ctx.destination);
  }
  return ctx;
}

async function decode(id, file) {
  const r = await fetch(`media://song/${id}/${file}`);
  if (!r.ok) throw new Error(`could not load ${file}`);
  return audio().decodeAudioData(await r.arrayBuffer());
}

const now = () => (P.playing ? ctx.currentTime - P.startedAt : P.base);
const lyricTime = () => now() - (ctx?.outputLatency || 0) - (ctx?.baseLatency || 0) + (P.song?.offset || 0);

function stopNodes() {
  for (const n of P.nodes) {
    n.onended = null;
    try {
      n.stop();
    } catch {
      /* already stopped */
    }
  }
  P.nodes = [];
}

function play() {
  if (P.playing || !P.bufs) return;
  audio().resume();
  if (P.base >= P.dur - 0.2) P.base = 0;
  const off = P.base;
  P.nodes = [
    [P.bufs.inst, instGain],
    [P.bufs.voc, vocGain],
  ].map(([buf, gain]) => {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(gain);
    src.start(0, off);
    return src;
  });
  P.nodes[0].onended = () => {
    if (P.playing) finish();
  };
  P.startedAt = ctx.currentTime - off;
  P.playing = true;
  document.body.classList.add('playing');
  $('#endCard').classList.add('hidden');
  nudgeIdle();
}

function pause() {
  if (!P.playing) return;
  P.base = now();
  stopNodes();
  P.playing = false;
  document.body.classList.remove('playing');
  document.body.classList.remove('idle');
}

function seek(t) {
  const was = P.playing;
  if (was) {
    stopNodes();
    P.playing = false;
  }
  P.base = clamp(t, 0, P.dur);
  P.focus = -1;
  if (was) play();
}

function setVox(v) {
  v = clamp(v, 0, 100);
  const el = $('#vox');
  el.value = v;
  el.style.setProperty('--v', `${v}%`);
  if (vocGain) vocGain.gain.value = (v / 100) ** 1.5;
  store('kp.vox', v);
}

function buildLyrics(timing) {
  const track = $('#track');
  track.innerHTML = '';
  P.lines = timing.lines.map((l) => {
    const div = document.createElement('div');
    div.className = 'line';
    const words = l.words.map((w, j) => {
      const span = document.createElement('span');
      span.className = 'w';
      span.textContent = w.w;
      div.append(span);
      if (j < l.words.length - 1) div.append(' ');
      return { el: span, s: w.s, e: w.e, p: -1 };
    });
    track.append(div);
    return { el: div, start: l.start, end: l.end, words };
  });
  P.focus = -1;
}

function setWord(w, p) {
  if (Math.abs(p - w.p) < 0.004) return;
  w.p = p;
  w.el.style.setProperty('--p', p.toFixed(3));
}

function setFocus(i) {
  P.focus = i;
  P.lines.forEach((l, k) => {
    l.el.classList.toggle('on', k === i);
    l.el.classList.toggle('past', k < i);
    if (k < i - 1) l.words.forEach((w) => setWord(w, 1));
    if (k > i + 1) l.words.forEach((w) => setWord(w, 0));
  });
  centerLine();
}

function centerLine() {
  const l = P.lines[P.focus];
  if (!l) return;
  const stage = $('#stage');
  const y = stage.clientHeight * 0.44 - (l.el.offsetTop + l.el.offsetHeight / 2);
  $('#track').style.transform = `translateY(${y}px)`;
}
window.addEventListener('resize', centerLine);

function lastStartedLine(t) {
  let lo = 0;
  let hi = P.lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (P.lines[mid].start <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

function frame() {
  P.raf = requestAnimationFrame(frame);
  const t = now();
  $('#tCur').textContent = fmt(t);
  if (!seeking) {
    const seekEl = $('#seek');
    seekEl.value = P.dur ? (t / P.dur) * 1000 : 0;
    seekEl.style.setProperty('--v', `${P.dur ? (t / P.dur) * 100 : 0}%`);
  }

  const L = P.lines;
  if (L.length) {
    const lt = lyricTime();
    const i = lastStartedLine(lt);
    let focus = i < 0 ? 0 : i;
    if (i >= 0 && i + 1 < L.length && lt > L[i].end + 0.4 && L[i + 1].start - lt < 2.5) focus = i + 1;
    if (focus !== P.focus) setFocus(focus);
    for (let k = focus - 1; k <= focus + 1; k++) {
      const line = L[k];
      if (!line) continue;
      for (const w of line.words) setWord(w, clamp((lt - w.s) / Math.max(0.05, w.e - w.s), 0, 1));
    }
    // countdown dots before a line that follows a long gap
    const next = L[i + 1];
    const gapStart = i >= 0 ? L[i].end : 0;
    let n = 0;
    if (next && next.start - gapStart >= 5) {
      const rem = next.start - lt;
      if (rem > 0 && rem <= 3) n = Math.ceil(rem);
    }
    const cd = $('#countdown');
    if (cd.dataset.n !== String(n)) cd.dataset.n = n;
  }

  // subtle bass-reactive glow
  if (analyser && P.playing) {
    analyser.getByteFrequencyData(freq);
    let sum = 0;
    for (let b = 1; b < 7; b++) sum += freq[b];
    const v = clamp((sum / 6 / 255 - 0.45) * 2.2, 0, 1);
    P.beat = Math.max(v, P.beat * 0.9);
  } else {
    P.beat *= 0.9;
  }
  document.documentElement.style.setProperty('--beat', P.beat.toFixed(3));
}

async function openPlayer(id) {
  const token = ++P.token;
  pause();
  stopNodes();
  P.bufs = null;
  P.base = 0;
  $('#library').classList.add('hidden');
  $('#player').classList.remove('hidden');
  document.body.classList.add('in-player');
  $('#endCard').classList.add('hidden');
  $('#loading').classList.remove('hidden');
  $('#track').innerHTML = '';
  try {
    const { song, timing } = await kp.load(id);
    if (token !== P.token) return;
    P.song = song;
    $('#pTitle').textContent = song.title;
    $('#pArtist').textContent = song.artist;
    const [inst, voc] = await Promise.all([decode(id, 'instrumental.flac'), decode(id, 'vocals.flac')]);
    if (token !== P.token) return;
    P.bufs = { inst, voc };
    P.dur = inst.duration;
    $('#tDur').textContent = fmt(P.dur);
    buildLyrics(timing);
    $('#loading').classList.add('hidden');
    setVox(recall('kp.vox', 0));
    cancelAnimationFrame(P.raf);
    frame();
    requestAnimationFrame(() => setFocus(0));
    play();
  } catch (e) {
    $('#loading').textContent = `Couldn't load this song: ${e.message}`;
  }
}

function closePlayer() {
  P.token++;
  pause();
  stopNodes();
  cancelAnimationFrame(P.raf);
  clearInterval(endTimer);
  P.bufs = null;
  if (document.fullscreenElement) document.exitFullscreen();
  document.body.classList.remove('in-player', 'idle', 'playing');
  document.documentElement.style.setProperty('--beat', 0);
  $('#player').classList.add('hidden');
  $('#library').classList.remove('hidden');
}

let endTimer;
function finish() {
  P.playing = false;
  P.base = P.dur;
  stopNodes();
  document.body.classList.remove('playing', 'idle');
  const next = state.queue.map((id) => state.songs.get(id)).find((s) => s && s.status === 'ready');
  const lines = ['Nailed it.', 'Encore!', 'Legendary.', 'The crowd goes wild.', 'Absolute banger.'];
  $('#endTitle').textContent = lines[Math.floor(Math.random() * lines.length)];
  $('#endPlayNext').classList.toggle('hidden', !next);
  clearInterval(endTimer);
  if (next) {
    let n = 10;
    const tick = () => {
      $('#endNext').textContent = `Up next: ${next.title} by ${next.artist || 'someone'}, starting in ${n}s`;
      if (n-- <= 0) {
        clearInterval(endTimer);
        playNextInQueue();
      }
    };
    tick();
    endTimer = setInterval(tick, 1000);
  } else {
    $('#endNext').textContent = 'Queue is empty. Pick the next banger.';
  }
  $('#endCard').classList.remove('hidden');
}

function playNextInQueue() {
  clearInterval(endTimer);
  const id = state.queue.shift();
  renderQueue();
  if (id) openPlayer(id);
}

$('#endPlayNext').onclick = () => playNextInQueue();
$('#endReplay').onclick = () => {
  clearInterval(endTimer);
  seek(0);
  play();
};
$('#endBack').onclick = closePlayer;
$('#backBtn').onclick = closePlayer;
$('#playBtn').onclick = () => (P.playing ? pause() : play());
$('#vox').addEventListener('input', (e) => setVox(Number(e.target.value)));
$('#fsBtn').onclick = toggleFullscreen;

let seeking = false;
const seekEl = $('#seek');
seekEl.addEventListener('input', () => {
  seeking = true;
  seekEl.style.setProperty('--v', `${seekEl.value / 10}%`);
  $('#tCur').textContent = fmt((seekEl.value / 1000) * P.dur);
});
seekEl.addEventListener('change', () => {
  seeking = false;
  seek((seekEl.value / 1000) * P.dur);
});

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen();
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1400);
}

function nudgeOffset(delta) {
  if (!P.song) return;
  P.song.offset = Math.round(clamp((P.song.offset || 0) + delta, -5, 5) * 10) / 10;
  kp.patch(P.song.id, { offset: P.song.offset });
  const v = P.song.offset;
  toast(v === 0 ? 'Lyrics sync: original' : `Lyrics ${v > 0 ? 'earlier' : 'later'} by ${Math.abs(v).toFixed(1)}s`);
}

let idleTimer;
function nudgeIdle() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (P.playing && !$('#player').classList.contains('hidden')) document.body.classList.add('idle');
  }, 2600);
}
window.addEventListener('mousemove', nudgeIdle);

window.addEventListener('keydown', (e) => {
  if ($('#player').classList.contains('hidden') || dlg.open) return;
  if (e.target instanceof Element && e.target.matches('input[type=search], input:not([type]), textarea')) return;
  const keys = {
    ' ': () => (P.playing ? pause() : play()),
    ArrowLeft: () => seek(now() - 5),
    ArrowRight: () => seek(now() + 5),
    ArrowUp: () => {
      setVox(Number($('#vox').value) + 10);
      toast(`Guide vocal ${$('#vox').value}%`);
    },
    ArrowDown: () => {
      setVox(Number($('#vox').value) - 10);
      toast(`Guide vocal ${$('#vox').value}%`);
    },
    '[': () => nudgeOffset(-0.1),
    ']': () => nudgeOffset(0.1),
    f: toggleFullscreen,
    F: toggleFullscreen,
    Escape: () => {
      if (!document.fullscreenElement) closePlayer();
    },
  };
  const fn = keys[e.key];
  if (fn) {
    e.preventDefault();
    fn();
    nudgeIdle();
  }
});

/* ================================================================ boot */

(async () => {
  const env = await kp.envStatus();
  $('#setupWarn').classList.toggle('hidden', env.python);
  for (const s of await kp.list()) state.songs.set(s.id, s);
  renderLibrary();
})();
