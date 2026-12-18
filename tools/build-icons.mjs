// Generates every brand asset from the artwork below.
//   bun tools/build-icons.mjs
// Outputs:
//   assets/icon.svg, assets/icon.png (1024), assets/icon.ico (16-256)  app icon
//   assets/mark.svg, renderer/img/mark.svg                            mic-ball mark, no background
//   assets/logo.svg, assets/logo.png                                  mark + "Karaoke Night" wordmark (outlined text)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import pngToIco from 'png-to-ico';
import opentype from 'opentype.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = (...p) => path.join(ROOT, ...p);
fs.mkdirSync(out('assets'), { recursive: true });
fs.mkdirSync(out('renderer', 'img'), { recursive: true });

const PINK = '#ff4fd8';
const VIOLET = '#9b5cff';
const CYAN = '#46e6ff';
const GOLD = '#ffcf6b';

// ---------------------------------------------------------------- artwork (512 space)

const CX = 256;
const CY = 200;
const R = 122;
const rad = (d) => (d * Math.PI) / 180;
const f = (n) => +n.toFixed(1);

function sparkle(x, y, s) {
  return `M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z`;
}

// mirror-ball facets: orthographic sphere -> latitudes are straight lines, meridians are ellipses
const facetLines = (lats) =>
  lats
    .map((a) => {
      const y = CY + R * Math.sin(rad(a));
      const h = R * Math.cos(rad(a));
      return `M${f(CX - h)} ${f(y)}H${f(CX + h)}`;
    })
    .join('');
const facetEllipses = (mers) =>
  mers.map((a) => `<ellipse cx="${CX}" cy="${CY}" rx="${f(R * Math.sin(rad(a)))}" ry="${R}"/>`).join('');

const defs = `
  <radialGradient id="kn-ball" cx="0.38" cy="0.3" r="0.78">
    <stop offset="0" stop-color="#ffffff"/>
    <stop offset="0.2" stop-color="#e8e2f4"/>
    <stop offset="0.52" stop-color="#a99fc4"/>
    <stop offset="0.82" stop-color="#564b74"/>
    <stop offset="1" stop-color="#2a2240"/>
  </radialGradient>
  <radialGradient id="kn-pinkwash" cx="0.82" cy="0.8" r="0.7">
    <stop offset="0" stop-color="${PINK}" stop-opacity="0.65"/>
    <stop offset="1" stop-color="${PINK}" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="kn-cyanwash" cx="0.12" cy="0.72" r="0.6">
    <stop offset="0" stop-color="${CYAN}" stop-opacity="0.45"/>
    <stop offset="1" stop-color="${CYAN}" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="kn-handle" x1="0" x2="1" y1="0" y2="0">
    <stop offset="0" stop-color="#3a3058"/>
    <stop offset="0.36" stop-color="#9284b8"/>
    <stop offset="0.62" stop-color="#55487a"/>
    <stop offset="1" stop-color="#2a2140"/>
  </linearGradient>
  <linearGradient id="kn-collar" x1="0" x2="1" y1="0" y2="0">
    <stop offset="0" stop-color="${PINK}"/>
    <stop offset="1" stop-color="${VIOLET}"/>
  </linearGradient>
  <clipPath id="kn-clip"><circle cx="${CX}" cy="${CY}" r="${R}"/></clipPath>`;

// small = simplified for 16-32px: fewer, bolder facets, chunkier handle, no outer sparkles
function makeMark({ small = false } = {}) {
  const lats = small ? [-42, 0, 42] : [-60, -40, -20, 0, 20, 40, 60];
  const mers = small ? [58] : [20, 40, 60, 80];
  const handle = small
    ? 'M206 312H306L288 440Q285 462 256 462Q227 462 224 440Z'
    : 'M216 314H296L279 438Q277 456 256 456Q235 456 233 438Z';
  return `
  <path d="${handle}" fill="url(#kn-handle)" stroke="#ffffff" stroke-opacity="0.14" stroke-width="3"/>
  ${small ? '' : '<path d="M244 334L240 440" stroke="#ffffff" stroke-opacity="0.3" stroke-width="5" stroke-linecap="round"/>'}
  <rect x="${small ? 196 : 204}" y="300" width="${small ? 120 : 104}" height="${small ? 36 : 30}" rx="12" fill="url(#kn-collar)"/>
  ${small ? '' : '<rect x="212" y="306" width="62" height="5" rx="2.5" fill="#ffffff" fill-opacity="0.35"/>'}
  <circle cx="${CX}" cy="${CY}" r="${R}" fill="url(#kn-ball)"/>
  <circle cx="${CX}" cy="${CY}" r="${R}" fill="url(#kn-pinkwash)"/>
  <circle cx="${CX}" cy="${CY}" r="${R}" fill="url(#kn-cyanwash)"/>
  <g clip-path="url(#kn-clip)" fill="none" stroke="#1d1430" stroke-opacity="${small ? 0.55 : 0.4}" stroke-width="${small ? 10 : 3.5}">
    <path d="${facetLines(lats)}M${CX} ${CY - R}V${CY + R}"/>
    ${facetEllipses(mers)}
  </g>
  <circle cx="${CX}" cy="${CY}" r="${R - 1.5}" fill="none" stroke="#ffffff" stroke-opacity="0.28" stroke-width="3"/>
  <path d="${sparkle(208, 148, small ? 50 : 40)}" fill="#ffffff"/>
  ${small ? '' : `<path d="${sparkle(394, 104, 26)}" fill="${GOLD}"/><path d="${sparkle(118, 318, 15)}" fill="${CYAN}"/>`}`;
}
const mark = makeMark();

