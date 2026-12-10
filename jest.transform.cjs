// Jest runs tests as CommonJS, where `import.meta` is a syntax error.
// Vite exposes `import.meta.env` at runtime; tests only need the same lookups,
// so the reference is rewritten before ts-jest compiles the file.
const tsJest = require('ts-jest');

const tsJestFactory = tsJest.default ?? tsJest;
const transformer = tsJestFactory.createTransformer({
  tsconfig: {
    jsx: 'react-jsx',
    esModuleInterop: true,
    allowJs: true,
  },
});

const IMPORT_META_ENV = /import\.meta\.env/g;
const IMPORT_META = /import\.meta/g;

function rewrite(sourceText) {
  return sourceText
    .replace(IMPORT_META_ENV, 'process.env')
    .replace(IMPORT_META, '({ env: process.env })');
}

module.exports = {
  process(sourceText, sourcePath, options) {
    return transformer.process(rewrite(sourceText), sourcePath, options);
  },
  getCacheKey(sourceText, sourcePath, options) {
    return transformer.getCacheKey(rewrite(sourceText), sourcePath, options);
  },
};
