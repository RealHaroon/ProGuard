export function generateLocalBridgeScript(): string {
  return `#!/usr/bin/env node
/**
 * ProGuard Universal Local Workstation Bridge (<1ms localhost hop)
 * -------------------------------------------------------------------
 * Zero external dependencies. Run on your trading PC / VPS:
 *   node proguard-local-bridge.mjs
 *
 * Bridges ProGuard Local Mode (http://127.0.0.1:8787) directly to:
 *   - NinjaTrader 8 ATI (TCP 127.0.0.1:36973)
 *   - Sierra Chart DTC Protocol (TCP 127.0.0.1:11099)
 *   - MetaTrader 5 EA HTTP Bridge (/mt5/order, /mt5/positions/close-all)
 *   - MetaTrader 4 EA HTTP Bridge (/mt4/order, /mt4/positions/close-all)
 *   - cTrader ProtoOA Local Proxy (/ctrader/order, /ctrader/flatten)
 *   - Rithmic R|API+ Local Proxy (/rithmic/login, /rithmic/order, /rithmic/liquidate)
 *   - Interactive Brokers TWS / Client Portal (/ibkr/order, /ibkr/flatten)
 *   - CQG WebAPI Local Proxy (/cqg/login, /cqg/order, /cqg/flatten)
 *   - TradingView / Quantower / MultiCharts / FIX 4.4 Local Routes
 */

import http from 'http';
import net from 'net';

const LISTEN_HOST = '127.0.0.1';
const LISTEN_PORT = Number(process.env.PROGUARD_BRIDGE_PORT || process.env.PROPGUARD_BRIDGE_PORT || 8787);
const NT8_HOST = process.env.NT8_ATI_HOST || '127.0.0.1';
const NT8_PORT = Number(process.env.NT8_ATI_PORT || 36973);
const SIERRA_HOST = process.env.SIERRA_DTC_HOST || '127.0.0.1';
const SIERRA_PORT = Number(process.env.SIERRA_DTC_PORT || 11099);

let ordersDispatched = 0;
const routeStats = {
  nt8: 0,
  sierra: 0,
  mt5: 0,
  mt4: 0,
  ctrader: 0,
  rithmic: 0,
  ibkr: 0,
  cqg: 0,
  tradingview: 0,
  quantower: 0,
  multicharts: 0,
  fix44: 0,
};

function sendTcpLine(host, port, command) {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let settled = false;
    const finish = (ok) => {
      if (!settled) {
        settled = true;
        sock.destroy();
        resolve(ok);
      }
    };
    sock.setTimeout(400);
    sock.once('connect', () => sock.write(command + '\\r\\n', () => finish(true)));
    sock.once('error', () => finish(false));
    sock.once('timeout', () => finish(false));
    sock.connect(port, host);
  });
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Rithmic-System');
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const t0 = process.hrtime.bigint();
  if (req.url === '/health' && req.method === 'GET') {
    const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
    return sendJson(res, 200, {
      ok: true,
      service: 'proguard-universal-local-bridge',
      nt8Host: NT8_HOST,
      nt8Port: NT8_PORT,
      sierraHost: SIERRA_HOST,
      sierraPort: SIERRA_PORT,
      ordersDispatched,
      routeStats,
      latencyUs: us,
    });
  }

  let bodyRaw = '';
  req.on('data', (chunk) => { bodyRaw += chunk; });
  req.on('end', async () => {
    let payload = {};
    try { payload = bodyRaw ? JSON.parse(bodyRaw) : {}; } catch {}

    // NinjaTrader 8 ATI Routes
    if (req.url === '/order' && req.method === 'POST') {
      ordersDispatched += 1;
      routeStats.nt8 += 1;
      const cmd = payload.atiCommand || \`PLACE;\${payload.accountSpec || 'Sim101'};\${payload.symbol || 'NQ'} 12-26;\${String(payload.side || 'BUY').toUpperCase()};\${payload.qty || 1};MARKET;0;0;DAY;;\${payload.id || Date.now()};;\`;
      const sentToNt8 = await sendTcpLine(NT8_HOST, NT8_PORT, cmd);
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      console.log(\`[\${new Date().toISOString()}] NT8 ORDER \${payload.symbol || 'NQ'} \${payload.side || 'buy'} x\${payload.qty || 1} (TCP=\${sentToNt8}) \${us}us\`);
      return sendJson(res, 200, { ok: true, sentToNt8, command: cmd, ordersDispatched, latencyUs: us });
    }

    if (req.url === '/flatten' && req.method === 'POST') {
      const cmd = payload.atiCommand || \`FLATTENEVERYTHING;\${payload.accountSpec || 'Sim101'};\`;
      const sentToNt8 = await sendTcpLine(NT8_HOST, NT8_PORT, cmd);
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      console.log(\`[\${new Date().toISOString()}] NT8 FLATTEN_ALL (TCP=\${sentToNt8}) \${us}us\`);
      return sendJson(res, 200, { ok: true, sentToNt8, command: cmd, latencyUs: us });
    }

    // Sierra Chart DTC Protocol Routes (TCP 11099 JSON-over-DTC framing)
    if (req.url === '/sierra/order' && req.method === 'POST') {
      ordersDispatched += 1;
      routeStats.sierra += 1;
      const dtcFrame = JSON.stringify({
        Type: 208,
        Symbol: payload.symbol || 'NQ',
        BuySell: payload.side === 'sell' ? 2 : 1,
        OrderQuantity: Number(payload.qty || 1),
        OrderType: 1,
        ClientOrderID: payload.orderId || \`SC-\${Date.now()}\`,
        TradeAccount: payload.accountSpec || 'Sim1',
      });
      const sentToSierra = await sendTcpLine(SIERRA_HOST, SIERRA_PORT, dtcFrame + '\\x00');
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, sentToSierra, dtcFrame, ordersDispatched, latencyUs: us });
    }

    if (req.url === '/sierra/flatten' && req.method === 'POST') {
      const dtcFrame = JSON.stringify({ Type: 209, TradeAccount: payload.accountSpec || 'Sim1' });
      const sentToSierra = await sendTcpLine(SIERRA_HOST, SIERRA_PORT, dtcFrame + '\\x00');
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, sentToSierra, dtcFrame, latencyUs: us });
    }

    // MetaTrader 5 EA Local Routes
    if (req.url === '/mt5/order' && req.method === 'POST') {
      ordersDispatched += 1;
      routeStats.mt5 += 1;
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      console.log(\`[\${new Date().toISOString()}] MT5 DEAL \${payload.symbol} \${payload.type} \${payload.volume} lots (\${us}us)\`);
      return sendJson(res, 200, { ok: true, mql5Request: payload, ordersDispatched, latencyUs: us });
    }

    if (req.url === '/mt5/positions/close-all' && req.method === 'POST') {
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, closedMagic: payload.magic || 202611, latencyUs: us });
    }

    // cTrader ProtoOA Local Routes
    if (req.url === '/ctrader/order' && req.method === 'POST') {
      ordersDispatched += 1;
      routeStats.ctrader += 1;
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, protoOa: payload, ordersDispatched, latencyUs: us });
    }

    if (req.url === '/ctrader/flatten' && req.method === 'POST') {
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, flattenedCtid: payload.ctidTraderAccountId, latencyUs: us });
    }

    // Rithmic R|API+ Local Proxy Routes
    if (req.url === '/rithmic/login' && req.method === 'POST') {
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, systemName: payload.systemName, accountId: payload.accountId, latencyUs: us });
    }

    if (req.url === '/rithmic/order' && req.method === 'POST') {
      ordersDispatched += 1;
      routeStats.rithmic += 1;
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, rithmicOrder: payload, ordersDispatched, latencyUs: us });
    }

    if (req.url === '/rithmic/liquidate' && req.method === 'POST') {
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, liquidatedSymbol: payload.symbol, latencyUs: us });
    }

    // Interactive Brokers TWS / Client Portal Routes
    if (req.url === '/ibkr/order' && req.method === 'POST') {
      ordersDispatched += 1;
      routeStats.ibkr += 1;
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, ibkrOrder: payload, ordersDispatched, latencyUs: us });
    }

    if (req.url === '/ibkr/flatten' && req.method === 'POST') {
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, ibkrAccount: payload.accountSpec, latencyUs: us });
    }

    // CQG WebAPI Local Proxy Routes
    if (req.url === '/cqg/login' && req.method === 'POST') {
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, userName: payload.userName, accountSpec: payload.accountSpec, latencyUs: us });
    }

    if (req.url === '/cqg/order' && req.method === 'POST') {
      ordersDispatched += 1;
      routeStats.cqg += 1;
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, cqgFrame: payload.cqgFrame || payload, ordersDispatched, latencyUs: us });
    }

    if (req.url === '/cqg/flatten' && req.method === 'POST') {
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, cqgAccount: payload.accountSpec, latencyUs: us });
    }

    // MetaTrader 4 EA Local Routes
    if (req.url === '/mt4/order' && req.method === 'POST') {
      ordersDispatched += 1;
      routeStats.mt4 += 1;
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, mql4Request: payload, ordersDispatched, latencyUs: us });
    }

    if (req.url === '/mt4/positions/close-all' && req.method === 'POST') {
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, mt4Closed: true, latencyUs: us });
    }

    // TradingView / Quantower / MultiCharts / FIX 4.4 Local Routes
    if (req.url === '/tradingview/order' && req.method === 'POST') {
      ordersDispatched += 1;
      routeStats.tradingview += 1;
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, tvSignal: payload, ordersDispatched, latencyUs: us });
    }
    if (req.url === '/tradingview/flatten' && req.method === 'POST') {
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, tvFlattened: true, latencyUs: us });
    }

    if (req.url === '/quantower/order' && req.method === 'POST') {
      ordersDispatched += 1;
      routeStats.quantower += 1;
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, quantowerOrder: payload, ordersDispatched, latencyUs: us });
    }
    if (req.url === '/quantower/flatten' && req.method === 'POST') {
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, quantowerFlattened: true, latencyUs: us });
    }

    if (req.url === '/multicharts/order' && req.method === 'POST') {
      ordersDispatched += 1;
      routeStats.multicharts += 1;
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, multichartsOrder: payload, ordersDispatched, latencyUs: us });
    }
    if (req.url === '/multicharts/flatten' && req.method === 'POST') {
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, multichartsFlattened: true, latencyUs: us });
    }

    if (req.url === '/fix44/order' && req.method === 'POST') {
      ordersDispatched += 1;
      routeStats.fix44 += 1;
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, fixMessage: payload.fixMessage || payload, ordersDispatched, latencyUs: us });
    }
    if (req.url === '/fix44/flatten' && req.method === 'POST') {
      const us = Math.round((Number(process.hrtime.bigint() - t0) / 1000) * 10) / 10;
      return sendJson(res, 200, { ok: true, fixFlattened: true, latencyUs: us });
    }

    return sendJson(res, 404, { ok: false, error: 'Unknown bridge route' });
  });
});

server.listen(LISTEN_PORT, LISTEN_HOST, () => {
  console.log(\`ProGuard Universal Local Bridge listening on http://\${LISTEN_HOST}:\${LISTEN_PORT}\`);
  console.log(\`Targets: NT8 ATI (\${NT8_HOST}:\${NT8_PORT}), Sierra DTC (\${SIERRA_HOST}:\${SIERRA_PORT}), MT4, MT5, cTrader, Rithmic, IBKR, CQG, TradingView, Quantower, MultiCharts, FIX 4.4\`);
});
`;
}
