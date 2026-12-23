'use strict';

const productModel = require('../models/productModel');
const orderModel = require('../models/orderModel');
const userModel = require('../models/userModel');
const logModel = require('../models/logModel');
const { sendEmail, buildOrderEmailHtml } = require('../services/emailService');
const { readJsonBody, sendJson, sendCsv, getClientIp } = require('../utils');

function requireAdmin(res, ctx) {
  if (!ctx.user) {
    sendJson(res, 401, { ok: false, message: '请先登录管理员账号' });
    return false;
  }
  if (ctx.user.role !== 'admin') {
    sendJson(res, 403, { ok: false, message: '权限不足：仅限销售管理员访问' });
    return false;
  }
  return true;
}

const adminController = {
  async getDashboard(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const report = orderModel.getSalesReport();
    const recentOrders = orderModel.listAll({}).slice(0, 6);
    const paymentRecords = orderModel.getPaymentRecords(10);
    return sendJson(res, 200, { ok: true, ...report, recentOrders, paymentRecords });
  },

  async listProducts(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const keyword = ctx.url.searchParams.get('keyword') || '';
    const category = ctx.url.searchParams.get('category') || '';
    const products = productModel.list({ keyword, category, includeInactive: true, sort: 'newest' });
    return sendJson(res, 200, { ok: true, products });
  },

  async createProduct(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const body = await readJsonBody(req);
    if (!body.name || !body.sku || !body.category || body.price === undefined) {
      return sendJson(res, 400, { ok: false, message: '商品名称、SKU、分类和价格为必填项' });
    }
    const product = productModel.create(body);
    logModel.recordActivity({
      userId: ctx.user.id,
      username: ctx.user.username,
      action: 'admin_product_add',
      targetType: 'product',
      targetId: product.id,
      detail: `新增商品：${product.name}（${product.sku}）`,
      ip: getClientIp(req),
    });
    return sendJson(res, 201, { ok: true, product, message: '商品已新增' });
  },

  async updateProduct(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const body = await readJsonBody(req);
    const product = productModel.update(ctx.params.id, body);
    if (!product) return sendJson(res, 404, { ok: false, message: '商品不存在' });
    logModel.recordActivity({
      userId: ctx.user.id,
      username: ctx.user.username,
      action: 'admin_product_edit',
      targetType: 'product',
      targetId: product.id,
      detail: `修改商品：${product.name}（价格 ¥${product.price.toFixed(2)}，库存 ${product.stock}）`,
      ip: getClientIp(req),
    });
    return sendJson(res, 200, { ok: true, product, message: '商品已更新' });
  },

  async deleteProduct(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const existing = productModel.findById(ctx.params.id);
    if (!existing) return sendJson(res, 404, { ok: false, message: '商品不存在' });
    productModel.remove(ctx.params.id);
    logModel.recordActivity({
      userId: ctx.user.id,
      username: ctx.user.username,
      action: 'admin_product_delete',
      targetType: 'product',
      targetId: ctx.params.id,
      detail: `删除商品：${existing.name}`,
      ip: getClientIp(req),
    });
    return sendJson(res, 200, { ok: true, message: '商品已删除' });
  },

  async listOrders(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const status = ctx.url.searchParams.get('status') || 'all';
    const keyword = ctx.url.searchParams.get('keyword') || '';
    const orders = orderModel.listAll({ status, keyword });
    return sendJson(res, 200, { ok: true, orders });
  },

  async shipOrder(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const body = await readJsonBody(req);
    const order = orderModel.shipOrder(ctx.params.orderNo, body.tracking_no);

    // 发货后发送确认电子邮件（默认模拟写入 email_logs）
    const html = buildOrderEmailHtml({
      title: '您的订单已发货！',
      intro: `尊敬的 ${order.receiver_name}，您的星屿严选订单已交由物流承运商发出，请注意查收。`,
      order,
      items: order.items,
      extraRows: [
        ['物流运单号', order.tracking_no],
        ['发货时间', order.shipped_at],
        ['交易流水号', order.payment_no || '-'],
      ],
    });
    const emailRes = await sendEmail({
      userId: order.user_id,
      toEmail: order.user_email,
      subject: `【星屿严选】订单 ${order.order_no} 已发货，请注意查收`,
      html,
      text: `尊敬的 ${order.receiver_name}，您的订单 ${order.order_no} 已发货，物流单号：${order.tracking_no}。`,
      type: 'order_shipped',
      orderNo: order.order_no,
    });

    logModel.recordActivity({
      userId: ctx.user.id,
      username: ctx.user.username,
      action: 'admin_ship_order',
      targetType: 'order',
      targetId: order.order_no,
      detail: `订单发货：${order.order_no}，运单号 ${order.tracking_no}，邮件模式 ${emailRes.mode}（${emailRes.status}）`,
      ip: getClientIp(req),
    });

    return sendJson(res, 200, {
      ok: true,
      order,
      email: emailRes,
      message: `发货成功，已发送确认邮件（${emailRes.mode === 'smtp' ? 'SMTP' : '模拟邮件日志'}）`,
    });
  },

  async cancelOrder(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const order = orderModel.cancelOrder(ctx.params.orderNo, ctx.user);
    return sendJson(res, 200, { ok: true, order, message: '订单已取消' });
  },

  async listCustomers(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const keyword = ctx.url.searchParams.get('keyword') || '';
    const customers = userModel.listCustomersWithStats({ keyword });
    return sendJson(res, 200, { ok: true, customers });
  },

  async toggleCustomerStatus(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const body = await readJsonBody(req);
    const status = body.status === 'disabled' ? 'disabled' : 'active';
    const user = userModel.updateStatus(ctx.params.id, status);
    if (!user) return sendJson(res, 404, { ok: false, message: '客户不存在' });
    logModel.recordActivity({
      userId: ctx.user.id,
      username: ctx.user.username,
      action: 'admin_customer_status',
      targetType: 'user',
      targetId: user.id,
      detail: `${status === 'disabled' ? '禁用' : '启用'}客户账号：${user.username}`,
      ip: getClientIp(req),
    });
    return sendJson(res, 200, { ok: true, user, message: `已${status === 'disabled' ? '禁用' : '启用'}该账号` });
  },

  async listLogs(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const action = ctx.url.searchParams.get('action') || 'all';
    const keyword = ctx.url.searchParams.get('keyword') || '';
    const logs = logModel.listActivity({ action, keyword, limit: 150 });
    return sendJson(res, 200, { ok: true, logs });
  },

  async listEmails(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const emails = logModel.listAllEmails(100);
    return sendJson(res, 200, { ok: true, emails });
  },

  async exportReportCsv(req, res, ctx) {
    if (!requireAdmin(res, ctx)) return;
    const orders = orderModel.listAll({});
    const headers = ['订单编号', '客户用户名', '客户邮箱', '状态', '支付状态', '支付方式', '交易流水号', '商品总额', '运费', '实付金额', '收货人', '物流单号', '下单时间', '支付时间', '发货时间'];
    const rows = orders.map((o) => [
      o.order_no, o.username, o.user_email, o.status, o.payment_status,
      o.payment_method || '', o.payment_no || '', o.total_amount.toFixed(2),
      o.shipping_fee.toFixed(2), o.pay_amount.toFixed(2), o.receiver_name,
      o.tracking_no || '', o.created_at, o.paid_at || '', o.shipped_at || '',
    ]);
    return sendCsv(res, `xingyu-sales-report-${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
  },
};

module.exports = adminController;
