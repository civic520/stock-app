// Vercel Serverless：伺服器端抓 Yahoo 歷史配息（瀏覽器經 Proxy 常失敗，導致含配息開關無效）
export default async function handler(req, res) {
  const symbol = String(req.query.symbol || '').toUpperCase();
  if (!/^[0-9A-Z]{4,6}(\.TW|\.TWO)?$/.test(symbol)) {
    return res.status(400).json({ error: 'symbol 格式錯誤' });
  }
  const sym = symbol.includes('.') ? symbol : `${symbol}.TW`;
  const headers = { 'User-Agent': 'Mozilla/5.0' };
  for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
    try {
      const url = `https://${host}/v8/finance/chart/${sym}?interval=1d&range=10y&events=div`;
      const r = await fetch(url, { headers });
      const data = await r.json();
      const result = data.chart && data.chart.result && data.chart.result[0];
      const divObj = result && result.events && result.events.dividends;
      if (!divObj) continue;
      const dividends = Object.values(divObj)
        .map(item => ({
          date: new Date(item.date * 1000).toISOString().split('T')[0],
          amount: Number(item.amount) || 0,
        }))
        .sort((a, b) => a.date.localeCompare(b.date));
      if (dividends.length) {
        res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=604800');
        return res.status(200).json({ symbol: sym, dividends });
      }
    } catch (e) { /* 試下一個 host */ }
  }
  res.status(502).json({ error: '配息查詢失敗' });
}
