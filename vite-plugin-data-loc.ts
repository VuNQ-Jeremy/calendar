/// <reference types="node" />
// Stamps every JSX host element (<div>, <button>, ...) with a data-loc="relative/path.tsx:line"
// attribute at build time. Lets the dev-only inspector overlay (src/dev-inspector.tsx) show
// exactly which source line rendered a given element, so debugging over chat can reference
// a file:line instead of a screenshot.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as babel from '@babel/core';
import type { NodePath, PluginObj } from '@babel/core';
import type { JSXOpeningElement } from '@babel/types';
import type { Plugin } from 'vite';

const TAGGABLE_FILE = /\.tsx$/;
const SKIP_DIR = /node_modules/;
// Components that spread their unknown props onto the host element they render, so a
// data-loc put on the component still reaches the DOM. Deliberately an allowlist, not
// "every capitalised tag": a component that does not forward would swallow the stamp,
// and the inspector would then be silently unable to resolve anything inside it - which
// is exactly how the sidebar wordmark (<Link>Mochi</Link>) became uninspectable.
const FORWARDING_COMPONENTS = new Set(['Link', 'NavLink', 'Form', 'Tabs']);

// Standalone HTML documents imported with ?raw. They never pass through JSX, so they are stamped as text.
const RAW_PAGE = /\/src\/flashcards\/climb\/page\.html\?raw$/;

/**
 * Stamps every tag in an HTML document, including tags inside the script's template strings, which
 * is where such a page builds most of its UI. Works on text, so it relies on Prettier's spacing: a
 * comparison is always `a < b`, never `a <b`. Line count is unchanged.
 */
export function stampHtml(html: string, relPath: string): string {
  let skip: string | null = null;
  return html
    .split('\n')
    .map((line, i) => {
      if (skip) {
        if (line.includes(`</${skip}>`)) skip = null;
        return line;
      }
      const block = /^\s*<(head|style|defs)>/.exec(line)?.[1];
      if (block) {
        if (!line.includes(`</${block}>`)) skip = block;
        return line;
      }
      return line.replace(/<([a-z][a-z0-9]*)(?=[\s/>]|$)/gi, (tag, name: string) =>
        /^(html|body|script)$/i.test(name) ? tag : `${tag} data-loc="${relPath}:${i + 1}"`,
      );
    })
    .join('\n');
}

export function dataLocPlugin(): Plugin {
  let root = process.cwd();

  return {
    name: 'data-loc',
    enforce: 'pre',
    configResolved(config) {
      root = config.root;
    },
    load(id) {
      if (process.env.VITEST || !RAW_PAGE.test(id)) return null;
      const filename = id.split('?')[0];
      this.addWatchFile(filename);
      const relPath = path.relative(root, filename).split(path.sep).join('/');
      return `export default ${JSON.stringify(stampHtml(readFileSync(filename, 'utf8'), relPath))}`;
    },
    transform(code, id) {
      if (process.env.VITEST) return null;
      const [filename] = id.split('?');
      if (!TAGGABLE_FILE.test(filename) || SKIP_DIR.test(filename)) return null;

      const relPath = path.relative(root, filename).split(path.sep).join('/');
      if (!(relPath.startsWith('src/') || relPath.startsWith('app/'))) {
        return null;
      }

      const result = babel.transformSync(code, {
        filename,
        babelrc: false,
        configFile: false,
        plugins: [
          '@babel/plugin-syntax-jsx',
          ['@babel/plugin-syntax-typescript', { isTSX: true }],
          dataLocBabelPlugin(relPath),
        ],
        sourceMaps: true,
      });

      if (!result?.code) return null;
      return { code: result.code, map: result.map };
    },
  };
}

function dataLocBabelPlugin(relPath: string) {
  return ({ types: t }: typeof babel): PluginObj => {
    function stampTabItems(node: JSXOpeningElement) {
      for (const attr of node.attributes) {
        if (attr.type !== 'JSXAttribute' || attr.name.name !== 'tabs') continue;
        if (attr.value?.type !== 'JSXExpressionContainer') continue;
        if (attr.value.expression.type !== 'ArrayExpression') continue;
        for (const item of attr.value.expression.elements) {
          if (item?.type !== 'ObjectExpression' || !item.loc) continue;
          item.properties.push(
            t.objectProperty(
              t.stringLiteral('data-loc'),
              t.stringLiteral(`${relPath}:${item.loc.start.line}`),
            ),
          );
        }
      }
    }

    return {
      visitor: {
        JSXOpeningElement(nodePath: NodePath<JSXOpeningElement>) {
          const nameNode = nodePath.node.name;
          if (nameNode.type !== 'JSXIdentifier') return;
          // Host elements (lowercase tag names like "div") plus the prop-forwarding
          // components above; anything else (<EventModal>) would take data-loc as an
          // unhandled prop and drop it.
          const isHostElement = /^[a-z]/.test(nameNode.name);
          if (!isHostElement && !FORWARDING_COMPONENTS.has(nameNode.name)) return;

          // The DS <Tabs> renders its own buttons, so stamping the component only identifies the
          // strip. Stamp each inline `tabs={[{ id, label }]}` item too; Tabs puts it on the button.
          if (nameNode.name === 'Tabs') stampTabItems(nodePath.node);

          const hasDataLoc = nodePath.node.attributes.some(
            (attr): boolean => attr.type === 'JSXAttribute' && attr.name.name === 'data-loc',
          );
          if (hasDataLoc) return;

          const line = nodePath.node.loc?.start.line;
          if (!line) return;

          nodePath.node.attributes.push(
            t.jsxAttribute(t.jsxIdentifier('data-loc'), t.stringLiteral(`${relPath}:${line}`)),
          );
        },
      },
    };
  };
}
