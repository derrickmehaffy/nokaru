const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

/**
 * react-native-svg (SEC-038): primitive shapes only. Never fetch or parse SVG markup, and no
 * <Image>/<FeImage href> (they load a URI). The loaders below are the package's URI, XML, CSS and
 * local-asset entry points; `react-native-svg/css` is blocked as a whole (SvgCss, SvgCssUri,
 * LocalSvg, WithLocalSvg live there). no-restricted-imports also refuses a namespace import of the
 * package, and member access to a loader (`X.SvgUri`) is refused by name.
 */
const SVG_MESSAGE = 'primitive shapes only; never fetch or parse SVG markup';
const SVG_LOADERS = ['SvgUri', 'SvgFromUri', 'SvgCssUri', 'SvgXml', 'SvgCss', 'SvgFromXml', 'LocalSvg', 'WithLocalSvg'];
const SVG_IMAGES = ['Image', 'FeImage'];

const SVG_PATHS = [
  { name: 'react-native-svg', importNames: [...SVG_LOADERS, ...SVG_IMAGES], message: SVG_MESSAGE },
  { name: 'react-native-svg/css', message: SVG_MESSAGE },
];
const SVG_PATTERNS = [{ group: ['react-native-svg/lib/*', 'react-native-svg/src/*'], message: SVG_MESSAGE }];

/**
 * react-native-body-highlighter (P5, suggested-libraries.md, Security's conditions for M1): one
 * wrapper imports it, so the drawing can be swapped for our own there. Every other file is refused.
 */
const BODY_FIGURE_WRAPPER = 'src/features/gym/BodyFigure.tsx';
const BODY_MESSAGE = `only ${BODY_FIGURE_WRAPPER} imports the body drawing; use its BodyFigure`;
const BODY_PATTERNS = [{ group: ['react-native-body-highlighter', 'react-native-body-highlighter/*'], message: BODY_MESSAGE }];

/**
 * expo-haptics (the set-tick haptic): one wrapper imports it, so the haptic stays the light,
 * setting-following Android one (performAndroidHapticsAsync). Every other file is refused.
 */
const HAPTICS_WRAPPER = 'src/features/gym/haptics.ts';
const HAPTICS_MESSAGE = `only ${HAPTICS_WRAPPER} imports expo-haptics; use its setTickHaptic`;
const HAPTICS_PATTERNS = [{ group: ['expo-haptics', 'expo-haptics/*'], message: HAPTICS_MESSAGE }];

module.exports = defineConfig([
  expoConfig,
  { ignores: ['dist/*', 'android/*', 'ios/*', '.expo/*'] },
  {
    rules: {
      'no-restricted-imports': ['error', { paths: SVG_PATHS, patterns: [...SVG_PATTERNS, ...BODY_PATTERNS, ...HAPTICS_PATTERNS] }],
      'no-restricted-syntax': [
        'error',
        {
          selector: `MemberExpression[property.name=/^(${SVG_LOADERS.join('|')})$/]`,
          message: SVG_MESSAGE,
        },
      ],
    },
  },
  {
    // The wrapper: the SVG rule still applies; only the body drawing is allowed here
    files: [BODY_FIGURE_WRAPPER],
    rules: { 'no-restricted-imports': ['error', { paths: SVG_PATHS, patterns: [...SVG_PATTERNS, ...HAPTICS_PATTERNS] }] },
  },
  {
    // The haptics wrapper: the other rules still apply; only expo-haptics is allowed here
    files: [HAPTICS_WRAPPER],
    rules: { 'no-restricted-imports': ['error', { paths: SVG_PATHS, patterns: [...SVG_PATTERNS, ...BODY_PATTERNS] }] },
  },
]);
