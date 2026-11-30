/**
 * @jest-environment node
 *
 * SEC-038: the lint rule that keeps react-native-svg to primitive shapes. Lints small fixtures
 * through the app's real eslint.config.js and checks which ones the rule refuses.
 */
import path from 'node:path';
import { ESLint } from 'eslint';

const APP = path.resolve(__dirname, '../../..');
// The app's real flat config, passed in (ESLint's own loader uses a dynamic import Jest can't run).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const CONFIG = require('../../../eslint.config.js');
const MESSAGE = 'primitive shapes only; never fetch or parse SVG markup';

async function svgErrors(code: string): Promise<string[]> {
  const eslint = new ESLint({ cwd: APP, overrideConfigFile: true, overrideConfig: CONFIG });
  const [result] = await eslint.lintText(code, { filePath: path.join(APP, 'src/ui/__lint_fixture__.tsx') });
  return result.messages
    .filter((m) => m.ruleId === 'no-restricted-imports' || m.ruleId === 'no-restricted-syntax')
    .map((m) => m.message);
}

jest.setTimeout(60_000);

describe('react-native-svg lint rule (SEC-038)', () => {
  it('allows the primitive shapes', async () => {
    const ok = "import Svg, { Circle, G, Line, Path, Rect, Text } from 'react-native-svg';\nexport const x = [Svg, Circle, G, Line, Path, Rect, Text];\n";
    expect(await svgErrors(ok)).toEqual([]);
  });

  it.each(['SvgUri', 'SvgFromUri', 'SvgCssUri', 'SvgXml', 'SvgCss', 'SvgFromXml', 'LocalSvg', 'WithLocalSvg', 'Image', 'FeImage'])(
    'refuses the named import %s',
    async (name) => {
      const errors = await svgErrors(`import { ${name} } from 'react-native-svg';\nexport const x = ${name};\n`);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(MESSAGE);
    },
  );

  it('refuses the css entry point as a whole', async () => {
    const errors = await svgErrors("import { SvgCss } from 'react-native-svg/css';\nexport const x = SvgCss;\n");
    expect(errors.some((e) => e.includes(MESSAGE))).toBe(true);
  });

  it('refuses a namespace import and member access to a loader', async () => {
    const errors = await svgErrors("import * as RNSvg from 'react-native-svg';\nexport const x = RNSvg.SvgXml;\n");
    expect(errors).toHaveLength(2);
    expect(errors.every((e) => e.includes(MESSAGE))).toBe(true);
  });
});
