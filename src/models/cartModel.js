'use strict';

const { getDb } = require('../db');
const { formatDateTime, roundMoney } = require('../utils');

const cartModel = {
  getByUser(userId) {
    const db = getDb();
    const items = db
      .prepare(`
        SELECT
          c.id, c.product_id, c.quantity,
          p.name, p.sku, p.category, p.price, p.original_price,
          p.stock, p.image_url, p.is_active
        FROM cart_items c
        JOIN products p ON p.id = c.product_id
        WHERE c.user_id = ?
        ORDER BY c.updated_at DESC
      `)
      .all(Number(userId));

    let totalAmount = 0;
    let totalCount = 0;
    const enriched = items.map((it) => {
      const subtotal = roundMoney(it.price * it.quantity);
      if (it.is_active) {
        totalAmount = roundMoney(totalAmount + subtotal);
        totalCount += it.quantity;
      }
      return { ...it, subtotal };
    });

    const shippingFee = totalAmount === 0 || totalAmount >= 199 ? 0 : 12;
    return {
      items: enriched,
      totalCount,
      totalAmount,
      shippingFee,
      payAmount: roundMoney(totalAmount + shippingFee),
    };
  },

  addItem(userId, productId, quantity = 1) {
    const db = getDb();
    const prod = db.prepare('SELECT id, stock, is_active FROM products WHERE id = ?').get(Number(productId));
    if (!prod || !prod.is_active) {
      throw new Error('商品不存在或已下架');
    }
    const qty = Math.max(1, Math.floor(Number(quantity)));
    const existing = db
      .prepare('SELECT id, quantity FROM cart_items WHERE user_id = ? AND product_id = ?')
      .get(Number(userId), Number(productId));
    const nextQty = (existing ? existing.quantity : 0) + qty;
    if (nextQty > prod.stock) {
      throw new Error(`库存不足，当前最多可购买 ${prod.stock} 件`);
    }
    const now = formatDateTime();
    if (existing) {
      db.prepare('UPDATE cart_items SET quantity = ?, updated_at = ? WHERE id = ?').run(nextQty, now, existing.id);
    } else {
      db.prepare('INSERT INTO cart_items (user_id, product_id, quantity, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
        Number(userId),
        Number(productId),
        nextQty,
        now,
        now
      );
    }
    return this.getByUser(userId);
  },

  updateQuantity(userId, itemId, quantity) {
    const db = getDb();
    const qty = Math.floor(Number(quantity));
    if (qty <= 0) {
      return this.removeItem(userId, itemId);
    }
    const row = db
      .prepare(`
        SELECT c.id, p.stock
        FROM cart_items c
        JOIN products p ON p.id = c.product_id
        WHERE c.id = ? AND c.user_id = ?
      `)
      .get(Number(itemId), Number(userId));
    if (!row) throw new Error('购物车条目不存在');
    if (qty > row.stock) throw new Error(`库存不足，当前最多可购买 ${row.stock} 件`);
    db.prepare('UPDATE cart_items SET quantity = ?, updated_at = ? WHERE id = ?').run(qty, formatDateTime(), row.id);
    return this.getByUser(userId);
  },

  removeItem(userId, itemId) {
    getDb().prepare('DELETE FROM cart_items WHERE id = ? AND user_id = ?').run(Number(itemId), Number(userId));
    return this.getByUser(userId);
  },

  clear(userId) {
    getDb().prepare('DELETE FROM cart_items WHERE user_id = ?').run(Number(userId));
  },
};

module.exports = cartModel;
