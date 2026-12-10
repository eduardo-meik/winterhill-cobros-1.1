// Vite supports `import html from './file.html?raw'`; Jest needs the file as a string.
const fs = require('fs');

module.exports = {
  process(_sourceText, sourcePath) {
    const contents = fs.readFileSync(sourcePath, 'utf8');
    return { code: `module.exports = ${JSON.stringify(contents)};` };
  },
};
