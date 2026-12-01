/**
 * Taiwan Price Comparison — Cloudflare Worker API
 * 1. GET  /api/search?q=<keyword>  : Multi-platform live price search (PChome 24h, Carrefour, Watsons) + KV community physical store reports
 * 2. GET  /api/reports?q=<keyword> : List shared physical store price reports from Cloudflare KV
 * 3. POST /api/reports             : Submit a new physical store price report to Cloudflare KV
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json; charset=utf-8'
};

const FETCH_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8'
};

const REPORTS_KEY = 'reports:latest_v1';
const MAX_STORED_REPORTS = 300;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS_HEADERS });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 3800) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

async function searchPChome(keyword) {
  const url = `https://ecshweb.pchome.com.tw/search/v3.3/all/results?q=${encodeURIComponent(keyword)}&page=1&sort=prc/ac`;
  const res = await fetchWithTimeout(url, { headers: FETCH_HEADERS });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.prods || [])
    .filter(p => Number(p.price) > 0 && p.Id && p.name)
    .slice(0, 12)
    .map(p => ({
      storeId: 'pchome',
      channelType: 'online',
      itemTitle: p.name,
      price: Math.round(Number(p.price)),
      originalPrice: Number(p.originPrice) > Number(p.price) ? Math.round(Number(p.originPrice)) : undefined,
      url: `https://24h.pchome.com.tw/prod/${p.Id}`,
      shipping: Number(p.price) >= 490 ? '滿490免運' : 'PChome 24h 配送',
      promo: '⚡ PChome 即時'
    }));
}

async function searchWatsons(keyword) {
  const url = `https://api.watsons.com.tw/api/v2/wtctw/products/search?query=${encodeURIComponent(keyword)}&pageSize=8&sort=price-asc&fields=FULL`;
  const res = await fetchWithTimeout(url, { headers: FETCH_HEADERS });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.products || [])
    .filter(p => p.price && Number(p.price.value) > 0 && p.name)
    .slice(0, 8)
    .map(p => ({
      storeId: 'watsons',
      channelType: 'physical',
      itemTitle: p.name,
      price: Math.round(Number(p.price.value)),
      originalPrice: p.elabMarkDownPrice && Number(p.elabMarkDownPrice.value) > Number(p.price.value)
        ? Math.round(Number(p.elabMarkDownPrice.value))
        : undefined,
      url: p.url ? `https://www.watsons.com.tw${p.url}` : `https://www.watsons.com.tw/search?text=${encodeURIComponent(keyword)}`,
      shipping: '門市自取 / 網購',
      promo: '⚡ 屈臣氏即時'
    }));
}

async function searchCarrefour(keyword) {
  const url = `https://online.carrefour.com.tw/zh/search?q=${encodeURIComponent(keyword)}&format=ajax`;
  const res = await fetchWithTimeout(url, { headers: { ...FETCH_HEADERS, Accept: 'text/html,application/json' } });
  if (!res.ok) return [];
  const text = await res.text();
  try {
    const json = JSON.parse(text);
    const items = json.content?.ProductListModel || json.products || [];
    return items
      .filter(p => Number(p.Price || p.price) > 0 && (p.Name || p.name))
      .slice(0, 8)
      .map(p => ({
        storeId: 'carrefour',
        channelType: 'physical',
        itemTitle: p.Name || p.name,
        price: Math.round(Number(p.Price || p.price)),
        url: p.Url ? `https://online.carrefour.com.tw${p.Url}` : `https://online.carrefour.com.tw/zh/search?q=${encodeURIComponent(keyword)}`,
        shipping: '門市自取 / 家速配',
        promo: '⚡ 家樂福即時'
      }));
  } catch {
    return [];
  }
}

async function readReports(env) {
  if (!env.PRICE_REPORTS) return [];
  try {
    const raw = await env.PRICE_REPORTS.get(REPORTS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function saveReport(env, report) {
  if (!env.PRICE_REPORTS) {
    throw new Error('KV namespace PRICE_REPORTS is not bound.');
  }
  const existing = await readReports(env);
  const updated = [report, ...existing].slice(0, MAX_STORED_REPORTS);
  await env.PRICE_REPORTS.put(REPORTS_KEY, JSON.stringify(updated));
  return report;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (url.pathname === '/' || url.pathname === '/api/health') {
      return jsonResponse({
        ok: true,
        service: 'taiwan-price-api',
        kvBound: Boolean(env.PRICE_REPORTS),
        timestamp: new Date().toISOString()
      });
    }

    if (url.pathname === '/api/search' && request.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim();
      if (!q) return jsonResponse({ error: 'Missing query parameter q' }, 400);

      const [pchomeRes, watsonsRes, carrefourRes, allReports] = await Promise.allSettled([
        searchPChome(q),
        searchWatsons(q),
        searchCarrefour(q),
        readReports(env)
      ]);

      const offers = [
        ...(pchomeRes.status === 'fulfilled' ? pchomeRes.value : []),
        ...(watsonsRes.status === 'fulfilled' ? watsonsRes.value : []),
        ...(carrefourRes.status === 'fulfilled' ? carrefourRes.value : [])
      ];

      const ql = q.toLowerCase();
      const matchedReports = (allReports.status === 'fulfilled' ? allReports.value : [])
        .filter(r => `${r.productName || ''} ${r.branchName || ''} ${r.storeId || ''}`.toLowerCase().includes(ql))
        .slice(0, 30);

      return jsonResponse({
        query: q,
        fetchedAt: new Date().toISOString(),
        sources: {
          pchome: pchomeRes.status === 'fulfilled' ? pchomeRes.value.length : 0,
          watsons: watsonsRes.status === 'fulfilled' ? watsonsRes.value.length : 0,
          carrefour: carrefourRes.status === 'fulfilled' ? carrefourRes.value.length : 0,
          communityReports: matchedReports.length
        },
        offers,
        reports: matchedReports
      });
    }

    if (url.pathname === '/api/reports' && request.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      let reports = await readReports(env);
      if (q) {
        reports = reports.filter(r => `${r.productName || ''} ${r.branchName || ''} ${r.area || ''}`.toLowerCase().includes(q));
      }
      return jsonResponse({ count: reports.length, reports: reports.slice(0, 100) });
    }

    if (url.pathname === '/api/reports' && request.method === 'POST') {
      try {
        const body = await request.json();
        const productName = String(body.productName || '').trim().slice(0, 80);
        const storeId = String(body.storeId || '').trim().slice(0, 30);
        const branchName = String(body.branchName || '').trim().slice(0, 40);
        const area = String(body.area || '').trim().slice(0, 30);
        const price = Math.round(Number(body.price));
        const qty = Number(body.qty) > 0 ? Number(body.qty) : 1;
        const baseUnit = String(body.baseUnit || '件').trim().slice(0, 10);
        const specText = String(body.specText || `${qty}${baseUnit}`).trim().slice(0, 40);
        const promo = String(body.promo || '門市回報價').trim().slice(0, 30);

        if (!productName || !storeId || !price || price <= 0) {
          return jsonResponse({ error: '請填寫完整的商品名稱、門市通路與有效售價。' }, 400);
        }

        const report = {
          id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          productName,
          storeId,
          branchName: branchName || '未指定分店',
          area,
          price,
          qty,
          baseUnit,
          specText,
          promo,
          reportedAt: new Date().toISOString()
        };

        await saveReport(env, report);
        return jsonResponse({ ok: true, report }, 201);
      } catch (err) {
        return jsonResponse({ error: err.message || 'Failed to save report' }, 500);
      }
    }

    return jsonResponse({ error: 'Not Found' }, 404);
  }
};
