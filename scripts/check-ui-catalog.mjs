import { readdir, readFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { parse } from '@babel/parser';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--root')) throw new Error('Use pnpm ui:catalog:check [--root PATH].');
const root = resolve(args[1] ?? process.cwd());
const ui = resolve(root, 'packages/ui/src');
const parseSource = source => parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program.body;
const unwrap = node => ['TSSatisfiesExpression', 'TSAsExpression', 'TSNonNullExpression'].includes(node?.type) ? unwrap(node.expression) : node;
const name = node => node?.type === 'Identifier' ? node.name : node?.type === 'StringLiteral' ? node.value : undefined;
const property = (object, key) => unwrap(object)?.properties?.find(value => value.type === 'ObjectProperty' && !value.computed && name(value.key) === key)?.value;

async function stories(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map(entry => entry.isDirectory()
    ? stories(resolve(directory, entry.name))
    : entry.name.endsWith('.stories.tsx') ? [resolve(directory, entry.name)] : []))).flat();
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.type === 'string') visit(node);
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) child.forEach(value => walk(value, visit));
    else if (child && typeof child === 'object') walk(child, visit);
  }
}
async function sources(directory) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? sources(resolve(directory, entry.name)) : /\.tsx?$/.test(entry.name) ? [resolve(directory, entry.name)] : []))).flat();
}

