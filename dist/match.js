const Loop = (() => {
  const words = value => String(value || '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const normalize = value => words(value).join(' ');
  const aliases = {
    rucksack: 'backpack', backpacks: 'backpack', knapsack: 'backpack',
    earphones: 'earbuds', airpods: 'earbuds', keyring: 'keys', keychain: 'keys',
    cellphone: 'phone', mobile: 'phone', purse: 'wallet', spectacles: 'glasses',
    centre: 'center'
  };
  const terms = value => words(value).map(word => Object.hasOwn(aliases, word) ? aliases[word] : word);
  const common = new Set(['a', 'an', 'and', 'at', 'in', 'it', 'near', 'of', 'on', 'the', 'with']);
  const overlap = (a, b) => {
    const left = new Set(terms(a).filter(word => !common.has(word)));
    const right = new Set(terms(b).filter(word => !common.has(word)));
    return [...left].filter(word => right.has(word)).length / (new Set([...left, ...right]).size || 1);
  };
  function search(reports, query, type, category, order) {
    const timestamp = report => report.date+'T'+(report.time || '00:00');
    return reports.filter(r => (type === 'All' || type === r.type) &&
      (category === 'All categories' || category === r.category) &&
      terms(query).every(term => terms([r.name, r.description, r.location, r.category, r.type].join(' ')).join(' ').includes(term)))
      .sort((a, b) => order === 'Newest first' ? timestamp(b).localeCompare(timestamp(a)) : timestamp(a).localeCompare(timestamp(b)));
  }
  function match(a, b) {
    if (a.type === b.type || a.category !== b.category) return 0;
    const lost = a.type === 'Lost' ? a : b, found = a.type === 'Found' ? a : b;
    const dated = (Date.parse(found.date) - Date.parse(lost.date)) / 86400000;
    const days = dated + (found.time && lost.time
      ? (Date.parse('2000-01-01T'+found.time+'Z') - Date.parse('2000-01-01T'+lost.time+'Z')) / 86400000
      : 0);
    if (!Number.isFinite(days) || days < 0 || days > 30) return 0;
    const name = overlap(a.name, b.name);
    const description = overlap(a.description, b.description);
    const location = overlap(a.location, b.location);
    const photo = a.signature?.length === 192 && b.signature?.length === 192
      ? 1 - a.signature.reduce((sum, channel, i) => sum + Math.abs(channel - b.signature[i]), 0) / (a.signature.length * 255)
      : 0;
    if (!name && description < .2 && (photo < .9 || location < .5)) return 0;
    return Math.min(100, Math.round(15 + name * 35 + description * 15 + location * 15 +
      (1 - days / 30) * 10 + Math.max(0, (photo - .7) / .3) * 15));
  }
  function candidates(reports, localIds) {
    const lostByCategory = new Map(), ownLostByCategory = new Map();
    const add = (index, report) => {
      if (!index.has(report.category)) index.set(report.category,[]);
      index.get(report.category).push(report);
    };
    for (const report of reports) {
      if (report.type !== 'Lost') continue;
      add(lostByCategory,report);
      if (localIds.has(report.id)) add(ownLostByCategory,report);
    }
    const matches = [];
    for (const found of reports) {
      if (found.type !== 'Found') continue;
      const relevant = localIds.has(found.id) ? lostByCategory : ownLostByCategory;
      for (const lost of relevant.get(found.category) || []) {
        if (lost.owner && lost.owner === found.owner) continue;
        const score = match(lost,found);
        if (score >= 52) matches.push({found,lost,score,pair:found.id+':'+lost.id});
      }
    }
    return matches.sort((a,b) => b.score-a.score);
  }
  function verify(answer, expected) {
    return Boolean(normalize(expected)) && normalize(answer) === normalize(expected);
  }
  return {search, match, candidates, verify};
})();
if (typeof module !== 'undefined') module.exports = Loop;
