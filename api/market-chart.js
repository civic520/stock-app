// Vercel Serverless：證交所官方「每5秒指數統計」(MI_5MINS_INDEX) 今日走勢。
// 支援加權指數(tse)、電子類指數(elec)、金融保險類指數(fin)；
// 櫃買指數不在證交所此資料集內。非交易日自動往前找最近一個交易日。
const FIELD_BY_INDEX = {
  tse: '發行量加權股價指數',
  elec: '電子類指數',
  fin: '金融保險類指數',
};

function taipeiDateString(offsetDays = 0) {
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000 - offsetDays * 24 * 60 * 60 * 1000);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export default async function handler(req, res) {
  const index = String(req.query.index || 'tse').toLowerCase();
  const field = FIELD_BY_INDEX[index];
  if (!field) {
    return res.status(400).json({ error: 'index 僅支援 tse / elec / fin' });
  }
  const headers = { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://www.twse.com.tw/' };
  try {
    for (let back = 0; back < 7; back++) {
      const date = taipeiDateString(back);
      const url = `https://www.twse.com.tw/exchangeReport/MI_5MINS_INDEX?response=json&date=${date}`;
      const r = await fetch(url, { headers });
      if (!r.ok) continue;
      const data = await r.json();
      if (data.stat !== 'OK' || !Array.isArray(data.data) || data.data.length < 10) continue;
      const col = (data.fields || []).indexOf(field);
      if (col < 0) continue;
      const rows = data.data
        .map(row => ({ t: row[0], v: parseFloat(String(row[col]).replace(/,/g, '')) }))
        .filter(p => p.t && Number.isFinite(p.v) && p.v > 0);
      if (rows.length < 10) continue;
      // 原始資料每 5 秒一筆，抽稀成約每分鐘一筆（保留最後一筆）
      const points = rows.filter((_, i) => i % 12 === 0 || i === rows.length - 1);
      res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
      return res.status(200).json({
        date: data.date || date,
        index,
        source: 'TWSE MI_5MINS_INDEX',
        points,
      });
    }
    return res.status(502).json({ error: '近 7 天查無走勢資料' });
  } catch (e) {
    return res.status(502).json({ error: String((e && e.message) || e) });
  }
}
