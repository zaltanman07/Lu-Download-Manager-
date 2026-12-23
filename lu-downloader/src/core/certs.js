'use strict';
const tls = require('tls');

/** Tanınmayan sertifika hataları. Süresi geçmiş ya da başka siteye ait sertifika bunlardan değildir: onlara hiçbir ekleme yaramaz. */
const UNTRUSTED = /^(UNABLE_TO_|SELF_SIGNED_|DEPTH_ZERO_)/;
let rounds = 0, system = false;

/** Tanınan sertifikalara ekler (PEM). Kendini imzalamayan bir sertifika tek başına güven vermez, yalnızca eksik zinciri tamamlar. */
function trust(list) {
  const all = new Set(tls.getCACertificates('default')), had = all.size;
  for (const c of list) all.add(c);
  if (all.size > had) { tls.setDefaultCACertificates([...all]); rounds++; }
}

/**
 * Windows'un kendi sertifikaları da tanınır: HTTPS'i tarayan antivirüsler ve şirket ağları sertifikasını yalnızca oraya koyar.
 * Okunması 20-40 ms sürdüğünden gerekmedikçe yapılmaz.
 */
function trustSystem() {
  if (system) return;
  system = true;
  try { trust(tls.getCACertificates('system')); } catch {}
}

/** round: kaç kez ekleme yapıldığı. Reddedilen istek başladığından beri arttıysa istek yinelenir. */
module.exports = { UNTRUSTED, trust, trustSystem, round: () => rounds };
