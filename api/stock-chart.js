// Vercel Serverless：個股今日分時走勢與明細欄位（真實資料，不模擬）。
// 走勢/均價(VWAP)/成交金額/昨量/連漲連跌：Yahoo Finance chart；
// 委買委賣五檔：證交所 MIS。任一來源失敗時該欄位回 null，前端顯示「-」。
export default async function handler(req, res) {
  const symbol = String(req.query.symbol || '').toUpperCase();
  if (!/^[0-9A-Z]{4,6}(\.TW|\.TWO)?$/.test(symbol)) {
    return res.status(400).json({ error: 'symbol 格式錯誤' });
  }
  const code = symbol.split('.')[0];
  const sym = symbol.includes('.') ? symbol : `${code}.TW`;
  const headers = { 'User-Agent': 'Mozilla/5.0' };

  async function yahooChart(interval, range) {
    for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
      try {
        const r = await fetch(`https://${host}/v8/finance/chart/${sym}?interval=${interval}&range=${range}`, { headers });
        const data = await r.json();
        const result = data.chart && data.chart.result && data.chart.result[0];
        if (result && Array.isArray(result.timestamp)) return result;
      } catch (e) { /* 試下一個 host */ }
    }
    return null;
  }

  // 今日分時（1 分鐘一筆）
  let points = [], prevClose = null, vwap = null, amount = null, date = null;
  const intra = await yahooChart('1m', '1d');
  if (intra) {
    const q = (intra.indicators && intra.indicators.quote && intra.indicators.quote[0]) || {};
    prevClose = Number(intra.meta && (intra.meta.chartPreviousClose || intra.meta.previousClose)) || null;
    let pv = 0, vol = 0;
    intra.timestamp.forEach((ts, i) => {
      const close = q.close && q.close[i];
      if (!Number.isFinite(close) || close <= 0) return;
      const d = new Date((ts + 8 * 3600) * 1000); // 台北時間
      const hh = String(d.getUTCHours()).padStart(2, '0');
      const mm = String(d.getUTCMinutes()).padStart(2, '0');
      points.push({ t: `${hh}:${mm}`, v: Number(close.toFixed(2)) });
      date = d.toISOString().split('T')[0];
      const v = (q.volume && q.volume[i]) || 0;
      if (v > 0) { pv += close * v; vol += v; }
    });
    // Yahoo 量與證交所官方量有出入，均價用比值仍可參考；成交金額不推算，回 null 顯示「-」
    if (vol > 0) { vwap = Number((pv / vol).toFixed(2)); }
  }

  // 日線：昨量與連漲連跌（以最近交易日往前數同方向天數）
  let prevVolume = null, streak = null;
  const daily = await yahooChart('1d', '1mo');
  if (daily) {
    const q = (daily.indicators && daily.indicators.quote && daily.indicators.quote[0]) || {};
    const rows = daily.timestamp
      .map((ts, i) => ({ close: q.close && q.close[i], volume: q.volume && q.volume[i] }))
      .filter(r => Number.isFinite(r.close) && r.close > 0);
    if (rows.length >= 2) {
      const prev = rows[rows.length - 2];
      if (prev.volume > 0) prevVolume = Math.round(prev.volume / 1000); // 張
      const dir = Math.sign(rows[rows.length - 1].close - prev.close);
      if (dir !== 0) {
        let n = 0;
        for (let i = rows.length - 1; i > 0; i--) {
          if (Math.sign(rows[i].close - rows[i - 1].close) === dir) n++; else break;
        }
        streak = { dir, days: n };
      } else streak = { dir: 0, days: 0 };
    }
  }

  // 五檔：證交所 MIS（上市 tse_、上櫃 otc_ 依序試）
  let fiveBest = null;
  for (const ex of ['tse', 'otc']) {
    try {
      const r = await fetch(
        `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${ex}_${code}.tw&json=1&delay=0&_=${Date.now()}`,
        { headers: { ...headers, Referer: 'https://mis.twse.com.tw/stock/' } });
      const data = await r.json();
      const m = data.msgArray && data.msgArray[0];
      if (!m || !m.b || m.b === '-') continue;
      const nums = s => String(s || '').split('_').map(x => parseFloat(x)).filter(x => Number.isFinite(x));
      const bidP = nums(m.b), bidV = nums(m.g), askP = nums(m.a), askV = nums(m.f);
      if (bidP.length && askP.length) {
        fiveBest = {
          bids: bidP.map((p, i) => ({ price: p, vol: bidV[i] || 0 })),
          asks: askP.map((p, i) => ({ price: p, vol: askV[i] || 0 })),
        };
        break;
      }
    } catch (e) { /* 試下一個市場 */ }
  }

  if (!points.length && !fiveBest) {
    return res.status(502).json({ error: '個股走勢查詢失敗' });
  }
  res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
  res.status(200).json({
    symbol: sym, date, points, prevClose, vwap, amount, prevVolume, streak, fiveBest,
    source: 'Yahoo Finance + TWSE MIS',
  });
}
