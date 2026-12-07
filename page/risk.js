// RISK — la partie de la page propre au module « risk » : la jauge du niveau de risque qu'une session a écrit dans la
// description de sa pull request (faible, moyen, élevé). Chargé après le cœur (app.js) et avant le démarrage (start.js),
// dans la même portée ; le serveur ne l'envoie que si le module est allumé — sinon la même adresse sert risk-off.js, qui
// définit à vide ce que le reste de la page en appelle (server/src/page-modules.ts, server/test/page-syntax.test.ts).
// Le niveau vient de l'état de la PR (`it.prInfo.risk`), relu par le serveur avec elle (server/src/risk.ts).

// riskGauge est PURE (testée par server/test/risk-page.test.ts) : ce que la jauge montre pour une session —
// null sans PR ouverte ou mergée, ou quand sa description ne dit pas de niveau rangé. Une PR mergée garde le sien : ce
// qui est parti en production, et à quel risque ; une PR fermée sans merge n'en a plus.
function riskGauge(it) {
  const p = it && it.pr ? it.prInfo : null, r = p && (p.state === 'OPEN' || p.state === 'MERGED') ? p.risk : null;
  const n = r ? ['low', 'medium', 'high'].indexOf(r.level) + 1 : 0;
  if (!n) return null;
  return {
    level: r.level,
    bars: '▰'.repeat(n) + '▱'.repeat(3 - n),
    text: n === 3 ? T('risque élevé', 'high risk') : n === 2 ? T('risque moyen', 'medium risk') : T('risque faible', 'low risk'),
    tip: T('Évaluation du risque écrite dans la description de la PR #' + it.pr, 'Risk assessment written in the description of PR #' + it.pr) + (r.text ? ' :\n« ' + r.text + ' »' : '')
      + (p.state === 'MERGED' ? T('\n(PR mergée avec ce niveau)', '\n(PR merged at this level)') : p.draft ? T('\n(PR en brouillon : l’évaluation peut encore changer)', '\n(draft PR: the assessment may still change)') : ''),
  };
}
// La jauge en étiquette : `cls` = 'tw' sur la ligne d'une session (réduite à ses barres en vue épurée), 'tag' ailleurs.
function riskTagEl(it, cls) {
  const g = riskGauge(it); if (!g) return null;
  const x = el('span', cls + ' risk ' + g.level, g.bars + ' ' + g.text); x.title = g.tip; return x;
}
