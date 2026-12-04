import type { GenerateContentResponse, GoogleGenAI } from '@google/genai';
import { generateContentWithFallback } from './geminiUtils.ts';
import { formatTime12h } from '../src/engine/timeFormat.ts';
import type {
  NewsAgentDefinition,
  NewsAgentId,
  NewsBias,
  NewsCustomQueryResult,
  NewsImpactLevel,
  NewsIntelligenceItem,
  NewsSourceCitation,
} from '../src/engine/types.ts';

export const NEWS_AGENT_DESK: NewsAgentDefinition[] = [
  {
    id: 'macro-fed',
    name: 'Macro & Central Banks Desk',
    deskLabel: 'Macro & Rates',
    coverage: 'Fed / ECB / BoJ / BoE speakers, CPI, PCE, NFP, US10Y yields, and DXY liquidity catalysts',
    watchSymbols: ['DXY', 'US10Y', 'ES', 'NQ', 'EURUSD'],
    searchFocus:
      'Latest breaking US macroeconomic news, Federal Reserve interest rate commentary, Treasury yields, CPI/PCE/jobs data, and central bank policy surprises today',
  },
  {
    id: 'index-futures',
    name: 'Index Futures & Equity Flow Agent',
    deskLabel: 'Index Futures',
    coverage: 'NQ, ES, YM, RTY catalysts, Mega-cap tech earnings, semiconductor demand & overnight gap drivers',
    watchSymbols: ['NQ', 'ES', 'SPY', 'YM', 'RTY'],
    searchFocus:
      'Breaking Nasdaq 100 S&P 500 futures market news, mega-cap tech earnings, NVDA AAPL MSFT headlines, and US equity market catalysts today',
  },
  {
    id: 'fx-rates',
    name: 'G10 FX & Sovereign Desk',
    deskLabel: 'G10 FX',
    coverage: 'EURUSD, GBPUSD, USDJPY intervention watch, carry unwind risk, and rate differential shocks',
    watchSymbols: ['EURUSD', 'USDJPY', 'GBPUSD', 'DXY'],
    searchFocus:
      'Latest breaking forex currency market news EURUSD GBPUSD USDJPY Bank of Japan ECB Bank of England intervention and yield moves today',
  },
  {
    id: 'commodities-energy',
    name: 'Commodities, Metals & Energy Agent',
    deskLabel: 'Metals & Energy',
    coverage: 'GC Gold safe-haven demand, CL Crude Oil OPEC+ supply shocks, EIA inventories & geopolitical risk',
    watchSymbols: ['GC', 'CL', 'SI'],
    searchFocus:
      'Latest breaking gold futures price news, WTI crude oil market news, OPEC supply disruptions, and commodity geopolitical catalysts today',
  },
  {
    id: 'crypto-liquidity',
    name: 'Crypto & Risk-On Liquidity Agent',
    deskLabel: 'Digital Assets',
    coverage: 'BTC, ETH spot ETF flows, regulatory filings, stablecoin velocity, and 24/7 weekend risk sentiment',
    watchSymbols: ['BTCUSD', 'ETHUSD'],
    searchFocus:
      'Latest breaking Bitcoin Ethereum crypto market news, spot ETF inflows outflows, regulatory news, and institutional liquidity moves today',
  },
  {
    id: 'prop-volatility-guard',
    name: 'Prop-Firm Volatility & Blackout Agent',
    deskLabel: 'Prop Risk Guard',
    coverage: 'High-impact scheduled releases, sudden spike/slippage alerts, and recommended funded-account news blackouts',
    watchSymbols: ['NQ', 'ES', 'GC', 'EURUSD', 'CL'],
    searchFocus:
      'Today economic calendar high impact market events FOMC CPI PPI NFP PMI speeches and major breaking market volatility risk today',
  },
];

