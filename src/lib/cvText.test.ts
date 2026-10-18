import { describe, expect, it } from 'vitest';
import { cvText, decodeHtmlEntities, paragraphs, summaryText } from './cvText';

describe('cvText', () => {
  it('keeps the story paragraphs and drops markup, images and tables', () => {
    const html = `<p>The <a href="/x">X-Men</a> face the <em>Hellfire Club</em>.</p><figure><img src="x.jpg"></figure>
      <table><tr><td>Issue</td></tr></table><p>Jean Grey&rsquo;s story ends &amp; a legend begins.</p>`;
    expect(paragraphs(cvText(html))).toEqual(['The X-Men face the Hellfire Club.', 'Jean Grey’s story ends & a legend begins.']);
  });

  it('stops at the appendix sections', () => {
    const html = '<h2>Overview</h2><p>A mutant team.</p><h2>Collected Editions</h2><ul><li>Vol. 1</li></ul><p>More</p>';
    expect(cvText(html)).toBe('A mutant team.');
  });

  it('keeps meaningful headings and list items as their own lines', () => {
    const html = '<h3>Part One: Mind Out of Time</h3><p>Kitty wakes in 2013.</p><ul><li>Sentinels rule</li><li>Mutants are hunted</li></ul>';
    expect(paragraphs(cvText(html))).toEqual(['Part One: Mind Out of Time', 'Kitty wakes in 2013.', '• Sentinels rule', '• Mutants are hunted']);
  });

  it('never lets script or event attributes through', () => {
    const out = cvText('<p onclick="steal()">Hi<script>alert(1)</script></p><img src=x onerror=alert(2)><iframe src="evil"></iframe>');
    expect(out).toBe('Hi');
  });

  it('trims long text at a sentence', () => {
    const long = `<p>${'The heroes fight on. '.repeat(200)}</p>`;
    const out = cvText(long, 300);
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out.endsWith('.')).toBe(true);
  });

  it('returns nothing for empty input', () => {
    expect(cvText(null)).toBe('');
    expect(cvText('<p> </p><p>No recent wiki edits to this page.</p>')).toBe('');
  });

  it('decodes named and numbered entities', () => {
    expect(decodeHtmlEntities('&eacute;&#233;&#xE9;&nbsp;&hellip;&bogus;')).toBe('ééé …&bogus;');
  });

  it('turns a plain-text summary into paragraphs', () => {
    expect(paragraphs(summaryText('Line one.\nLine two.\r\n\r\nLine three.'))).toEqual(['Line one.', 'Line two.', 'Line three.']);
    expect(summaryText('<p>Tagged <b>HTML</b></p>')).toBe('Tagged HTML');
  });
});
