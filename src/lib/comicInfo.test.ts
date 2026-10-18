import { describe, expect, it } from 'vitest';
import { parseComicInfo, splitList } from './comicInfo';

const SAMPLE = `﻿<?xml version="1.0" encoding="utf-8"?>
<ComicInfo xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Title>Days of Future Past</Title>
  <Series>Uncanny X-Men</Series>
  <Number>141</Number>
  <Count>544</Count>
  <Volume>1963</Volume>
  <Summary>Kate Pryde &amp; the X-Men &lt;in 2013&gt;</Summary>
  <Year>1981</Year>
  <Month>1</Month>
  <Writer>Chris Claremont, John Byrne</Writer>
  <Penciller>John Byrne</Penciller>
  <Inker>Terry Austin</Inker>
  <Colorist>Glynis Wein</Colorist>
  <Letterer>Tom Orzechowski</Letterer>
  <CoverArtist>John Byrne, Terry Austin</CoverArtist>
  <Editor>Louise Jones</Editor>
  <Publisher>Marvel</Publisher>
  <Manga>No</Manga>
  <Characters>Kitty Pryde; Wolverine, Storm</Characters>
  <StoryArc>Days of Future Past</StoryArc>
  <PageCount>36</PageCount>
  <Pages>
    <Page Image="0" Type="FrontCover" />
    <Page Image="1" />
  </Pages>
</ComicInfo>`;

describe('parseComicInfo', () => {
  it('reads core fields, creators and lists', () => {
    const info = parseComicInfo(SAMPLE)!;
    expect(info.series).toBe('Uncanny X-Men');
    expect(info.number).toBe('141');
    expect(info.count).toBe(544);
    expect(info.volume).toBe(1963);
    expect(info.year).toBe(1981);
    expect(info.summary).toBe('Kate Pryde & the X-Men <in 2013>');
    expect(info.creators.writer).toEqual(['Chris Claremont', 'John Byrne']);
    expect(info.creators.penciller).toEqual(['John Byrne']);
    expect(info.creators.coverArtist).toEqual(['John Byrne', 'Terry Austin']);
    expect(info.characters).toEqual(['Kitty Pryde', 'Wolverine', 'Storm']);
    expect(info.storyArc).toEqual(['Days of Future Past']);
    expect(info.pageCount).toBe(36);
    expect(info.publisher).toBe('Marvel');
  });

  it('returns null for something that is not ComicInfo', () => {
    expect(parseComicInfo('<rss></rss>')).toBeNull();
  });

  it('tolerates empty and self-closing elements', () => {
    const info = parseComicInfo('<ComicInfo><Series>Saga</Series><Writer></Writer><Number/></ComicInfo>')!;
    expect(info.series).toBe('Saga');
    expect(info.creators.writer).toBeUndefined();
  });
});

describe('splitList', () => {
  it('dedupes case-insensitively and trims', () => {
    expect(splitList(' Brian K. Vaughan ,brian k. vaughan, Fiona Staples')).toEqual(['Brian K. Vaughan', 'Fiona Staples']);
  });
});