export function getNewsAgentDef(agentId: string): NewsAgentDefinition | undefined {
  return NEWS_AGENT_DESK.find((a) => a.id === agentId);
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface RawFeedHeadline {
  sourceName: string;
  title: string;
  link: string;
  description: string;
  pubDate: string;
}

function extractXmlTag(block: string, tag: string): string {
  const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = block.match(regex);
  return m ? decodeXmlEntities(m[1]) : '';
}

function parseRssXml(xml: string, sourceName: string, limit = 14): RawFeedHeadline[] {
  const items: RawFeedHeadline[] = [];
  const itemMatches = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches.slice(0, limit)) {
    const title = extractXmlTag(block, 'title');
    const link = extractXmlTag(block, 'link');
    const description = extractXmlTag(block, 'description');
    const pubDate = extractXmlTag(block, 'pubDate');
    if (title && link.startsWith('http')) {
      items.push({
        sourceName,
        title,
        link,
        description: description.slice(0, 320),
        pubDate,
      });
    }
  }
  return items;
}

async function fetchFeedText(url: string, timeoutMs = 3500): Promise<string | null> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'ProGuard-NewsDesk/1.0',
        Accept: 'application/rss+xml, application/xml, application/json, text/xml',
      },
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    return await resp.text();
  } catch {
    return null;
  }
}

function classifyHeadlineSignals(
  text: string,
  fallbackSymbols: string[]
): {
  impact: NewsImpactLevel;
  bias: NewsBias;
  symbols: string[];
  propBlackoutRecommended: boolean;
} {
  const lower = text.toLowerCase();

  const highKeywords = [
    'fed',
    'fomc',
    'powell',
    'cpi',
    'pce',
    'inflation',
    'payroll',
    'nfp',
    'interest rate',
    'rate cut',
    'rate hike',
    'tariff',
    'recession',
    'treasury yield',
    'opec',
    'oil',
    'emergency',
    'gdp',
    'earnings',
    'nvidia',
    'guidance',
    'sec',
    'etf',
  ];
  const bullishKeywords = ['rally', 'surge', 'jump', 'gain', 'beat', 'rise', 'higher', 'record high', 'inflow', 'dovish', 'cut'];
  const bearishKeywords = ['drop', 'fall', 'slump', 'plunge', 'miss', 'selloff', 'hawkish', 'hike', 'concern', 'risk', 'decline'];
  const volatileKeywords = ['volatility', 'swing', 'mixed', 'uncertain', 'ahead of', 'countdown', 'shock', 'warning'];

  let impact: NewsImpactLevel = 'medium';
  if (highKeywords.some((k) => lower.includes(k))) impact = 'high';
  else if (lower.length < 40) impact = 'low';

  const bullScore = bullishKeywords.filter((k) => lower.includes(k)).length;
  const bearScore = bearishKeywords.filter((k) => lower.includes(k)).length;
  const volScore = volatileKeywords.filter((k) => lower.includes(k)).length;

  let bias: NewsBias = 'neutral';
  if (volScore > 0 && bullScore === bearScore) bias = 'volatile';
  else if (bullScore > bearScore) bias = 'bullish';
  else if (bearScore > bullScore) bias = 'bearish';
  else if (impact === 'high') bias = 'volatile';

  const symbols = new Set<string>();
  if (/\b(nasdaq|nq|tech|nvidia|nvda|apple|aapl|msft|ai chip)\b/i.test(text)) symbols.add('NQ');
  if (/\b(s&p|spx|es|wall street|stocks|dow|equities)\b/i.test(text)) symbols.add('ES');
  if (/\b(fed|fomc|treasury|yield|cpi|inflation|dollar|dxy)\b/i.test(text)) symbols.add('DXY');
  if (/\b(euro|eur|ecb)\b/i.test(text)) symbols.add('EURUSD');
  if (/\b(yen|jpy|boj|japan)\b/i.test(text)) symbols.add('USDJPY');
  if (/\b(pound|gbp|boe|uk)\b/i.test(text)) symbols.add('GBPUSD');
  if (/\b(gold|bullion|xau)\b/i.test(text)) symbols.add('GC');
  if (/\b(oil|crude|wti|brent|opec)\b/i.test(text)) symbols.add('CL');
  if (/\b(bitcoin|btc|crypto)\b/i.test(text)) symbols.add('BTCUSD');
  if (/\b(ethereum|eth)\b/i.test(text)) symbols.add('ETHUSD');

  const syms = Array.from(symbols);
  return {
    impact,
    bias,
    symbols: syms.length > 0 ? syms.slice(0, 4) : fallbackSymbols.slice(0, 3),
    propBlackoutRecommended: impact === 'high',
  };
}

