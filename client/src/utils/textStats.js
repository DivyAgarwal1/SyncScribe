export function computeTextStats(rawText) {
  const text = (rawText || '').trim();
  return {
    chars: text.length,
    words: text.length > 0 ? text.split(/\s+/).length : 0,
  };
}
