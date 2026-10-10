import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { builtinModules } from 'node:module';
import { parse } from '@babel/parser';
import postcss from 'postcss';
import selectorParser from 'postcss-selector-parser';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--root')) throw new Error('Use pnpm ui:boundaries [--root PATH].');
const root = resolve(args[1] ?? process.cwd());
const platform = resolve(root, 'apps/platform-ui/src');
const application = resolve(root, 'apps/platform-ui');
const ui = resolve(root, 'packages/ui/src');
const client = resolve(root, 'packages/operational-client/src');
const documentEntries = new Set();
const serverModules = new Set(builtinModules.flatMap(name => [name, 'node:' + name]));
const errors = [];
const inside = (file, directory) => file === directory || file.startsWith(directory + sep);
const slash = value => value.split(sep).join('/');

async function files(directory, optional = false) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (optional && error.code === 'ENOENT') return []; throw error; }
  return (await Promise.all(entries.filter(entry => !['node_modules', 'dist', 'storybook-static', '.git'].includes(entry.name)).map(entry => entry.isDirectory() ? files(resolve(directory, entry.name)) : [resolve(directory, entry.name)]))).flat();
}
async function findDocumentEntries() {
  for (const file of (await files(application)).filter(file => extname(file) === '.html')) {
    const source = (await readFile(file, 'utf8')).replace(/<!--[\s\S]*?-->/g, '');
    for (const tag of source.matchAll(/<script\b([^>]*)>/gi)) {
      const attributes = new Map([...tag[1].matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(match => [match[1].toLowerCase(), match[2] ?? match[3]]));
      const src = attributes.get('src');
      if (attributes.get('type') !== 'module' || !src || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(src)) continue;
      const pathname = src.split(/[?#]/, 1)[0];
      const entry = pathname.startsWith('/') ? resolve(application, '.' + pathname) : resolve(dirname(file), pathname);
      if (inside(entry, platform)) documentEntries.add(entry);
    }
  }
}
function fail(file, message) { errors.push(`${slash(relative(root, file))}: ${message}`); }
function imports(file, source) {
  const ast = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'], createImportExpressions: true });
  const values = [];
  function visit(node) {
    const jsxFrame = node.type === 'JSXOpeningElement' && node.name.type === 'JSXIdentifier' && node.name.name === 'iframe';
    const createdFrame = node.type === 'CallExpression'
      && (node.callee?.name === 'createElement' || node.callee?.property?.name === 'createElement')
      && node.arguments[0]?.type === 'StringLiteral' && node.arguments[0].value === 'iframe';
    if (jsxFrame || createdFrame) fail(file, 'Do not compose the platform with an iframe; use bounded modules.');
    if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) && node.source?.type === 'StringLiteral') values.push(node.source.value);
    if (node.type === 'TSImportType' && node.source?.type === 'StringLiteral') values.push(node.source.value);
    if (node.type === 'TSImportEqualsDeclaration' && node.moduleReference?.type === 'TSExternalModuleReference' && node.moduleReference.expression?.type === 'StringLiteral') values.push(node.moduleReference.expression.value);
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
  const sharedClient = inside(file, client);
  const hostEntry = documentEntries.has(file);
  const target = specifier.startsWith('.') ? resolve(dirname(file), specifier) : undefined;
  const targetRelative = target ? slash(relative(root, target)) : specifier;
  if (serverModules.has(specifier)) fail(file, 'Browser sources cannot import Node server modules.');
  if (!shared && (specifier === 'radix-ui' || specifier.startsWith('radix-ui/') || specifier.startsWith('@radix-ui/'))) fail(file, 'Raw Radix primitives belong to the owned UI package.');
  if (specifier.startsWith('@airline/ui/') && specifier !== '@airline/ui/styles.css') fail(file, 'Import controls through the public UI export @airline/ui.');
  if (specifier.startsWith('@airline/operational-client/')) fail(file, 'Use the public operational client export @airline/operational-client.');
  if (!shared && (inside(target ?? '', resolve(root, 'legacy/workstation')) || targetRelative.includes('workstation/') || specifier === '@airline/legacy-workstation' || specifier.startsWith('@airline/legacy-workstation/'))) fail(file, 'Do not import legacy workstation code or styles into the platform document.');
  if (!shared && (inside(target ?? '', resolve(root, 'apps/service')) || specifier === '@airline/service' || specifier.startsWith('@airline/service/'))) fail(file, 'The browser cannot import service code.');
  if (shared && (target && !inside(target, ui) || /^@airline\/(?!ui(?:$|\/))/.test(specifier))) fail(file, 'UI controls cannot depend on application authentication, domain services or operational clients.');
  if (sharedClient && (target && !inside(target, client) || /^@airline\/(?!contracts(?:$|\/)|operational-client$)/.test(specifier) || specifier === 'radix-ui' || specifier.startsWith('radix-ui/') || specifier.startsWith('@radix-ui/') || /\.css(?:$|\?)/.test(specifier))) fail(file, 'The operational client cannot depend on application, service or presentation code.');
  if (!shared && !sharedClient && target && inside(target, resolve(root, 'packages'))) fail(file, 'Use a public package export rather than relative package source.');
  if (!shared && target && inside(target, resolve(platform, 'modules'))) {
    const path = slash(relative(resolve(platform, 'modules'), target));
    const parts = path.split('/');
    const sourceModule = slash(relative(resolve(platform, 'modules'), file)).split('/')[0];
    if (parts[0] !== sourceModule && !(parts.length === 1 || parts.length === 2 && /^index(?:\.[cm]?[jt]sx?)?$/.test(parts[1]))) fail(file, 'Import a feature through its public module entry, not another feature internal.');
  }
  if (!shared && /\.css(?:$|\?)/.test(specifier) && !/\.module\.css$/.test(specifier) && !(hostEntry && specifier === '@airline/ui/styles.css')) fail(file, 'Features use scoped CSS Modules; the document entry alone owns shared global styles.');
  if (!shared && specifier === '@airline/ui/styles.css' && !hostEntry) fail(file, 'Only the platform document entry imports the shared global styles.');
}

const unscoped = { scoped: false, ancestorScoped: false };
function selectorScope(selector, parent = unscoped, implicitParent = false) {
  // A nested selector without & is a descendant of its local parent. With &,
  // only the explicit nesting position carries the parent's scope.
  let nesting = false;
  selector.walkNesting(() => { nesting = true; });
  let ancestorScoped = implicitParent && !nesting && parent.scoped;
  let scoped = ancestorScoped;
  for (const node of selector.nodes) {
    if (node.type === 'class') scoped = true;
    else if (node.type === 'nesting') {
      scoped ||= parent.scoped;
      ancestorScoped ||= parent.ancestorScoped;
    } else if (node.type === 'combinator') {
      // A descendant remains inside the local scope. A sibling only keeps a
      // local ancestor; the previous sibling's own class cannot scope it.
      if (!['+', '~', '||'].includes(node.value.trim())) ancestorScoped = scoped;
      scoped = ancestorScoped;
    } else if (node.type === 'pseudo' && [':is', ':where', ':local'].includes(node.value.toLowerCase()) && node.nodes?.length) {
      const branches = node.nodes.map(branch => selectorScope(branch, parent));
      scoped ||= branches.every(branch => branch.scoped);
      ancestorScoped ||= branches.every(branch => branch.ancestorScoped);
    }
    // Classes in :not(), :has(), attributes and other conditions do not put
    // the matched element inside that class's local scope.
  }
  return { scoped, ancestorScoped };
}

function checkStyles(file, source) {
  const css = postcss.parse(source, { from: file });
  const scopes = new Map();
  css.walkAtRules(rule => {
    // Match the CSS Modules keyframe transform, including vendor spellings.
    if (/keyframes$/i.test(rule.name) && /^\s*:global\s*\((.+)\)\s*$/.test(rule.params)) fail(file, 'Global keyframe names belong to the shared UI stylesheet; use local keyframes in a CSS Module.');
    if (['import', 'tailwind', 'theme', 'source', 'font-face'].includes(rule.name) || rule.name === 'layer' && rule.params === 'base') fail(file, 'Do not escape a CSS Module with a global feature rule.');
  });
  css.walkRules(rule => {
    // CSS Modules also scope keyframe names; animation steps are not selectors.
    if (rule.parent.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return;
    let parent = rule.parent;
    while (parent && parent.type !== 'rule') parent = parent.parent;
    const parentScope = scopes.get(parent) ?? unscoped;
    const selectors = selectorParser().astSync(rule.selector);
    let global = false;
    selectors.walkPseudos(pseudo => { if (pseudo.value.toLowerCase() === ':global') global = true; });
    const branches = selectors.nodes.map(selector => selectorScope(selector, parentScope, Boolean(parent)));
    const scope = {
      scoped: !global && branches.every(branch => branch.scoped),
      ancestorScoped: !global && branches.every(branch => branch.ancestorScoped),
    };
    scopes.set(rule, scope);
    if (!scope.scoped) fail(file, 'A global feature rule must be scoped beneath a local class.');
  });
}
try {
  await findDocumentEntries();
  let count = 0;
  for (const file of [...await files(platform), ...await files(ui), ...await files(client, true)]) {
    const source = await readFile(file, 'utf8');
    if (/\.[cm]?[jt]sx?$/.test(file)) {
      count++;
      for (const specifier of imports(file, source)) checkImport(file, specifier);
    } else if (extname(file) === '.css' && inside(file, client)) {
      count++;
      fail(file, 'The operational client cannot depend on presentation styles.');
    } else if (extname(file) === '.css' && inside(file, platform)) {
      count++;
      if (!file.endsWith('.module.css')) fail(file, 'Feature stylesheet files use scoped CSS Modules.');
      checkStyles(file, source);
    }
  }
  if (errors.length) { process.stderr.write(errors.join('\n') + '\n'); process.exitCode = 1; }
  else process.stdout.write(`UI boundaries passed (${count} source files).\n`);
} catch (error) { process.stderr.write(`UI boundaries failed: ${error.message}\n`); process.exitCode = 1; }
