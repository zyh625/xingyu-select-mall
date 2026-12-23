'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const config = require('./src/config');
const { initDb } = require('./src/db');
const userModel = require('./src/models/userModel');
const authController = require('./src/controllers/authController');
const shopController = require('./src/controllers/shopController');
const orderController = require('./src/controllers/orderController');
const adminController = require('./src/controllers/adminController');
const { parseCookies, sendJson, MIME_TYPES } = require('./src/utils');

// 轻量路由表（支持 :param 动态参数）
const routes = [
  // 认证模块
  ['POST', '/api/auth/register', authController.register],
  ['POST', '/api/auth/login', authController.login],
  ['POST', '/api/auth/logout', authController.logout],
  ['GET', '/api/auth/me', authController.me],
  ['PUT', '/api/auth/profile', authController.updateProfile],
  ['POST', '/api/auth/topup', authController.topUpDemoBalance],

  // 商城与购物车模块
  ['GET', '/api/products', shopController.listProducts],
  ['GET', '/api/products/:id', shopController.getProduct],
  ['GET', '/api/cart', shopController.getCart],
  ['POST', '/api/cart', shopController.addToCart],
  ['PUT', '/api/cart/:id', shopController.updateCartItem],
  ['DELETE', '/api/cart/:id', shopController.removeCartItem],

  // 订单与模拟支付模块
  ['POST', '/api/orders', orderController.createOrder],
  ['POST', '/api/orders/demo', orderController.createDemoOrder],
  ['GET', '/api/orders', orderController.listMyOrders],
  ['GET', '/api/orders/:orderNo', orderController.getOrder],
  ['POST', '/api/orders/:orderNo/pay', orderController.payOrder],
  ['POST', '/api/orders/:orderNo/cancel', orderController.cancelOrder],
  ['POST', '/api/orders/:orderNo/confirm', orderController.confirmReceipt],
  ['GET', '/api/emails', orderController.listMyEmails],

  // 销售管理后台模块
  ['GET', '/api/admin/dashboard', adminController.getDashboard],
  ['GET', '/api/admin/products', adminController.listProducts],
  ['POST', '/api/admin/products', adminController.createProduct],
  ['PUT', '/api/admin/products/:id', adminController.updateProduct],
  ['DELETE', '/api/admin/products/:id', adminController.deleteProduct],
  ['GET', '/api/admin/orders', adminController.listOrders],
  ['POST', '/api/admin/orders/:orderNo/ship', adminController.shipOrder],
  ['POST', '/api/admin/orders/:orderNo/cancel', adminController.cancelOrder],
  ['GET', '/api/admin/customers', adminController.listCustomers],
  ['PUT', '/api/admin/customers/:id/status', adminController.toggleCustomerStatus],
  ['GET', '/api/admin/logs', adminController.listLogs],
  ['GET', '/api/admin/emails', adminController.listEmails],
  ['GET', '/api/admin/report/export', adminController.exportReportCsv],

  // 健康检查（云平台探活）
  ['GET', '/api/health', async (req, res) => sendJson(res, 200, { ok: true, status: 'up', mailMode: config.mail.mode })],
];

const compiledRoutes = routes.map(([method, pattern, handler]) => {
  const keys = [];
  const regexStr = pattern.replace(/:([a-zA-Z0-9_]+)/g, (_, key) => {
    keys.push(key);
    return '([^/]+)';
  });
  return { method, regex: new RegExp(`^${regexStr}$`), keys, handler };
});

function matchRoute(method, pathname) {
  for (const r of compiledRoutes) {
    if (r.method !== method) continue;
    const m = pathname.match(r.regex);
    if (!m) continue;
    const params = {};
    r.keys.forEach((k, idx) => {
      params[k] = decodeURIComponent(m[idx + 1]);
    });
    return { handler: r.handler, params };
  }
  return null;
}

// 安全静态文件服务（防止路径穿越）
function serveStatic(req, res, pathname) {
  let relPath = pathname === '/' ? '/index.html' : pathname;
  try {
    relPath = decodeURIComponent(relPath);
  } catch {
    res.writeHead(400);
    return res.end('Bad Request');
  }
  const safePath = path.normalize(path.join(config.publicDir, relPath));
  if (!safePath.startsWith(config.publicDir)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  let target = safePath;
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, 'index.html');
  }
  if (!fs.existsSync(target)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404 Not Found');
  }

  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  fs.createReadStream(target).pipe(res);
}

// 初始化数据库与种子数据
initDb();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    // 统一基础安全响应头
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    if (pathname.startsWith('/api/')) {
      // 生产环境若配置 ALLOWED_ORIGIN，对写操作严格校验完整来源（含端口号），防止 CSRF
      if (config.allowedOrigin && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        const origin = req.headers.origin;
        if (origin && origin.replace(/\/$/, '') !== config.allowedOrigin) {
          return sendJson(res, 403, { ok: false, message: '请求来源校验失败（Origin 不匹配）' });
        }
      }

      const matched = matchRoute(req.method, pathname);
      if (!matched) {
        return sendJson(res, 404, { ok: false, message: `接口不存在：${req.method} ${pathname}` });
      }
      const cookies = parseCookies(req.headers.cookie);
      const sessionToken = cookies[config.sessionCookieName] || null;
      const user = sessionToken ? userModel.findUserBySession(sessionToken) : null;

      await matched.handler(req, res, { url, params: matched.params, user, sessionToken });
      return;
    }

    serveStatic(req, res, pathname);
  } catch (err) {
    console.error('[Server Error]', err);
    if (!res.headersSent) {
      sendJson(res, 400, { ok: false, message: err.message || '服务器处理请求时出错' });
    } else {
      res.end();
    }
  }
});

server.listen(config.port, config.host, () => {
  console.log(`\n  星屿严选电子商务系统已启动`);
  console.log(`  商城前台:   http://localhost:${config.port}/`);
  console.log(`  模拟支付页: http://localhost:${config.port}/pay.html`);
  console.log(`  管理后台:   http://localhost:${config.port}/admin.html`);
  console.log(`  邮件模式:   ${config.mail.mode}`);
  console.log(`  测试顾客:   customer@xingyu.test / Customer123!`);
  console.log(`  测试管理员: admin@xingyu.test / Admin123!\n`);
});
