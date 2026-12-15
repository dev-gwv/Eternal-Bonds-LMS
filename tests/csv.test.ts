import { describe, expect, test } from 'bun:test';
import { parseDelimited } from '../apps/web/src/shared/csv.ts';

describe('parseDelimited', () => {
  test('commas, quotes and a doubled quote', () => {
    expect(parseDelimited('name,email\n"Sharma, Priya",p@x.com\n"Say ""hi""",h@x.com\n')).toEqual([
      ['name', 'email'],
      ['Sharma, Priya', 'p@x.com'],
      ['Say "hi"', 'h@x.com'],
    ]);
  });
  test('tab-separated paste from a sheet, CRLF, blank lines dropped', () => {
    expect(parseDelimited('name\temail\r\nA\ta@x.com\r\n\r\nB\tb@x.com')).toEqual([
      ['name', 'email'],
      ['A', 'a@x.com'],
      ['B', 'b@x.com'],
    ]);
  });
  test('semicolons (Excel in some locales) and a byte-order mark', () => {
    expect(parseDelimited('﻿name;email\nA;a@x.com')).toEqual([
      ['name', 'email'],
      ['A', 'a@x.com'],
    ]);
  });
  test('a newline inside quotes stays in the cell', () => {
    expect(parseDelimited('name,note\nA,"line 1\nline 2"')).toEqual([
      ['name', 'note'],
      ['A', 'line 1\nline 2'],
    ]);
  });
});
