/** Purpose: Enforce source and function documentation with TypeScript AST. Input: maintained source tree. Output: diagnostics and exit status. */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
const excluded = new Set([
  'node_modules',
  '.venv',
  '.tools',
  'build',
  'dist',
  'references',
  'prompt',
  '.work',
  'modernize',
  '.git',
  'test-results',
  'playwright-report',
]);
const failures = [];
/** Collect maintained JavaScript and TypeScript files. @param directory Directory to visit. @returns Source paths. */
function collect(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (excluded.has(entry.name)) continue;
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...collect(filename));
    else if (
      /\.(?:[cm]?js|tsx?)$/.test(entry.name) &&
      !entry.name.endsWith('.d.ts')
    )
      files.push(filename);
  }
  return files;
}
/** Inspect source documentation and functions. @param filename Source path. @returns Nothing. */
function inspect(filename) {
  const source = ts.createSourceFile(
    filename,
    fs.readFileSync(filename, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  if (!/^\s*\/\*\*\s*\S[\s\S]*?\*\//.test(source.text))
    failures.push(`${filename}: missing file responsibility header`);
  /** Inspect one AST node recursively. @param node Current syntax node. @returns Nothing. */
  function visit(node) {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node)
    ) {
      let owner = node;
      if (ts.isVariableDeclaration(node.parent))
        owner = node.parent.parent.parent;
      const docs = ts
        .getJSDocCommentsAndTags(owner)
        .filter(isDocumentation)
        .map(documentationText)
        .join('\n');
      if (!/@returns?\b/.test(docs))
        failures.push(
          `${filename}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: missing function description/returns`,
        );
      for (const parameter of node.parameters) {
        const name = ts.isIdentifier(parameter.name)
          ? parameter.name.text
          : null;
        if (name && !new RegExp(`@param\\s+${name}\\b`).test(docs))
          failures.push(`${filename}: missing @param ${name}`);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
/** Select JSDoc comment nodes. @param node Documentation node. @returns Whether it is a comment. */
function isDocumentation(node) {
  return ts.isJSDoc(node);
}
/** Read the full documentation text. @param node JSDoc comment. @returns Source comment. */
function documentationText(node) {
  return node.getText();
}
for (const filename of collect('.')) inspect(filename);
for (const failure of failures) console.error(failure);
if (failures.length) process.exitCode = 1;
else console.log('Source documentation checks passed');
