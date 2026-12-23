'use strict';

const { getDb } = require('../db');
const { formatDateTime } = require('../utils');

function sanitizeUser(row) {
  if (!row) return null;
  const { password_hash, ...safe } = row;
  return safe;
}

const userModel = {
  findByEmailOrUsername(account) {
    const db = getDb();
    const key = String(account || '').trim();
    return db
      .prepare('SELECT * FROM users WHERE lower(email) = lower(?) OR lower(username) = lower(?)')
      .get(key, key);
  },

  findById(id) {
    const db = getDb();
    return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id)));
  },

  findRawById(id) {
    return getDb().prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
  },

  create({ username, email, passwordHash, fullName = '', phone = '', address = '' }) {
    const db = getDb();
    const now = formatDateTime();
    const res = db
      .prepare(`
        INSERT INTO users (username, email, password_hash, full_name, phone, address, role, status, balance, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'customer', 'active', 5000.00, ?)
      `)
      .run(username.trim(), email.trim().toLowerCase(), passwordHash, fullName.trim(), phone.trim(), address.trim(), now);
    return this.findById(res.lastInsertRowid);
  },

  updateProfile(id, { fullName, phone, address }) {
    const db = getDb();
    db.prepare(`UPDATE users SET full_name = ?, phone = ?, address = ? WHERE id = ?`).run(
      String(fullName || '').trim(),
      String(phone || '').trim(),
      String(address || '').trim(),
      Number(id)
    );
    return this.findById(id);
  },

  updateStatus(id, status) {
    const db = getDb();
    db.prepare(`UPDATE users SET status = ? WHERE id = ? AND role != 'admin'`).run(status, Number(id));
    if (status === 'disabled') {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(Number(id));
    }
    return this.findById(id);
  },

  topUpBalance(id, amount) {
    const db = getDb();
    db.prepare('UPDATE users SET balance = ROUND(balance + ?, 2) WHERE id = ?').run(Number(amount), Number(id));
    return this.findById(id);
  },

  createSession(token, userId, ttlHours = 72) {
    const db = getDb();
    const now = new Date();
    const exp = new Date(now.getTime() + ttlHours * 3600 * 1000);
    db.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
      token,
      Number(userId),
      formatDateTime(exp),
      formatDateTime(now)
    );
  },

  findUserBySession(token) {
    if (!token) return null;
    const db = getDb();
    const row = db
      .prepare(`
        SELECT u.*, s.expires_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token = ?
      `)
      .get(token);
    if (!row) return null;
    if (row.expires_at < formatDateTime() || row.status !== 'active') {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return null;
    }
    const { expires_at, ...user } = row;
    return sanitizeUser(user);
  },

  deleteSession(token) {
    if (!token) return;
    getDb().prepare('DELETE FROM sessions WHERE token = ?').run(token);
  },

  listCustomersWithStats({ keyword = '' } = {}) {
    const db = getDb();
    const params = [];
    let where = "u.role = 'customer'";
    if (keyword.trim()) {
      where += ' AND (u.username LIKE ? OR u.email LIKE ? OR u.full_name LIKE ? OR u.phone LIKE ?)';
      const like = `%${keyword.trim()}%`;
      params.push(like, like, like, like);
    }
    return db
      .prepare(`
        SELECT
          u.id, u.username, u.email, u.full_name, u.phone, u.address,
          u.role, u.status, u.balance, u.created_at,
          COUNT(DISTINCT CASE WHEN o.status != 'cancelled' THEN o.id END) AS order_count,
          COALESCE(SUM(CASE WHEN o.payment_status = 'paid' THEN o.pay_amount ELSE 0 END), 0) AS total_spent,
          MAX(o.created_at) AS last_order_at
        FROM users u
        LEFT JOIN orders o ON o.user_id = u.id
        WHERE ${where}
        GROUP BY u.id
        ORDER BY u.created_at DESC
      `)
      .all(...params);
  },
};

module.exports = userModel;
