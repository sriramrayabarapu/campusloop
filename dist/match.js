const Loop = (() => {
  const words = value => String(value || '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const normalize = value => words(value).join(' ');
  const overlap = (a, b) => {
    const left = new Set(words(a)), right = new Set(words(b));
    return [...left].filter(word => right.has(word)).length / (new Set([...left, ...right]).size || 1);
  };
  function search(reports, query, type, category, order) {
    return reports.filter(r => (type === 'All' || type === r.type) &&
      (category === 'All categories' || category === r.category) &&
      words(query).every(term => normalize([r.name, r.description, r.location, r.category, r.type].join(' ')).includes(term)))
      .sort((a, b) => order === 'Newest first' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date));
  }
  function match(a, b) {
    if (a.type === b.type || a.category !== b.category) return 0;
    const lost = a.type === 'Lost' ? a : b, found = a.type === 'Found' ? a : b;
    const days = (Date.parse(found.date) - Date.parse(lost.date)) / 86400000;
    if (days < 0 || days > 30) return 0;
    const name = overlap(a.name, b.name);
    const description = overlap(a.description, b.description);
    const location = overlap(a.location, b.location);
    const photo = a.signature && b.signature
      ? 1 - a.signature.reduce((sum, channel, i) => sum + Math.abs(channel - b.signature[i]), 0) / (a.signature.length * 255)
      : 0;
    if (!name && !description && photo < .85) return 0;
    return Math.round(15 + name * 35 + description * 15 + location * 15 + (1 - days / 30) * 10 + Math.max(0, (photo - .65) / .35) * 10);
  }
  function verify(answer, expected) {
    return Boolean(normalize(expected)) && normalize(answer) === normalize(expected);
  }
  return {search, match, verify};
})();
if (typeof module !== 'undefined') module.exports = Loop;
