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
const DRAWINGS_MESSAGE = 'generated drawings: Svg, G and Path only, string literal values, no spreads (scripts/exercise-drawings.js)';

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
  // The generated exercise drawings (scripts/exercise-drawings.js, security's conditions): only
  // Svg, G and Path from react-native-svg, string literals for every value, no spreads. The
  // SEC-038 selector above is repeated: a files block replaces the rule, it doesn't extend it.
  {
    files: ['src/features/gym/drawings/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: `MemberExpression[property.name=/^(${SVG_LOADERS.join('|')})$/]`, message: SVG_MESSAGE },
        {
          selector: String.raw`ImportDeclaration[source.value!=/^(react-native-svg|react|\.\/\d{4}-(relaxation|tension))$/]`,
          message: DRAWINGS_MESSAGE,
        },
        { selector: "ImportDeclaration[source.value='react-native-svg'] ImportSpecifier[imported.name!=/^(G|Path)$/]", message: DRAWINGS_MESSAGE },
        { selector: "ImportDeclaration[source.value='react-native-svg'] ImportDefaultSpecifier[local.name!='Svg']", message: DRAWINGS_MESSAGE },
        { selector: "ImportDeclaration[source.value='react-native-svg'] ImportNamespaceSpecifier", message: DRAWINGS_MESSAGE },
        { selector: 'JSXSpreadAttribute', message: DRAWINGS_MESSAGE },
        {
          selector: 'JSXAttribute > JSXExpressionContainer > :not(Literal, Identifier[name=/^(width|height)$/])',
          message: DRAWINGS_MESSAGE,
        },
      ],
    },
  },
]);
