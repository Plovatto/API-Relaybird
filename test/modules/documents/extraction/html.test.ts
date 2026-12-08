import { describe, expect, it } from 'vitest';
import { extract } from '../../../../src/modules/documents/extraction/extract.js';

const encode = (text: string) => new TextEncoder().encode(text);

const sentence =
  'Our support team answers every question about orders, refunds and deliveries within one business day, so customers always know what to expect.';

const page = `<!doctype html>
<html>
  <head>
    <title>  Help center  </title>
    <style>.hidden { display: none }</style>
    <script>window.tracker = 'tracking-script-marker';</script>
  </head>
  <body>
    <nav><ul><li><a href="/">Navigation home link</a></li><li><a href="/x">Navigation pricing link</a></li></ul></nav>
    <article>
      <h1>Help center</h1>
      <p>${sentence}</p>
      <p>${sentence} We also publish guides for new customers.</p>
      <h2>Refunds</h2>
      <p>${sentence} Refunds go back to the original payment method.</p>
      <p>${sentence} Contact us if a refund takes longer than expected.</p>
    </article>
    <footer>Footer legal notice marker</footer>
  </body>
</html>`;

describe('html extraction', () => {
  it('RF-DOC-02 Readability keeps the main content and drops navigation, scripts and styles', async () => {
    const result = await extract('html', encode(page));

    const text = 'blocks' in result ? result.blocks.map((block) => block.text).join('\n') : '';
    expect(text).toContain('Refunds go back to the original payment method.');
    expect(text).not.toContain('Navigation home link');
    expect(text).not.toContain('tracking-script-marker');
    expect(text).not.toContain('display: none');
  });

  it('extracts the page title', async () => {
    const result = await extract('html', encode(page));

    expect(result).toMatchObject({ title: 'Help center' });
  });

  it('falls back to the body when Readability finds no article', async () => {
    const result = await extract(
      'html',
      encode(
        '<html><body><h2>Opening hours</h2><p>We are open from nine to five on weekdays.</p></body></html>',
      ),
    );

    expect(result).toMatchObject({
      blocks: [
        { kind: 'heading', level: 2, text: 'Opening hours' },
        { kind: 'paragraph', text: 'We are open from nine to five on weekdays.' },
      ],
    });
  });
});
