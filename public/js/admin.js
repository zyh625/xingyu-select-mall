// 星屿严选 —— 销售管理后台逻辑（仪表盘 / 商品CRUD / 订单发货 / 客户管理 / 行为日志 / 邮件日志）
(function () {
  const { escapeHtml, formatPrice, toast, api, statusPill, payMethodLabel } = window.XY;
  const root = document.getElementById('adminRoot');
  const overlay = document.getElementById('adminOverlay');
  const modalTitle = document.getElementById('adminModalTitle');
  const modalBody = document.getElementById('adminModalBody');

  const state = {
    user: null,
    tab: 'dashboard',
  };

  function openModal(title, html) {
    modalTitle.textContent = title;
    modalBody.innerHTML = html;
    overlay.classList.add('open');
  }
  function closeModal() {
    overlay.classList.remove('open');
  }
  document.getElementById('adminModalClose').addEventListener('click', closeModal);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  function renderAdminLogin(msg = '') {
    document.getElementById('exportCsvBtn').classList.add('hidden');
    document.getElementById('adminLogoutBtn').classList.add('hidden');
    document.getElementById('adminUserLabel').textContent = '';

    root.innerHTML = `
      <div class="card" style="max-width:460px;margin:70px auto;">
        <div class="card-body" style="padding:28px;">
          <h2 style="margin-top:0;">管理员登录</h2>
          ${msg ? `<div class="notice-bar warn">${escapeHtml(msg)}</div>` : ''}
          <div class="notice-bar">演示管理员账号：<span class="mono">admin@xingyu.test</span> / <span class="mono">Admin123!</span></div>
          <form id="adminLoginForm">
            <div class="field">
              <label>管理员账号</label>
              <input class="input" name="account" value="admin@xingyu.test" required>
            </div>
            <div class="field">
              <label>密码</label>
              <input class="input" name="password" type="password" value="Admin123!" required>
            </div>
            <button type="submit" class="btn btn-primary btn-block btn-lg mt-2">进入管理后台</button>
          </form>
        </div>
      </div>
    `;
    document.getElementById('adminLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const data = await api('/api/auth/login', {
          method: 'POST',
          body: { account: e.target.account.value, password: e.target.password.value },
        });
        if (data.user.role !== 'admin') {
          toast('该账号不是管理员账号', 'error');
          return;
        }
        state.user = data.user;
        renderShell();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  function renderShell() {
    document.getElementById('exportCsvBtn').classList.remove('hidden');
    document.getElementById('adminLogoutBtn').classList.remove('hidden');
    document.getElementById('adminUserLabel').textContent = `当前管理员：${state.user.full_name || state.user.username}`;

    root.innerHTML = `
      <div class="admin-layout">
        <aside class="admin-sidebar">
          <button class="admin-menu-btn active" data-tab="dashboard">📊 销售统计报表</button>
          <button class="admin-menu-btn" data-tab="products">📦 商品目录管理</button>
          <button class="admin-menu-btn" data-tab="orders">🧾 订单与发货管理</button>
          <button class="admin-menu-btn" data-tab="customers">👥 客户档案管理</button>
          <button class="admin-menu-btn" data-tab="logs">🕒 浏览/购买日志</button>
          <button class="admin-menu-btn" data-tab="emails">✉️ 邮件发送日志</button>
        </aside>
        <main class="admin-main" id="adminMain"></main>
      </div>
    `;

    root.querySelectorAll('.admin-menu-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.tab;
        root.querySelectorAll('.admin-menu-btn').forEach((b) => b.classList.toggle('active', b === btn));
        loadTab();
      });
    });

    loadTab();
  }

  document.getElementById('adminLogoutBtn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    state.user = null;
    renderAdminLogin();
  });

  function loadTab() {
    if (state.tab === 'dashboard') return renderDashboard();
    if (state.tab === 'products') return renderProducts();
    if (state.tab === 'orders') return renderOrders();
    if (state.tab === 'customers') return renderCustomers();
    if (state.tab === 'logs') return renderLogs();
    if (state.tab === 'emails') return renderEmails();
  }

  // ---------- 原生 Canvas 绘制销售柱状图 & 品类横向条形图 ----------
  function drawDailyChart(canvas, series) {
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(320, rect.width || 600);
    const h = 250;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    ctx.clearRect(0, 0, w, h);
    const padL = 56, padR = 20, padT = 24, padB = 34;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxVal = Math.max(100, ...series.map((s) => s.revenue)) * 1.2;

    // 网格线
    ctx.strokeStyle = '#EAE6DC';
    ctx.fillStyle = '#7B847E';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      const val = Math.round(maxVal * (1 - i / 4));
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.fillText(`¥${val}`, padL - 8, y + 4);
    }

    const step = plotW / series.length;
    const barW = Math.min(44, step * 0.56);
    series.forEach((s, i) => {
      const cx = padL + step * i + step / 2;
      const bh = (s.revenue / maxVal) * plotH;
      const x = cx - barW / 2;
      const y = padT + plotH - bh;

      ctx.fillStyle = s.revenue > 0 ? '#2D6A4F' : '#DCE4DF';
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(x, y, barW, Math.max(2, bh), [6, 6, 0, 0]);
      } else {
        ctx.rect(x, y, barW, Math.max(2, bh));
      }
      ctx.fill();

      ctx.fillStyle = '#1F2421';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      if (s.revenue > 0) ctx.fillText(`¥${Math.round(s.revenue)}`, cx, y - 6);
      ctx.fillStyle = '#7B847E';
      ctx.fillText(s.day, cx, h - 12);
    });
  }

  function drawCategoryChart(canvas, catStats) {
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(260, rect.width || 380);
    const h = 250;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    if (!catStats.length) {
      ctx.fillStyle = '#7B847E';
      ctx.font = '13px sans-serif';
      ctx.fillText('暂无已支付品类数据', 20, 40);
      return;
    }

    const palette = ['#2D6A4F', '#C85A32', '#52796F', '#B7791F', '#4A6FA5'];
    const maxVal = Math.max(1, ...catStats.map((c) => c.revenue));
    const total = catStats.reduce((a, b) => a + b.revenue, 0);
    const rowH = Math.min(46, (h - 24) / catStats.length);

    catStats.forEach((c, i) => {
      const y = 18 + i * rowH;
      const pct = ((c.revenue / total) * 100).toFixed(1);
      ctx.fillStyle = '#1F2421';
      ctx.font = '13px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${c.category} (${c.units}件)`, 8, y + 12);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#535C56';
      ctx.fillText(`¥${Number(c.revenue).toFixed(0)} · ${pct}%`, w - 8, y + 12);

      ctx.fillStyle = '#EFECE5';
      ctx.fillRect(8, y + 20, w - 16, 10);
      ctx.fillStyle = palette[i % palette.length];
      ctx.fillRect(8, y + 20, Math.max(4, ((w - 16) * c.revenue) / maxVal), 10);
    });
  }

  // ---------- 1. 仪表盘 & 销售统计报表 ----------
  async function renderDashboard() {
    const main = document.getElementById('adminMain');
    const data = await api('/api/admin/dashboard');
    const k = data.kpi;

    main.innerHTML = `
      <div class="flex-between mb-2">
        <h2 style="margin:0;">销售统计报表与运营总览</h2>
        <span class="text-muted" style="font-size:13px;">实时汇总 SQLite 业务库 · 支持右上角导出 CSV</span>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">累计实收销售额</div>
          <div class="kpi-value text-accent">${formatPrice(k.total_revenue)}</div>
          <div class="kpi-sub">平均客单价 ${formatPrice(k.avg_order_value)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">有效已支付订单</div>
          <div class="kpi-value">${k.paid_orders || 0} <span style="font-size:14px;color:var(--ink-muted);">/ ${k.total_orders || 0}</span></div>
          <div class="kpi-sub">待发货 ${k.to_ship_orders || 0} · 待收货 ${k.shipped_orders || 0}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">注册顾客数</div>
          <div class="kpi-value">${k.customer_count || 0}</div>
          <div class="kpi-sub">活跃消费档案持续统计</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">在售商品 SKU</div>
          <div class="kpi-value">${k.product_count || 0}</div>
          <div class="kpi-sub">${k.low_stock_count > 0 ? `⚠️ 低库存预警 ${k.low_stock_count} 款` : '库存健康'}</div>
        </div>
      </div>

      <div class="chart-grid">
        <div class="card">
          <div class="card-body">
            <h3 style="margin-top:0;font-size:15px;">近 7 日销售额趋势（已支付）</h3>
            <canvas id="dailyChartCanvas" class="chart-canvas"></canvas>
          </div>
        </div>
        <div class="card">
          <div class="card-body">
            <h3 style="margin-top:0;font-size:15px;">各品类销售额占比</h3>
            <canvas id="catChartCanvas" class="chart-canvas"></canvas>
          </div>
        </div>
      </div>

      <div class="chart-grid" style="grid-template-columns:1.2fr 1fr;">
        <div class="card">
          <div class="card-body">
            <h3 style="margin-top:0;font-size:15px;">热销商品排行 Top 6</h3>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>商品名称</th><th>分类</th><th>单价</th><th>销量</th><th>预估营收</th><th>库存</th></tr></thead>
                <tbody>
                  ${data.topProducts
                    .map(
                      (p) => `
                    <tr>
                      <td><strong>${escapeHtml(p.name)}</strong></td>
                      <td>${escapeHtml(p.category)}</td>
                      <td>${formatPrice(p.price)}</td>
                      <td><strong>${p.sales_count}</strong></td>
                      <td class="text-accent">${formatPrice(p.estimated_revenue)}</td>
                      <td>${p.stock}</td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-body">
            <h3 style="margin-top:0;font-size:15px;">支付渠道分布（成功交易）</h3>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>模拟支付渠道</th><th>笔数</th><th>累计金额</th></tr></thead>
                <tbody>
                  ${data.paymentDistribution
                    .map(
                      (d) => `
                    <tr>
                      <td><strong>${escapeHtml(payMethodLabel(d.method))}</strong></td>
                      <td>${d.count} 笔</td>
                      <td class="text-primary"><strong>${formatPrice(d.amount)}</strong></td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
            <h4 style="margin:18px 0 8px;font-size:14px;">最新模拟支付流水</h4>
            <div style="font-size:12.5px;">
              ${data.paymentRecords
                .slice(0, 5)
                .map(
                  (r) => `
                <div class="flex-between" style="padding:6px 0;border-bottom:1px dashed var(--border);">
                  <span class="mono">${escapeHtml(r.payment_no)}</span>
                  <span>${escapeHtml(payMethodLabel(r.method))}</span>
                  <strong class="${r.status === 'success' ? 'text-primary' : 'text-accent'}">${r.status === 'refunded' ? '-' : ''}${formatPrice(r.amount)} (${escapeHtml(r.status)})</strong>
                </div>`
                )
                .join('')}
            </div>
          </div>
        </div>
      </div>
    `;

    drawDailyChart(document.getElementById('dailyChartCanvas'), data.dailySeries);
    drawCategoryChart(document.getElementById('catChartCanvas'), data.categoryStats);
  }

  // ---------- 2. 商品目录 CRUD ----------
  async function renderProducts(keyword = '') {
    const main = document.getElementById('adminMain');
    const { products } = await api(`/api/admin/products?keyword=${encodeURIComponent(keyword)}`);
    main.innerHTML = `
      <div class="flex-between mb-2" style="flex-wrap:wrap;">
        <h2 style="margin:0;">商品目录管理（增删改查）</h2>
        <div class="flex-gap">
          <input class="input" id="adminProdSearch" style="width:220px;" placeholder="搜索名称/SKU/分类…" value="${escapeHtml(keyword)}">
          <button class="btn btn-outline" id="adminProdSearchBtn">筛选</button>
          <button class="btn btn-primary" id="addProdBtn">+ 新增商品</button>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>缩略图</th><th>SKU</th><th>商品名称</th><th>分类</th><th>售价</th><th>库存</th><th>销量</th><th>状态</th><th>操作</th></tr>
            </thead>
            <tbody>
              ${products
                .map(
                  (p) => `
                <tr>
                  <td><img src="${escapeHtml(p.image_url)}" alt="" style="width:52px;height:40px;object-fit:cover;border-radius:6px;border:1px solid var(--border);"></td>
                  <td class="mono">${escapeHtml(p.sku)}</td>
                  <td><strong>${escapeHtml(p.name)}</strong>${p.is_featured ? ' <span class="pill pill-shipped" style="font-size:10px;padding:1px 6px;">精选</span>' : ''}</td>
                  <td>${escapeHtml(p.category)}</td>
                  <td class="text-accent"><strong>${formatPrice(p.price)}</strong></td>
                  <td>${p.stock}</td>
                  <td>${p.sales_count}</td>
                  <td><span class="pill ${p.is_active ? 'pill-shipped' : 'pill-cancelled'}">${p.is_active ? '上架中' : '已下架'}</span></td>
                  <td class="flex-gap">
                    <button class="btn btn-outline btn-sm" data-edit="${p.id}">编辑</button>
                    <button class="btn btn-danger btn-sm" data-del="${p.id}" data-name="${escapeHtml(p.name)}">删除</button>
                  </td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('adminProdSearchBtn').addEventListener('click', () => {
      renderProducts(document.getElementById('adminProdSearch').value);
    });
    document.getElementById('addProdBtn').addEventListener('click', () => openProductFormModal(null));
    main.querySelectorAll('[data-edit]').forEach((b) =>
      b.addEventListener('click', () => {
        const p = products.find((x) => x.id === Number(b.dataset.edit));
        openProductFormModal(p);
      })
    );
    main.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm(`确认删除商品「${b.dataset.name}」吗？`)) return;
        try {
          await api(`/api/admin/products/${b.dataset.del}`, { method: 'DELETE' });
          toast('商品已删除', 'success');
          renderProducts(keyword);
        } catch (err) {
          toast(err.message, 'error');
        }
      })
    );
  }

  function openProductFormModal(p) {
    const isEdit = Boolean(p);
    openModal(
      isEdit ? `编辑商品：${p.name}` : '新增商品',
      `
      <form id="prodForm">
        <div class="form-row">
          <div class="field"><label>SKU 编码 *</label><input class="input mono" name="sku" required value="${escapeHtml(p?.sku || 'XY-NEW-' + Date.now().toString().slice(-4))}"></div>
          <div class="field"><label>商品名称 *</label><input class="input" name="name" required value="${escapeHtml(p?.name || '')}"></div>
        </div>
        <div class="form-row">
          <div class="field">
            <label>所属分类 *</label>
            <select class="select" name="category">
              ${['数码影音', '餐厨茶饮', '家居照明', '随身出行', '办公文具']
                .map((c) => `<option value="${c}" ${p?.category === c ? 'selected' : ''}>${c}</option>`)
                .join('')}
            </select>
          </div>
          <div class="field">
            <label>图片资源路径</label>
            <input class="input mono" name="image_url" value="${escapeHtml(p?.image_url || '/assets/products/mug.svg')}">
          </div>
        </div>
        <div class="form-row">
          <div class="field"><label>销售价 (¥) *</label><input class="input" name="price" type="number" step="0.01" min="0" required value="${p?.price ?? ''}"></div>
          <div class="field"><label>划线原价 (¥)</label><input class="input" name="original_price" type="number" step="0.01" min="0" value="${p?.original_price ?? ''}"></div>
        </div>
        <div class="form-row">
          <div class="field"><label>库存数量 *</label><input class="input" name="stock" type="number" min="0" required value="${p?.stock ?? 50}"></div>
          <div class="field" style="display:flex;align-items:end;gap:18px;padding-bottom:10px;">
            <label style="display:flex;align-items:center;gap:6px;margin:0;cursor:pointer;">
              <input type="checkbox" name="is_active" ${!isEdit || p?.is_active ? 'checked' : ''}> 立即上架
            </label>
            <label style="display:flex;align-items:center;gap:6px;margin:0;cursor:pointer;">
              <input type="checkbox" name="is_featured" ${p?.is_featured ? 'checked' : ''}> 设为店长甄选
            </label>
          </div>
        </div>
        <div class="field"><label>一句话卖点 *</label><input class="input" name="summary" required value="${escapeHtml(p?.summary || '')}"></div>
        <div class="field"><label>详细描述</label><textarea class="textarea" name="description">${escapeHtml(p?.description || '')}</textarea></div>
        <div class="flex-gap mt-2" style="justify-content:flex-end;">
          <button type="button" class="btn btn-outline" id="prodCancelBtn">取消</button>
          <button type="submit" class="btn btn-primary">${isEdit ? '保存修改' : '确认创建'}</button>
        </div>
      </form>
      `
    );
    document.getElementById('prodCancelBtn').addEventListener('click', closeModal);
    document.getElementById('prodForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {
        sku: fd.get('sku'),
        name: fd.get('name'),
        category: fd.get('category'),
        image_url: fd.get('image_url'),
        price: Number(fd.get('price')),
        original_price: fd.get('original_price') ? Number(fd.get('original_price')) : null,
        stock: Number(fd.get('stock')),
        summary: fd.get('summary'),
        description: fd.get('description'),
        is_active: fd.get('is_active') === 'on',
        is_featured: fd.get('is_featured') === 'on',
      };
      try {
        if (isEdit) {
          await api(`/api/admin/products/${p.id}`, { method: 'PUT', body });
          toast('商品更新成功', 'success');
        } else {
          await api('/api/admin/products', { method: 'POST', body });
          toast('商品创建成功', 'success');
        }
        closeModal();
        renderProducts();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  // ---------- 3. 订单与发货管理 ----------
  async function renderOrders(status = 'all', keyword = '') {
    const main = document.getElementById('adminMain');
    const { orders } = await api(`/api/admin/orders?status=${encodeURIComponent(status)}&keyword=${encodeURIComponent(keyword)}`);
    main.innerHTML = `
      <div class="flex-between mb-2" style="flex-wrap:wrap;">
        <h2 style="margin:0;">订单管理与发货邮件确认</h2>
        <div class="flex-gap">
          <select class="select" id="ordStatusFilter" style="width:140px;">
            <option value="all" ${status === 'all' ? 'selected' : ''}>全部状态</option>
            <option value="pending" ${status === 'pending' ? 'selected' : ''}>待付款</option>
            <option value="paid" ${status === 'paid' ? 'selected' : ''}>待发货</option>
            <option value="shipped" ${status === 'shipped' ? 'selected' : ''}>已发货</option>
            <option value="completed" ${status === 'completed' ? 'selected' : ''}>已完成</option>
            <option value="cancelled" ${status === 'cancelled' ? 'selected' : ''}>已取消</option>
          </select>
          <input class="input" id="ordKeyword" style="width:200px;" placeholder="订单号/收货人/流水号" value="${escapeHtml(keyword)}">
          <button class="btn btn-outline" id="ordFilterBtn">查询</button>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>订单号</th><th>客户</th><th>商品摘要</th><th>金额</th><th>支付方式/流水</th><th>状态</th><th>运单号</th><th>操作</th></tr>
            </thead>
            <tbody>
              ${orders
                .map(
                  (o) => `
                <tr>
                  <td class="mono">${escapeHtml(o.order_no)}<div class="text-muted" style="font-size:11px;">${escapeHtml(o.created_at)}</div></td>
                  <td><strong>${escapeHtml(o.receiver_name)}</strong><div class="text-muted mono" style="font-size:11px;">${escapeHtml(o.user_email)}</div></td>
                  <td>${escapeHtml(o.items.map((i) => `${i.product_name}×${i.quantity}`).join('、'))}</td>
                  <td class="text-accent"><strong>${formatPrice(o.pay_amount)}</strong></td>
                  <td style="font-size:12px;">${escapeHtml(payMethodLabel(o.payment_method))}<div class="mono text-muted">${escapeHtml(o.payment_no || '-')}</div></td>
                  <td>${statusPill(o.status)}</td>
                  <td class="mono">${escapeHtml(o.tracking_no || '-')}</td>
                  <td class="flex-gap">
                    ${o.status === 'paid' ? `<button class="btn btn-primary btn-sm" data-ship="${escapeHtml(o.order_no)}">发货并发邮件</button>` : ''}
                    ${['pending', 'paid'].includes(o.status) ? `<button class="btn btn-danger btn-sm" data-acancel="${escapeHtml(o.order_no)}">取消</button>` : ''}
                  </td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('ordFilterBtn').addEventListener('click', () => {
      renderOrders(document.getElementById('ordStatusFilter').value, document.getElementById('ordKeyword').value);
    });
    main.querySelectorAll('[data-ship]').forEach((b) =>
      b.addEventListener('click', () => {
        const orderNo = b.dataset.ship;
        const suggested = `SF${Date.now().toString().slice(-11)}`;
        openModal(
          `订单发货 · ${orderNo}`,
          `
          <div class="notice-bar">确认发货后，系统将自动向客户邮箱发送<strong>发货确认邮件</strong>并写入邮件日志。</div>
          <form id="shipForm">
            <div class="field">
              <label>物流运单号</label>
              <input class="input mono" name="tracking_no" required value="${suggested}">
            </div>
            <div class="flex-gap" style="justify-content:flex-end;">
              <button type="button" class="btn btn-outline" id="shipCancel">取消</button>
              <button type="submit" class="btn btn-primary">确认发货并发送邮件</button>
            </div>
          </form>
          `
        );
        document.getElementById('shipCancel').addEventListener('click', closeModal);
        document.getElementById('shipForm').addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            const data = await api(`/api/admin/orders/${orderNo}/ship`, {
              method: 'POST',
              body: { tracking_no: e.target.tracking_no.value },
            });
            closeModal();
            toast(data.message, 'success');
            renderOrders(status, keyword);
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      })
    );
    main.querySelectorAll('[data-acancel]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm(`确定取消订单 ${b.dataset.acancel} 吗？已支付订单将自动模拟退款。`)) return;
        try {
          const data = await api(`/api/admin/orders/${b.dataset.acancel}/cancel`, { method: 'POST' });
          toast(data.message, 'success');
          renderOrders(status, keyword);
        } catch (err) {
          toast(err.message, 'error');
        }
      })
    );
  }

  // ---------- 4. 客户管理 ----------
  async function renderCustomers(keyword = '') {
    const main = document.getElementById('adminMain');
    const { customers } = await api(`/api/admin/customers?keyword=${encodeURIComponent(keyword)}`);
    main.innerHTML = `
      <div class="flex-between mb-2" style="flex-wrap:wrap;">
        <h2 style="margin:0;">客户档案管理</h2>
        <div class="flex-gap">
          <input class="input" id="custKeyword" style="width:220px;" placeholder="搜索用户名/邮箱/姓名…" value="${escapeHtml(keyword)}">
          <button class="btn btn-outline" id="custSearchBtn">搜索</button>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>ID</th><th>用户名</th><th>姓名</th><th>邮箱</th><th>订单数</th><th>累计消费</th><th>模拟余额</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>
              ${customers
                .map(
                  (c) => `
                <tr>
                  <td class="mono">${c.id}</td>
                  <td class="mono"><strong>${escapeHtml(c.username)}</strong></td>
                  <td>${escapeHtml(c.full_name || '-')}</td>
                  <td class="mono">${escapeHtml(c.email)}</td>
                  <td>${c.order_count}</td>
                  <td class="text-accent"><strong>${formatPrice(c.total_spent)}</strong></td>
                  <td>${formatPrice(c.balance)}</td>
                  <td><span class="pill ${c.status === 'active' ? 'pill-shipped' : 'pill-cancelled'}">${c.status === 'active' ? '正常' : '已禁用'}</span></td>
                  <td>
                    <button class="btn ${c.status === 'active' ? 'btn-danger' : 'btn-primary'} btn-sm" data-custid="${c.id}" data-next="${c.status === 'active' ? 'disabled' : 'active'}">
                      ${c.status === 'active' ? '禁用' : '启用'}
                    </button>
                  </td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
    document.getElementById('custSearchBtn').addEventListener('click', () => {
      renderCustomers(document.getElementById('custKeyword').value);
    });
    main.querySelectorAll('[data-custid]').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          const data = await api(`/api/admin/customers/${b.dataset.custid}/status`, {
            method: 'PUT',
            body: { status: b.dataset.next },
          });
          toast(data.message, 'success');
          renderCustomers(keyword);
        } catch (err) {
          toast(err.message, 'error');
        }
      })
    );
  }

  // ---------- 5. 客户浏览 / 购买行为日志 ----------
  async function renderLogs(action = 'all', keyword = '') {
    const main = document.getElementById('adminMain');
    const { logs } = await api(`/api/admin/logs?action=${encodeURIComponent(action)}&keyword=${encodeURIComponent(keyword)}`);
    const actionLabel = {
      view_product: '浏览商品', search: '关键词检索', add_to_cart: '加购',
      create_order: '创建订单', pay_order: '模拟支付成功', pay_failed: '模拟支付失败',
      cancel_order: '取消订单', confirm_receipt: '确认收货',
      register: '用户注册', login: '登录', logout: '注销', topup: '模拟充值',
      admin_product_add: '新增商品', admin_product_edit: '编辑商品', admin_product_delete: '删除商品',
      admin_ship_order: '订单发货', admin_customer_status: '账号启停',
    };
    main.innerHTML = `
      <div class="flex-between mb-2" style="flex-wrap:wrap;">
        <h2 style="margin:0;">客户浏览 / 购买行为日志审计</h2>
        <div class="flex-gap">
          <select class="select" id="logActionSel" style="width:160px;">
            <option value="all" ${action === 'all' ? 'selected' : ''}>全部动作</option>
            ${Object.entries(actionLabel)
              .map(([k, v]) => `<option value="${k}" ${action === k ? 'selected' : ''}>${v}</option>`)
              .join('')}
          </select>
          <input class="input" id="logKw" style="width:200px;" placeholder="用户名/详情关键字" value="${escapeHtml(keyword)}">
          <button class="btn btn-outline" id="logFilterBtn">筛选</button>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>时间</th><th>用户</th><th>动作类型</th><th>对象</th><th>行为详情</th><th>客户端 IP</th></tr></thead>
            <tbody>
              ${logs
                .map(
                  (l) => `
                <tr>
                  <td class="mono" style="white-space:nowrap;">${escapeHtml(l.created_at)}</td>
                  <td class="mono"><strong>${escapeHtml(l.username)}</strong></td>
                  <td><span class="pill ${l.action.includes('pay_failed') ? 'pill-cancelled' : (l.action.includes('pay') || l.action.includes('ship') ? 'pill-shipped' : 'pill-completed')}">${escapeHtml(actionLabel[l.action] || l.action)}</span></td>
                  <td class="mono">${escapeHtml(l.target_type ? `${l.target_type}#${l.target_id}` : '-')}</td>
                  <td>${escapeHtml(l.detail)}</td>
                  <td class="mono text-muted">${escapeHtml(l.ip)}</td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
    document.getElementById('logFilterBtn').addEventListener('click', () => {
      renderLogs(document.getElementById('logActionSel').value, document.getElementById('logKw').value);
    });
  }

  // ---------- 6. 邮件发送日志 ----------
  async function renderEmails() {
    const main = document.getElementById('adminMain');
    const { emails } = await api('/api/admin/emails');
    main.innerHTML = `
      <div class="flex-between mb-2">
        <h2 style="margin:0;">电子邮件发送日志</h2>
        <span class="text-muted" style="font-size:13px;">共 ${emails.length} 条记录</span>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>时间</th><th>类型</th><th>收件人</th><th>主题</th><th>关联订单</th><th>模式/状态</th><th>操作</th></tr></thead>
            <tbody>
              ${emails
                .map(
                  (m, i) => `
                <tr>
                  <td class="mono" style="white-space:nowrap;">${escapeHtml(m.created_at)}</td>
                  <td>${escapeHtml(m.email_type)}</td>
                  <td class="mono">${escapeHtml(m.to_email)}</td>
                  <td><strong>${escapeHtml(m.subject)}</strong></td>
                  <td class="mono">${escapeHtml(m.order_no || '-')}</td>
                  <td><span class="pill ${m.status === 'sent' ? 'pill-shipped' : 'pill-cancelled'}">${m.send_mode} / ${m.status}</span></td>
                  <td><button class="btn btn-outline btn-sm" data-viewmail="${i}">查看HTML</button></td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
    main.querySelectorAll('[data-viewmail]').forEach((b) =>
      b.addEventListener('click', () => {
        const m = emails[Number(b.dataset.viewmail)];
        openModal(m.subject, `<div class="text-muted mb-1" style="font-size:12.5px;">收件人：${escapeHtml(m.to_email)} · 时间：${escapeHtml(m.created_at)}</div>${m.body_html}`);
      })
    );
  }

  async function init() {
    try {
      const me = await api('/api/auth/me');
      if (me.user && me.user.role === 'admin') {
        state.user = me.user;
        renderShell();
      } else if (me.user) {
        renderAdminLogin('当前登录为普通顾客账号，请使用管理员账号登录后台。');
      } else {
        renderAdminLogin();
      }
    } catch {
      renderAdminLogin();
    }
  }
  init();
})();
