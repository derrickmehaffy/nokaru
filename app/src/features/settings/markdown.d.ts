// .md files are inlined as strings by babel-plugin-inline-import (babel.config.js).
declare module '*.md' {
  const content: string;
  export default content;
}
