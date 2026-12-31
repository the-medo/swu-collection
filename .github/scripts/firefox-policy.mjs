// Use the policy shipped in the tested ZIP, including the Firefox-specific wording.
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';

const { document } = parseHTML(readFileSync(0, 'utf8'));
const section = document.querySelector('section#privacy');
const contact = document.querySelector('section#contact');
if (!section?.textContent.includes('Firefox') || !contact?.textContent.includes('info@swubase.com'))
  throw Error('Missing Firefox privacy notice or contact.');

for (const link of section.querySelectorAll('a[href^="https://"]'))
  link.append(' (' + link.getAttribute('href') + ')');
console.log(
  [...section.children, ...contact.children]
    .map(element => element.textContent.trim())
    .join('\n\n'),
);
