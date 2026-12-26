import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

/** `shader(...)` の呼び出しを、場所を記録する関数を通す形に書き換える。行番号は変わらない */
export function markShaderSites(code: string, file: string) {
  const sites: string[] = [];
  const marked = code.replace(/(?<![\w.])shader\(/g, (_, at: number) => {
    const before = code.slice(0, at).split('\n');
    const site = `${file.slice(SRC.length)}:${before.length}:${before[before.length - 1].length + 1}`;
    sites.push(site);
    return `__shaderAt('${site}', shader)(`;
  });
  return { code: marked, sites };
}

const sources = () =>
  readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => ({ name, code: readFileSync(SRC + name, 'utf8') }));

export const shaderSites = () => sources().flatMap(({ name, code }) => markShaderSites(code, SRC + name).sites);

/** shader() を通さずに作る材質や、別の名前で取り込んだ shader() は、上の一覧に現れない */
export const otherMaterials = () =>
  sources()
    .filter(({ name, code }) => name !== 'render/material.ts' && /new (THREE\.)?\w*Material\b|\bshader as\b/.test(code))
    .map(({ name }) => name);
