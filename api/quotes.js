// Vercel Serverless Function：伺服器端抓證交所 MIS（比照 Muse 空間版），
// 按「立即更新」當下抓最新報價；CDN 快取 30 秒避免打爆證交所。
export default async function handler(req, res) {
  // 前端可傳 ?codes=0050,2014,o00.two 動態指定（持股清單變動不用改伺服器）；未傳用預設清單
  const reqCodes = String((req.query && req.query.codes) || '')
    .split(',').map(c => c.trim().toLowerCase()).filter(c => /^[a-z0-9]{3,6}(\.(tw|two))?$/.test(c)).slice(0, 50);
  const codes = reqCodes.length
    ? reqCodes.map(c => c.endsWith('.two') ? `otc_${c}` : `tse_${c.includes('.') ? c : c + '.tw'}`).join('|')
    : 'tse_t00.tw|otc_o00.tw|tse_t13.tw|tse_t17.tw|tse_0050.tw|tse_0056.tw|tse_00878.tw|tse_00919.tw|tse_2002.tw';
  const headers = { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://mis.twse.com.tw/stock/' };
  try {
    // 先造訪站台取得 session cookie
    let cookie = '';
    try {
      const warm = await fetch('https://mis.twse.com.tw/stock/', { headers });
      const setCookie = warm.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
    } catch (e) { /* 暖機失敗仍嘗試直抓 */ }
    const url = `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${codes}&json=1&delay=0&_=${Date.now()}`;
    const r = await fetch(url, { headers: { ...headers, ...(cookie ? { Cookie: cookie } : {}) } });
    const data = await r.json();
    const quotes = {};
    for (const m of data.msgArray || []) {
      const y = parseFloat(m.y) || 0;
      // 開盤初期 MIS 最新成交價 z 可能為 '-'，依序退回 pz、買賣中間價、開盤價，最後才昨收
      const num = v => (v && v !== '-' && !isNaN(parseFloat(v))) ? parseFloat(v) : 0;
      const bid = num(String(m.b || '').split('_')[0]);
      const ask = num(String(m.a || '').split('_')[0]);
      const price = num(m.z) || num(m.pz) || (bid && ask ? (bid + ask) / 2 : bid || ask) || num(m.o) || y;
      quotes[m.c] = {
        price, prev: y,
        open: parseFloat(m.o) || 0, high: parseFloat(m.h) || 0, low: parseFloat(m.l) || 0,
        vol: parseFloat(m.v) || 0, change: price - y, date: m.d, time: m['%'],
      };
    }
    if (!Object.keys(quotes).length) throw new Error('MIS 無資料');
    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
    res.status(200).json({ updated: new Date().toISOString(), quotes });
  } catch (e) {
    res.status(502).json({ error: String(e && e.message || e) });
  }
}
