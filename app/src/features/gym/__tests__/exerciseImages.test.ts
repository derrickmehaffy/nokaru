/**
 * The exercise drawings' CI check (assets/exercises): every file has a row in images.json, every
 * row's frames exist, index.ts is generated from images.json, and each row carries its source and
 * licence (memo 29's fields). The lookup maps each imageId to its two frames, and the credit
 * line for Settings › Open-source licences comes from the rows.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { EXERCISE_LIBRARY } from '@nokaru/shared';

import { EXERCISE_IMAGE_FILES } from '../../../../assets/exercises';
import { DRAWINGS } from '../drawings';
import { exerciseFrames, IMAGE_ROWS, imageCredits, imageSourceFor } from '../images';

const DIR = path.resolve(__dirname, '../../../../assets/exercises');
const OWN = new Set(['images.json', 'index.ts', 'sources.json']);
const libraryIds = new Set(JSON.stringify(EXERCISE_LIBRARY).match(/"imageId":"[^"]+"/g)!.map((m) => m.slice(11, -1)));

it('every file in assets/exercises has exactly one row, and every row frame exists', () => {
  const files = fs.readdirSync(DIR).filter((f) => !OWN.has(f)).sort();
  const framed = IMAGE_ROWS.flatMap((r) => r.frames);
  expect(files.length).toBeGreaterThan(0);
  expect([...framed].sort()).toEqual(files);
  for (const f of files) expect([f, /\.(webp|svg)$/.test(f)]).toEqual([f, true]);
});

it('index.ts is generated from images.json (npm run images:index)', () => {
  execFileSync(process.execPath, [path.resolve(__dirname, '../../../../scripts/exercise-images-index.mjs'), '--check']);
  const frames = IMAGE_ROWS.flatMap((r) => r.frames);
  expect(Object.keys(EXERCISE_IMAGE_FILES).sort()).toEqual(frames.filter((f) => !f.endsWith('.svg')).sort());
  expect(Object.keys(DRAWINGS).sort()).toEqual(frames.filter((f) => f.endsWith('.svg')).sort());
});

it("each row has two frames, imageIds the library has (each in one row only), and its source and licence", () => {
  const seen = new Set<string>();
  for (const r of IMAGE_ROWS) {
    expect([r.id, r.frames.length, r.sourceUrl.length]).toEqual([r.id, 2, 2]);
    expect(r.imageIds.length).toBeGreaterThan(0);
    for (const id of r.imageIds) {
      expect([id, libraryIds.has(id), seen.has(id)]).toEqual([id, true, false]);
      seen.add(id);
    }
    for (const u of r.sourceUrl) expect(u).toMatch(/^https:\/\/github\.com\/everkinetic\/data\/blob\/[0-9a-f]{40}\//);
    expect(r).toMatchObject({
      source: 'everkinetic',
      author: 'Everkinetic (everkinetic.com, Greg Priday)',
      license: 'CC-BY-SA-4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
      aiAssisted: false,
    });
    expect(r.modified === false || typeof r.modified === 'string').toBe(true);
  }
});

it('the lookup gives each mapped imageId its two frames; any other imageId has none', () => {
  for (const r of IMAGE_ROWS) {
    for (const id of r.imageIds) {
      const frame = (f: string) => (f.endsWith('.svg') ? { kind: 'drawing', Drawing: DRAWINGS[f] } : { kind: 'image', source: EXERCISE_IMAGE_FILES[f] });
      expect(exerciseFrames(id)).toEqual({ start: frame(r.frames[0]), end: frame(r.frames[1]) });
      expect(imageSourceFor(id)).toBe(r.frames[0].endsWith('.svg') ? null : EXERCISE_IMAGE_FILES[r.frames[0]]);
    }
  }
  const mapped = new Set(IMAGE_ROWS.flatMap((r) => r.imageIds));
  for (const id of libraryIds) if (!mapped.has(id)) expect([id, exerciseFrames(id)]).toEqual([id, null]);
});

it('one credit line per source and licence, with the creator, source, licence and what changed', () => {
  expect(imageCredits()).toEqual([
    'Exercise drawings from Everkinetic (everkinetic.com, Greg Priday), https://github.com/everkinetic/data, licensed CC BY-SA 4.0: https://creativecommons.org/licenses/by-sa/4.0/. PNG converted to lossless WebP; SVG converted to react-native-svg elements at build time; otherwise unmodified.',
  ]);
});

it('the mapped set: 14 drawings for 15 imageIds (seated-row and cable-row share one)', () => {
  expect(IMAGE_ROWS).toHaveLength(14);
  expect(IMAGE_ROWS.find((r) => r.id === 'ek-0025')?.imageIds.sort()).toEqual(['cable-row', 'seated-row']);
  for (const id of ['leg-press', 'chest-press', 'seated-row', 'lat-pulldown', 'seated-leg-curl', 'shoulder-press']) expect(exerciseFrames(id)).not.toBeNull();
});
