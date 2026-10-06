import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { parse } from '@babel/parser';
import postcss from 'postcss';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--root')) throw new Error('Use pnpm ui:boundaries [--root PATH].');
const root = resolve(args[1] ?? process.cwd());
const platform = resolve(root, 'apps/platform-ui/src');
const ui = resolve(root, 'packages/ui/src');
const errors = [];
const inside = (file, directory) => file === directory || file.startsWith(directory + sep);
const slash = value => value.split(sep).join('/');

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? files(resolve(directory, entry.name)) : [resolve(directory, entry.name)]))).flat();
}
function fail(file, message) { errors.push(`${slash(relative(root, file))}: ${message}`); }
function imports(file, source) {
  const ast = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'], createImportExpressions: true });
  const values = [];
  function visit(node) {
    if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) && node.source?.type === 'StringLiteral') values.push(node.source.value);
    if (node.type === 'ImportExpression') {
      if (node.source.type === 'StringLiteral') values.push(node.source.value);
      else fail(file, 'Use literal module imports so the compiled module allowlist remains reviewable.');
    }
    if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'require') {
      if (node.arguments.length === 1 && node.arguments[0].type === 'StringLiteral') values.push(node.arguments[0].value);
      else fail(file, 'Use literal module imports so the compiled module allowlist remains reviewable.');
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.filter(value => value && typeof value === 'object' && typeof value.type === 'string').forEach(visit);
      else if (child && typeof child === 'object' && typeof child.type === 'string') visit(child);
    }
  }
  visit(ast);
  return values;
}
function checkImport(file, specifier) {
  const shared = inside(file, ui);
  const hostEntry = file === resolve(platform, 'main.tsx');
  const target = specifier.startsWith('.') ? resolve(dirname(file), specifier) : undefined;
  const targetRelative = target ? slash(relative(root, target)) : specifier;
  if (!shared && (specifier === 'radix-ui' || specifier.startsWith('@radix-ui/'))) fail(file, 'Raw Radix primitives belong to the owned UI package.');
  if (specifier.startsWith('@airline/ui/') && specifier !== '@airline/ui/styles.css') fail(file, 'Import controls through the public UI export @airline/ui.');
  if (!shared && (inside(target ?? '', resolve(root, 'apps/workstation')) || targetRelative.includes('workstation/'))) fail(file, 'Do not import legacy workstation code or styles into the platform document.');
  if (!shared && (inside(target ?? '', resolve(root, 'apps/service')) || specifier === '@airline/service' || specifier.startsWith('@airline/service/'))) fail(file, 'The browser cannot import service code.');
  if (shared && (target && !inside(target, ui) || /^@airline\/(?!ui(?:$|\/))/.test(specifier))) fail(file, 'UI controls cannot depend on application authentication, domain services or operational clients.');
  if (!shared && target && inside(target, resolve(root, 'packages'))) fail(file, 'Use a public package export rather than relative package source.');
  if (!shared && target && inside(target, resolve(platform, 'modules'))) {
    const path = slash(relative(resolve(platform, 'modules'), target));
    const parts = path.split('/');
    const sourceModule = slash(relative(resolve(platform, 'modules'), file)).split('/')[0];
    if (parts[0] !== sourceModule && !(parts.length === 1 || parts.length === 2 && /^index(?:\.[cm]?[jt]sx?)?$/.test(parts[1]))) fail(file, 'Import a feature through its public module entry, not another feature internal.');
  }
  if (!shared && /\.css(?:$|\?)/.test(specifier) && !/\.module\.css$/.test(specifier) && !hostEntry) fail(file, 'Features use scoped CSS Modules; the document entry alone owns global styles.');
  if (!shared && specifier === '@airline/ui/styles.css' && !hostEntry) fail(file, 'Only the platform document entry imports the shared global styles.');
}
try {
  let count = 0;
  for (const file of [...await files(platform), ...await files(ui)]) {
    const source = await readFile(file, 'utf8');
    if (/\.[cm]?[jt]sx?$/.test(file)) {
      count++;
      for (const specifier of imports(file, source)) checkImport(file, specifier);
    } else if (extname(file) === '.css' && inside(file, platform)) {
      count++;
      if (!file.endsWith('.module.css')) fail(file, 'Feature stylesheet files use scoped CSS Modules.');
      const css = postcss.parse(source, { from: file });
      css.walkAtRules(rule => {
        if (['import', 'tailwind', 'theme', 'source', 'font-face'].includes(rule.name) || rule.name === 'layer' && rule.params === 'base') fail(file, 'Do not escape a CSS Module with a global feature rule.');
      });
      css.walkRules(rule => {
        // CSS Modules also scope keyframe names; animation steps are not selectors.
        if (rule.parent.type === 'atrule' && /keyframes$/.test(rule.parent.name)) return;
        const selectors = rule.selector.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '');
        if (/:global\b/.test(selectors) || selectors.split(',').some(selector => !/\.[_a-zA-Z][_a-zA-Z0-9-]*|&/.test(selector))) fail(file, 'A global feature rule must be scoped beneath a local class.');
      });
    }
  }
  if (errors.length) { process.stderr.write(errors.join('\n') + '\n'); process.exitCode = 1; }
  else process.stdout.write(`UI boundaries passed (${count} source files).\n`);
} catch (error) { process.stderr.write(`UI boundaries failed: ${error.message}\n`); process.exitCode = 1; }
