import { describe, expect, it } from 'vitest';
import { parseDomainRules } from '@talysman/core/browser';

describe('parseDomainRules', () => {
  it('reads one entry per line and skips comments, headers, and blank lines', () => {
    const text = [
      '[Adblock Plus 2.0]',
      '! Title: my list',
      '# a comment',
      '// another',
      '',
      '   reddit.com   ',
      'youtube.com # inline note',
      '; ini comment',
    ].join('\r\n');
    expect(parseDomainRules(text)).toEqual(['reddit.com', 'youtube.com']);
  });

  it('understands hosts, adblock, and dnsmasq formats', () => {
    const text = [
      '127.0.0.1 localhost',
      '::1 localhost ip6-localhost ip6-loopback',
      '0.0.0.0 ads.example.com tracker.example.com',
      '||social.example^',
      '@@||allowed.example^',
      'address=/casino.example/0.0.0.0',
      '0.0.0.0',
    ].join('\n');
    expect(parseDomainRules(text)).toEqual([
      'ads.example.com',
      'tracker.example.com',
      '||social.example^',
      'casino.example',
    ]);
  });

  it('splits comma/space separated rows and drops list markers', () => {
    expect(parseDomainRules('- reddit.com\n* x.com\n1. news.com, digg.com;\n• *.tiktok.com')).toEqual([
      'reddit.com',
      'x.com',
      'news.com',
      'digg.com',
      '*.tiktok.com',
    ]);
  });

  it('keeps a regex line whole even with spaces or commas inside', () => {
    expect(parseDomainRules('/^(bet|casino)\\d{1,3}\\./,\n/a b/')).toEqual(['/^(bet|casino)\\d{1,3}\\./', '/a b/']);
  });
});