function routeHeadlineToDesk(h: RawFeedHeadline): NewsAgentId {
  const t = `${h.sourceName} ${h.title} ${h.description}`.toLowerCase();
  if (h.sourceName.includes('Federal Reserve') || /\b(fed|fomc|powell|cpi|pce|nfp|treasury|yield|ecb|boj|inflation|gdp)\b/i.test(t)) {
    return 'macro-fed';
  }
  if (h.sourceName.includes('CoinDesk') || /\b(bitcoin|btc|eth|crypto|coinbase|stablecoin|solana)\b/i.test(t)) {
    return 'crypto-liquidity';
  }
  if (/\b(gold|crude|oil|opec|brent|wti|silver|copper|energy|gas)\b/i.test(t)) {
    return 'commodities-energy';
  }
  if (/\b(forex|euro|yen|sterling|pound|eurusd|usdjpy|gbpusd|currency|fx)\b/i.test(t)) {
    return 'fx-rates';
  }
  return 'index-futures';
}

export async function fetchLiveInstitutionalWires(
  targetAgentIds: NewsAgentId[]
): Promise<NewsIntelligenceItem[]> {
  const targetSet = new Set<NewsAgentId>(targetAgentIds);
  const t0 = Date.now();

  const [cnbcXml, mwXml, fedXml, coindeskXml, ffJsonText] = await Promise.all([
    fetchFeedText('https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664'),
    fetchFeedText('https://feeds.content.dowjones.io/public/rss/mw_realtimeheadlines'),
    fetchFeedText('https://www.federalreserve.gov/feeds/press_monetary.xml'),
    fetchFeedText('https://www.coindesk.com/arc/outboundfeeds/rss/'),
    fetchFeedText('https://nfs.faireconomy.media/ff_calendar_thisweek.json'),
  ]);

  const rawHeadlines: RawFeedHeadline[] = [
    ...(cnbcXml ? parseRssXml(cnbcXml, 'CNBC Finance', 10) : []),
    ...(mwXml ? parseRssXml(mwXml, 'MarketWatch / Dow Jones', 10) : []),
    ...(fedXml ? parseRssXml(fedXml, 'Federal Reserve', 5) : []),
    ...(coindeskXml ? parseRssXml(coindeskXml, 'CoinDesk Wire', 8) : []),
  ];

  const nowIso = new Date().toISOString();
  const out: NewsIntelligenceItem[] = [];
  const latencyMs = Date.now() - t0;

  // 1. Convert live ForexFactory high/medium events into Prop-Firm Volatility Guard items
  if (ffJsonText && targetSet.has('prop-volatility-guard')) {
    try {
      const calRaw = JSON.parse(ffJsonText) as Array<{
        title?: string;
        country?: string;
        date?: string;
        impact?: string;
        forecast?: string;
        previous?: string;
      }>;
      const calEvents = calRaw
        .filter((e) => (e.country === 'USD' || e.country === 'EUR' || e.country === 'GBP' || e.country === 'JPY') && (e.impact === 'High' || e.impact === 'Medium'))
        .slice(0, 5);
      const guardDef = getNewsAgentDef('prop-volatility-guard')!;
      for (let i = 0; i < calEvents.length; i++) {
        const ev = calEvents[i];
        const impact: NewsImpactLevel = ev.impact === 'High' ? 'high' : 'medium';
        const dt = ev.date ? new Date(ev.date) : null;
        const etTime =
          dt && !Number.isNaN(dt.getTime())
            ? `${new Intl.DateTimeFormat('en-US', {
                timeZone: 'America/New_York',
                weekday: 'short',
                hour: 'numeric',
                minute: '2-digit',
                hour12: true,
              }).format(dt)} ET`
            : 'Scheduled Window';
        const sym = ev.country === 'USD' ? ['NQ', 'ES', 'DXY'] : ev.country === 'EUR' ? ['EURUSD'] : ev.country === 'GBP' ? ['GBPUSD'] : ['USDJPY'];
        const evIso = dt && !Number.isNaN(dt.getTime()) ? dt.toISOString() : undefined;
        out.push({
          id: `wire-cal-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
          agentId: 'prop-volatility-guard',
          agentName: guardDef.name,
          deskLabel: guardDef.deskLabel,
          headline: `[${ev.country}] ${ev.title || 'Economic Release'}`,
          summary: `Official weekly macro schedule release for ${ev.country}. Forecast: ${ev.forecast || '—'} vs. Previous: ${ev.previous || '—'}.`,
          traderTakeaway:
            impact === 'high'
              ? `High-impact ${ev.country} event window — pin +/-5m blackout or cap copier contracts to avoid spread widening and slippage breaches.`
              : `Medium-impact ${ev.country} print — monitor initial reaction before scaling size across funded accounts.`,
          impact,
          bias: impact === 'high' ? 'volatile' : 'neutral',
          symbols: sym,
          publishedHint: etTime,
          publishedAtIso: evIso,
          sourceLabel: 'ForexFactory Calendar',
          propBlackoutRecommended: impact === 'high',
          blackoutWindowText: impact === 'high' ? `${etTime} +/-5m` : undefined,
          citations: [{ title: 'ForexFactory Live Macro Calendar', url: 'https://www.forexfactory.com/calendar' }],
          pinnedAsBlackout: false,
          scannedAt: nowIso,
          latencyMs,
        });
      }
    } catch {
      // ignore malformed calendar JSON
    }
  }

  // 2. Convert live RSS articles matching selected desks
  const perDeskCounts: Record<string, number> = {};
  for (const h of rawHeadlines) {
    const deskId = routeHeadlineToDesk(h);
    if (!targetSet.has(deskId)) continue;
    const count = perDeskCounts[deskId] || 0;
    if (count >= 4) continue;
    perDeskCounts[deskId] = count + 1;

    const def = getNewsAgentDef(deskId)!;
    const sig = classifyHeadlineSignals(`${h.title} ${h.description}`, def.watchSymbols);
    const parsedPub = h.pubDate ? new Date(h.pubDate) : null;
    const pubIso = parsedPub && !Number.isNaN(parsedPub.getTime()) ? parsedPub.toISOString() : undefined;
    const pubLabel = pubIso
      ? `${h.sourceName} · ${formatTime12h(pubIso, { timeZone: 'America/New_York' })} ET`
      : h.sourceName;

    out.push({
      id: `wire-rss-${Date.now()}-${deskId}-${count}-${Math.random().toString(36).slice(2, 5)}`,
      agentId: deskId,
      agentName: def.name,
      deskLabel: def.deskLabel,
      headline: h.title.slice(0, 140),
      summary: h.description || `Live headline reported via ${h.sourceName}.`,
      traderTakeaway:
        sig.impact === 'high'
          ? `Watch ${sig.symbols.join('/')} liquidity levels closely; reduce max size or arm blackout guard if spread spikes on break.`
          : `Track ${sig.symbols.join('/')} intraday structure around session VWAP and prior high/low pivots.`,
      impact: sig.impact,
      bias: sig.bias,
      symbols: sig.symbols,
      publishedHint: pubLabel.slice(0, 48),
      publishedAtIso: pubIso,
      sourceLabel: h.sourceName,
      propBlackoutRecommended: sig.propBlackoutRecommended,
      blackoutWindowText: sig.propBlackoutRecommended ? 'Live Catalyst Watch' : undefined,
      citations: [{ title: h.sourceName, url: h.link }],
      pinnedAsBlackout: false,
      scannedAt: nowIso,
      latencyMs,
    });
  }

  return out;
}

function extractGroundingCitations(response: GenerateContentResponse): NewsSourceCitation[] {
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const citations: NewsSourceCitation[] = [];
  for (const ch of chunks) {
    const web = (ch as { web?: { uri?: string; title?: string } })?.web;
    const url = typeof web?.uri === 'string' ? web.uri.trim() : '';
    if (!url || !url.startsWith('http') || seen.has(url)) continue;
    seen.add(url);
    citations.push({
      title: (web?.title || new URL(url).hostname).trim().slice(0, 120),
      url,
    });
    if (citations.length >= 6) break;
  }
  return citations;
}

function extractJsonObject(rawText: string): Record<string, unknown> {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error('News agent returned an unexpected non-JSON payload.');
  }
}

function normalizeImpact(val: unknown): NewsImpactLevel {
  const s = String(val || '').toLowerCase().trim();
  if (s === 'high') return 'high';
  if (s === 'medium') return 'medium';
  return 'low';
}

function normalizeBias(val: unknown): NewsBias {
  const s = String(val || '').toLowerCase().trim();
  if (s === 'bullish') return 'bullish';
  if (s === 'bearish') return 'bearish';
  if (s === 'volatile' || s === 'two-way' || s === 'mixed') return 'volatile';
  return 'neutral';
}

function normalizeSymbols(val: unknown, fallback: string[]): string[] {
  if (!Array.isArray(val)) return fallback.slice(0, 3);
  const cleaned = val
    .map((s) => String(s).trim().toUpperCase().replace(/[^A-Z0-9./-]/g, ''))
    .filter(Boolean)
    .slice(0, 5);
  return cleaned.length > 0 ? cleaned : fallback.slice(0, 3);
}

/**
 * Single batched Gemini Google-Search-grounded synthesis across 1 or all active desks
 * (cuts RPM usage by up to 6x compared to per-agent serial calls).
 */
export async function enrichOrScanDesksWithGemini(params: {
  ai: GoogleGenAI;
  targetAgentIds: NewsAgentId[];
  liveHeadlinesSample: NewsIntelligenceItem[];
}): Promise<NewsIntelligenceItem[]> {
  const { ai, targetAgentIds, liveHeadlinesSample } = params;
  const t0 = Date.now();
  const deskSummaries = targetAgentIds
    .map((id) => getNewsAgentDef(id))
    .filter((d): d is NewsAgentDefinition => Boolean(d))
    .map((d) => `- ${d.id} (${d.deskLabel}): ${d.watchSymbols.join(', ')}`)
    .join('\n');

  const wireContext = liveHeadlinesSample
    .slice(0, 8)
    .map((i) => `• [${i.agentId}] ${i.headline} (${i.publishedHint})`)
    .join('\n');

  const prompt = [
    `Current UTC time: ${new Date().toISOString()}.`,
    `Active News Desks requested:\n${deskSummaries}`,
    wireContext ? `\nLive wire context captured just now:\n${wireContext}` : '',
    ``,
    `Using live Google Search results, synthesize ${Math.min(6, Math.max(3, targetAgentIds.length))} high-signal breaking market catalysts right now across the requested desk IDs.`,
    `Return ONLY valid JSON:`,
    `{`,
    `  "items": [`,
    `    {`,
    `      "agentId": "one of the requested desk ids above",`,
    `      "headline": "Sharp institutional breaking headline (<= 110 chars)",`,
    `      "summary": "2 factual sentences with concrete figures or speakers.",`,
    `      "traderTakeaway": "1-2 sentences on prop-firm execution risk, key liquidity levels, or contract sizing.",`,
    `      "impact": "high" | "medium" | "low",`,
    `      "bias": "bullish" | "bearish" | "volatile" | "neutral",`,
    `      "symbols": ["NQ", "ES"],`,
    `      "publishedHint": "Live AI Search · Breaking",`,
    `      "propBlackoutRecommended": true | false,`,
    `      "blackoutWindowText": "Optional e.g. 08:30 ET +/-5m"`,
    `    }`,
    `  ]`,
    `}`,
  ]
    .filter(Boolean)
    .join('\n');

  const response = await generateContentWithFallback(
    ai,
    {
      contents: prompt,
      config: {
        systemInstruction:
          'You are ProGuard 24/7 Unlimited Market News Desk (MRKT AI style). Use live Google Search grounding to deliver crisp, factual market catalysts and prop-firm volatility guidance. Return strictly valid JSON.',
        tools: [{ googleSearch: {} }],
      },
    },
    'news-agent:batch-grounding'
  );

  const citations = extractGroundingCitations(response);
  const parsed = extractJsonObject(response.text ?? '{}');
  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const latencyMs = Date.now() - t0;

  return rawItems.slice(0, 6).map((raw, idx) => {
    const rec = (raw || {}) as Record<string, unknown>;
    const candidateId = String(rec.agentId || targetAgentIds[0] || 'macro-fed') as NewsAgentId;
    const def = getNewsAgentDef(candidateId) || getNewsAgentDef(targetAgentIds[0]) || NEWS_AGENT_DESK[0];
    const impact = normalizeImpact(rec.impact);

    return {
      id: `news-ai-${Date.now()}-${def.id}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      agentId: def.id,
      agentName: def.name,
      deskLabel: def.deskLabel,
      headline: String(rec.headline || `${def.deskLabel} Grounded Catalyst`).trim().slice(0, 140),
      summary: String(rec.summary || '').trim(),
      traderTakeaway: String(rec.traderTakeaway || '').trim(),
      impact,
      bias: normalizeBias(rec.bias),
      symbols: normalizeSymbols(rec.symbols, def.watchSymbols),
      publishedHint: String(rec.publishedHint || 'Live AI Search').trim().slice(0, 48),
      propBlackoutRecommended:
        typeof rec.propBlackoutRecommended === 'boolean' ? rec.propBlackoutRecommended : impact === 'high',
      blackoutWindowText: rec.blackoutWindowText ? String(rec.blackoutWindowText).trim().slice(0, 80) : undefined,
      citations,
      pinnedAsBlackout: false,
      scannedAt: new Date().toISOString(),
      latencyMs,
    };
  });
}

export async function askUnlimitedNewsAgentWithGemini(params: {
  ai: GoogleGenAI;
  query: string;
  agentFocus?: NewsAgentId | 'all';
}): Promise<NewsCustomQueryResult> {
  const { ai, query, agentFocus = 'all' } = params;
  const t0 = Date.now();
  const focusDef = agentFocus !== 'all' ? getNewsAgentDef(agentFocus) : undefined;

  const prompt = [
    `Current UTC time: ${new Date().toISOString()}.`,
    focusDef ? `Desk Specialist: ${focusDef.name} (${focusDef.coverage}).` : 'Desk: Full Multi-Asset 24/7 News Desk.',
    `Trader Live Breaking News Request: "${query.trim()}"`,
    ``,
    `Search live web news and provide an institutional, grounded breaking-news briefing for active futures/FX/prop traders.`,
    `Return ONLY valid JSON with these exact keys:`,
    `{`,
    `  "headline": "Sharp breaking synthesis headline",`,
    `  "executiveBrief": "3-5 factual sentences covering what happened, exact numbers/speakers, and cross-asset reaction.",`,
    `  "marketImpact": "high" | "medium" | "low",`,
    `  "directionalBias": "bullish" | "bearish" | "volatile" | "neutral",`,
    `  "affectedSymbols": ["NQ", "DXY"],`,
    `  "propRiskAdvisory": "1-2 sentences advising prop traders on stop-run risk, slippage, news blackout windows, or position sizing."`,
    `}`,
  ].join('\n');

  const response = await generateContentWithFallback(
    ai,
    {
      contents: prompt,
      config: {
        systemInstruction:
          'You are ProGuard 24/7 Unlimited News Intelligence (MRKT AI desk). Use live Google Search grounding to answer breaking market, central bank, earnings, and macro questions accurately with zero quotas or paywalls. Return strictly valid JSON.',
        tools: [{ googleSearch: {} }],
      },
    },
    'news-agent:custom-ask'
  );

  const citations = extractGroundingCitations(response);
  const parsed = extractJsonObject(response.text ?? '{}');

  return {
    id: `nq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    query: query.trim(),
    headline: String(parsed.headline || query.trim()).trim().slice(0, 150),
    executiveBrief: String(parsed.executiveBrief || '').trim(),
    marketImpact: normalizeImpact(parsed.marketImpact),
    directionalBias: normalizeBias(parsed.directionalBias),
    affectedSymbols: normalizeSymbols(parsed.affectedSymbols, focusDef?.watchSymbols || ['NQ', 'ES', 'DXY']),
    propRiskAdvisory: String(
      parsed.propRiskAdvisory || 'Monitor spread widening and adhere to your prop firm news blackout window.'
    ).trim(),
    citations,
    createdAt: new Date().toISOString(),
    latencyMs: Date.now() - t0,
  };
}
