'use strict';

const orderModel = require('../models/orderModel');
const userModel = require('../models/userModel');
const logModel = require('../models/logModel');
const { sendEmail, buildOrderEmailHtml } = require('../services/emailService');
const { readJsonBody, sendJson, getClientIp } = require('../utils');

const METHOD_LABEL = {
  alipay: '模拟支付宝',
  wechat: '模拟微信支付',
  bank: '模拟银联卡',
  balance: '账户模拟余额',
};

const orderController = {
  async createOrder(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    const body = await readJsonBody(req);
    const receiverName = String(body.receiver_name || ctx.user.full_name || ctx.user.username).trim();
    const receiverPhone = String(body.receiver_phone || ctx.user.phone || '').trim();
    const receiverAddress = String(body.receiver_address || ctx.user.address || '').trim();
    const note = String(body.note || '').trim();

    if (!receiverName || !receiverPhone || !receiverAddress) {
      return sendJson(res, 400, { ok: false, message: '请完整填写收货人姓名、联系电话和收货地址' });
    }

    const order = orderModel.createFromCart({
      userId: ctx.user.id,
      receiverName,
      receiverPhone,
      receiverAddress,
      note,
    });

    logModel.recordActivity({
      userId: ctx.user.id,
      username: ctx.user.username,
      action: 'create_order',
      targetType: 'order',
      targetId: order.order_no,
      detail: `提交订单 ${order.order_no}，共 ${order.items.length} 种商品，应付 ¥${order.pay_amount.toFixed(2)}`,
      ip: getClientIp(req),
    });

    return sendJson(res, 201, {
      ok: true,
      order,
      payUrl: `/pay.html?order=${encodeURIComponent(order.order_no)}`,
      message: '订单已创建，请在 30 分钟内完成支付',
    });
  },

  // 一键创建演示订单，方便直接打开 /pay.html 体验模拟支付流程
  async createDemoOrder(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    const body = await readJsonBody(req);
    const productId = Number(body.product_id || 1);
    const quantity = Number(body.quantity || 1);
    const order = orderModel.createDirectDemoOrder({ userId: ctx.user.id, productId, quantity });

    logModel.recordActivity({
      userId: ctx.user.id,
      username: ctx.user.username,
      action: 'create_order',
      targetType: 'order',
      targetId: order.order_no,
      detail: `创建模拟支付演示订单 ${order.order_no}，金额 ¥${order.pay_amount.toFixed(2)}`,
      ip: getClientIp(req),
    });

    return sendJson(res, 201, { ok: true, order });
  },

  async listMyOrders(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    const status = ctx.url.searchParams.get('status') || 'all';
    const orders = orderModel.listByUser(ctx.user.id, status);
    return sendJson(res, 200, { ok: true, orders });
  },

  async getOrder(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    const order = orderModel.findByOrderNo(ctx.params.orderNo);
    if (!order) return sendJson(res, 404, { ok: false, message: '未找到该订单' });
    if (order.user_id !== ctx.user.id && ctx.user.role !== 'admin') {
      return sendJson(res, 403, { ok: false, message: '无权查看他人订单' });
    }
    const freshUser = userModel.findById(ctx.user.id);
    return sendJson(res, 200, { ok: true, order, balance: freshUser?.balance ?? 0 });
  },

  // 简单模拟支付接口：支持支付宝/微信/银联/余额，并可选择模拟「支付成功」或「支付失败」
  async payOrder(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    const body = await readJsonBody(req);
    const orderNo = ctx.params.orderNo;
    const method = String(body.method || 'alipay');
    const simulateOutcome = body.simulate_outcome === 'fail' ? 'fail' : 'success';
    const payCode = String(body.pay_code || '').trim();

    if (simulateOutcome === 'success' && (method === 'balance' || method === 'bank')) {
      if (!/^\d{6}$/.test(payCode)) {
        return sendJson(res, 400, { ok: false, message: '演示验证：请输入 6 位数字模拟支付密码（例如 123456）' });
      }
    }

    const result = orderModel.processPayment({
      orderNo,
      userId: ctx.user.id,
      method,
      simulateOutcome,
      note: body.note || `收银台 ${METHOD_LABEL[method] || method}`,
    });

    logModel.recordActivity({
      userId: ctx.user.id,
      username: ctx.user.username,
      action: result.ok ? 'pay_order' : 'pay_failed',
      targetType: 'order',
      targetId: orderNo,
      detail: `${result.ok ? '模拟支付成功' : '模拟支付失败'}（${METHOD_LABEL[method] || method}），流水号 ${result.paymentNo}，金额 ¥${result.order.pay_amount.toFixed(2)}`,
      ip: getClientIp(req),
    });

    let emailResult = null;
    if (result.ok) {
      const html = buildOrderEmailHtml({
        title: '订单支付成功确认函',
        intro: `尊敬的 ${result.order.receiver_name}，我们已收到您的款项，仓库将在第一时间为您安排发货。`,
        order: result.order,
        items: result.order.items,
        extraRows: [
          ['支付方式', METHOD_LABEL[method] || method],
          ['交易流水号', result.paymentNo],
          ['支付时间', result.order.paid_at || ''],
        ],
      });
      emailResult = await sendEmail({
        userId: ctx.user.id,
        toEmail: ctx.user.email,
        subject: `【星屿严选】订单 ${orderNo} 支付成功通知`,
        html,
        text: `您的订单 ${orderNo} 已通过 ${METHOD_LABEL[method] || method} 完成支付，金额 ¥${result.order.pay_amount.toFixed(2)}，交易流水号：${result.paymentNo}。`,
        type: 'order_paid',
        orderNo,
      });
    }

    const freshUser = userModel.findById(ctx.user.id);
    return sendJson(res, result.ok ? 200 : 400, {
      ok: result.ok,
      message: result.message,
      paymentNo: result.paymentNo,
      order: result.order,
      user: freshUser,
      email: emailResult,
    });
  },

  async cancelOrder(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    const order = orderModel.cancelOrder(ctx.params.orderNo, ctx.user);
    logModel.recordActivity({
      userId: ctx.user.id,
      username: ctx.user.username,
      action: 'cancel_order',
      targetType: 'order',
      targetId: order.order_no,
      detail: `取消订单 ${order.order_no}${order.payment_status === 'refunded' ? '（已模拟退款至余额）' : ''}`,
      ip: getClientIp(req),
    });
    return sendJson(res, 200, {
      ok: true,
      order,
      user: userModel.findById(ctx.user.id),
      message: order.payment_status === 'refunded' ? '订单已取消，款项已退回模拟账户余额' : '订单已取消，库存已释放',
    });
  },

  async confirmReceipt(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    const order = orderModel.confirmReceipt(ctx.params.orderNo, ctx.user.id);
    logModel.recordActivity({
      userId: ctx.user.id,
      username: ctx.user.username,
      action: 'confirm_receipt',
      targetType: 'order',
      targetId: order.order_no,
      detail: `确认收货 ${order.order_no}`,
      ip: getClientIp(req),
    });
    return sendJson(res, 200, { ok: true, order, message: '已确认收货，感谢您的惠顾！' });
  },

  async listMyEmails(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    const emails = logModel.listEmailsByUser(ctx.user.id, 50);
    return sendJson(res, 200, { ok: true, emails });
  },
};

module.exports = orderController;
