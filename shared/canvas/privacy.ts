// Both the gallery and editor contain private drafts.
export function isCanvasUrl(value: unknown) {
  if (typeof value !== 'string') return false;
  try {
    return /^\/(?:canvas|api\/canvases)(?:\/|$)/.test(
      new URL(value, 'https://swubase.invalid').pathname,
    );
  } catch {
    return false;
  }
}
