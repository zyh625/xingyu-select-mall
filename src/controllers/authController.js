'use strict';

const config = require('../config');
const userModel = require('../models/userModel');
const logModel = require('../models/logModel');
const { hashPassword, verifyPassword, randomToken, readJsonBody, sendJson, isValidEmail, getClientIp } = require('../utils');

function setSessionCookie(res, token) {
  const maxAge = config.sessionTtlHours * 3600;
  const secureFlag = config.cookieSecure ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${config.sessionCookieName}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax${secureFlag}; Path=/; Max-Age=${maxAge}`
  );
}

function clearSessionCookie(res) {
  const secureFlag = config.cookieSecure ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${config.sessionCookieName}=; HttpOnly; SameSite=Lax${secureFlag}; Path=/; Max-Age=0`
  );
}

const authController = {
  async register(req, res) {
    const body = await readJsonBody(req);
    const username = String(body.username || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const fullName = String(body.full_name || '').trim();
    const phone = String(body.phone || '').trim();
    const address = String(body.address || '').trim();

    if (username.length < 3 || username.length > 24 || !/^[a-zA-Z0-9_\u4e00-\u9fa5]+$/.test(username)) {
      return sendJson(res, 400, { ok: false, message: '用户名长度需为 3~24 位，仅支持中英文、数字与下划线' });
    }
    if (!isValidEmail(email)) {
      return sendJson(res, 400, { ok: false, message: '请输入有效的电子邮箱地址' });
    }
    if (password.length < 6) {
      return sendJson(res, 400, { ok: false, message: '密码长度至少为 6 位' });
    }
    if (userModel.findByEmailOrUsername(email)) {
      return sendJson(res, 409, { ok: false, message: '该邮箱已被注册' });
    }
    if (userModel.findByEmailOrUsername(username)) {
      return sendJson(res, 409, { ok: false, message: '该用户名已被占用' });
    }

    const user = userModel.create({
      username,
      email,
      passwordHash: hashPassword(password),
      fullName: fullName || username,
      phone,
      address,
    });

    const token = randomToken(32);
    userModel.createSession(token, user.id, config.sessionTtlHours);
    setSessionCookie(res, token);

    logModel.recordActivity({
      userId: user.id,
      username: user.username,
      action: 'register',
      targetType: 'user',
      targetId: user.id,
      detail: `新顾客注册：${user.email}`,
      ip: getClientIp(req),
    });

    return sendJson(res, 201, { ok: true, user, message: '注册成功，已赠送 ¥5000.00 模拟账户余额' });
  },

  async login(req, res) {
    const body = await readJsonBody(req);
    const account = String(body.account || body.email || body.username || '').trim();
    const password = String(body.password || '');

    if (!account || !password) {
      return sendJson(res, 400, { ok: false, message: '请输入账号和密码' });
    }

    const rawUser = userModel.findByEmailOrUsername(account);
    if (!rawUser || !verifyPassword(password, rawUser.password_hash)) {
      return sendJson(res, 401, { ok: false, message: '账号或密码不正确' });
    }
    if (rawUser.status !== 'active') {
      return sendJson(res, 403, { ok: false, message: '该账号已被管理员禁用' });
    }

    const token = randomToken(32);
    userModel.createSession(token, rawUser.id, config.sessionTtlHours);
    setSessionCookie(res, token);

    const safeUser = userModel.findById(rawUser.id);
    logModel.recordActivity({
      userId: safeUser.id,
      username: safeUser.username,
      action: 'login',
      targetType: 'user',
      targetId: safeUser.id,
      detail: `${safeUser.role === 'admin' ? '管理员' : '顾客'}登录系统`,
      ip: getClientIp(req),
    });

    return sendJson(res, 200, { ok: true, user: safeUser, message: '登录成功' });
  },

  async logout(req, res, ctx) {
    if (ctx.sessionToken) {
      userModel.deleteSession(ctx.sessionToken);
    }
    if (ctx.user) {
      logModel.recordActivity({
        userId: ctx.user.id,
        username: ctx.user.username,
        action: 'logout',
        targetType: 'user',
        targetId: ctx.user.id,
        detail: '用户退出登录',
        ip: getClientIp(req),
      });
    }
    clearSessionCookie(res);
    return sendJson(res, 200, { ok: true, message: '已退出登录' });
  },

  async me(req, res, ctx) {
    if (!ctx.user) {
      return sendJson(res, 200, { ok: true, user: null });
    }
    const fresh = userModel.findById(ctx.user.id);
    return sendJson(res, 200, { ok: true, user: fresh });
  },

  async updateProfile(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    const body = await readJsonBody(req);
    const updated = userModel.updateProfile(ctx.user.id, {
      fullName: body.full_name,
      phone: body.phone,
      address: body.address,
    });
    return sendJson(res, 200, { ok: true, user: updated, message: '个人资料已更新' });
  },

  async topUpDemoBalance(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    const body = await readJsonBody(req);
    const amount = Math.min(5000, Math.max(100, Number(body.amount || 1000)));
    const updated = userModel.topUpBalance(ctx.user.id, amount);
    logModel.recordActivity({
      userId: ctx.user.id,
      username: ctx.user.username,
      action: 'topup',
      targetType: 'user',
      targetId: ctx.user.id,
      detail: `模拟账户充值 ¥${amount.toFixed(2)}`,
      ip: getClientIp(req),
    });
    return sendJson(res, 200, { ok: true, user: updated, message: `已模拟充值 ¥${amount.toFixed(2)}` });
  },
};

module.exports = authController;
