/**
 * The widgets' plugin (#395, #951): both receivers end up not exported, ours renamed to the local
 * module's class; the left-today widget is reconfigurable (its choice is asked at placement).
 */
const { applyReceiver, LEFT_WIDGET, RECEIVER_CLASS, WIDGET } = require('../withQuickLogWidget');

const manifest = () => ({
  manifest: {
    application: [
      {
        $: { 'android:name': '.MainApplication' },
        receiver: [
          { $: { 'android:name': '.widget.QuickLog', 'android:exported': 'true' } },
          { $: { 'android:name': '.widget.LeftToday', 'android:exported': 'true' } },
        ],
      },
    ],
  },
});

it('renames ours and makes both receivers not exported', () => {
  const m = applyReceiver(manifest(), 'app.nokaru');
  const r = m.manifest.application[0].receiver;
  expect(r.map((x) => [x.$['android:name'], x.$['android:exported']])).toEqual([
    [RECEIVER_CLASS, 'false'],
    ['.widget.LeftToday', 'false'],
  ]);
});

it('throws when the library did not add the left-today receiver', () => {
  const m = manifest();
  m.manifest.application[0].receiver.pop();
  expect(() => applyReceiver(m, 'app.nokaru')).toThrow(/LeftToday/);
});

it('the left-today widget is reconfigurable and redrawn every 30 minutes (a stale day clears), the quick-log one unchanged', () => {
  expect(LEFT_WIDGET).toMatchObject({ name: 'LeftToday', widgetFeatures: 'reconfigurable', updatePeriodMillis: 1800000 });
  expect(WIDGET.updatePeriodMillis).toBe(0);
  expect(WIDGET.widgetFeatures).toBeUndefined();
});

it('each widget has its own picker preview, and the file exists (QA 2 on #1022)', () => {
  const fs = require('fs');
  const path = require('path');
  expect(LEFT_WIDGET.previewImage).toBe('./assets/widget-lefttoday-preview.png');
  expect(LEFT_WIDGET.previewImage).not.toBe(WIDGET.previewImage);
  for (const w of [WIDGET, LEFT_WIDGET]) expect(fs.existsSync(path.join(__dirname, '../..', w.previewImage))).toBe(true);
});