/** Cover presentation files through real component imports and JSX compositions. */
async function appCoverage(errors) {
  const app = resolve(root, 'apps/platform-ui/src'), files = new Set(await sources(app));
  if (!files.size) return 0;
  const excluded = JSON.parse(await readFile(resolve(app, 'catalog/coverage.json'), 'utf8')).excluded;
  if (!excluded || Array.isArray(excluded) || typeof excluded !== 'object') throw new Error('Catalog coverage.json needs an excluded object with reasons.');
  const resolveImport = (file, path) => {
    if (!path.startsWith('.')) return undefined;
    const base = resolve(dirname(file), path);
    return [base, `${base}.tsx`, `${base}.ts`, resolve(base, 'index.tsx'), resolve(base, 'index.ts')].find(value => files.has(value));
  };
  const parsed = new Map();
  for (const file of files) {
    const body = parseSource(await readFile(file, 'utf8')), refs = new Set();
    walk(body, node => {
      if (node.type !== 'JSXOpeningElement') return;
      let tag = node.name;
      while (tag?.type === 'JSXMemberExpression') tag = tag.object;
      if (tag?.type !== 'JSXIdentifier') return;
      refs.add(tag.name);
      if (['button', 'input', 'select', 'textarea', 'table', 'details', 'summary'].includes(tag.name)) errors.push(`${relative(root, file)}:${node.loc.start.line}: Use the shared UI control for <${tag.name}>.`);
    });
    const variables = new Map(body.flatMap(node => {
      const declaration = node.type === 'ExportNamedDeclaration' ? node.declaration : node;
      return declaration?.type === 'VariableDeclaration' ? declaration.declarations.map(value => [name(value.id), unwrap(value.init)]) : [];
    }));
    const declaration = body.find(node => node.type === 'ExportDefaultDeclaration')?.declaration;
    const meta = declaration?.type === 'Identifier' ? variables.get(declaration.name) : unwrap(declaration);
    const title = name(property(meta, 'title'));
    const hasStory = body.some(node => node.type === 'ExportNamedDeclaration' && node.exportKind !== 'type' && node.declaration?.type === 'VariableDeclaration' && node.declaration.declarations.some(value => unwrap(value.init)?.type === 'ObjectExpression'));
    const component = name(property(meta, 'component'));
    if (component) refs.add(component);
    const links = body.flatMap(node => {
      if (node.type === 'ImportDeclaration' && node.importKind !== 'type') return node.specifiers.some(value => value.importKind !== 'type' && refs.has(value.local.name)) ? [resolveImport(file, node.source.value)] : [];
      if (['ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) && node.exportKind !== 'type' && node.source) return [resolveImport(file, node.source.value)];
      return [];
    }).filter(Boolean);
    parsed.set(file, { links, appStory: file.endsWith('.stories.tsx') && title?.startsWith('App/') && !!component && hasStory });
  }
  const covered = new Set();
  const visit = file => { if (covered.has(file)) return; covered.add(file); for (const link of parsed.get(file)?.links ?? []) visit(link); };
  for (const [file, value] of parsed) if (value.appStory) visit(file);
  const views = [...files].filter(file => file.endsWith('.tsx') && !file.endsWith('.stories.tsx') && !relative(app, file).startsWith('catalog/'));
  for (const file of views) {
    const path = relative(app, file), reason = excluded[path];
    if (reason !== undefined && (typeof reason !== 'string' || reason.trim().length < 20)) errors.push(`${path}: Give the catalog exclusion a concrete reason.`);
    if (!covered.has(file) && !reason) errors.push(`${path}: Add an App story that imports this presentation or composes it through the real app view.`);
    if (covered.has(file) && reason) errors.push(`${path}: Remove the stale catalog exclusion; an App story now covers this view.`);
  }
  for (const path of Object.keys(excluded)) if (!views.includes(resolve(app, path))) errors.push(`${path}: Remove the catalog exclusion for a missing presentation file.`);
  return views.filter(file => covered.has(file)).length;
}

try {
  const publicSource = parseSource(await readFile(resolve(ui, 'index.ts'), 'utf8'));
  if (publicSource.some(node => node.type === 'ExportAllDeclaration' && node.exportKind !== 'type')) throw new Error('Use explicit public UI exports so catalog coverage can check each component.');
  const exports = new Set(publicSource.filter(node => node.type === 'ExportNamedDeclaration' && node.exportKind !== 'type').flatMap(node => {
    const exported = node.specifiers.filter(value => value.exportKind !== 'type').map(value => name(value.exported));
    if (node.declaration?.type === 'VariableDeclaration') exported.push(...node.declaration.declarations.map(value => name(value.id)));
    else if (node.declaration?.id) exported.push(name(node.declaration.id));
    return exported;
  }));
  const covered = new Set();
  const errors = [];
  for (const file of await stories(ui)) {
    const body = parseSource(await readFile(file, 'utf8'));
    const imports = new Map(body.filter(node => node.type === 'ImportDeclaration' && node.source.value === '@airline/ui' && node.importKind !== 'type')
      .flatMap(node => node.specifiers.filter(value => value.type === 'ImportSpecifier' && value.importKind !== 'type').map(value => [value.local.name, name(value.imported)])));
    const variables = new Map(body.flatMap(node => {
      const declaration = node.type === 'ExportNamedDeclaration' ? node.declaration : node;
      return declaration?.type === 'VariableDeclaration' ? declaration.declarations.map(value => [name(value.id), unwrap(value.init)]) : [];
    }));
    const declaration = body.find(node => node.type === 'ExportDefaultDeclaration')?.declaration;
    const meta = declaration?.type === 'Identifier' ? variables.get(declaration.name) : unwrap(declaration);
    const component = imports.get(name(property(meta, 'component')));
    if (!component || !exports.has(component)) continue;
    const title = name(property(meta, 'title'));
    if (title !== `Controls/${component}`) {
      errors.push(`${relative(root, file)}: Give ${component} its own Controls/${component} entry.`);
      continue;
    }
    const hasStory = body.some(node => node.type === 'ExportNamedDeclaration' && node.exportKind !== 'type'
      && node.declaration?.type === 'VariableDeclaration' && node.declaration.declarations.some(value => unwrap(value.init)?.type === 'ObjectExpression'));
    if (!hasStory) {
      errors.push(`${relative(root, file)}: Export at least one component story.`);
      continue;
    }
    covered.add(component);
    for (const part of unwrap(property(meta, 'subcomponents'))?.properties ?? []) {
      if (part.type !== 'ObjectProperty') continue;
      const exported = imports.get(name(part.value));
      if (exported && exports.has(exported)) covered.add(exported);
    }
  }
  for (const component of exports) {
    if (!covered.has(component)) errors.push(`${component}: Add a component story with public import, component metadata and title Controls/${component} (or include a compound part in subcomponents).`);
  }
  const appViews = await appCoverage(errors);
  if (errors.length) {
    process.stderr.write(`UI catalog check failed:\n${errors.join('\n')}\n`);
    process.exitCode = 1;
  } else process.stdout.write(`UI catalog coverage passed (${covered.size} public components${appViews ? `, ${appViews} app presentation files` : ''}).\n`);
} catch (error) {
  process.stderr.write(`UI catalog check failed: ${error.message}\n`);
  process.exitCode = 1;
}
