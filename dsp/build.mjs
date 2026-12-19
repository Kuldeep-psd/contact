// Compiles dsp/reverb.dsp to src/synth/reverb.wasm plus the few numbers the loader needs.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'grass-dsp-'));
execFileSync(process.execPath, ['node_modules/@grame/faustwasm/scripts/faust2wasm.js', 'dsp/reverb.dsp', out], { stdio: 'inherit' });
const meta = JSON.parse(readFileSync(join(out, 'dsp-meta.json'), 'utf8'));
const params = {};
const walk = (items) => items.forEach((i) => (i.items ? walk(i.items) : (params[i.shortname] = i.index)));
walk(meta.ui);
copyFileSync(join(out, 'dsp-module.wasm'), 'src/synth/reverb.wasm');
writeFileSync('src/synth/reverb.json', JSON.stringify({ size: meta.size, params }) + '\n');
rmSync(out, { recursive: true });
