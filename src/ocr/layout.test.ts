import { describe, expect, it } from 'vitest';
import { linesToText } from './layout';
import { unwrapParagraph } from '../output';

const line = (text: string, top: number) => ({ text, top, bottom: top + 40 });

describe('linesToText', () => {
  it('puts a blank line where the page has a wider gap', () => {
    const page = [
      line('INT. LIGHTHOUSE - NIGHT', 190),
      line('The lamp turns slowly over the black sea.', 310),
      line('MARA', 430),
      line('Is anyone up there?', 490),
    ];
    expect(linesToText(page)).toBe('INT. LIGHTHOUSE - NIGHT\n\nThe lamp turns slowly over the black sea.\n\nMARA\nIs anyone up there?');
  });

  it('reads lines top to bottom and drops empty ones', () => {
    expect(linesToText([line('second', 100), line('  ', 80), line('first', 40)])).toBe('first\nsecond');
    expect(linesToText([])).toBe('');
  });
});

describe('unwrapParagraph', () => {
  it('starts a new paragraph at a cue that lost its blank line', () => {
    expect(unwrapParagraph('The lamp turns slowly.\nMARA\nIs anyone\nup there?')).toBe('The lamp turns slowly.\n\nMARA\nIs anyone\nup there?');
  });

  it('keeps a heading on its own', () => {
    expect(unwrapParagraph('INT. KITCHEN - NIGHT\nRain on the\nwindow.')).toBe('INT. KITCHEN - NIGHT\nRain on the\nwindow.');
  });
});

describe('linesToText on single-spaced pages', () => {
  it('finds the paragraph gap when most lines are single-spaced', () => {
    // 30 px glyph boxes, 40 px pitch, one blank line.
    const page = ['One', 'two', 'three', 'four', 'five'].map((text, i) => ({ text, top: i * 40 + (i >= 3 ? 40 : 0), bottom: i * 40 + (i >= 3 ? 40 : 0) + 30 }));
    expect(linesToText(page)).toBe('One\ntwo\nthree\n\nfour\nfive');
  });
});