const iconSvgFor = ({ small = false } = {}) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>${defs}
    <radialGradient id="kn-bg" cx="0.5" cy="0.32" r="0.8">
      <stop offset="0" stop-color="#2c1249"/>
      <stop offset="0.7" stop-color="#0d0718"/>
    </radialGradient>
    <radialGradient id="kn-glow-p" cx="0.1" cy="0.95" r="0.6">
      <stop offset="0" stop-color="${PINK}" stop-opacity="0.38"/>
      <stop offset="1" stop-color="${PINK}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="kn-glow-c" cx="0.95" cy="0.1" r="0.55">
      <stop offset="0" stop-color="${CYAN}" stop-opacity="0.22"/>
      <stop offset="1" stop-color="${CYAN}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#kn-bg)"/>
  <rect width="512" height="512" rx="112" fill="url(#kn-glow-p)"/>
  <rect width="512" height="512" rx="112" fill="url(#kn-glow-c)"/>
  <rect x="2" y="2" width="508" height="508" rx="110" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="4"/>
  ${small ? `<g transform="translate(256 262) scale(1.14) translate(-256 -262)">${makeMark({ small })}</g>` : mark}
</svg>`;
const iconSvg = iconSvgFor();
const iconSvgSmall = iconSvgFor({ small: true });

const MARK_BOX = { x: 96, y: 60, w: 330, h: 404 };
const markSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_BOX.x} ${MARK_BOX.y} ${MARK_BOX.w} ${MARK_BOX.h}">
  <defs>${defs}</defs>${mark}
</svg>`;

// ---------------------------------------------------------------- wordmark (outlined, no font needed)

const fontBuf = fs.readFileSync(out('renderer', 'fonts', 'Monoton-Regular.ttf'));
const font = opentype.parse(fontBuf.buffer.slice(fontBuf.byteOffset, fontBuf.byteOffset + fontBuf.byteLength));
const FONT_SIZE = 150;
const space = FONT_SIZE * 0.32; // Monoton's own space is too tight for a lockup
const p1 = font.getPath('Karaoke', 0, 0, FONT_SIZE);
const p2 = font.getPath('Night', font.getAdvanceWidth('Karaoke', FONT_SIZE) + space, 0, FONT_SIZE);
const textPath = new opentype.Path();
textPath.extend(p1);
textPath.extend(p2);
const tb = textPath.getBoundingBox();
const markH = 360;
const markW = (MARK_BOX.w / MARK_BOX.h) * markH;
const gap = 48;
const pad = 24;
const textH = tb.y2 - tb.y1;
const H = markH + pad * 2;
const textX = pad + markW + gap - tb.x1;
const textY = H / 2 - (tb.y1 + textH / 2);
const W = Math.ceil(pad + markW + gap + (tb.x2 - tb.x1) + pad);
// light = for white/light backgrounds: deeper gradient so the thin Monoton strokes stay readable
const logoSvgFor = ({ light = false } = {}) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">
  <defs>${defs}
    <linearGradient id="kn-word" x1="${textX + tb.x1}" x2="${textX + tb.x2}" y1="0" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="${light ? '#e0189f' : PINK}"/>
      <stop offset="0.55" stop-color="${light ? '#7a2fe0' : GOLD}"/>
      <stop offset="1" stop-color="${light ? '#0a8fae' : CYAN}"/>
    </linearGradient>
  </defs>
  <svg x="${pad}" y="${pad}" width="${f(markW)}" height="${markH}" viewBox="${MARK_BOX.x} ${MARK_BOX.y} ${MARK_BOX.w} ${MARK_BOX.h}">${mark}</svg>
  <path transform="translate(${f(textX)} ${f(textY)})" fill="url(#kn-word)" d="${textPath.toPathData(2)}"/>
</svg>`;
const logoSvg = logoSvgFor();
const logoSvgLight = logoSvgFor({ light: true });

// ---------------------------------------------------------------- write + render

const render = (svg, width) => new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();

fs.writeFileSync(out('assets', 'icon.svg'), iconSvg);
fs.writeFileSync(out('assets', 'mark.svg'), markSvg);
fs.writeFileSync(out('renderer', 'img', 'mark.svg'), markSvg);
fs.writeFileSync(out('assets', 'logo.svg'), logoSvg);
fs.writeFileSync(out('assets', 'logo-light.svg'), logoSvgLight);
fs.writeFileSync(out('assets', 'icon.png'), render(iconSvg, 1024));
fs.writeFileSync(out('assets', 'logo.png'), render(logoSvg, 2000));
fs.writeFileSync(out('assets', 'logo-light.png'), render(logoSvgLight, 2000));
const sizedIcon = (s) => render(s <= 32 ? iconSvgSmall : iconSvg, s);
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
fs.writeFileSync(out('assets', 'icon.ico'), await pngToIco(icoSizes.map(sizedIcon)));
console.log('icons written to assets/ and renderer/img/');
