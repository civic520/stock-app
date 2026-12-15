// ETF 持股分析：前十大成分股權重（每日）＋產業配置（每月），來源 MoneyDJ ETF 持股明細頁。
// 只回實際抓到的資料；非 ETF 或抓不到回空陣列，不編造。
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };

module.exports = async (req, res) => {
  const code = String((req.query && req.query.symbol) || '').toUpperCase().split('.')[0];
  if (!/^[0-9A-Z]{4,6}$/.test(code)) {
    return res.status(400).json({ error: 'symbol 格式錯誤' });
  }
  let html = '';
  try {
    const r = await fetch(`https://www.moneydj.com/ETF/X/Basic/Basic0007.xdjhtm?etfid=${code}.TW`, { headers: UA });
    if (!r.ok) throw new Error('moneydj ' + r.status);
    html = await r.text();
  } catch (e) {
    return res.status(502).json({ error: '持股資料暫時抓不到' });
  }

  const dateOf = (n) => {
    const m = html.match(new RegExp(`sdate${n}"[^>]*>資料日期：\\s*(20\\d\\d/\\d\\d/\\d\\d)`));
    return m ? m[1] : null;
  };
  const sectorHtml = html.slice(html.indexOf('stable2'), html.indexOf('stable3'));
  const holdingsHtml = html.slice(html.indexOf('stable3'));
  // 前十大成分股：名稱(代號.TW) / 投資比例(%) / 持有股數
  const holdings = [...holdingsHtml.matchAll(/etfid=([0-9A-Z]+)\.TW&back=[^']*'>([^<(]+)\([0-9A-Z]+\.TW\)<\/a><\/td><td class="col06">([0-9.]+)<\/td><td class="col07">([0-9,.]+)<\/td>/g)]
    .map(m => ({
      code: m[1],
      name: m[2].trim(),
      weight: Number(m[3]),
      shares: Math.round(Number(m[4].replace(/,/g, ''))),
    }))
    .filter(h => h.weight > 0);
  // 產業配置：產業 / 投資金額（萬元）/ 比例(%)
  const sectors = [...sectorHtml.matchAll(/<td class="col02">([^<]+)<\/td><td class="col03">([0-9,.]+)<\/td><td class="col04">([0-9.]+)<\/td>/g)]
    .map(m => ({ name: m[1].trim(), amountWan: Number(m[2].replace(/,/g, '')), weight: Number(m[3]) }))
    .filter(s => s.weight > 0);

  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).json({
    symbol: code,
    holdingsDate: dateOf(3),
    holdings,
    sectorDate: dateOf(2),
    sectors,
  });
};
