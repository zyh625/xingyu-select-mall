'use strict';

const { getDb } = require('../db');
const { formatDateTime, roundMoney } = require('../utils');

function parseSpecs(row) {
  if (!row) return null;
  let specsObj = {};
  try {
    specsObj = JSON.parse(row.specs || '{}');
  } catch {
    specsObj = {};
  }
  return { ...row, specs: specsObj };
}

const productModel = {
  list({ category = '', keyword = '', sort = 'featured', includeInactive = false, minPrice, maxPrice } = {}) {
    const db = getDb();
    const where = [];
    const params = [];

    if (!includeInactive) {
      where.push('is_active = 1');
    }
    if (category && category !== '全部') {
      where.push('category = ?');
      params.push(category);
    }
    if (keyword && keyword.trim()) {
      where.push('(name LIKE ? OR summary LIKE ? OR category LIKE ? OR sku LIKE ?)');
      const like = `%${keyword.trim()}%`;
      params.push(like, like, like, like);
    }
    if (minPrice !== undefined && minPrice !== '' && !Number.isNaN(Number(minPrice))) {
      where.push('price >= ?');
      params.push(Number(minPrice));
    }
    if (maxPrice !== undefined && maxPrice !== '' && !Number.isNaN(Number(maxPrice))) {
      where.push('price <= ?');
      params.push(Number(maxPrice));
    }

    const orderMap = {
      featured: 'is_featured DESC, sales_count DESC, id ASC',
      price_asc: 'price ASC, id ASC',
      price_desc: 'price DESC, id ASC',
      sales_desc: 'sales_count DESC, id ASC',
      newest: 'created_at DESC, id DESC',
    };
    const orderBy = orderMap[sort] || orderMap.featured;
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = db.prepare(`SELECT * FROM products ${whereSql} ORDER BY ${orderBy}`).all(...params);
    return rows.map(parseSpecs);
  },

  getCategories() {
    const db = getDb();
    return db
      .prepare('SELECT category, COUNT(*) AS count FROM products WHERE is_active = 1 GROUP BY category ORDER BY count DESC, category ASC')
      .all();
  },

  findById(id) {
    const row = getDb().prepare('SELECT * FROM products WHERE id = ?').get(Number(id));
    return parseSpecs(row);
  },

  create(data) {
    const db = getDb();
    const now = formatDateTime();
    const specsStr = typeof data.specs === 'string' ? data.specs : JSON.stringify(data.specs || {});
    const res = db
      .prepare(`
        INSERT INTO products (sku, name, category, price, original_price, stock, image_url, summary, description, specs, sales_count, is_active, is_featured, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
      `)
      .run(
        String(data.sku).trim(),
        String(data.name).trim(),
        String(data.category).trim(),
        roundMoney(data.price),
        data.original_price ? roundMoney(data.original_price) : null,
        Math.max(0, Math.floor(Number(data.stock || 0))),
        String(data.image_url || '/assets/products/mug.svg').trim(),
        String(data.summary || '').trim(),
        String(data.description || data.summary || '').trim(),
        specsStr,
        data.is_active === 0 || data.is_active === false ? 0 : 1,
        data.is_featured === 1 || data.is_featured === true ? 1 : 0,
        now,
        now
      );
    return this.findById(res.lastInsertRowid);
  },

  update(id, data) {
    const existing = this.findById(id);
    if (!existing) return null;
    const db = getDb();
    const now = formatDateTime();
    const specsStr =
      data.specs === undefined
        ? JSON.stringify(existing.specs)
        : typeof data.specs === 'string'
        ? data.specs
        : JSON.stringify(data.specs || {});

    db.prepare(`
      UPDATE products SET
        sku = ?, name = ?, category = ?, price = ?, original_price = ?,
        stock = ?, image_url = ?, summary = ?, description = ?, specs = ?,
        is_active = ?, is_featured = ?, updated_at = ?
      WHERE id = ?
    `).run(
      data.sku !== undefined ? String(data.sku).trim() : existing.sku,
      data.name !== undefined ? String(data.name).trim() : existing.name,
      data.category !== undefined ? String(data.category).trim() : existing.category,
      data.price !== undefined ? roundMoney(data.price) : existing.price,
      data.original_price === '' || data.original_price === null
        ? null
        : data.original_price !== undefined
        ? roundMoney(data.original_price)
        : existing.original_price,
      data.stock !== undefined ? Math.max(0, Math.floor(Number(data.stock))) : existing.stock,
      data.image_url !== undefined ? String(data.image_url).trim() : existing.image_url,
      data.summary !== undefined ? String(data.summary).trim() : existing.summary,
      data.description !== undefined ? String(data.description).trim() : existing.description,
      specsStr,
      data.is_active !== undefined ? (data.is_active ? 1 : 0) : existing.is_active,
      data.is_featured !== undefined ? (data.is_featured ? 1 : 0) : existing.is_featured,
      now,
      Number(id)
    );
    return this.findById(id);
  },

  remove(id) {
    const db = getDb();
    const info = db.prepare('DELETE FROM products WHERE id = ?').run(Number(id));
    return info.changes > 0;
  },
};

module.exports = productModel;
