#!/usr/bin/env python3
"""比照 Muse 空間「我的投資組合」：伺服器端抓證交所 MIS（無 CORS 問題），寫 quotes.json。"""
import json, urllib.request, http.cookiejar, datetime
codes = "tse_t00.tw|tse_0050.tw|tse_0056.tw|tse_00878.tw|tse_00919.tw|tse_2002.tw"
cj = http.cookiejar.CookieJar()
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
hdr = {"User-Agent": "Mozilla/5.0", "Referer": "https://mis.twse.com.tw/stock/index.jsp"}
try:
    op.open(urllib.request.Request("https://mis.twse.com.tw/stock/", headers=hdr), timeout=30).read()
except Exception:
    pass
url = f"https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch={codes}&json=1&delay=0"
data = json.loads(op.open(urllib.request.Request(url, headers=hdr), timeout=30).read())
quotes = {}
for m in data.get("msgArray", []):
    z, y = m.get("z"), float(m.get("y") or 0)
    price = float(z) if z and z != "-" else y
    quotes[m["c"]] = {"price": price, "prev": y, "open": float(m.get("o") or 0),
        "high": float(m.get("h") or 0), "low": float(m.get("l") or 0),
        "vol": float(m.get("v") or 0), "change": price - y, "date": m.get("d"), "time": m.get("%")}
out = {"updated": datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat(), "quotes": quotes}
open("quotes.json", "w").write(json.dumps(out, ensure_ascii=False))
print(out["updated"], list(quotes))
