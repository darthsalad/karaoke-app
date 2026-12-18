"""Karaoke Party processing pipeline.

Commands (each prints JSON lines on stdout for the Electron app):
  separate --input SONG --out DIR --models DIR [--model NAME]
      -> DIR/instrumental.flac (lead vocal removed, backing vocals kept), DIR/vocals.flac (lead vocal)
  align --vocals FILE --lyrics lyrics.json --out timing.json [--model WHISPER_MODEL]
      -> word-level timing for the lyrics, aligned against the isolated lead vocal
  warmup --models DIR [--model NAME] [--whisper NAME]
      -> downloads models ahead of time so the party works offline
"""

import argparse
import bisect
import json
import logging
import os
import re
import statistics
import sys
import traceback

DEFAULT_SEP_MODEL = "UVR_MDXNET_KARA_2.onnx"
DEFAULT_WHISPER = "small"
SR = 16000  # whisper sample rate


def emit(**kw):
    sys.stdout.write(json.dumps(kw, ensure_ascii=False) + "\n")
    sys.stdout.flush()


# ---------------------------------------------------------------- separation

def make_separator(models_dir, out_dir=None):
    from audio_separator.separator import Separator

    return Separator(
        log_level=logging.WARNING,
        model_file_dir=models_dir,
        output_dir=out_dir,
        output_format="FLAC",
    )


def separate(args):
    os.makedirs(args.out, exist_ok=True)
    emit(stage="Loading separation model")
    sep = make_separator(args.models, args.out)
    sep.load_model(model_filename=args.model)
    emit(stage="Removing vocals", progress=0)
    names = {"Vocals": "vocals", "Instrumental": "instrumental", "vocals": "vocals", "instrumental": "instrumental"}
    produced = sep.separate(args.input, custom_output_names=names) or []
    for stem in ("instrumental", "vocals"):
        target = os.path.join(args.out, f"{stem}.flac")
        if os.path.exists(target):
            continue
        # some models name stems differently; fall back to "(Vocals)" / "(Instrumental)" in the filename
        match = next((p for p in produced if f"({stem})" in os.path.basename(p).lower()), None)
        if match:
            os.replace(match if os.path.isabs(match) else os.path.join(args.out, os.path.basename(match)), target)
        else:
            raise RuntimeError(f"separation finished but {stem}.flac is missing (got {produced})")
    emit(stage="Vocals removed", progress=100, done=True)


# ---------------------------------------------------------------- alignment

def compact(s):
    return re.sub(r"\s+", "", s)


def detect_language(model, audio, lines):
    """Detect sung language from ~30s of the lead vocal, starting where lyrics begin."""
    import whisper

    if re.search(r"[ऀ-ॿ]", " ".join(l["text"] for l in lines)):
        return "hi"
    first = next((l["t"] for l in lines if l.get("t") is not None), None)
    start = max(0.0, (first if first is not None else 20.0) - 1.0)
    seg = audio[int(start * SR): int((start + 30) * SR)]
    if len(seg) < SR * 5:
        seg = audio[: 30 * SR]
    mel = whisper.log_mel_spectrogram(whisper.pad_or_trim(seg), model.dims.n_mels).to(model.device)
    _, probs = model.detect_language(mel)
    return max(probs, key=probs.get)


def prepare_lines(raw_lines):
    """Drop empty/instrumental lines but keep their timestamps as end bounds for the previous line."""
    out = []
    for i, l in enumerate(raw_lines):
        text = re.sub(r"\s+", " ", l.get("text") or "").strip()
        if not text or re.fullmatch(r"[♪♫\-\.\s…*]+", text):
            continue
        nxt = None
        for later in raw_lines[i + 1:]:
            if later.get("t") is not None:
                nxt = later["t"]
                break
        out.append({"t": l.get("t"), "next": nxt, "text": text, "words": text.split(" ")})
    return out


def map_words(lines, aligned):
    """Assign aligned timestamps to our own word list via whitespace-free char offsets."""
    # aligned: list of (text, start, end)
    a_starts, a_spans = [], []
    pos = 0
    for text, s, e in aligned:
        c = compact(text)
        if not c:
            continue
        a_starts.append(pos)
        a_spans.append((pos, pos + len(c), s, e))
        pos += len(c)
    a_total = pos

    ours_total = sum(len(compact(w)) for l in lines for w in l["words"])
    if not a_spans or not ours_total:
        return False
    scale = a_total / ours_total

    def at(cpos):
        cpos = min(max(int(cpos * scale), 0), a_total - 1)
        i = bisect.bisect_right(a_starts, cpos) - 1
        return a_spans[max(i, 0)]

    pos = 0
    for l in lines:
        l["timed"] = []
        for w in l["words"]:
            n = len(compact(w))
            first, last = at(pos), at(pos + n - 1)
            l["timed"].append({"w": w, "s": first[2], "e": last[3]})
            pos += n
    return True


