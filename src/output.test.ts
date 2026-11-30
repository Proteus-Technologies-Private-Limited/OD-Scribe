/**
 * From results to the text the writer reviews, and from that text to the
 * Fountain inserted — checked against core's own Fountain parser, so "Action
 * paragraphs" really does come out as Action.
 */
import { describe, expect, it } from 'vitest';
import { planFountainInsert } from '@core/utils/pasteFountain';
import { fountainFor, formatTimestamp, ocrText, transcriptText, unwrapParagraph } from './output';

const types = (fountain: string) => (planFountainInsert(fountain)?.blocks ?? []).map((b) => b.type);

describe('formatTimestamp', () => {
  it('shows minutes and seconds, and hours past an hour', () => {
    expect(formatTimestamp(0)).toBe('00:00');
    expect(formatTimestamp(83.9)).toBe('01:23');
    expect(formatTimestamp(3723)).toBe('1:02:03');
    expect(formatTimestamp(-5)).toBe('00:00');
  });
});

describe('transcriptText', () => {
  const result = {
    segments: [
      { start: 0, end: 20, text: ' We open on the harbour. ' },
      { start: 20, end: 45, text: 'Fog everywhere.' },
      { start: 48, end: 60, text: 'Then the boat appears.', pauseBefore: true },
    ],
  };

  it('runs stretches together until a long pause', () => {
    expect(transcriptText(result, false)).toBe('We open on the harbour. Fog everywhere.\n\nThen the boat appears.');
  });

  it('gives every stretch its own paragraph and time when asked', () => {
    expect(transcriptText(result, true)).toBe('[00:00] We open on the harbour.\n\n[00:20] Fog everywhere.\n\n[00:48] Then the boat appears.');
  });

  it('is empty for an empty transcript', () => {
    expect(transcriptText({ segments: [] }, true)).toBe('');
  });
});

describe('ocrText', () => {
  it('separates pages with a blank line and tidies whitespace', () => {
    expect(ocrText({ pages: ['Line one  \r\nwraps here\n\n\n\nNext', '', '  Page two  '] })).toBe('Line one wraps here\n\nNext\n\nPage two');
  });

  it('joins lines the page edge wrapped, and the halves of a hyphenated word', () => {
    expect(unwrapParagraph('Anna waits by the\nwindow, watch-\ning the road.')).toBe('Anna waits by the window, watching the road.');
  });

  it('keeps the line breaks under a heading or a cue', () => {
    expect(unwrapParagraph('MARK\nYou came back.')).toBe('MARK\nYou came back.');
    expect(unwrapParagraph('INT. KITCHEN - NIGHT\nRain.')).toBe('INT. KITCHEN - NIGHT\nRain.');
  });
});

describe('fountainFor', () => {
  const notes = 'INT. KITCHEN - NIGHT\n\nAnna waits by the window.\n\nMARK\nYou came back.';

  it('keeps the text as written for screenplay elements', () => {
    expect(fountainFor(notes, 'fountain')).toBe(notes);
    expect(types(fountainFor(notes, 'fountain'))).toEqual(['sceneHeading', 'action', 'character', 'dialogue']);
    // Lines the writer left in the preview stay as separate lines.
    expect(types(fountainFor('Anna waits by the\nwindow.', 'fountain'))).toEqual(['action', 'action']);
  });

  it('makes every paragraph one Action, whatever it looks like', () => {
    const fountain = fountainFor(notes, 'action');
    expect(fountain).toBe('!INT. KITCHEN - NIGHT\n\n!Anna waits by the window.\n\n!MARK You came back.');
    expect(fountainFor('Anna waits by the\nwindow.', 'action')).toBe('!Anna waits by the window.');
    expect(types(fountain)).toEqual(['action', 'action', 'action']);
  });

  it('gives nothing for blank text', () => {
    expect(fountainFor('  \n\n ', 'action')).toBe('');
    expect(fountainFor('  \n\n ', 'fountain')).toBe('');
  });
});
