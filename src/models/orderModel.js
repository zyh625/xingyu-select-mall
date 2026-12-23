'use strict';

const { getDb } = require('../db');
const { formatDateTime, generateOrderNo, generatePaymentNo, roundMoney } = require('../utils');

function attachItems(orders) {
  if (!orders.length) return orders;
  const db = getDb();
  const stmt = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC');
  return orders.map((o) => ({ ...o, items: stmt.all(o.id) }));
}

const orderModel = {
  // 事务创建订单（校验库存、预扣库存、清空购物车）
  createFromCart({ userId, receiverName, receiverPhone, receiverAddress, note = '' }) {
    const db = getDb();
    db.exec('BEGIN IMMEDIATE');
    try {
      const cartRows = db
        .prepare(`
          SELECT c.product_id, c.quantity, p.name, p.price, p.stock, p.image_url, p.is_active
          FROM cart_items c
          JOIN products p ON p.id = c.product_id
          WHERE c.user_id = ?
        `)
        .all(Number(userId));

      if (!cartRows.length) {
        throw new Error('购物车为空，请先选购商品');
      }

      let totalAmount = 0;
      for (const row of cartRows) {
        if (!row.is_active) throw new Error(`商品「${row.name}」已下架，请移出购物车后再试`);
        if (row.quantity > row.stock) throw new Error(`商品「${row.name}」库存不足（剩余 ${row.stock} 件）`);
        totalAmount = roundMoney(totalAmount + row.price * row.quantity);
      }

      const shippingFee = totalAmount >= 199 ? 0 : 12;
      const payAmount = roundMoney(totalAmount + shippingFee);
      const orderNo = generateOrderNo();
      const now = formatDateTime();

      const res = db
        .prepare(`
          INSERT INTO orders (
            order_no, user_id, total_amount, shipping_fee, pay_amount, status,
            payment_status, receiver_name, receiver_phone, receiver_address, note,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'pending', 'unpaid', ?, ?, ?, ?, ?, ?)
        `)
        .run(
          orderNo,
          Number(userId),
          totalAmount,
          shippingFee,
          payAmount,
          String(receiverName).trim(),
          String(receiverPhone).trim(),
          String(receiverAddress).trim(),
          String(note || '').trim(),
          now,
          now
        );

      const orderId = res.lastInsertRowid;
      const insertItem = db.prepare(`
        INSERT INTO order_items (order_id, product_id, product_name, product_image, unit_price, quantity, subtotal)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      const deductStock = db.prepare('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND stock >= ?');

      for (const row of cartRows) {
        const sub = roundMoney(row.price * row.quantity);
        insertItem.run(orderId, row.product_id, row.name, row.image_url, row.price, row.quantity, sub);
        const upd = deductStock.run(row.quantity, now, row.product_id, row.quantity);
        if (upd.changes !== 1) throw new Error(`商品「${row.name}」库存扣减失败`);
      }

      db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(Number(userId));
      db.exec('COMMIT');
      return this.findByOrderNo(orderNo);
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  },

  // 快速创建「单品/演示」待支付订单（方便直接从模拟支付页体验）
  createDirectDemoOrder({ userId, productId, quantity = 1 }) {
    const db = getDb();
    const user = db.prepare('SELECT id, full_name, username, phone, address FROM users WHERE id = ?').get(Number(userId));
    const prod = db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(Number(productId));
    if (!prod) throw new Error('演示商品不存在');
    const qty = Math.max(1, Math.min(5, Math.floor(Number(quantity))));
    if (prod.stock < qty) throw new Error(`商品「${prod.name}」库存不足`);

    db.exec('BEGIN IMMEDIATE');
    try {
      const now = formatDateTime();
      const totalAmount = roundMoney(prod.price * qty);
      const shippingFee = totalAmount >= 199 ? 0 : 12;
      const payAmount = roundMoney(totalAmount + shippingFee);
      const orderNo = generateOrderNo();

      const res = db
        .prepare(`
          INSERT INTO orders (
            order_no, user_id, total_amount, shipping_fee, pay_amount, status,
            payment_status, receiver_name, receiver_phone, receiver_address, note,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'pending', 'unpaid', ?, ?, ?, '模拟支付体验演示订单', ?, ?)
        `)
        .run(
          orderNo,
          user.id,
          totalAmount,
          shippingFee,
          payAmount,
          user.full_name || user.username,
          user.phone || '13900000000',
          user.address || '华南理工大学实验演示收货地址',
          now,
          now
        );

      const oid = res.lastInsertRowid;
      db.prepare(`
        INSERT INTO order_items (order_id, product_id, product_name, product_image, unit_price, quantity, subtotal)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(oid, prod.id, prod.name, prod.image_url, prod.price, qty, totalAmount);

      db.prepare('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND stock >= ?').run(qty, now, prod.id, qty);
      db.exec('COMMIT');
      return this.findByOrderNo(orderNo);
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  },

  findByOrderNo(orderNo) {
    const db = getDb();
    const row = db
      .prepare(`
        SELECT o.*, u.username, u.email AS user_email
        FROM orders o
        JOIN users u ON u.id = o.user_id
        WHERE o.order_no = ?
      `)
      .get(String(orderNo).trim());
    if (!row) return null;
    return attachItems([row])[0];
  },

  listByUser(userId, status = '') {
    const db = getDb();
    const params = [Number(userId)];
    let where = 'WHERE o.user_id = ?';
    if (status && status !== 'all') {
      where += ' AND o.status = ?';
      params.push(status);
    }
    const rows = db
      .prepare(`
        SELECT o.*
        FROM orders o
        ${where}
        ORDER BY o.created_at DESC, o.id DESC
      `)
      .all(...params);
    return attachItems(rows);
  },

  listAll({ status = '', keyword = '' } = {}) {
    const db = getDb();
    const where = [];
    const params = [];
    if (status && status !== 'all') {
      where.push('o.status = ?');
      params.push(status);
    }
    if (keyword && keyword.trim()) {
      where.push('(o.order_no LIKE ? OR u.username LIKE ? OR u.email LIKE ? OR o.receiver_name LIKE ? OR o.payment_no LIKE ?)');
      const like = `%${keyword.trim()}%`;
      params.push(like, like, like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = db
      .prepare(`
        SELECT o.*, u.username, u.email AS user_email
        FROM orders o
        JOIN users u ON u.id = o.user_id
        ${whereSql}
        ORDER BY o.created_at DESC, o.id DESC
      `)
      .all(...params);
    return attachItems(rows);
  },

  // 事务执行简单模拟支付
  processPayment({ orderNo, userId, method, simulateOutcome = 'success', note = '' }) {
    const db = getDb();
    const allowedMethods = new Set(['alipay', 'wechat', 'bank', 'balance']);
    if (!allowedMethods.has(method)) {
      throw new Error('不支持的支付方式');
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const order = db.prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo);
      if (!order) throw new Error('订单不存在');
      if (order.user_id !== Number(userId)) throw new Error('无权操作他人订单');
      if (order.status !== 'pending') {
        throw new Error(`当前订单状态为「${order.status}」，不可重复支付`);
      }

      const now = formatDateTime();
      const paymentNo = generatePaymentNo(method);

      if (simulateOutcome === 'fail') {
        db.prepare(`
          INSERT INTO payment_records (order_id, order_no, user_id, payment_no, method, amount, status, channel_note, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 'failed', ?, ?)
        `).run(order.id, order.order_no, userId, paymentNo, method, order.pay_amount, note || '用户模拟支付失败场景', now);
        db.prepare(`UPDATE orders SET payment_status = 'failed', updated_at = ? WHERE id = ?`).run(now, order.id);
        db.exec('COMMIT');
        return { ok: false, paymentNo, order: this.findByOrderNo(orderNo), message: '模拟支付网关返回：交易失败（可更换方式重试）' };
      }

      if (method === 'balance') {
        const u = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId);
        if (!u || u.balance < order.pay_amount) {
          throw new Error(`账户模拟余额不足（当前 ¥${Number(u?.balance || 0).toFixed(2)}，应付 ¥${Number(order.pay_amount).toFixed(2)}）`);
        }
        db.prepare('UPDATE users SET balance = ROUND(balance - ?, 2) WHERE id = ?').run(order.pay_amount, userId);
      }

      db.prepare(`
        INSERT INTO payment_records (order_id, order_no, user_id, payment_no, method, amount, status, channel_note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'success', ?, ?)
      `).run(order.id, order.order_no, userId, paymentNo, method, order.pay_amount, note || '简单模拟支付完成', now);

      db.prepare(`
        UPDATE orders
        SET status = 'paid', payment_method = ?, payment_no = ?, payment_status = 'paid', paid_at = ?, updated_at = ?
        WHERE id = ?
      `).run(method, paymentNo, now, now, order.id);

      const items = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').all(order.id);
      const bumpSales = db.prepare('UPDATE products SET sales_count = sales_count + ?, updated_at = ? WHERE id = ?');
      for (const it of items) {
        bumpSales.run(it.quantity, now, it.product_id);
      }

      db.exec('COMMIT');
      return { ok: true, paymentNo, order: this.findByOrderNo(orderNo), message: '模拟支付成功' };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  },

  // 取消订单（事务回滚库存；若已支付则模拟退款至账户余额）
  cancelOrder(orderNo, actorUser) {
    const db = getDb();
    db.exec('BEGIN IMMEDIATE');
    try {
      const order = db.prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo);
      if (!order) throw new Error('订单不存在');
      if (actorUser.role !== 'admin' && order.user_id !== actorUser.id) {
        throw new Error('无权取消他人订单');
      }
      if (!['pending', 'paid'].includes(order.status)) {
        throw new Error('仅待付款或待发货订单支持取消');
      }
      const now = formatDateTime();
      const items = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').all(order.id);
      const restoreStock = db.prepare('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?');
      for (const it of items) {
        restoreStock.run(it.quantity, now, it.product_id);
        if (order.payment_status === 'paid') {
          db.prepare('UPDATE products SET sales_count = MAX(0, sales_count - ?) WHERE id = ?').run(it.quantity, it.product_id);
        }
      }

      let nextPayStatus = order.payment_status;
      if (order.payment_status === 'paid') {
        nextPayStatus = 'refunded';
        db.prepare('UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?').run(order.pay_amount, order.user_id);
        db.prepare(`
          INSERT INTO payment_records (order_id, order_no, user_id, payment_no, method, amount, status, channel_note, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 'refunded', '订单取消，款项已退回模拟余额', ?)
        `).run(order.id, order.order_no, order.user_id, generatePaymentNo(order.payment_method || 'balance'), order.payment_method || 'balance', order.pay_amount, now);
      }

      db.prepare(`UPDATE orders SET status = 'cancelled', payment_status = ?, updated_at = ? WHERE id = ?`).run(
        nextPayStatus,
        now,
        order.id
      );
      db.exec('COMMIT');
      return this.findByOrderNo(orderNo);
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  },

  shipOrder(orderNo, trackingNo) {
    const db = getDb();
    const order = db.prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo);
    if (!order) throw new Error('订单不存在');
    if (order.status !== 'paid') throw new Error('只有已付款订单才能执行发货操作');
    const now = formatDateTime();
    const finalTracking = String(trackingNo || '').trim() || `SF${Date.now().toString().slice(-11)}`;
    db.prepare(`UPDATE orders SET status = 'shipped', tracking_no = ?, shipped_at = ?, updated_at = ? WHERE id = ?`).run(
      finalTracking,
      now,
      now,
      order.id
    );
    return this.findByOrderNo(orderNo);
  },

  confirmReceipt(orderNo, userId) {
    const db = getDb();
    const order = db.prepare('SELECT * FROM orders WHERE order_no = ?').get(orderNo);
    if (!order) throw new Error('订单不存在');
    if (order.user_id !== Number(userId)) throw new Error('无权操作他人订单');
    if (order.status !== 'shipped') throw new Error('仅已发货订单可确认收货');
    const now = formatDateTime();
    db.prepare(`UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?`).run(now, now, order.id);
    return this.findByOrderNo(orderNo);
  },

  getPaymentRecords(limit = 50) {
    return getDb()
      .prepare(`
        SELECT pr.*, u.username
        FROM payment_records pr
        JOIN users u ON u.id = pr.user_id
        ORDER BY pr.created_at DESC, pr.id DESC
        LIMIT ?
      `)
      .all(Number(limit));
  },

  // 销售统计报表数据
  getSalesReport() {
    const db = getDb();
    const kpi = db
      .prepare(`
        SELECT
          COUNT(*) AS total_orders,
          SUM(CASE WHEN payment_status = 'paid' THEN 1 ELSE 0 END) AS paid_orders,
          SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_orders,
          SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS to_ship_orders,
          SUM(CASE WHEN status = 'shipped' THEN 1 ELSE 0 END) AS shipped_orders,
          SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_orders,
          COALESCE(ROUND(SUM(CASE WHEN payment_status = 'paid' THEN pay_amount ELSE 0 END), 2), 0) AS total_revenue
        FROM orders
      `)
      .get();

    const customerCount = db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'customer'").get().cnt;
    const productCount = db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE is_active = 1').get().cnt;
    const lowStockCount = db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE is_active = 1 AND stock <= 15').get().cnt;
    const avgOrderValue = kpi.paid_orders > 0 ? roundMoney(kpi.total_revenue / kpi.paid_orders) : 0;

    // 近 7 天每日销售额与订单数
    const rawDaily = db
      .prepare(`
        SELECT substr(created_at, 1, 10) AS day,
               COUNT(*) AS orders,
               COALESCE(ROUND(SUM(CASE WHEN payment_status = 'paid' THEN pay_amount ELSE 0 END), 2), 0) AS revenue
        FROM orders
        GROUP BY substr(created_at, 1, 10)
        ORDER BY day ASC
      `)
      .all();

    const dailyMap = new Map(rawDaily.map((r) => [r.day, r]));
    const dailySeries = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const found = dailyMap.get(key);
      dailySeries.push({
        day: key.slice(5),
        fullDate: key,
        orders: found ? found.orders : 0,
        revenue: found ? found.revenue : 0,
      });
    }

    // 各品类销售额
    const categoryStats = db
      .prepare(`
        SELECT COALESCE(p.category, '其他') AS category,
               SUM(oi.quantity) AS units,
               ROUND(SUM(oi.subtotal), 2) AS revenue
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        LEFT JOIN products p ON p.id = oi.product_id
        WHERE o.payment_status = 'paid'
        GROUP BY COALESCE(p.category, '其他')
        ORDER BY revenue DESC
      `)
      .all();

    // 热销商品排行 Top 6
    const topProducts = db
      .prepare(`
        SELECT id, sku, name, category, price, stock, sales_count,
               ROUND(price * sales_count, 2) AS estimated_revenue
        FROM products
        ORDER BY sales_count DESC
        LIMIT 6
      `)
      .all();

    // 支付方式分布
    const paymentDistribution = db
      .prepare(`
        SELECT method, COUNT(*) AS count, ROUND(SUM(amount), 2) AS amount
        FROM payment_records
        WHERE status = 'success'
        GROUP BY method
        ORDER BY amount DESC
      `)
      .all();

    return {
      kpi: { ...kpi, avg_order_value: avgOrderValue, customer_count: customerCount, product_count: productCount, low_stock_count: lowStockCount },
      dailySeries,
      categoryStats,
      topProducts,
      paymentDistribution,
    };
  },
};

module.exports = orderModel;
