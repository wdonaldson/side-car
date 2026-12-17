import { describe, expect, it } from 'vitest';
import { MAX_TRAILER_LINES, MAX_TRAILER_LINE_LENGTH, extractTrailers } from '../domain/trailers.js';

// F04 T001 (#49): the lines of a PR's commit messages that say who or what wrote it. The text is hostile (a commit message is chosen by its
// author), so the extractor is bounded, linear and keeps nothing but the lines it returns.

const msg = (...paragraphs: string[]): string => paragraphs.join('\n\n');

describe('the lines it keeps', () => {
  const cases: [string, string[], string[]][] = [
    ['a trailer in the last paragraph', [msg('Add retries', 'Counts the second attempt.', 'Co-Authored-By: Claude <noreply@example.test>')], ['Co-Authored-By: Claude <noreply@example.test>']],
    ['several trailers, in order', [msg('Add retries', 'Signed-off-by: Ada <ada@example.test>\nCo-Authored-By: Claude <noreply@example.test>')], ['Signed-off-by: Ada <ada@example.test>', 'Co-Authored-By: Claude <noreply@example.test>']],
    ['a Generated-by trailer', [msg('Add retries', 'Generated-by: acme-agent 2.1')], ['Generated-by: acme-agent 2.1']],
    ['a signature line with an emoji before it', [msg('Add retries', '\u{1F916} Generated with [Claude Code](https://claude.com/claude-code)')], ['\u{1F916} Generated with [Claude Code](https://claude.com/claude-code)']],
    ['a signature line anywhere in the message, not only the last paragraph', [msg('Add retries', 'Generated with Acme Agent', 'Reviewed-by: Sofia')], ['Generated with Acme Agent', 'Reviewed-by: Sofia']],
    ['the phrase "Authored by an agent", in any case', [msg('Fix', 'authored by an agent (acme)')], ['authored by an agent (acme)']],
    ['Windows line ends', ['Add retries\r\n\r\nCo-Authored-By: Claude <noreply@example.test>\r\n'], ['Co-Authored-By: Claude <noreply@example.test>']],
    ['the trailers of every commit, in commit order', [msg('One', 'Signed-off-by: Ada'), msg('Two', 'Signed-off-by: Sofia')], ['Signed-off-by: Ada', 'Signed-off-by: Sofia']],
    ['a line seen twice, once', [msg('One', 'Signed-off-by: Ada'), msg('Two', 'Signed-off-by: Ada')], ['Signed-off-by: Ada']],
  ];
  it.each(cases)('keeps %s', (_name, messages, expected) => {
    expect(extractTrailers(messages)).toEqual(expected);
  });
});

describe('the lines it leaves out', () => {
  const cases: [string, string[]][] = [
    ['the subject and the body, when the last paragraph is prose', [msg('Fix: the retry count', 'Why: the second branch reset it.\nAnd more prose here.', 'Closes the loop on retries.')]],
    ['a subject that looks like a trailer, when it is the only paragraph', ['Fix: the retry count']],
    ['a line of the last paragraph that is not a trailer', [msg('Add retries', 'Some prose\nanother line')]],
    ['a token with a space, a digit or an underscore in it', [msg('Add', 'Not a trailer: value\nCo2-Authored: x\nco_authored: y')]],
    ['a trailer with no value', [msg('Add', 'Signed-off-by:')]],
    ['a colon with no space after it (a URL, a time)', [msg('Add', 'https://example.test/path\nAt 12:30')]],
    ['an empty or blank message', ['', '   \n\n  ']],
    ['no messages', []],
  ];
  it.each(cases)('leaves out %s', (_name, messages) => {
    expect(extractTrailers(messages)).toEqual([]);
  });
});

describe('bounds', () => {
  it(`cuts a line at ${MAX_TRAILER_LINE_LENGTH} characters`, () => {
    const [line] = extractTrailers([msg('Add', `Co-Authored-By: ${'x'.repeat(500)}`)]);
    expect(line).toHaveLength(MAX_TRAILER_LINE_LENGTH);
    expect(line?.startsWith('Co-Authored-By: xxx')).toBe(true);
  });

  it('does not cut a character in two at the limit', () => {
    const prefix = 'Co-Authored-By: ';
    const [line] = extractTrailers([msg('Add', `${prefix}${'x'.repeat(MAX_TRAILER_LINE_LENGTH - prefix.length - 1)}\u{1F916}`)]);
    expect(line?.length).toBeLessThanOrEqual(MAX_TRAILER_LINE_LENGTH);
    expect(line?.codePointAt((line?.length ?? 1) - 1)).toBeLessThan(0xd800);
  });

  it(`keeps at most ${MAX_TRAILER_LINES} lines for a PR`, () => {
    const messages = Array.from({ length: 80 }, (_, i) => msg('Change', `Signed-off-by: Person ${i}`));
    const lines = extractTrailers(messages);
    expect(lines).toHaveLength(MAX_TRAILER_LINES);
    expect(lines[0]).toBe('Signed-off-by: Person 0');
    expect(lines[MAX_TRAILER_LINES - 1]).toBe(`Signed-off-by: Person ${MAX_TRAILER_LINES - 1}`);
  });

  it(`keeps at most ${MAX_TRAILER_LINES} lines out of one message of thousands`, () => {
    const body = Array.from({ length: 5000 }, (_, i) => `Reviewed-by: Person ${i}`).join('\n');
    expect(extractTrailers([msg('Change', body)])).toHaveLength(MAX_TRAILER_LINES);
  });

  it('replaces control characters, so a line is plain text', () => {
    expect(extractTrailers([msg('Add', 'Co-Authored-By: Claude\u0000 \u001b[31m<x>')])).toEqual(['Co-Authored-By: Claude   [31m<x>']);
  });
});

describe('hostile text', () => {
  const timed = (fn: () => unknown): number => {
    const t = performance.now();
    fn();
    return performance.now() - t;
  };
  const SHAPES = ['a-', 'a: ', ':', ': ', '-', 'Generated with ', ' ', '\n', '\n\n', '\r', 'Co-Authored-By: ', '\u{1F916}'];

  it.each(SHAPES)('finishes quickly on a megabyte of %j', (shape) => {
    const text = shape.repeat(Math.ceil((1024 * 1024) / shape.length));
    expect(timed(() => extractTrailers([text, `Subject\n\n${text}`]))).toBeLessThan(1500);
  });

  it('finishes quickly on ten thousand commits', () => {
    const messages = Array.from({ length: 10_000 }, (_, i) => msg('Change', `Signed-off-by: Person ${i % 7}`));
    expect(timed(() => extractTrailers(messages))).toBeLessThan(1500);
  });

  it('returns a hostile line as text, whole, and never throws on it', () => {
    const line = 'Co-Authored-By: $(rm -rf /) <script>alert(1)</script> ${{ secrets.X }}';
    expect(extractTrailers([msg('Add', line)])).toEqual([line]);
  });
});
