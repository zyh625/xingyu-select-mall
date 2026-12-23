'use strict';

const productModel = require('../models/productModel');
const cartModel = require('../models/cartModel');
const logModel = require('../models/logModel');
const { readJsonBody, sendJson, getClientIp } = require('../utils');

const shopController = {
  async listProducts(req, res, ctx) {
    const q = ctx.url.searchParams;
    const category = q.get('category') || '';
    const keyword = q.get('keyword') || '';
    const sort = q.get('sort') || 'featured';
    const minPrice = q.get('minPrice') || undefined;
    const maxPrice = q.get('maxPrice') || undefined;

    const products = productModel.list({ category, keyword, sort, minPrice, maxPrice });
    const categories = productModel.getCategories();

    if (keyword.trim()) {
      logModel.recordActivity({
        userId: ctx.user?.id || null,
        username: ctx.user?.username || 'guest',
        action: 'search',
        targetType: 'product',
        targetId: '',
        detail: `搜索商品关键词：「${keyword.trim()}」，命中 ${products.length} 件`,
        ip: getClientIp(req),
      });
    }

    return sendJson(res, 200, { ok: true, products, categories });
  },

  async getProduct(req, res, ctx) {
    const product = productModel.findById(ctx.params.id);
    if (!product || !product.is_active) {
      return sendJson(res, 404, { ok: false, message: '商品不存在或已下架' });
    }
    logModel.recordActivity({
      userId: ctx.user?.id || null,
      username: ctx.user?.username || 'guest',
      action: 'view_product',
      targetType: 'product',
      targetId: product.id,
      detail: `浏览商品：${product.name}（¥${product.price.toFixed(2)}）`,
      ip: getClientIp(req),
    });
    return sendJson(res, 200, { ok: true, product });
  },

  async getCart(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    return sendJson(res, 200, { ok: true, cart: cartModel.getByUser(ctx.user.id) });
  },

  async addToCart(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录再加入购物车' });
    const body = await readJsonBody(req);
    const productId = Number(body.product_id);
    const quantity = Number(body.quantity || 1);
    const product = productModel.findById(productId);
    const cart = cartModel.addItem(ctx.user.id, productId, quantity);

    logModel.recordActivity({
      userId: ctx.user.id,
      username: ctx.user.username,
      action: 'add_to_cart',
      targetType: 'product',
      targetId: productId,
      detail: `加入购物车：${product ? product.name : productId} ×${quantity}`,
      ip: getClientIp(req),
    });

    return sendJson(res, 200, { ok: true, cart, message: '已加入购物车' });
  },

  async updateCartItem(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    const body = await readJsonBody(req);
    const cart = cartModel.updateQuantity(ctx.user.id, ctx.params.id, body.quantity);
    return sendJson(res, 200, { ok: true, cart });
  },

  async removeCartItem(req, res, ctx) {
    if (!ctx.user) return sendJson(res, 401, { ok: false, message: '请先登录' });
    const cart = cartModel.removeItem(ctx.user.id, ctx.params.id);
    return sendJson(res, 200, { ok: true, cart, message: '已移出购物车' });
  },
};

module.exports = shopController;
