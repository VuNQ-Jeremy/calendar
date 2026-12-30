import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { stampHtml } from '../vite-plugin-data-loc';

describe('stampHtml', () => {
  it('stamps static tags and tags inside script templates with their line', () => {
    const out = stampHtml(
      '<body>\n<p>a</p>\n<script>\nx = `<b class="y">${i < b}</b>`;\n</script>',
      'p.html',
    );
    expect(out).toContain('<p data-loc="p.html:2">a</p>');
    expect(out).toContain('`<b data-loc="p.html:4" class="y">${i < b}</b>`');
    expect(out).toContain('\n<script>\n');
  });

  it('leaves the head, styles and svg defs alone', () => {
    const src =
      '<head>\n<title>t</title>\n</head>\n<style>\na{}\n</style>\n<defs>\n<path d="M0 0"/>\n</defs>';
    expect(stampHtml(src, 'p.html')).toBe(src);
  });

  it('keeps the climb page script valid and its data marker intact', () => {
    const page = readFileSync('src/flashcards/climb/page.html', 'utf8');
    const out = stampHtml(page, 'src/flashcards/climb/page.html');
    expect(out.split('/*CLIMB_DATA*/ null')).toHaveLength(2);
    expect(out.split('</body>')).toHaveLength(2);
    expect(out.split('\n')).toHaveLength(page.split('\n').length);
    const script = out.slice(out.lastIndexOf('<script>') + 8, out.lastIndexOf('</script>'));
    expect(() => new Script(script)).not.toThrow();
    expect(script).toContain('data-loc=');
  });
});
