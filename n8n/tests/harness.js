// Runs an n8n Code node body outside n8n with the same globals it uses ($, $input).
// The workflow JSON is built from the same files (n8n/build.py), so what is tested here is what ships.
const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

function runNode(libs, body, { nodes = {}, input = [], env = {} } = {}) {
  const wrap = (arr) => ({
    first: () => arr[0],
    all: () => arr,
    itemMatching: (i) => arr[i],   // n8n follows pairedItem; tests keep requests and responses 1:1
  });
  const $ = (name) => {
    if (!(name in nodes)) throw new Error(`node "${name}" not provided to harness`);
    return wrap(nodes[name]);
  };
  const $input = wrap(input);
  const code = libs.map(read).join('\n') + '\n' + read(body);
  const fn = new Function('$', '$input', '$env', `return (async () => {\n${code}\n})();`);
  return fn($, $input, env);
}
module.exports = { runNode, read, SRC };
