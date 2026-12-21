// Webpack only needs a syntax transform here. The normal app typecheck covers this entry too.
const ts = require("typescript");

module.exports = function compilePlayerModule(source) {
  return ts.transpileModule(source, {
    fileName: this.resourcePath,
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
};