def interpolate_line(l, start, hard_end):
    """Spread words across a plausible line duration, weighted by length."""
    n = len(l["words"])
    dur = max(1.0, min(n * 0.45, 0.6 * n + 1.0))
    if hard_end is not None:
        dur = max(0.4, min(dur, hard_end - start - 0.1))
    weights = [max(len(w), 2) for w in l["words"]]
    total = sum(weights)
    t, timed = start, []
    for w, k in zip(l["words"], weights):
        d = dur * k / total
        timed.append({"w": w, "s": round(t, 3), "e": round(t + d, 3)})
        t += d
    l["timed"] = timed


def sanitize(lines, synced):
    """Repair alignment failures using the LRC line times when we have them."""
    repaired = 0
    offset = 0.0
    if synced:
        diffs = [l["timed"][0]["s"] - l["t"] for l in lines if l.get("timed") and l["t"] is not None]
        if diffs:
            offset = statistics.median(diffs)
            if abs(offset) > 30:  # lyrics for a different edit; don't trust offset
                offset = 0.0

    prev_end = 0.0
    for l in lines:
        timed = l.get("timed")
        bad = not timed
        if synced and not bad and l["t"] is not None:
            anchor = l["t"] + offset
            nxt = (l["next"] + offset) if l["next"] is not None else None
            if abs(timed[0]["s"] - anchor) > 2.0:
                bad = True
            elif nxt is not None and timed[-1]["s"] > nxt + 1.0:
                bad = True
            elif timed[-1]["e"] - timed[0]["s"] > 20:
                bad = True
        if bad:
            if synced and l["t"] is not None:
                interpolate_line(l, max(l["t"] + offset, prev_end), (l["next"] + offset) if l["next"] is not None else None)
                repaired += 1
            elif not timed:
                interpolate_line(l, prev_end + 0.5, None)
                repaired += 1
        # monotonic + non-zero length
        for w in l["timed"]:
            w["s"] = round(max(w["s"], prev_end), 3)
            w["e"] = round(max(w["e"], w["s"] + 0.08), 3)
            prev_end = w["s"]
        prev_end = max(prev_end, l["timed"][-1]["s"])
    return repaired, offset


def align(args):
    with open(args.lyrics, encoding="utf-8-sig") as f:
        data = json.load(f)
    lines = prepare_lines(data["lines"])
    if not lines:
        raise RuntimeError("lyrics are empty")
    synced = bool(data.get("synced")) and all(l["t"] is not None for l in lines)

    mode = "word"
    language = None
    try:
        emit(stage="Loading sync model")
        import stable_whisper
        import whisper

        model = stable_whisper.load_model(args.model, device="cpu")
        audio = whisper.load_audio(args.vocals)
        language = detect_language(model, audio, lines)
        emit(stage=f"Syncing words ({language})", progress=0)
        text = "\n".join(l["text"] for l in lines)
        result = model.align(audio, text, language=language, original_split=True, verbose=None)
        if result is None:
            raise RuntimeError("alignment returned nothing")
        aligned = [(w.word, float(w.start), float(w.end)) for w in result.all_words()]
        if not map_words(lines, aligned):
            raise RuntimeError("alignment produced no words")
    except Exception as e:  # fall back to LRC-based interpolation
        if not synced:
            raise
        emit(stage="Word sync failed, using line timing", warning=str(e))
        traceback.print_exc()
        for l in lines:
            l["timed"] = None
        mode = "interp"

    repaired, offset = sanitize(lines, synced)
    out = {
        "mode": mode,
        "language": language,
        "synced_source": synced,
        "repaired_lines": repaired,
        "lrc_offset": round(offset, 3),
        "lines": [
            {
                "text": l["text"],
                "start": l["timed"][0]["s"],
                "end": l["timed"][-1]["e"],
                "words": l["timed"],
            }
            for l in lines
        ],
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    emit(stage="Ready", progress=100, done=True, repaired=repaired, lines=len(lines), mode=mode)


# ---------------------------------------------------------------- warmup

def warmup(args):
    emit(stage=f"Downloading {args.model}")
    sep = make_separator(args.models)
    sep.load_model(model_filename=args.model)
    emit(stage=f"Downloading whisper {args.whisper}")
    import stable_whisper

    stable_whisper.load_model(args.whisper, device="cpu")
    emit(stage="Models ready", done=True)


def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("separate")
    s.add_argument("--input", required=True)
    s.add_argument("--out", required=True)
    s.add_argument("--models", required=True)
    s.add_argument("--model", default=DEFAULT_SEP_MODEL)

    a = sub.add_parser("align")
    a.add_argument("--vocals", required=True)
    a.add_argument("--lyrics", required=True)
    a.add_argument("--out", required=True)
    a.add_argument("--model", default=DEFAULT_WHISPER)

    w = sub.add_parser("warmup")
    w.add_argument("--models", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "models"))
    w.add_argument("--model", default=DEFAULT_SEP_MODEL)
    w.add_argument("--whisper", default=DEFAULT_WHISPER)

    args = p.parse_args()
    try:
        {"separate": separate, "align": align, "warmup": warmup}[args.cmd](args)
    except Exception as e:
        traceback.print_exc()
        emit(error=f"{type(e).__name__}: {e}")
        sys.exit(1)


if __name__ == "__main__":
    main()
