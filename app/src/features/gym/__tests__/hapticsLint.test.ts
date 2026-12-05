/**
 * @jest-environment node
 *
 * The one-wrapper rule for expo-haptics (the set-tick haptic): the app's real eslint.config.js
 * refuses the import everywhere but gym/haptics.ts, and the wrapper still gets the other rules (the
 * body drawing's, SEC-038's react-native-svg). Lints small fixtures, as bodyFigureLint.test.ts does.
 */
import path from 'node:path';
import { ESLint } from 'eslint';

const APP = path.resolve(__dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const CONFIG = require('../../../../eslint.config.js');
const HAPTICS = 'only src/features/gym/haptics.ts imports expo-haptics; use its setTickHaptic';
const BODY = 'only src/features/gym/BodyFigure.tsx imports the body drawing; use its BodyFigure';
const SVG = 'primitive shapes only; never fetch or parse SVG markup';

async function errors(file: string, code: string): Promise<string[]> {
  const eslint = new ESLint({ cwd: APP, overrideConfigFile: true, overrideConfig: CONFIG });
  const [result] = await eslint.lintText(code, { filePath: path.join(APP, file) });
  return result.messages.filter((m) => m.ruleId === 'no-restricted-imports').map((m) => m.message);
}

const IMPORT = "import * as Haptics from 'expo-haptics';\nexport const x = Haptics;\n";

jest.setTimeout(60_000);

it('refuses expo-haptics anywhere else, the body-figure wrapper and deep imports too', async () => {
  for (const file of [
    'src/features/gym/__lint_fixture__.tsx',
    'src/features/gym/GymDayScreen.tsx',
    'src/features/gym/BodyFigure.tsx',
    'src/features/meal/__lint_fixture__.tsx',
    'src/ui/__lint_fixture__.tsx',
  ]) {
    const e = await errors(file, IMPORT);
    expect([file, e.length, e[0]]).toEqual([file, 1, expect.stringContaining(HAPTICS)]);
  }
  const named = await errors('src/features/gym/__lint_fixture__.tsx', "import { impactAsync } from 'expo-haptics';\nexport const x = impactAsync;\n");
  expect(named).toEqual([expect.stringContaining(HAPTICS)]);
  const deep = await errors('src/features/gym/__lint_fixture__.tsx', "import ExpoHaptics from 'expo-haptics/build/ExpoHaptics';\nexport const x = ExpoHaptics;\n");
  expect(deep).toEqual([expect.stringContaining(HAPTICS)]);
});

it('allows it in the wrapper, where the body-drawing and react-native-svg rules still apply', async () => {
  expect(await errors('src/features/gym/haptics.ts', IMPORT)).toEqual([]);
  const body = await errors('src/features/gym/haptics.ts', "import Body from 'react-native-body-highlighter';\nexport const x = Body;\n");
  expect(body).toEqual([expect.stringContaining(BODY)]);
  const svg = await errors('src/features/gym/haptics.ts', "import { SvgXml } from 'react-native-svg';\nexport const x = SvgXml;\n");
  expect(svg).toEqual([expect.stringContaining(SVG)]);
});
