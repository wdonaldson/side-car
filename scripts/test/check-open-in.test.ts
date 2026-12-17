import { describe, expect, it } from 'vitest';
import { checkOpenIn, type OpenInInput } from '../check-open-in.js';

const component = (extra = ''): string => `import { OpenInPlatform } from '../../ui/index.js';\nexport const A = () => <OpenInPlatform platform="github" href={h} />;${extra}`;
const anchor = '<a className="queue-open" href={href} target="_blank" rel="noopener noreferrer">x</a>';

const base = (): OpenInInput => ({
  registry: [
    { id: 'row', label: 'Queue row', file: 'web/src/a/Row.tsx', via: 'anchor' },
    { id: 'col', label: 'Action column', file: 'web/src/a/Col.tsx', via: 'component' },
    { id: 'card', label: 'Focus card', file: 'web/src/f/Card.tsx', pending: 'F03 T015' },
  ],
  files: { 'web/src/a/Row.tsx': anchor, 'web/src/a/Col.tsx': component() },
  webFiles: { 'web/src/a/Row.tsx': anchor, 'web/src/a/Col.tsx': component() },
});

describe('check:open-in', () => {
  it('passes when every built surface links out the registered way and every pending screen does not exist yet', () => {
    expect(checkOpenIn(base())).toEqual([]);
  });

  it('fails a built surface that does not render the shared component', () => {
    const i = base();
    i.files['web/src/a/Col.tsx'] = 'export const A = () => <a href="/x">x</a>;';
    expect(checkOpenIn(i).join('\n')).toMatch(/Action column.*OpenInPlatform/);
  });

  it('fails a built anchor that does not open a new tab safely', () => {
    const i = base();
    i.files['web/src/a/Row.tsx'] = '<a href={href} target="_blank">x</a>';
    expect(checkOpenIn(i).join('\n')).toMatch(/Queue row.*noopener/);
    i.files['web/src/a/Row.tsx'] = '<a href={href} rel="noopener noreferrer">x</a>';
    expect(checkOpenIn(i).join('\n')).toMatch(/Queue row.*new tab/);
  });

  it('fails a built surface whose file is missing', () => {
    const i = base();
    delete i.files['web/src/a/Row.tsx'];
    expect(checkOpenIn(i).join('\n')).toMatch(/Queue row.*does not exist/);
  });

  it('fails a pending surface whose screen has appeared, so it is registered as built', () => {
    const i = base();
    i.files['web/src/f/Card.tsx'] = '<div/>';
    expect(checkOpenIn(i).join('\n')).toMatch(/Focus card.*now exists.*built/);
  });

  it('fails a pending surface that names no task', () => {
    const i = base();
    i.registry[2] = { id: 'card', label: 'Focus card', file: 'web/src/f/Card.tsx', pending: 'later' };
    expect(checkOpenIn(i).join('\n')).toMatch(/Focus card.*names no task/);
  });

  it('fails a screen that uses the shared component but is not registered', () => {
    const i = base();
    i.webFiles['web/src/g/New.tsx'] = component();
    expect(checkOpenIn(i).join('\n')).toMatch(/web\/src\/g\/New\.tsx.*not in scripts\/open-in-surfaces\.json/);
  });

  it('lets the shell header and the component itself use it without registering', () => {
    const i = base();
    i.webFiles['web/src/ui/OpenInPlatform.tsx'] = 'export function OpenInPlatform() {}';
    i.webFiles['web/src/shell/app/ScreenHeader.tsx'] = component();
    expect(checkOpenIn(i)).toEqual([]);
  });

  it('fails any anchor that opens a new tab without rel="noopener noreferrer"', () => {
    const i = base();
    i.webFiles['web/src/h/Other.tsx'] = '<a href={h} target="_blank">x</a>';
    expect(checkOpenIn(i).join('\n')).toMatch(/web\/src\/h\/Other\.tsx.*noopener/);
  });
});
