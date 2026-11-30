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

module.exports = defineConfig([
  expoConfig,
  { ignores: ['dist/*', 'android/*', 'ios/*', '.expo/*'] },
  {
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'react-native-svg', importNames: [...SVG_LOADERS, ...SVG_IMAGES], message: SVG_MESSAGE },
            { name: 'react-native-svg/css', message: SVG_MESSAGE },
          ],
          patterns: [{ group: ['react-native-svg/lib/*', 'react-native-svg/src/*'], message: SVG_MESSAGE }],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: `MemberExpression[property.name=/^(${SVG_LOADERS.join('|')})$/]`,
          message: SVG_MESSAGE,
        },
      ],
    },
  },
]);
