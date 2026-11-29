import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RedactedText, prettyBody } from '../src/components/redacted-text';

describe('RedactedText', () => {
  it('turns masked values into labelled chips', () => {
    render(<p>{<RedactedText text="Bearer [REDACTED:jwt:ab12cd34] ok" />}</p>);
    const chip = screen.getByTitle(/Masked jwt\. Fingerprint ab12cd34/);
    expect(chip).toHaveTextContent('jwt');
    expect(chip).toHaveTextContent('ab12cd34');
  });

  it('never interprets captured text as HTML', () => {
    const { container } = render(<p><RedactedText text={'<img src=x onerror="alert(1)"><script>alert(2)</script>'} /></p>);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>alert(2)</script>');
  });

  it('pretty-prints JSON bodies and leaves other text alone', () => {
    expect(prettyBody('{"a":1}', 'application/json')).toBe('{\n  "a": 1\n}');
    expect(prettyBody('plain', 'text/plain')).toBe('plain');
  });
});
