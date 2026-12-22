/**
 * The two exports (#955): synthetic files written for these tests (#497: clearly unlike figures),
 * never a real export. Matched by header name; anything else refused.
 */
import { parseCsv, parseNumber } from '../csv';
import { detectFormat, durationMinutes, readExport } from '../formats';

const STRONG = [
  'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE',
  '2025-03-04 18:02:00,"Leg day, light",1h 5m,Leg Press,W,20,12,,,,,',
  '2025-03-04 18:02:00,"Leg day, light",1h 5m,Leg Press,1,27.9,10,,,"Seat 4, ""easy""",,8',
  '2025-03-04 18:02:00,"Leg day, light",1h 5m,Leg Press,2,27.9,9,,,,,9.5',
  '2025-03-04 18:02:00,"Leg day, light",1h 5m,Treadmill,1,,,1.2,600,,,',
].join('\r\n');

const HEVY = [
  'title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_lbs,reps,distance_miles,duration_seconds,rpe',
  'Push A,"5 Mar 2025, 07:10","5 Mar 2025, 07:58",,Chest Press (Machine),,,0,warmup,30,12,,,',
  'Push A,"5 Mar 2025, 07:10","5 Mar 2025, 07:58",,Chest Press (Machine),,,1,normal,61.5,10,,,7',
  'Push A,"5 Mar 2025, 07:10","5 Mar 2025, 07:58",,Chest Press (Machine),,,2,dropset,40,12,,,',
].join('\n');

it('csv: quotes, doubled quotes, delimiters inside quotes, CRLF, a BOM, semicolons, decimal commas', () => {
  expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
  expect(parseCsv('a;b\n1;2,5\n')).toEqual([['a', 'b'], ['1', '2,5']]);
  expect(parseNumber('2,5')).toBe(2.5);
  expect(parseNumber('')).toBeNull();
  expect(parseNumber('abc')).toBeNull();
});

it('the format comes from the headers; anything else is refused', () => {
  expect(detectFormat(['Date', 'Exercise Name', 'Weight', 'Reps'])).toBe('strong');
  expect(detectFormat(['start_time', 'exercise_title', 'reps', 'weight_kg'])).toBe('hevy');
  expect(detectFormat(['date', 'lift', 'kg'])).toBeNull();
  expect(readExport('name,calories\nApple,95')).toBeNull();
  expect(durationMinutes('1h 5m')).toBe(65);
  expect(durationMinutes('45m')).toBe(45);
  expect(durationMinutes('soon')).toBeNull();
});

it('Strong: one row per set; a lettered W is a warm-up; no unit (the user picks); cardio rows marked', () => {
  const f = readExport(STRONG)!;
  expect(f.source).toBe('strong');
  expect(f.rows).toHaveLength(4);
  expect(f.rows[0]).toMatchObject({ exercise: 'Leg Press', warmup: true, weight: 20, reps: 12, unit: null, title: 'Leg day, light', durationMin: 65 });
  expect(f.rows[1]).toMatchObject({ order: 1, warmup: false, weight: 27.9, reps: 10, rpe: 8 });
  expect(f.rows[3]).toMatchObject({ exercise: 'Treadmill', cardio: true });
  expect(new Set(f.rows.map((r) => r.sessionKey)).size).toBe(1);
});

it('Hevy: the unit from the weight column; set types warm-up and drop; set_index from 0', () => {
  const f = readExport(HEVY)!;
  expect(f.source).toBe('hevy');
  expect(f.rows.map((r) => [r.order, r.warmup, r.tag, r.weight, r.unit])).toEqual([
    [1, true, null, 30, 'lb'],
    [2, false, null, 61.5, 'lb'],
    [3, false, 'drop', 40, 'lb'],
  ]);
  expect(f.rows[0]!.end).toBe('5 Mar 2025, 07:58');
});
