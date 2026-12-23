// Town names arrive spelled many ways. Used by the server and by the phone when it is offline.
(function (root) {
  const ALIAS = { 'תא': 'תל אביב', 'תל אביב יפו': 'תל אביב', 'יפו': 'תל אביב', 'בש': 'באר שבע', 'ראשלצ': 'ראשון לציון', 'ראשון': 'ראשון לציון', 'פת': 'פתח תקווה', 'פתח תקוה': 'פתח תקווה', 'ים': 'ירושלים' };
  function normTown(t) {
    const x = String(t || '').normalize('NFKD').replace(/[\u0591-\u05BD\u05BF-\u05C7]/g, '')
      .replace(/["'`\u05F3\u05F4\u2018\u2019\u201C\u201D.]/g, '')
      .replace(/[-\u05BE\u2010-\u2015_\/,]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase()
      .replace(/קריית/g, 'קרית');
    return ALIAS[x] || x;
  }
  if (typeof module !== 'undefined') module.exports = { normTown }; else root.normTown = normTown;
})(this);
