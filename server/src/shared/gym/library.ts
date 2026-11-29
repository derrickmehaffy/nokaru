/**
 * The bundled exercise library (docs/research/library/exercise-library.json, schemaVersion 1.0,
 * 2026-11-28), the single source the app and the server share (phase 2, D6). Generated: do not edit by
 * hand. Copy a new research version into tests/fixtures/gym/ and regenerate this file from it; a
 * test checks the two are equal.
 */
export const EXERCISE_LIBRARY = {
  "schemaVersion": "1.0",
  "updated": "2026-11-28",
  "source": "Nokaru research library (docs/research/library), public-safe",
  "program": {
    "id": "beginner-fatloss-machines",
    "daysPerWeek": 3,
    "days": [
      "Mon",
      "Wed",
      "Fri"
    ],
    "order": [
      "warmup-bike",
      "leg-press",
      "chest-press",
      "seated-row",
      "lat-pulldown",
      "seated-leg-curl",
      "shoulder-press",
      "finisher-easy"
    ],
    "volumeRamp": [
      {
        "weeks": "1",
        "sets": "1-2",
        "rir": "3-4"
      },
      {
        "weeks": "2+",
        "sets": "2 standard; 3rd optional (shoulder press stays 2)",
        "rir": "2-3",
        "note": "2 sets keeps muscle and builds strength in a deficit; a 3rd mainly adds size (01 [11][14][18])."
      }
    ],
    "lighterWeek": "A 'lighter week' button removes one set per exercise for that week."
  },
  "progressionRules": {
    "progression.double-12": {
      "rule": "When every set reaches 12 reps, use the machine's next weight next session.",
      "bigJump": "If the next plate is more than about 10% heavier, first build reps to 15 at the current weight, then go up.",
      "backOff": "If reps drop below 8 after an increase, go back to the previous weight.",
      "evidence": "Double progression in the 10–12 range with 2–3 reps in reserve is well supported (01 [19][20]); ~90 s rest is fine (01 [22])."
    }
  },
  "stopSigns": {
    "stop.cardiac": "Stop for chest pain, pressure or tightness; faintness or dizziness; a racing or irregular heartbeat; or unusual breathlessness. See a doctor before the next session. Chest pain that doesn't settle within a few minutes of rest: call emergency services.",
    "care.rhabdo": "Get care today for cola- or tea-coloured urine, or severe muscle pain, swelling or weakness after a session, or pain that keeps getting worse after 2–3 days. Skip workouts until seen (01 [48]; 11).",
    "see.joint": "See a doctor for joint pain lasting more than a week.",
    "note.statin": "On a statin: normal soreness is on both sides, in the muscles trained, and eases in 1–3 days. Call your doctor about muscle pain not explained by a workout, one-sided or spreading pain, or new weakness (11)."
  },
  "readiness": {
    "tool": "Quick readiness check: five yes/no questions in our own wording, based on ACSM 2015 pre-participation screening logic (Option C in parq-in-app.md). Not the PAR-Q+ and not affiliated with the PAR-Q+ Collaboration.",
    "learnMore": "https://eparmedx.com",
    "tiers": {
      "hold": "Chest pain, or fainting or dizziness with exercise: hold the gym plan and check with a doctor. Walking is fine.",
      "refer": "A known condition or medication: check with a doctor or exercise professional; start with walking meanwhile.",
      "caution": "A bone or joint issue: start light, skip anything that hurts, mention it at your next check-up."
    },
    "evidence": "01 [45][46]; 11 §3."
  },
  "exercises": [
    {
      "repRange": [
        10,
        12
      ],
      "restSeconds": 90,
      "rirByWeek": {
        "1": "3-4",
        "2+": "2-3"
      },
      "startingLoad": "Week 1: pick a weight you could lift about 15 times. Do 10–12 reps and stop with 3–4 left.",
      "progression": "progression.double-12",
      "stopSigns": [
        "stop.cardiac",
        "care.rhabdo",
        "see.joint",
        "note.statin"
      ],
      "id": "leg-press",
      "name": "Leg press",
      "equipment": "leg press machine",
      "category": "strength",
      "pattern": "squat (push, legs)",
      "muscles": [
        "front of thighs",
        "glutes",
        "inner thighs"
      ],
      "warmupSet": true,
      "cues": [
        "Set the seat so your knees bend to about 90° at the bottom.",
        "Feet flat, hip-width, in the middle of the platform.",
        "Push through your whole foot; stop just short of locking your knees."
      ],
      "commonMistake": "Lowering so far that your lower back peels off the pad.",
      "swaps": [
        {
          "id": "goblet-squat",
          "name": "Goblet squat to a bench",
          "equipment": "one dumbbell + bench",
          "reason": "Machine busy or missing",
          "cues": [
            "Hold a dumbbell at your chest, feet a bit wider than hips.",
            "Sit back and down until you lightly touch the bench, then stand."
          ],
          "commonMistake": "Knees caving inward; push them out over your toes.",
          "imageId": "goblet-squat"
        },
        {
          "id": "box-squat-bw",
          "name": "Bodyweight box squat",
          "equipment": "bench or chair",
          "reason": "No equipment free; also a good home option",
          "cues": [
            "Arms forward for balance; sit to the bench and stand without rocking."
          ],
          "commonMistake": "Dropping onto the seat instead of lowering with control.",
          "imageId": "box-squat-bw"
        }
      ],
      "evidence": "Machines and free weights give similar strength and size gains in beginners (01 [23]; ACSM 2026, 01 [14]).",
      "imageId": "leg-press"
    },
    {
      "repRange": [
        10,
        12
      ],
      "restSeconds": 90,
      "rirByWeek": {
        "1": "3-4",
        "2+": "2-3"
      },
      "startingLoad": "Week 1: pick a weight you could lift about 15 times. Do 10–12 reps and stop with 3–4 left.",
      "progression": "progression.double-12",
      "stopSigns": [
        "stop.cardiac",
        "care.rhabdo",
        "see.joint",
        "note.statin"
      ],
      "id": "chest-press",
      "name": "Chest press",
      "equipment": "seated chest press machine",
      "category": "strength",
      "pattern": "horizontal push",
      "muscles": [
        "chest",
        "front of shoulders",
        "back of arms"
      ],
      "warmupSet": false,
      "cues": [
        "Set the seat so the handles line up with the middle of your chest.",
        "Back and head on the pad, shoulder blades lightly pulled back.",
        "Press out smoothly; stop just before your elbows lock."
      ],
      "commonMistake": "Shrugging your shoulders up toward your ears as you push.",
      "swaps": [
        {
          "id": "db-bench",
          "name": "Dumbbell bench press",
          "equipment": "dumbbells + flat bench",
          "reason": "Machine busy or missing",
          "cues": [
            "Lie back with dumbbells over your chest, elbows about 45° from your sides.",
            "Lower until your upper arms are level with the bench, then press up."
          ],
          "commonMistake": "Flaring elbows straight out to the sides.",
          "imageId": "db-bench"
        },
        {
          "id": "incline-pushup",
          "name": "Incline push-up",
          "equipment": "bench, box or wall",
          "reason": "No equipment free; also a good home option",
          "cues": [
            "Hands on a bench just wider than shoulders, body in one straight line.",
            "Lower your chest to the edge and push back up. Higher hands make it easier."
          ],
          "commonMistake": "Hips sagging; squeeze your glutes to keep a straight line.",
          "imageId": "incline-pushup"
        }
      ],
      "evidence": "Push-ups at a matched effort build strength similarly to bench pressing (09 [47]).",
      "imageId": "chest-press"
    },
    {
      "repRange": [
        10,
        12
      ],
      "restSeconds": 90,
      "rirByWeek": {
        "1": "3-4",
        "2+": "2-3"
      },
      "startingLoad": "Week 1: pick a weight you could lift about 15 times. Do 10–12 reps and stop with 3–4 left.",
      "progression": "progression.double-12",
      "stopSigns": [
        "stop.cardiac",
        "care.rhabdo",
        "see.joint",
        "note.statin"
      ],
      "id": "seated-row",
      "name": "Seated row",
      "equipment": "seated row machine",
      "category": "strength",
      "pattern": "horizontal pull",
      "muscles": [
        "mid and upper back",
        "back of shoulders",
        "biceps"
      ],
      "warmupSet": true,
      "cues": [
        "Chest against the pad; adjust the seat so the handles are at chest height.",
        "Start with arms long, then pull your elbows back past your ribs.",
        "Pause and squeeze your shoulder blades together, then return slowly."
      ],
      "commonMistake": "Leaning back and swinging the weight instead of pulling with your back.",
      "swaps": [
        {
          "id": "db-row",
          "name": "One-arm dumbbell row",
          "equipment": "dumbbell + bench",
          "reason": "Machine busy or missing",
          "cues": [
            "One knee and hand on the bench, back flat.",
            "Pull the dumbbell toward your hip, then lower it all the way."
          ],
          "commonMistake": "Twisting your torso to lift the weight.",
          "imageId": "db-row"
        },
        {
          "id": "cable-row",
          "name": "Seated cable row",
          "equipment": "cable station with a V-handle",
          "reason": "Machine busy",
          "cues": [
            "Sit tall with a slight knee bend.",
            "Pull the handle to your lower ribs, elbows close to your body."
          ],
          "commonMistake": "Rocking back and forth to move the weight.",
          "imageId": "cable-row"
        },
        {
          "id": "band-row",
          "name": "Band seated row",
          "equipment": "resistance band",
          "reason": "Travel or home with bands",
          "cues": [
            "Sit tall, legs straight, band looped around your feet.",
            "Pull your elbows back past your ribs, then return slowly."
          ],
          "commonMistake": "Leaning back to make it easier.",
          "imageId": "band-row"
        }
      ],
      "evidence": "Equipment type made no consistent difference to results (ACSM 2026, 01 [14]).",
      "imageId": "seated-row"
    },
    {
      "repRange": [
        10,
        12
      ],
      "restSeconds": 90,
      "rirByWeek": {
        "1": "3-4",
        "2+": "2-3"
      },
      "startingLoad": "Week 1: pick a weight you could lift about 15 times. Do 10–12 reps and stop with 3–4 left.",
      "progression": "progression.double-12",
      "stopSigns": [
        "stop.cardiac",
        "care.rhabdo",
        "see.joint",
        "note.statin"
      ],
      "id": "lat-pulldown",
      "name": "Lat pulldown",
      "equipment": "lat pulldown machine",
      "category": "strength",
      "pattern": "vertical pull",
      "muscles": [
        "upper back (lats)",
        "biceps",
        "back of shoulders"
      ],
      "warmupSet": false,
      "cues": [
        "Set the thigh pad so your legs are snug under it.",
        "Grip the bar a little wider than your shoulders.",
        "Pull the bar to your upper chest, leaning back only slightly, then let it rise with control."
      ],
      "commonMistake": "Pulling the bar behind your neck, or leaning far back to yank it down.",
      "swaps": [
        {
          "id": "assisted-pullup",
          "name": "Assisted pull-up machine",
          "equipment": "assisted pull-up/dip machine",
          "reason": "Pulldown busy",
          "cues": [
            "More counterweight makes it easier.",
            "Pull your chest toward the bar, then lower all the way."
          ],
          "commonMistake": "Choosing too little assist and cutting the reps short.",
          "imageId": "assisted-pullup"
        },
        {
          "id": "cable-pulldown-1arm",
          "name": "Single-arm cable pulldown",
          "equipment": "high cable + handle",
          "reason": "Pulldown busy or missing",
          "cues": [
            "Half-kneel facing the cable.",
            "Pull your elbow down to your side, then let your arm rise fully."
          ],
          "commonMistake": "Rotating your body instead of pulling with your back.",
          "imageId": "cable-pulldown-1arm"
        },
        {
          "id": "db-pullover",
          "name": "Dumbbell pullover",
          "equipment": "one dumbbell + any bench",
          "reason": "No pulldown or cable (hotel, home)",
          "cues": [
            "Lie on the bench holding one dumbbell over your chest with both hands.",
            "Lower it behind your head with slightly bent elbows until you feel a stretch, then pull it back over your chest."
          ],
          "commonMistake": "Bending your elbows a lot, which turns it into a triceps move.",
          "imageId": "db-pullover"
        },
        {
          "id": "band-pulldown",
          "name": "Band pulldown",
          "equipment": "resistance band anchored high (door anchor)",
          "reason": "Travel or home with bands",
          "cues": [
            "Anchor the band high and kneel facing it.",
            "Pull your elbows down to your sides, then let your arms rise slowly."
          ],
          "commonMistake": "Pulling with your arms only; lead with your elbows.",
          "imageId": "band-pulldown"
        }
      ],
      "evidence": "Similar strength gains across equipment types (01 [14][23]).",
      "imageId": "lat-pulldown"
    },
    {
      "repRange": [
        10,
        12
      ],
      "restSeconds": 90,
      "rirByWeek": {
        "1": "3-4",
        "2+": "2-3"
      },
      "startingLoad": "Week 1: pick a weight you could lift about 15 times. Do 10–12 reps and stop with 3–4 left.",
      "progression": "progression.double-12",
      "stopSigns": [
        "stop.cardiac",
        "care.rhabdo",
        "see.joint",
        "note.statin"
      ],
      "id": "seated-leg-curl",
      "name": "Seated leg curl",
      "equipment": "seated leg curl machine",
      "category": "strength",
      "pattern": "knee flexion",
      "muscles": [
        "back of thighs (hamstrings)"
      ],
      "warmupSet": false,
      "cues": [
        "Line your knees up with the machine's pivot point.",
        "Lower pad just above your heels; lap pad snug on your thighs.",
        "Curl down under control, pause, and return slowly."
      ],
      "commonMistake": "Letting the weight snap back up between reps.",
      "swaps": [
        {
          "id": "lying-leg-curl",
          "name": "Lying leg curl",
          "equipment": "lying leg curl machine",
          "reason": "Seated version busy or missing",
          "cues": [
            "Hips pressed into the pad, knees just off the edge.",
            "Curl your heels toward your glutes, then lower slowly."
          ],
          "commonMistake": "Lifting your hips off the pad.",
          "imageId": "lying-leg-curl"
        },
        {
          "id": "db-rdl",
          "name": "Dumbbell Romanian deadlift (light)",
          "equipment": "two light dumbbells",
          "reason": "No curl machine",
          "cues": [
            "Soft knees; push your hips back and slide the weights down your thighs.",
            "Stop when you feel a stretch behind your thighs, keeping your back flat, then stand."
          ],
          "commonMistake": "Rounding your back to reach lower.",
          "imageId": "db-rdl"
        },
        {
          "id": "glute-bridge",
          "name": "Glute bridge",
          "equipment": "floor",
          "reason": "No machine and no dumbbells",
          "cues": [
            "Lie on your back, knees bent, feet flat and hip-width.",
            "Push through your heels to lift your hips until your body is straight from knees to shoulders, pause, then lower."
          ],
          "commonMistake": "Arching your lower back at the top instead of squeezing your glutes.",
          "imageId": "glute-bridge"
        }
      ],
      "evidence": "Machines vs free weights: similar results; pick what's free (01 [23]).",
      "imageId": "seated-leg-curl"
    },
    {
      "repRange": [
        10,
        12
      ],
      "restSeconds": 90,
      "rirByWeek": {
        "1": "3-4",
        "2+": "2-3"
      },
      "startingLoad": "Week 1: pick a weight you could lift about 15 times. Do 10–12 reps and stop with 3–4 left.",
      "progression": "progression.double-12",
      "stopSigns": [
        "stop.cardiac",
        "care.rhabdo",
        "see.joint",
        "note.statin"
      ],
      "id": "shoulder-press",
      "name": "Shoulder press",
      "equipment": "seated shoulder press machine",
      "category": "strength",
      "pattern": "vertical push",
      "sets": "always 2",
      "muscles": [
        "shoulders",
        "back of arms",
        "upper chest"
      ],
      "warmupSet": false,
      "cues": [
        "Set the seat so the handles start at about shoulder height.",
        "Back on the pad, core lightly braced.",
        "Press up; stop just before your elbows lock, then lower slowly."
      ],
      "commonMistake": "Arching your lower back to push the weight up.",
      "swaps": [
        {
          "id": "db-shoulder-press",
          "name": "Seated dumbbell shoulder press",
          "equipment": "dumbbells + upright bench",
          "reason": "Machine busy or missing",
          "cues": [
            "Sit tall against the bench; dumbbells start at shoulder height.",
            "Press up and slightly in, then lower to shoulder height."
          ],
          "commonMistake": "Leaning back to turn it into a chest press.",
          "imageId": "db-shoulder-press"
        },
        {
          "id": "high-incline-db-press",
          "name": "High-incline dumbbell press",
          "equipment": "dumbbells + adjustable bench",
          "reason": "Shoulders feel cranky overhead",
          "cues": [
            "Bench at about 60°; press up from your upper chest."
          ],
          "commonMistake": "Letting the dumbbells drift too far forward.",
          "imageId": "high-incline-db-press"
        },
        {
          "id": "standing-db-press",
          "name": "Standing dumbbell shoulder press",
          "equipment": "dumbbells",
          "reason": "Only a flat bench, or no bench",
          "cues": [
            "Stand tall, feet hip-width, dumbbells at shoulder height.",
            "Brace your stomach and press up without leaning back, then lower to your shoulders."
          ],
          "commonMistake": "Leaning back or arching to push the weight up.",
          "imageId": "standing-db-press"
        },
        {
          "id": "band-overhead-press",
          "name": "Band overhead press",
          "equipment": "resistance band",
          "reason": "Travel or home with bands",
          "cues": [
            "Stand on the band, handles at shoulder height.",
            "Press straight up, then lower slowly."
          ],
          "commonMistake": "Locking your knees or arching your back.",
          "imageId": "band-overhead-press"
        }
      ],
      "evidence": "The spec keeps this at 2 sets; similar results across equipment (01 [14]).",
      "imageId": "shoulder-press"
    }
  ],
  "cardio": [
    {
      "id": "warmup-bike",
      "name": "Warm-up: easy bike",
      "category": "cardio",
      "equipment": "upright or recumbent bike",
      "durationMinutes": 5,
      "intensity": "easy (talk test: you could chat in full sentences)",
      "cues": [
        "Easy pace, light resistance.",
        "Then do one light set (about half weight) before the first push and the first pull."
      ],
      "stopSigns": [
        "stop.cardiac"
      ],
      "evidence": "A general warm-up plus a specific light set is the evidence-backed combination (01, warm-ups).",
      "imageId": "warmup-bike"
    },
    {
      "id": "finisher-easy",
      "name": "Finisher: easy bike or elliptical",
      "category": "cardio",
      "equipment": "bike or elliptical",
      "durationMinutes": 10,
      "intensity": "easy",
      "cues": [
        "Lifting first, then cardio, is the better order for strength (12 [49]).",
        "Keep it conversational; this isn't a hard effort."
      ],
      "stopSigns": [
        "stop.cardiac"
      ],
      "evidence": "Little or no interference with strength at this dose (12 [47][48]).",
      "imageId": "finisher-easy"
    },
    {
      "id": "incline-walk",
      "name": "Bonus: rolling incline walk (Tue/Thu)",
      "category": "cardio",
      "equipment": "treadmill",
      "startWeek": 5,
      "profile": [
        "warm-up 0–2% at 2.8–3.0 mph",
        "main blocks 4–5% at 3.0–3.2 mph (later up to 7–8% at 2.8–3.0)",
        "cool-down 0–1% at 2.5 mph"
      ],
      "rules": {
        "startMinutes": [
          25,
          30
        ],
        "startMaxInclinePct": 5,
        "maxInclinePct": 8,
        "maxMinutes": 45,
        "oneChangePerWeek": "+5 minutes OR +1% on the steepest block, never both",
        "progressIf": "last session rated easy or moderate on the talk test AND nothing hurt the next day",
        "afterCap": "at 45 minutes, progress incline only",
        "stepBack": "after a session rated hard or very hard, or pain lasting more than a day: repeat or undo the last change",
        "rail": "a light hand for balance is fine; if you must grip to keep up, lower the incline or speed"
      },
      "intensityScale": {
        "easy": "could chat in full sentences",
        "moderate": "can talk but not sing",
        "hard": "only a few words",
        "veryHard": "can't talk"
      },
      "stopSigns": [
        "stop.cardiac",
        "see.joint"
      ],
      "evidence": "Incline walking cuts knee loads ~19–26% vs faster level walking in adults with obesity (12 [33][34]); the talk test is a valid intensity guide (12 [24][25]); 8% at ~3 mph is already near vigorous for a beginner (12).",
      "imageId": "incline-walk"
    }
  ],
  "accessory": [
    {
      "id": "core-stretch-finisher",
      "name": "Core and stretch finisher",
      "optional": true,
      "category": "accessory",
      "when": "Optional. Best on rest days, or after lifting only if you have time; never counts toward the 3 strength sessions.",
      "why": "Extra strength and feeling looser. Any regular exercise helps backs; this doesn't fix posture or burn belly fat.",
      "core": [
        {
          "id": "dead-bug",
          "name": "Dead bug",
          "dose": "2 × 6–8 per side",
          "cue": "Lower back gently pressed to the floor; extend the opposite arm and leg slowly.",
          "imageId": "dead-bug"
        },
        {
          "id": "bird-dog",
          "name": "Bird dog",
          "dose": "2 × 6–8 per side",
          "cue": "On hands and knees, reach the opposite arm and leg long without tipping your hips.",
          "imageId": "bird-dog"
        },
        {
          "id": "plank",
          "name": "Front plank (knees down if needed)",
          "dose": "2 × 20–30 s",
          "cue": "Straight line from head to knees or heels; breathe normally.",
          "imageId": "plank"
        }
      ],
      "stretches": [
        {
          "id": "hip-flexor",
          "name": "Half-kneeling hip-flexor stretch",
          "dose": "30–60 s per side",
          "cue": "Tuck your pelvis slightly and shift forward until you feel the front of the back hip.",
          "imageId": "hip-flexor"
        },
        {
          "id": "doorway-chest",
          "name": "Doorway chest stretch",
          "dose": "30–60 s",
          "cue": "Forearms on the frame at shoulder height; step through gently.",
          "imageId": "doorway-chest"
        },
        {
          "id": "hamstring",
          "name": "Seated hamstring stretch",
          "dose": "30–60 s per side",
          "cue": "Leg straight, hinge forward from the hips with a flat back.",
          "imageId": "hamstring"
        }
      ],
      "rules": [
        "Short stretches (under 60 s) before lifting are fine if followed by warm-up sets (09 [48]).",
        "Stretching after lifting doesn't speed recovery (09 [49]); do it because it feels good.",
        "Stop if it hurts (pain, not just effort)."
      ],
      "evidence": "Core work isn't better than other exercise for back pain (09; 01); spot reduction doesn't work (01 [35]); lifting itself improves range of motion (01 [40]); stretching doesn't prevent injury (01 [41]).",
      "imageId": "core-stretch-finisher"
    }
  ],
  "changes": "imageId added to every exercise, swap, cardio and accessory move (defaults to id); images are placeholders for now"
} as const;

export type ExerciseLibrary = typeof EXERCISE_LIBRARY;
