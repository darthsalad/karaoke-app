# Karaoke Night

A local Electron karaoke app. Drop in songs you own (MP3/FLAC/M4A/WAV), and it will:

1. remove the lead vocal (backing vocals stay, like a real karaoke track),
2. fetch lyrics from [LRCLIB](https://lrclib.net) (free, no key),
3. sync the lyrics word by word against the isolated vocal,
4. play them back with a highlight that wipes across each word.

Processing runs on the CPU: about 1 minute per song on a Ryzen 7 9700X. Process the setlist **before** the party.

## Run

```powershell
bun run start
```

## First-time setup (already done on this machine)

```powershell
winget install astral-sh.uv
cd py
uv venv --python 3.11 .venv
uv pip install --python .venv\Scripts\python.exe --index-strategy unsafe-best-match -r requirements.txt
cd ..
bun install
bun run warmup   # downloads the separation + whisper models into py/models and ~/.cache/whisper
```

`ffmpeg` must be on `PATH`. Electron downloads its binary the first time it launches.

## Icon and logo

The artwork lives in `tools/build-icons.mjs`. Edit it there, then regenerate:

```powershell
bun run icons
```

| File | Use |
| --- | --- |
| `assets/icon.svg`, `icon.png` (1024), `icon.ico` (16–256) | App icon. Sizes ≤32 px use a simplified, bolder variant. |
| `assets/mark.svg` | Mic-ball mark without background (also in `renderer/img/`). |
| `assets/logo.svg`, `logo.png` | Mark + wordmark for dark backgrounds. |
| `assets/logo-light.svg`, `logo-light.png` | Mark + wordmark for light backgrounds. |

The wordmark is outlined paths, so the SVGs render without the Monoton font installed.

## Using it

- **Add songs:** drag files or folders onto the window, or use **Add songs**. Your files are never modified; stems live in `%APPDATA%\karaoke-party\library`.
- **No lyrics found / wrong lyrics:** use **Lyrics** on the row to search LRCLIB by artist and title, or paste lyrics (plain text or LRC). Prefer results tagged *Synced* and *Length matches*.
- **Queue:** use **+ Queue** on ready songs, then **Start**. The next song starts automatically 10 s after each one ends.

### Player keys

| Key | Action |
| --- | --- |
| Space | Play / pause |
| ← / → | Seek 5 s |
| ↑ / ↓ | Guide vocal (mix the original singer back in) |
| `[` / `]` | Shift lyrics later / earlier by 0.1 s (saved per song) |
| F | Fullscreen |
| Esc | Back to songs |

## Tuning (env vars)

| Variable | Default | Notes |
| --- | --- | --- |
| `KP_SEP_MODEL` | `UVR_MDXNET_KARA_2.onnx` | Fast. For cleaner lead-vocal removal, try `mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt` (several minutes per song on CPU). |
| `KP_WHISPER` | `small` | Whisper model used for word alignment. `medium` is slower but can be more accurate for non-English songs. |
| `KP_MUTE` | unset | Mutes app audio (for testing). |

Changing the model affects only newly added songs. To reprocess a song, remove it and add it again.

## Troubleshooting

Each song folder has a `log.txt` with the full pipeline output.
