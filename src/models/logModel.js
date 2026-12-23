'use strict';

const { getDb } = require('../db');
const { formatDateTime } = require('../utils');

const logModel = {
  recordActivity({ userId = null, username = 'guest', action, targetType = '', targetId = '', detail = '', ip = '127.0.0.1' }) {
    const db = getDb();
    db.prepare(`
      INSERT INTO activity_logs (user_id, username, action, target_type, target_id, detail, ip, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(userId, String(username || 'guest'), String(action), String(targetType), String(targetId), String(detail), String(ip), formatDateTime());
  },

  listActivity({ action = '', keyword = '', limit = 120 } = {}) {
    const db = getDb();
    const where = [];
    const params = [];
    if (action && action !== 'all') {
      where.push('action = ?');
      params.push(action);
    }
    if (keyword && keyword.trim()) {
      where.push('(username LIKE ? OR detail LIKE ? OR target_id LIKE ?)');
      const like = `%${keyword.trim()}%`;
      params.push(like, like, like);
    }
    params.push(Math.min(300, Math.max(10, Number(limit || 120))));
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return db
      .prepare(`SELECT * FROM activity_logs ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ?`)
      .all(...params);
  },

  listEmailsByUser(userId, limit = 50) {
    return getDb()
      .prepare(`SELECT * FROM email_logs WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`)
      .all(Number(userId), Number(limit));
  },

  listAllEmails(limit = 100) {
    return getDb()
      .prepare(`SELECT * FROM email_logs ORDER BY created_at DESC, id DESC LIMIT ?`)
      .all(Number(limit));
  },
};

module.exports = logModel;
