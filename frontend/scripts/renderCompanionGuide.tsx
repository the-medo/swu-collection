import { renderToStaticMarkup } from 'react-dom/server';
import { CompanionGuide } from '../src/components/app/companion/CompanionGuide.tsx';

// Bundle the policy with the extension so it is available even before sign-in.
export function renderCompanionGuide(origin: string, firefox = false) {
  return (
    '<!doctype html>' +
    renderToStaticMarkup(
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>SWUBASE Companion | Help and privacy policy</title>
          <style>{`
          body { margin: 0; background: #10251f; color: #e7f2eb; font: 17px/1.65 system-ui, sans-serif; }
          article { max-width: 46rem; margin: auto; padding: 2rem 1.5rem 5rem; }
          nav { display: flex; flex-wrap: wrap; gap: 1.5rem; }
          a, h2 { color: #b6d5a5; }
          section { margin-top: 3rem; padding-top: 1rem; border-top: 1px solid #385347; }
          h1, h2, h3 { line-height: 1.25; }
          h3 { margin-top: 2rem; }
          li { margin-bottom: 1rem; padding-left: .5rem; }
          article > p { font-size: .9rem; color: #b1c7bd; }
        `}</style>
        </head>
        <body>
          <CompanionGuide origin={origin} firefox={firefox} />
        </body>
      </html>,
    )
  );
}
