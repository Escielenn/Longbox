import { describe, expect, it } from 'vitest';
import { MAX_COMICINFO_CHARS, parseComicInfo, splitList } from './comicInfo';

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

describe('ComicInfo.xml from someone who means harm', () => {
  it('reads tags that never close in one pass, not one pass per tag', () => {
    const evil = `<ComicInfo>${'<a>'.repeat(200_000)}<Series>Saga</Series></ComicInfo>`;
    const started = performance.now();
    expect(parseComicInfo(evil)?.series).toBe('Saga');
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('copes with many different tag names left open', () => {
    const evil = `<ComicInfo>${Array.from({ length: 50_000 }, (_, i) => `<t${i}>`).join('')}<Series>Saga</Series></ComicInfo>`;
    const started = performance.now();
    parseComicInfo(evil);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('gives up on a file far bigger than any real one', () => {
    expect(parseComicInfo(`<ComicInfo><Series>Saga</Series>${' '.repeat(MAX_COMICINFO_CHARS)}</ComicInfo>`)).toBeNull();
  });

  it('still reads a page list and the fields around it', () => {
    const info = parseComicInfo('<ComicInfo><Series>Saga</Series><Pages><Page Image="0" Type="FrontCover"/></Pages><Number>3</Number></ComicInfo>');
    expect(info).toMatchObject({ series: 'Saga', number: '3' });
  });
});
