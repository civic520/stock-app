// 個股明細頁籤資料：日線（Yahoo）、今日分時量（Yahoo）、三大法人（證交所 T86）、
// 本益比/殖利率/淨值比（證交所 BWIBBU）、新聞（Yahoo）。抓不到的欄位回 null，不編造。
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };

async function fetchJson(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(url.split('?')[0] + ' ' + r.status);
  return r.json();
}

function num(s) {
  const n = Number(String(s == null ? '' : s).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

async function yahooChart(sym, interval, range) {
  for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
    try {
      const j = await fetchJson(`https://${host}/v8/finance/chart/${sym}?interval=${interval}&range=${range}`);
      const result = j.chart && j.chart.result && j.chart.result[0];
      if (result && result.timestamp) return result;
    } catch (e) { /* 試下一個 host */ }
  }
  return null;
}

function taipeiDateStr(d) {
  const t = new Date(d.getTime() + 8 * 3600 * 1000);
  return `${t.getUTCFullYear()}${String(t.getUTCMonth() + 1).padStart(2, '0')}${String(t.getUTCDate()).padStart(2, '0')}`;
}

async function fetchInstitutional(code) {
  // 往前找最近 10 個有資料的交易日（T86 收盤後公布）
  const rows = [];
  const today = new Date();
  for (let back = 0; back < 21 && rows.length < 10; back++) {
    const d = new Date(today.getTime() - back * 86400000);
    const ds = taipeiDateStr(d);
    try {
      const j = await fetchJson(`https://www.twse.com.tw/fund/T86?response=json&date=${ds}&selectType=ALLBUT0999`);
      if (!j || j.stat !== 'OK' || !Array.isArray(j.data)) continue;
      const row = j.data.find(r => String(r[0]).trim() === code);
      if (!row) continue;
      rows.push({
        date: `${ds.slice(0, 4)}/${ds.slice(4, 6)}/${ds.slice(6, 8)}`,
        foreign: num(row[4]),       // 外陸資買賣超（股）
        trust: num(row[10]),        // 投信買賣超
        dealer: num(row[11]),       // 自營商買賣超
        total: num(row[18]),        // 三大法人買賣超
      });
    } catch (e) { /* 非交易日或抓取失敗，往前一天 */ }
  }
  return rows;
}

async function fetchValuation(code) {
  try {
    const j = await fetchJson('https://www.twse.com.tw/exchangeReport/BWIBBU_d?response=json&selectType=ALL');
    if (!j || !Array.isArray(j.data)) return null;
    const row = j.data.find(r => String(r[0]).trim() === code);
    if (!row) return null;
    return {
      date: j.date || null,
      close: num(row[2]),
      yieldPct: num(row[3]),
      dividendYear: row[4] != null ? String(row[4]) : null,
      pe: num(row[5]),
      pb: num(row[6]),
      reportPeriod: row[7] != null ? String(row[7]) : null,
    };
  } catch (e) { return null; }
}

async function fetchNews(code, name) {
  // Google 新聞 RSS（Yahoo search 已需 crumb 抓不到）
  try {
    const q = encodeURIComponent(`${name || ''} ${code}`.trim());
    const r = await fetch(`https://news.google.com/rss/search?q=${q}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant`, { headers: UA });
    if (!r.ok) return [];
    const xml = await r.text();
    const decode = (t) => t.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
    const items = [];
    const re = /<item>([\s\S]*?)<\/item>/g;
    let m;
    while ((m = re.exec(xml)) && items.length < 10) {
      const block = m[1];
      const pick = (tag) => {
        const mm = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
        return mm ? decode(mm[1]) : '';
      };
      const title = pick('title');
      const link = pick('link');
      if (!title || !link) continue;
      const pub = pick('pubDate');
      items.push({
        title,
        publisher: pick('source'),
        time: pub ? Date.parse(pub) : null,
        link,
      });
    }
    return items;
  } catch (e) { return []; }
}


async function fetchExDividend(code) {
  // 證交所除權除息預告表：已公布、尚未除息的日期與現金股利（Yahoo 歷史配息不含未來已公布者）
  try {
    const fmt = (d) => taipeiDateStr(d);
    const now = new Date();
    const end = new Date(now.getTime() + 120 * 86400000);
    const j = await fetchJson(`https://www.twse.com.tw/exchangeReport/TWT48U?response=json&strDate=${fmt(now)}&endDate=${fmt(end)}`);
    if (!j || !Array.isArray(j.data)) return null;
    const row = j.data.find(r => String(r[1]).trim() === code);
    if (!row) return null;
    const m = String(row[0]).match(/(\d+)年(\d+)月(\d+)日/);
    if (!m) return null;
    const year = Number(m[1]) + 1911;
    return {
      date: `${year}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`,
      type: String(row[3] || '').trim(),
      cashDividend: num(row[7]),
      stockDividendRate: num(row[4]),
    };
  } catch (e) { return null; }
}

module.exports = async (req, res) => {
  const symbol = String((req.query && req.query.symbol) || '').toUpperCase();
  if (!/^[0-9A-Z]{4,6}(\.TW|\.TWO)?$/.test(symbol)) {
    return res.status(400).json({ error: 'symbol 格式錯誤' });
  }
  const code = symbol.split('.')[0];
  const sym = symbol.includes('.') ? symbol : `${code}.TW`;
  const otc = sym.endsWith('.TWO');

  const [daily, intraday, institutional, valuation, news, exDividend] = await Promise.all([
    yahooChart(sym, '1d', '2y'),
    yahooChart(sym, '1m', '1d'),
    otc ? Promise.resolve([]) : fetchInstitutional(code),
    otc ? Promise.resolve(null) : fetchValuation(code),
    fetchNews(code, String((req.query && req.query.name) || '').slice(0, 30)),
    otc ? Promise.resolve(null) : fetchExDividend(code),
  ]);

  let dailyRows = [];
  if (daily) {
    const q = (daily.indicators && daily.indicators.quote && daily.indicators.quote[0]) || {};
    dailyRows = (daily.timestamp || []).map((ts, i) => {
      const d = new Date((ts + 8 * 3600) * 1000);
      return {
        date: `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}`,
        open: q.open && q.open[i] != null ? Number(q.open[i].toFixed(2)) : null,
        high: q.high && q.high[i] != null ? Number(q.high[i].toFixed(2)) : null,
        low: q.low && q.low[i] != null ? Number(q.low[i].toFixed(2)) : null,
        close: q.close && q.close[i] != null ? Number(q.close[i].toFixed(2)) : null,
        volume: q.volume && q.volume[i] != null ? Math.round(q.volume[i] / 1000) : null, // 張
      };
    }).filter(r => r.close > 0);
  }

  let hourlyVolume = [];
  if (intraday) {
    const q = (intraday.indicators && intraday.indicators.quote && intraday.indicators.quote[0]) || {};
    const buckets = {};
    (intraday.timestamp || []).forEach((ts, i) => {
      const v = (q.volume && q.volume[i]) || 0;
      if (!(v > 0)) return;
      const d = new Date((ts + 8 * 3600) * 1000);
      const hour = d.getUTCHours();
      const label = hour >= 13 ? '13:00-13:30' : `${String(hour).padStart(2, '0')}:00-${String(hour + 1).padStart(2, '0')}:00`;
      buckets[label] = (buckets[label] || 0) + v;
    });
    hourlyVolume = Object.keys(buckets).sort().map(label => ({ label, volume: Math.round(buckets[label] / 1000) }));
  }

  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
  return res.status(200).json({
    symbol: sym, daily: dailyRows, hourlyVolume, institutional, valuation, news, exDividend,
  });
};
