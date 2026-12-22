// Config plugin: the "Nokaru: quick log" widget (spec 2026-12-02-widgets-design.md).
//
// Runs react-native-android-widget's own plugin (provider XML, label, the receiver and its
// meta-data in the manifest), then points that receiver at our subclass in the local module
// modules/nokaru-widget-link (app.nokaru.widgetlink.QuickLog), which opens the app with the
// per-install token as an intent extra. The library's generated empty subclass is removed: nothing
// refers to it. No permission is added.
//
// Expo runs mods in reverse registration order: ours are registered BEFORE the library's, so they
// run after it, when its receiver and its generated class exist.
const fs = require('fs');
const path = require('path');
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const withAndroidWidgets = require('react-native-android-widget/app.plugin').default;

const WIDGET_NAME = 'QuickLog';
/** The receiver class in modules/nokaru-widget-link (its simple name must stay the widget's name). */
const RECEIVER_CLASS = `app.nokaru.widgetlink.${WIDGET_NAME}`;

/** The library's widget definition. Cover cells are about 72 × 84 dp (spec §1). */
const WIDGET = {
  name: WIDGET_NAME,
  label: 'Nokaru: quick log',
  description: 'Log a meal, weigh in, add water or start a workout.',
  // 2 × 1 minimum, 4 × 1 default, up to 4 × 2.
  minWidth: '110dp',
  minHeight: '40dp',
  targetCellWidth: 4,
  targetCellHeight: 1,
  maxResizeWidth: '420dp',
  maxResizeHeight: '220dp',
  resizeMode: 'horizontal|vertical',
  // The widget picker's preview: a static picture of the 4 × 1 layout in the dark theme (a device
  // screenshot, cropped; redo it if the layout changes). Copied to res/drawable by the library.
  previewImage: './assets/widget-quicklog-preview.png',
  // No periodic update: the widget changes only when the app redraws it (sign-in, sign-out).
  updatePeriodMillis: 0,
};

/**
 * The "Nokaru: left today" widget (#951): one number, protein or calories left, chosen on the
 * library's configuration screen when it is placed (`reconfigurable`: a long-press changes it).
 * It keeps the library's own receiver (a tap only opens the app, no token), made not exported
 * below like ours. The library adds its WidgetConfigurationActivity for it: exported, as the
 * launcher must start it, and it only stores this widget's choice. 1 × 1 minimum, 2 × 1 default.
 */
const LEFT_WIDGET_NAME = 'LeftToday';
const LEFT_WIDGET = {
  name: LEFT_WIDGET_NAME,
  label: 'Nokaru: left today',
  description: 'Protein or calories left today. You pick one when you place it.',
  minWidth: '57dp',
  minHeight: '40dp',
  targetCellWidth: 2,
  targetCellHeight: 1,
  maxResizeWidth: '220dp',
  maxResizeHeight: '220dp',
  resizeMode: 'horizontal|vertical',
  widgetFeatures: 'reconfigurable',
  // The picker's preview: a drawn picture of the 2 × 1 dark widget with a made-up number ("38 g
  // protein left"), not a device screenshot; redo it if the layout changes (QA 2 on #1022).
  previewImage: './assets/widget-lefttoday-preview.png',
  // The app redraws it when the numbers change. Also every 30 minutes (Android's shortest period),
  // so a day's number never stays up overnight: each draw checks the snapshot's date and shows
  // "Open Nokaru" once it isn't today (QA 2 on #1022). The draw reads only kv.
  updatePeriodMillis: 1800000,
};

/** The library's receiver name for a widget (relative to the package), as its plugin writes it. */
const LIBRARY_RECEIVER_NAME = `.widget.${WIDGET_NAME}`;

/** Renames the library's receiver to ours (once). Throws if the library didn't add it. */
function applyReceiver(manifest, pkg) {
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  const receivers = app.receiver || [];
  const wanted = new Set([LIBRARY_RECEIVER_NAME, `${pkg}.widget.${WIDGET_NAME}`, RECEIVER_CLASS]);
  const ours = receivers.filter((r) => wanted.has(r.$['android:name']));
  if (ours.length !== 1) throw new Error(`withQuickLogWidget: expected one ${WIDGET_NAME} receiver, found ${ours.length}`);
  ours[0].$['android:name'] = RECEIVER_CLASS;
  // Only the system and our own PendingIntents may reach it.
  ours[0].$['android:exported'] = 'false';
  // The left-today widget's library receiver: the same
  const leftNames = new Set([`.widget.${LEFT_WIDGET_NAME}`, `${pkg}.widget.${LEFT_WIDGET_NAME}`]);
  const left = receivers.filter((r) => leftNames.has(r.$['android:name']));
  if (left.length !== 1) throw new Error(`withQuickLogWidget: expected one ${LEFT_WIDGET_NAME} receiver, found ${left.length}`);
  left[0].$['android:exported'] = 'false';
  return manifest;
}

const withQuickLogWidget = (config) => {
  const pkg = config.android && config.android.package;
  if (!pkg) throw new Error('withQuickLogWidget: android.package is required');
  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const generated = path.join(
        cfg.modRequest.platformProjectRoot,
        'app/src/main/java',
        ...`${pkg}.widget`.split('.'),
        `${WIDGET_NAME}.java`,
      );
      fs.rmSync(generated, { force: true });
      return cfg;
    },
  ]);
  config = withAndroidManifest(config, (cfg) => {
    applyReceiver(cfg.modResults, pkg);
    return cfg;
  });
  return withAndroidWidgets(config, { widgets: [WIDGET, LEFT_WIDGET] });
};

module.exports = withQuickLogWidget;
module.exports.WIDGET = WIDGET;
module.exports.LEFT_WIDGET = LEFT_WIDGET;
module.exports.RECEIVER_CLASS = RECEIVER_CLASS;
module.exports.applyReceiver = applyReceiver;
