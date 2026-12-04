/**
 * @jest-environment node
 *
 * The one-wrapper rule for react-native-body-highlighter (P5, Security's conditions for M1): the
 * app's real eslint.config.js refuses the import everywhere but gym/BodyFigure.tsx, and the wrapper
 * still gets the react-native-svg rule (SEC-038). Lints small fixtures, as svgLint.test.ts does.
 */
import path from 'node:path';
import { ESLint } from 'eslint';

const APP = path.resolve(__dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const CONFIG = require('../../../../eslint.config.js');
const BODY = 'only src/features/gym/BodyFigure.tsx imports the body drawing; use its BodyFigure';
const SVG = 'primitive shapes only; never fetch or parse SVG markup';

async function errors(file: string, code: string): Promise<string[]> {
  const eslint = new ESLint({ cwd: APP, overrideConfigFile: true, overrideConfig: CONFIG });
  const [result] = await eslint.lintText(code, { filePath: path.join(APP, file) });
  return result.messages.filter((m) => m.ruleId === 'no-restricted-imports').map((m) => m.message);
}

const IMPORT = "import Body from 'react-native-body-highlighter';\nexport const x = Body;\n";

jest.setTimeout(60_000);

it('refuses the library anywhere else, deep imports too', async () => {
  for (const file of ['src/features/gym/__lint_fixture__.tsx', 'src/features/progress/__lint_fixture__.tsx', 'src/ui/__lint_fixture__.tsx']) {
    const e = await errors(file, IMPORT);
    expect([file, e.length, e[0]]).toEqual([file, 1, expect.stringContaining(BODY)]);
  }
  const deep = await errors('src/features/gym/__lint_fixture__.tsx', "import { bodyFront } from 'react-native-body-highlighter/dist/assets/bodyFront';\nexport const x = bodyFront;\n");
  expect(deep).toEqual([expect.stringContaining(BODY)]);
});

it('allows it in the wrapper, where the react-native-svg rule still applies', async () => {
  expect(await errors('src/features/gym/BodyFigure.tsx', IMPORT)).toEqual([]);
  const svg = await errors('src/features/gym/BodyFigure.tsx', "import { SvgXml } from 'react-native-svg';\nexport const x = SvgXml;\n");
  expect(svg).toHaveLength(1);
  expect(svg[0]).toContain(SVG);
});

it('leaves the react-native-svg rule as it was elsewhere', async () => {
  const svg = await errors('src/ui/__lint_fixture__.tsx', "import { SvgUri } from 'react-native-svg';\nexport const x = SvgUri;\n");
  expect(svg).toHaveLength(1);
  expect(svg[0]).toContain(SVG);
});
