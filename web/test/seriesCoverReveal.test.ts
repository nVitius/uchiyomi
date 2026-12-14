// Exercise Img's real ref and load handlers with a deterministic clock, as in profileSwitcherPortal.test.ts.
// Browsers report complete for broken images too. Neither failure nor an earlier URL is a decoded cover.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import * as jsx from 'react/jsx-runtime';
import { transformSync } from 'esbuild';
import { bustCover, withCoverBust } from '../lib/coverBust';

const read = (path: string) => readFileSync(join(__dirname, '..', 'components', path), 'utf8');
const code = transformSync(read('ui.tsx'), { loader: 'tsx', format: 'cjs', jsx: 'automatic', target: 'es2022' }).code;

function fixture() {
  let now = 0, hook = 0;
  const slots: any[] = [];
  const modules: Record<string, unknown> = {
    react: {
      useRef(initial: any) { return slots[hook++] ??= { current: initial }; },
      useCallback: (fn: unknown) => fn,
      useState() {
        const i = hook++;
        return [slots[i], (value: unknown) => { slots[i] = value; }];
      },
    },
    'react/jsx-runtime': jsx, 'react-dom': {}, '@/lib/art': {}, '@/lib/layers': {}, '@/lib/i18n': {},
    '@/lib/coverBust': { withCoverBust }, '@/lib/effects': { useReduceEffects: () => false },
  };
  const module = { exports: {} as any };
  vm.runInNewContext(code, { module, exports: module.exports, performance: { now: () => now }, require: (name: string) => modules[name] });
  return (time: number) => {
    now = time;
    hook = 0;
    const tree = module.exports.Img({ src: '/img/series/s/thumb?v=2', instantIfReady: true, alt: '' });
    const [skeleton, image] = tree.props.children;
    return { skeleton: !!skeleton, image: image.type === 'img' ? image.props : null };
  };
}

test('Library tiles and list rows opt into instant covers without forcing lazy images to load', () => {
  const cards = read('cards.tsx');
  for (const component of ['SeriesTile', 'SeriesRow']) {
    const body = cards.split('export function ' + component + '(')[1].split('export function ')[0];
    assert.match(body, /<Img src=\{libraryThumb\(series\.id, coverScope\)\} instantIfReady .*eager=\{eager\}/);
  }
  const render = fixture();
  const { image } = render(0);
  assert.equal(image.loading, 'lazy');
  image.ref({ complete: true, naturalWidth: 120 });
  assert.equal(render(0).skeleton, false);
  assert.doesNotMatch(render(0).image.className, /opacity-0|duration-700/);
  render(400).image.onLoad();
  assert.doesNotMatch(render(400).image.className, /duration-700/, 'a later load event must not replay the animation');
});

test('quick delivery skips the reveal while new art, slow loads and errors follow the current URL', () => {
  const render = fixture();
  const { image } = render(0);
  image.ref({ complete: false });
  render(12).image.onLoad();
  assert.doesNotMatch(render(12).image.className, /opacity-0|duration-700/);
  bustCover('s');
  const changed = render(400);
  assert.notEqual(changed.image.src, image.src);
  assert.equal(changed.skeleton, true);
  changed.image.ref({ complete: false });
  render(600).image.onLoad();
  assert.match(render(600).image.className, /duration-700.*opacity-100/);

  const broken = fixture();
  broken(0).image.ref({ complete: true, naturalWidth: 0 });
  assert.equal(broken(0).skeleton, true);
  broken(1).image.onError();
  assert.deepEqual(broken(1), { skeleton: false, image: null });
});
