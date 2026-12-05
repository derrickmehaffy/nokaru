# Live device data, outside Health Connect

Health Connect is a **store**, not a live feed. Apps write into it, often minutes or hours after the event, and other apps read later ([api.md §6–7](api.md#6-changes-differential-sync)). It never pushes new data to you.

For **live** numbers you have to talk to the sensor yourself, almost always over **Bluetooth Low Energy (BLE) GATT**. That covers heart rate during a set, a smart bike's watts, treadmill speed and incline, or a speed sensor on a real bike. Afterwards you write what you recorded into Health Connect.

This file covers:
- the standard BLE profiles and how to decode them;
- what an Android or React Native app must do to read them;
- how to map the readings onto Health Connect records.

Checked 2026-11-30. Field layouts come from the Bluetooth SIG's public **GATT Specification Supplement** data [B2] and its assigned numbers [B1].

The full service specifications (HRS, CSCS, CPS, FTMS, RSCS, PLXS, BLS) live on bluetooth.com, which refused automated fetches. Anything taken only from those specs is marked **unverified**.

---

## 1. Standard BLE profiles for fitness and health

All of these are 16-bit SIG UUIDs. The full 128-bit form is `0000XXXX-0000-1000-8000-00805F9B34FB`. [B1]

| Service | UUID | Main characteristics (UUID) | Typical devices | Delivery |
|---|---|---|---|---|
| **Heart Rate** | `0x180D` | Heart Rate Measurement `0x2A37`, Body Sensor Location `0x2A38`, Heart Rate Control Point `0x2A39` | Chest straps, arm bands; many watches can broadcast it | Notify, about 1 Hz |
| **Cycling Speed and Cadence** | `0x1816` | CSC Measurement `0x2A5B`, CSC Feature `0x2A5C`, Sensor Location `0x2A5D`, SC Control Point `0x2A55` | Wheel-hub speed sensors, crank cadence pods | Notify |
| **Cycling Power** | `0x1818` | Cycling Power Measurement `0x2A63`, Feature `0x2A65`, Vector `0x2A64`, Control Point `0x2A66` | Power meters, smart trainers | Notify |
| **Fitness Machine (FTMS)** | `0x1826` | Feature `0x2ACC`, **Treadmill Data `0x2ACD`**, **Cross Trainer Data `0x2ACE`**, Step Climber `0x2ACF`, Stair Climber `0x2AD0`, **Rower Data `0x2AD1`**, **Indoor Bike Data `0x2AD2`**, Training Status `0x2AD3`, Supported Speed/Inclination/Resistance/Heart Rate/Power Range `0x2AD4`–`0x2AD8`, Control Point `0x2AD9`, Machine Status `0x2ADA` | Smart bikes and trainers, treadmills, ellipticals, rowers | Notify, about 1 Hz (data) |
| **Running Speed and Cadence** | `0x1814` | RSC Measurement `0x2A53`, RSC Feature `0x2A54` | Foot pods | Notify |
| **Pulse Oximeter** | `0x1822` | PLX Spot-Check `0x2A5E`, PLX Continuous `0x2A5F`, PLX Features `0x2A60` | Fingertip oximeters | Continuous = notify; spot-check = indicate |
| **Blood Pressure** | `0x1810` | Blood Pressure Measurement `0x2A35`, Intermediate Cuff Pressure `0x2A36`, Feature `0x2A49` | BP cuffs | Indicate (stored readings, sent on connect) |
| **Weight Scale** / **Body Composition** | `0x181D` / `0x181B` | Weight Measurement `0x2A9D` / Body Composition Measurement `0x2A9C` | Smart scales | Indicate |
| Health Thermometer | `0x1809` | Temperature Measurement `0x2A1C` | Thermometers | Indicate |
| Glucose / Continuous Glucose Monitoring | `0x1808` / `0x181F` | — | Meters and CGMs. Most commercial CGMs use proprietary, encrypted links instead; see sources.md | — |

To turn on notifications or indications, write the **Client Characteristic Configuration** descriptor (`0x2902`). [B1][A4]

**Reality check:** many consumer devices use **proprietary** protocols on top of, or instead of, these profiles. Watches and rings mostly don't broadcast HR by default, scales often use a vendor protocol, and CGMs are encrypted. The standard profiles are dependable for **chest straps, cycling sensors, smart trainers, FTMS gym machines and medical-style cuffs and oximeters**. Elsewhere, expect to go through the vendor app, then Health Connect (see sources.md).

## 2. Decoding the main characteristics

Every measurement starts with a **Flags** field. Each flag bit says whether an optional field is **present**, so you must walk the bytes in order, skipping absent fields. Multi-byte values are **little-endian**. [B2]

GSS gives each value's scale as `M`, `d` and `b`: **value = raw × M × 10^d × 2^b**.

### Heart Rate Measurement `0x2A37` [B2]

| Flag bit | Meaning |
|---|---|
| 0 | HR format: 0 = `uint8`, 1 = `uint16` (bpm) |
| 1–2 | Sensor contact detected / supported |
| 3 | Energy Expended present (`uint16`, **joules**, cumulative) |
| 4 | RR-intervals present (`uint16[n]`, units of **1/1024 s**, oldest first) |

- **RR-intervals give you HRV.** A notification can carry several of them, so their count comes from the remaining length. RMSSD over the RR series is what `HeartRateVariabilityRmssdRecord` stores (record-types.md).
- **Bad readings:** drop samples while bit 1 says there's no skin contact, if the sensor supports it (bit 2).

### CSC Measurement `0x2A5B` (real bike speed and cadence) [B2]

| Flag bit | Field | Encoding |
|---|---|---|
| 0 | Wheel Revolution Data | Cumulative Wheel Revolutions `uint32` + Last Wheel Event Time `uint16` in **1/1024 s** |
| 1 | Crank Revolution Data | Cumulative Crank Revolutions `uint16` + Last Crank Event Time `uint16` in **1/1024 s** |

- **Speed:** Δwheel revs × **wheel circumference** ÷ Δevent time. The user or app has to supply the circumference; the sensor doesn't know it.
- **Cadence:** Δcrank revs ÷ Δtime × 60.
- **Rollover:** event times wrap every 64 s (65536 / 1024) and crank revs at 65536, so use modular differences.
- **Coasting:** if the counts haven't changed, you're coasting or stopped. Don't divide by zero, and treat a long silence as 0.

### Cycling Power Measurement `0x2A63` [B2]

| Field | Type | Unit / scale |
|---|---|---|
| Instantaneous Power (always present) | `sint16` | W |
| Pedal Power Balance (bit 0) | `uint8` | % with 1/2 resolution |
| Accumulated Torque (bit 2) | `uint16` | N·m, 1/32 |
| Wheel Revolution Data (bit 4) | `uint32` revs + `uint16` time | Event time in **1/2048 s** (not 1/1024 as in CSC) |
| Crank Revolution Data (bit 5) | `uint16` revs + `uint16` time | 1/1024 s |
| Extreme force/torque/angles, dead-spot angles (bits 6–10) | various | — |
| Accumulated Energy (bit 11) | `uint16` | kJ |

**Cadence:** many power meters and trainers report cadence only through the crank data here, so you compute cadence the same way as for CSC.

### FTMS data characteristics (smart bikes, treadmills, rowers, ellipticals) [B2]

**Shared rules:**
- **Bit 0 is "More Data", and it's inverted.** Instantaneous speed (bike, treadmill, cross trainer), or stroke rate and count (rower), is present **when bit 0 is 0**.
- **Records can be split.** A machine may break one record over several notifications.
- **Energy:** where present, it's a *Total Energy* `uint16` in **kcal**, plus energy per hour and per minute.
- **Resistance level:** a unitless number scaled ×10 on every machine type, so each brand's scale differs.
- **Common optional fields:** Heart Rate (`uint8` bpm, from a paired strap), Metabolic Equivalent (0.1), Elapsed and Remaining Time (s).

| Characteristic | Key fields (scale) |
|---|---|
| **Indoor Bike Data** `0x2AD2` | Speed km/h ×0.01; avg speed; **cadence rpm ×0.5**; avg cadence; total distance `uint24` m; resistance level (unitless, ×10); **power W** (`sint16`); avg power; energy; HR; MET; elapsed and remaining time |
| **Treadmill Data** `0x2ACD` | Speed km/h ×0.01; avg speed; total distance m; **inclination % ×0.1** and ramp angle °×0.1; positive and negative elevation gain m ×0.1; instantaneous and avg pace (s per 500 m); energy; HR; MET; time; force on belt N and power output W |
| **Rower Data** `0x2AD1` | Stroke rate /min ×0.5; stroke count; avg stroke rate; total distance m; pace (s per 500 m) and avg pace; power and avg power W; resistance; energy; HR; MET; time |
| **Cross Trainer Data** `0x2ACE` | Speed and avg speed; distance; steps per minute and avg step rate; stride count (×0.1); elevation gain; inclination and ramp; resistance; power and avg power; energy; HR; MET; time |

**Other FTMS characteristics:**
- **Feature `0x2ACC`:** read it once to learn which fields and targets the machine supports. [B1]
- **Ranges** (`0x2AD4`–`0x2AD8`): limits for speed, incline, resistance, heart rate and power. [B1]
- **Control Point `0x2AD9`:** lets an app *control* the machine (request control, set a target speed, incline, resistance or power, start, stop). Its op-codes are in the FTMS spec. **Unverified:** the spec page wasn't fetchable; a read-only integration doesn't need the control point.
- **Machine Status `0x2ADA` and Training Status `0x2AD3`:** these report start, stop, pause and other state changes. [B1]

### RSC Measurement `0x2A53` (foot pods) [B2]

- **Speed:** `uint16` in m/s × 1/256.
- **Cadence:** `uint8` (steps per minute).
- **Optional fields:** stride length (`uint16`, m ×0.01, flag bit 0) and total distance (`uint32`, m ×0.1, flag bit 1).

### Blood pressure, scales and oximeters

- **Blood Pressure Measurement `0x2A35`:** systolic, diastolic and mean arterial pressure as `medfloat16` (SFLOAT) in mmHg (flag bit 0 = 0) or kPa. Optional: timestamp (bit 1), pulse rate (bit 2), user ID (bit 3) and measurement status (bit 4). [B2]
  - Cuffs usually store readings and **send them all on connect**, oldest first, so dedupe them by timestamp.
- **Weight Measurement `0x2A9D`:** `uint16` in kg × 0.005, or lb × 0.01 when flag bit 0 is set. Optional: timestamp, user ID, BMI (×0.1) and height. [B2]
- **Body Composition Measurement `0x2A9C`:**
  - Body fat % ×0.1. Optional fields: basal metabolism (kJ), muscle %, muscle mass, fat-free mass, soft lean mass, body water mass, impedance (Ω), weight and height. [B2]
  - **User ID:** the scale uses it to tell household members apart. Filter on it, or one user's weigh-ins will land in another user's history.
- **PLX Continuous `0x2A5F` and Spot-Check `0x2A5E`:** they carry SpO₂ (%) and pulse rate (bpm) as SFLOAT, with optional extra fields. The exact layout is in the PLXS spec, which wasn't fetched (**unverified**). [B1]
  - **SpO₂ in Health Connect is spot values only.** A continuous stream should be written as instantaneous `OxygenSaturationRecord`s at a sensible rate, not one per second. Google's guidance for all-day SpO₂ is hourly ([api.md §7](api.md#7-writing-updating-deleting)).

## 3. Reading BLE on Android

### Permissions [A1]

| Target | Declare | Notes |
|---|---|---|
| Android 12+ (API 31+) | `BLUETOOTH_SCAN` (runtime) and `BLUETOOTH_CONNECT` (runtime) | **Location:** add `android:usesPermissionFlags="neverForLocation"` to `BLUETOOTH_SCAN` if you never derive location, and then you don't need location permission. Google warns this flag filters out **some beacons**. |
| ≤ Android 11 | Legacy `BLUETOOTH` and `BLUETOOTH_ADMIN` plus `ACCESS_FINE_LOCATION` | Set `android:maxSdkVersion="30"` on the legacy declarations. |

### Scan, connect, subscribe [A4][A3]

1. **Scan** with a `ScanFilter` on the service UUID (for example `0x180D`), or pair through `CompanionDeviceManager`. Companion pairing shows a system chooser, needs no scan permission flow, and makes the app eligible for companion background privileges. **Limit:** filtering is basic and **non-bonded rotating MAC addresses aren't supported**. [A2][A3]
2. **Connect:** `connectGatt`, then `discoverServices`.
3. **Read Feature characteristics** to learn which optional fields exist.
4. **Subscribe:** `setCharacteristicNotification(true)`, then write `ENABLE_NOTIFICATION_VALUE` (or the indication value) to descriptor `0x2902`.
5. **Decode** each `onCharacteristicChanged` payload (§2).
6. **Run one GATT operation at a time.** Android's GATT client is serial, so queue your reads, writes and descriptor writes. This is a common source of "notifications never start" bugs (practitioner knowledge, **unverified** on a primary page).

### Staying connected during a workout [A2][A5]

- **Foreground service type `connectedDevice`:**
  - Requirements: declare `FOREGROUND_SERVICE_CONNECTED_DEVICE` and hold `BLUETOOTH_CONNECT` (or `BLUETOOTH_SCAN`).
  - It's started while the app is in the foreground.
  - This is the simplest way to keep a strap or bike connected while the screen is off.
- **Foreground service type `health`:**
  - Requirements: declare `FOREGROUND_SERVICE_HEALTH`, and hold one of `READ_HEART_RATE`, `READ_OXYGEN_SATURATION`, `READ_SKIN_TEMPERATURE`, `ACTIVITY_RECOGNITION` or `HIGH_SAMPLING_RATE_SENSORS`.
  - Google aims it at long-running exercise trackers.
  - Sensor permissions are **while-in-use**, so it can't be started from the background to use body sensors. [A5]
- **`CompanionDeviceService`** with `REQUEST_COMPANION_RUN_IN_BACKGROUND` and `startObservingDevicePresence()`. The system wakes your app when the device comes into range, so a strap can connect and log even when the app wasn't open. Google prefers this for long listening sessions. [A2][H1]
- **Process death:** a background connection closes if the process is killed. Reconnect with WorkManager, or with a `PendingIntent` scan. [A2]

### Android 16 change: on-body sensors

- **What changed:** for apps targeting Android 16, on-device sensors that used to need `BODY_SENSORS` (`Sensor.TYPE_HEART_RATE`, SpO₂, skin temperature) now need the granular `android.permission.health.READ_HEART_RATE`, `READ_OXYGEN_SATURATION` and `READ_SKIN_TEMPERATURE`. Background use now needs `READ_HEALTH_DATA_IN_BACKGROUND` instead of `BODY_SENSORS_BACKGROUND`. [A6]
- **What it doesn't cover:** **external BLE straps**, which still use the Bluetooth permissions above. This change concerns the phone's or watch's **own** sensors.

### React Native

- **No BLE in the Health Connect wrapper:** Nokaru's `react-native-health-connect` only covers the Health Connect store.
- **Live BLE needs its own library:**
  - **`react-native-ble-plx`:** 3.5.1 on npm, last published 18 Feb 2026, with a built-in Expo config plugin since 3.1.1.
  - **`react-native-ble-manager`:** 13.0.2, published 23 Nov 2026. [R1][R2]
  - A community fork of ble-plx advertises Android foreground-service support in its config plugin (**community**). [R3]
- **What either library leaves to you:** decoding (§2) and the foreground service.

## 4. ANT+

- **What it is:** a separate 2.4 GHz protocol (Garmin-owned) with its own device profiles (HR, bike speed/cadence, power, fitness equipment).
- **How Android reaches it:** through the **ANT Radio Service** and **ANT+ Plugins Service** apps, and only on phones whose chipset and firmware include ANT. That's a manufacturer choice, and some firmware updates have dropped or broken it (**community** reports). [N1][N2][N3]
- **State of ANT's code:** its public Android repos were last updated between 2019 and 2023. [N2]
- **Recommendation for a new Android app:** use **BLE only**. Most current straps, power meters and trainers are dual ANT+/BLE. ANT+ matters mainly for older sensors and for Garmin head units, which aren't Nokaru's audience.

## 5. Writing live sessions into Health Connect

**When to write:**
- After the workout, write one batch; don't hold Health Connect open during it. [api.md §7]
- Series records: **one record per minute** holding that minute's samples. [H2]

**Metadata for every record:**
- `Metadata.activelyRecorded(device = Device(type = …, manufacturer, model))`.
- Use `TYPE_CHEST_STRAP` for straps. For bikes, treadmills and rowers use `TYPE_FITNESS_MACHINE`, but only when `FEATURE_EXTENDED_DEVICE_TYPES` is available; otherwise fall back to `TYPE_UNKNOWN`. [H3]

| Live source | Health Connect record | Notes |
|---|---|---|
| HR Measurement bpm | `HeartRateRecord` (series) | Google's guidance is 1 s during exercise. [H2] |
| HR RR-intervals | `HeartRateVariabilityRmssdRecord` | Compute RMSSD yourself over a sensible window (e.g. 1 min). |
| CSC wheel → speed; FTMS speed; RSC speed | `SpeedRecord` (series) | Convert km/h or 1/256 m/s to `Velocity`. |
| CSC crank, CPS crank, FTMS bike cadence | `CyclingPedalingCadenceRecord` (series) | Uses the **exercise** permissions. |
| RSC or cross-trainer step cadence | `StepsCadenceRecord` (series) | — |
| CPS or FTMS power | `PowerRecord` (series) | W → `Power`. |
| Distance (wheel revs × circumference, FTMS total distance) | `DistanceRecord` (interval) | FTMS totals are cumulative, so write each interval's **difference**, never the running total. |
| Treadmill positive elevation gain | `ElevationGainedRecord` | Write the difference, as for distance. |
| FTMS total energy (kcal) | `ActiveCaloriesBurnedRecord` **or** `TotalCaloriesBurnedRecord`: pick one deliberately | The FTMS spec doesn't say whether machine "energy" includes BMR (**unverified**), and most machines estimate it without knowing the user's weight. If you show it, label it as the machine's estimate. |
| FTMS stroke count; cross-trainer stride count | No direct type | Keep it in your own database. |
| The whole workout | `ExerciseSessionRecord` | Types: `EXERCISE_TYPE_BIKING_STATIONARY`, `…_RUNNING_TREADMILL`, `…_ROWING_MACHINE`, `…_ELLIPTICAL` and so on. Add segments and laps if you track intervals. |
| BP cuff reading | `BloodPressureRecord` | Map the cuff's position and location if known. Pulse rate can also be written as a heart-rate sample. |
| Scale reading | `WeightRecord`, `BodyFatRecord`, `LeanBodyMassRecord`, `BodyWaterMassRecord`, `BoneMassRecord`, `BasalMetabolicRateRecord` | Same timestamp for all of them. Filter by scale user ID. |
| Oximeter | `OxygenSaturationRecord` (instantaneous) | See the SpO₂ note in §2. |

**Before writing, check for duplicates.** If the user's watch or the machine's own app also writes the same workout, you'll create one; see best-practices.md.

---

## Sources (checked 2026-11-30)

| Key | Source |
|---|---|
| B1 | Bluetooth SIG assigned numbers: service, characteristic and descriptor UUIDs. https://bitbucket.org/bluetooth-SIG/public/src/main/assigned_numbers/uuids/ |
| B2 | Bluetooth SIG GATT Specification Supplement data (characteristic field definitions). https://bitbucket.org/bluetooth-SIG/public/src/main/gss/ (files `org.bluetooth.characteristic.{heart_rate_measurement, csc_measurement, cycling_power_measurement, indoor_bike_data, treadmill_data, rower_data, cross_trainer_data, rsc_measurement, blood_pressure_measurement, weight_measurement, body_composition_measurement}.yaml`) |
| B3 | Service specifications (HRS, CSCS, CPS, FTMS, RSCS, PLXS, BLS): https://www.bluetooth.com/specifications/specs/. These returned 403 to automated fetches, so they weren't read. |
| A1 | Bluetooth permissions: https://developer.android.com/develop/connectivity/bluetooth/bt-permissions |
| A2 | BLE in the background: https://developer.android.com/develop/connectivity/bluetooth/ble/background |
| A3 | Companion device pairing: https://developer.android.com/develop/connectivity/bluetooth/companion-device-pairing |
| A4 | Transfer BLE data: https://developer.android.com/develop/connectivity/bluetooth/ble/transfer-ble-data |
| A5 | Foreground service types: https://developer.android.com/develop/background-work/services/fgs/service-types |
| A6 | Android 16 behaviour changes (body sensors → health permissions): https://developer.android.com/about/versions/16/behavior-changes-16 |
| H1 | Health Connect, sync data (CompanionDeviceService → Health Connect): https://developer.android.com/health-and-fitness/health-connect/sync-data |
| H2 | Health Connect, write data (detail tables): https://developer.android.com/health-and-fitness/health-connect/write-data |
| H3 | Health Connect, metadata (device types): https://developer.android.com/health-and-fitness/health-connect/metadata |
| R1 | `react-native-ble-plx` on npm: https://www.npmjs.com/package/react-native-ble-plx |
| R2 | `react-native-ble-manager` on npm: https://www.npmjs.com/package/react-native-ble-manager |
| R3 | ble-plx fork Expo plugin docs (community): https://cdn.jsdelivr.net/npm/@sfourdrinier/react-native-ble-plx@3.9.2/docs/EXPO_PLUGIN.md |
| N1 | ANT consumer FAQ: https://thisisant.com/consumer/ant-101/consumer-faq/category/244 |
| N2 | ANT Wireless GitHub (Android ANT Radio Service, ANT+ Plugins Service): https://github.com/ant-wireless |
| N3 | Forum report of ANT+ broken after an Android update (community): https://www.trainerroad.com/forum/t/ant-services-broken-after-android-update/9394?page=2 |
