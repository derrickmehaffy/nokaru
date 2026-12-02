/**
 * The app a Health Connect record came from, by name ("from Zepp"): the usual workout apps by their
 * own name, anything else by its package name's last part.
 */
const APP_NAMES: Record<string, string> = {
  'com.huami.watch.hmwatchmanager': 'Zepp',
  'com.xiaomi.wearable': 'Mi Fitness',
  'com.mi.health': 'Mi Fitness',
  'com.google.android.apps.fitness': 'Fit',
  'com.samsung.android.app.health': 'Samsung Health',
  'com.sec.android.app.shealth': 'Samsung Health',
  'com.fitbit.FitbitMobile': 'Fitbit',
  'com.garmin.android.apps.connectmobile': 'Garmin Connect',
  'com.strava': 'Strava',
  'com.ouraring.oura': 'Oura',
  'com.whoop.android': 'WHOOP',
  'com.polar.polarflow': 'Polar Flow',
  // Smart scales (P3: weigh-ins)
  'com.withings.wiscale2': 'Withings',
};

export function appName(pkg: string): string {
  return APP_NAMES[pkg] ?? pkg.split('.').pop()!.replace(/^./, (c) => c.toUpperCase());
}
