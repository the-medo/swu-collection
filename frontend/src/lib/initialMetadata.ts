// The server supplies a head for the first URL. React 19 and Helmet can add
// their own tags later, including after an asynchronous article or album load.
export function manageInitialMetadata(document: Document) {
  const { head } = document;
  const preview = head.querySelectorAll(
    'link[rel="canonical"], meta[name="description"], meta[property^="og:"], meta[name^="twitter:"]',
  );
  const replacements = ['title', 'meta[name="description"]', 'meta[name="robots"]'].map(
    selector => ({ selector, original: head.querySelector(selector) }),
  );
  const observer = new document.defaultView!.MutationObserver(() => {
    for (const { selector, original } of replacements) {
      if (original?.isConnected && head.querySelectorAll(selector).length > 1) original.remove();
    }
  });
  observer.observe(head, { childList: true });
  return (pathChanged: boolean) => {
    // A new selection (e.g. another printing) can change the preview on the same route.
    preview.forEach(tag => tag.remove());
    if (pathChanged) {
      observer.disconnect();
      replacements.forEach(({ original }) => original?.remove());
    }
  };
}
