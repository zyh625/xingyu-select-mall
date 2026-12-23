// 星屿严选 —— 商城前台逻辑
(function () {
  const { escapeHtml, formatPrice, toast, api, statusPill, payMethodLabel } = window.XY;

  const state = {
    user: null,
    categories: [],
    products: [],
    currentCategory: '全部',
    keyword: '',
    sort: 'featured',
    cart: { items: [], totalCount: 0, totalAmount: 0, shippingFee: 0, payAmount: 0 },
    orderStatus: 'all',
    currentView: 'shop',
  };

  // ---------- 弹窗辅助 ----------
  const overlay = document.getElementById('modalOverlay');
  const modalBox = document.getElementById('modalBox');
  const modalTitle = document.getElementById('modalTitle');
  const modalBody = document.getElementById('modalBody');

  function openModal(title, html, large = false) {
    modalTitle.textContent = title;
    modalBody.innerHTML = html;
    modalBox.classList.toggle('modal-lg', large);
    overlay.classList.add('open');
  }
  function closeModal() {
    overlay.classList.remove('open');
  }
  document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  // ---------- 购物车抽屉 ----------
  const cartDrawer = document.getElementById('cartDrawer');
  const cartBackdrop = document.getElementById('cartBackdrop');
  function openCartDrawer() {
    if (!state.user) {
      openAuthModal('login');
      toast('请先登录后使用购物车', 'info');
      return;
    }
    cartDrawer.classList.add('open');
    cartBackdrop.classList.add('open');
    loadCart();
  }
  function closeCartDrawer() {
    cartDrawer.classList.remove('open');
    cartBackdrop.classList.remove('open');
  }
  document.getElementById('openCartBtn').addEventListener('click', openCartDrawer);
  document.getElementById('closeCartBtn').addEventListener('click', closeCartDrawer);
  cartBackdrop.addEventListener('click', closeCartDrawer);

  // ---------- 视图切换 ----------
  function switchView(viewName) {
    state.currentView = viewName;
    document.querySelectorAll('.nav-link[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    ['shop', 'orders', 'emails', 'profile'].forEach((v) => {
      document.getElementById(`view-${v}`).classList.toggle('hidden', v !== viewName);
    });
    if (viewName === 'orders') loadOrders();
    if (viewName === 'emails') loadEmails();
    if (viewName === 'profile') renderProfile();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.querySelectorAll('.nav-link[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.getElementById('brandHome').addEventListener('click', (e) => {
    e.preventDefault();
    switchView('shop');
  });
  document.getElementById('heroBrowseBtn').addEventListener('click', () => {
    document.getElementById('catalogAnchor').scrollIntoView({ behavior: 'smooth' });
  });

  // ---------- 认证 UI ----------
  function renderAuthArea() {
    const area = document.getElementById('authArea');
    if (state.user) {
      area.innerHTML = `
        <button class="btn btn-ghost btn-sm" id="navUserBtn" type="button">
          ${escapeHtml(state.user.full_name || state.user.username)}
          ${state.user.role === 'admin' ? '<span class="pill pill-paid" style="padding:1px 6px;font-size:10px;">管理员</span>' : ''}
        </button>
        <button class="btn btn-outline btn-sm" id="logoutBtn" type="button">退出</button>
      `;
      document.getElementById('navUserBtn').addEventListener('click', () => switchView('profile'));
      document.getElementById('logoutBtn').addEventListener('click', async () => {
        await api('/api/auth/logout', { method: 'POST' });
        state.user = null;
        state.cart = { items: [], totalCount: 0, totalAmount: 0, shippingFee: 0, payAmount: 0 };
        renderAuthArea();
        renderCartBadge();
        toast('已安全退出登录', 'success');
        if (state.currentView !== 'shop') switchView('shop');
      });
    } else {
      area.innerHTML = `
        <button class="btn btn-outline btn-sm" id="loginOpenBtn" type="button">登录</button>
        <button class="btn btn-primary btn-sm" id="regOpenBtn" type="button">注册</button>
      `;
      document.getElementById('loginOpenBtn').addEventListener('click', () => openAuthModal('login'));
      document.getElementById('regOpenBtn').addEventListener('click', () => openAuthModal('register'));
    }
  }

  function openAuthModal(tab = 'login') {
    const isLogin = tab === 'login';
    openModal(
      isLogin ? '登录星屿严选' : '注册新顾客账号',
      `
      <div class="cat-tabs mb-2">
        <button type="button" class="cat-tab ${isLogin ? 'active' : ''}" id="tabSwitchLogin">账号登录</button>
        <button type="button" class="cat-tab ${!isLogin ? 'active' : ''}" id="tabSwitchReg">新用户注册</button>
      </div>
      ${
        isLogin
          ? `
        <div class="notice-bar">
          测试顾客：<span class="mono">customer@xingyu.test</span> / <span class="mono">Customer123!</span><br>
          测试管理员：<span class="mono">admin@xingyu.test</span> / <span class="mono">Admin123!</span>
        </div>
        <form id="loginForm">
          <div class="field">
            <label>邮箱或用户名</label>
            <input class="input" name="account" required placeholder="请输入邮箱或用户名" value="">
          </div>
          <div class="field">
            <label>登录密码</label>
            <input class="input" name="password" type="password" required placeholder="请输入密码">
          </div>
          <div class="flex-gap mt-2">
            <button type="submit" class="btn btn-primary btn-block btn-lg">立即登录</button>
          </div>
          <div class="flex-gap mt-1" style="justify-content:center;">
            <button type="button" class="btn btn-ghost btn-sm" id="fillDemoCustomer">一键填入顾客测试号</button>
            <button type="button" class="btn btn-ghost btn-sm" id="fillDemoAdmin">一键填入管理员号</button>
          </div>
        </form>
      `
          : `
        <div class="notice-bar">新注册账号将自动获赠 <strong>¥5000.00</strong> 模拟余额，便于体验完整支付流程。</div>
        <form id="registerForm">
          <div class="form-row">
            <div class="field">
              <label>用户名 *</label>
              <input class="input" name="username" required minlength="3" placeholder="3~24位中英文或数字">
            </div>
            <div class="field">
              <label>姓名</label>
              <input class="input" name="full_name" placeholder="例如：张同学">
            </div>
          </div>
          <div class="field">
            <label>电子邮箱 *</label>
            <input class="input" name="email" type="email" required placeholder="用于接收支付与发货确认邮件">
          </div>
          <div class="form-row">
            <div class="field">
              <label>登录密码 *</label>
              <input class="input" name="password" type="password" required minlength="6" placeholder="至少 6 位">
            </div>
            <div class="field">
              <label>联系电话</label>
              <input class="input" name="phone" placeholder="11 位手机号">
            </div>
          </div>
          <div class="field">
            <label>默认收货地址</label>
            <input class="input" name="address" placeholder="省市区及详细地址">
          </div>
          <button type="submit" class="btn btn-primary btn-block btn-lg mt-1">完成注册并登录</button>
        </form>
      `
      }
      `
    );

    document.getElementById('tabSwitchLogin').addEventListener('click', () => openAuthModal('login'));
    document.getElementById('tabSwitchReg').addEventListener('click', () => openAuthModal('register'));

    if (isLogin) {
      const form = document.getElementById('loginForm');
      document.getElementById('fillDemoCustomer').addEventListener('click', () => {
        form.account.value = 'customer@xingyu.test';
        form.password.value = 'Customer123!';
      });
      document.getElementById('fillDemoAdmin').addEventListener('click', () => {
        form.account.value = 'admin@xingyu.test';
        form.password.value = 'Admin123!';
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const data = await api('/api/auth/login', {
            method: 'POST',
            body: { account: form.account.value, password: form.password.value },
          });
          state.user = data.user;
          closeModal();
          renderAuthArea();
          await loadCart();
          toast(`欢迎回来，${state.user.full_name || state.user.username}！`, 'success');
          if (state.currentView !== 'shop') switchView(state.currentView);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    } else {
      const form = document.getElementById('registerForm');
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const data = await api('/api/auth/register', {
            method: 'POST',
            body: Object.fromEntries(new FormData(form).entries()),
          });
          state.user = data.user;
          closeModal();
          renderAuthArea();
          await loadCart();
          toast(data.message, 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }
  }

  // ---------- 商品目录 ----------
  async function loadProducts() {
    const qs = new URLSearchParams();
    if (state.currentCategory && state.currentCategory !== '全部') qs.set('category', state.currentCategory);
    if (state.keyword.trim()) qs.set('keyword', state.keyword.trim());
    if (state.sort) qs.set('sort', state.sort);

    const data = await api(`/api/products?${qs.toString()}`);
    state.products = data.products;
    state.categories = data.categories;
    renderCategories();
    renderProducts();
  }

  function renderCategories() {
    const wrap = document.getElementById('categoryTabs');
    const allBtn = `<button type="button" class="cat-tab ${state.currentCategory === '全部' ? 'active' : ''}" data-cat="全部">全部</button>`;
    const rest = state.categories
      .map(
        (c) =>
          `<button type="button" class="cat-tab ${state.currentCategory === c.category ? 'active' : ''}" data-cat="${escapeHtml(c.category)}">${escapeHtml(c.category)} (${c.count})</button>`
      )
      .join('');
    wrap.innerHTML = allBtn + rest;
    wrap.querySelectorAll('.cat-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.currentCategory = btn.dataset.cat;
        loadProducts();
      });
    });
  }

  function renderProducts() {
    const grid = document.getElementById('productGrid');
    if (!state.products.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">没有找到符合条件的商品，试试其他关键词或分类。</div>`;
      return;
    }
    grid.innerHTML = state.products
      .map(
        (p) => `
      <article class="product-card">
        <div class="product-thumb" data-detail="${p.id}">
          <img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" loading="lazy">
          ${p.is_featured ? '<span class="product-tag">店长甄选</span>' : ''}
        </div>
        <div class="product-info">
          <div class="product-cat">${escapeHtml(p.category)} · ${escapeHtml(p.sku)}</div>
          <h3 class="product-name" data-detail="${p.id}">${escapeHtml(p.name)}</h3>
          <p class="product-summary">${escapeHtml(p.summary)}</p>
          <div class="product-meta">
            <span>已售 ${p.sales_count}</span>
            <span>库存 ${p.stock > 0 ? p.stock : '<b style="color:#b91c1c">缺货</b>'}</span>
          </div>
          <div class="product-footer">
            <div>
              <span class="price">${formatPrice(p.price)}</span>
              ${p.original_price ? `<span class="price-old">${formatPrice(p.original_price)}</span>` : ''}
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-add="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>
              ${p.stock <= 0 ? '已售罄' : '加入购物车'}
            </button>
          </div>
        </div>
      </article>
    `
      )
      .join('');

    grid.querySelectorAll('[data-detail]').forEach((el) => {
      el.addEventListener('click', () => openProductDetail(el.dataset.detail));
    });
    grid.querySelectorAll('[data-add]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        addToCart(Number(el.dataset.add), 1);
      });
    });
  }

  async function openProductDetail(id) {
    try {
      const { product: p } = await api(`/api/products/${id}`);
      const specRows = Object.entries(p.specs || {})
        .map(
          ([k, v]) => `<tr><th style="width:120px;">${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`
        )
        .join('');
      openModal(
        p.name,
        `
        <div style="display:grid;grid-template-columns:1fr 1.15fr;gap:20px;align-items:start;">
          <div>
            <img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" style="border-radius:12px;border:1px solid var(--border);width:100%;">
          </div>
          <div>
            <div class="text-muted" style="font-size:12px;">${escapeHtml(p.category)} · SKU: ${escapeHtml(p.sku)}</div>
            <div style="margin:8px 0;">
              <span class="price" style="font-size:26px;">${formatPrice(p.price)}</span>
              ${p.original_price ? `<span class="price-old">${formatPrice(p.original_price)}</span>` : ''}
            </div>
            <p class="text-secondary" style="font-size:14px;">${escapeHtml(p.description)}</p>
            <div class="flex-gap mt-2 mb-2">
              <div class="qty-control">
                <button type="button" id="detailMinus">−</button>
                <span id="detailQty">1</span>
                <button type="button" id="detailPlus">+</button>
              </div>
              <span class="text-muted" style="font-size:13px;">库存剩余 ${p.stock} 件 · 已售 ${p.sales_count}</span>
            </div>
            <div class="flex-gap">
              <button type="button" class="btn btn-primary" id="detailAddBtn" ${p.stock <= 0 ? 'disabled' : ''}>加入购物车</button>
              <button type="button" class="btn btn-accent" id="detailBuyNowBtn" ${p.stock <= 0 ? 'disabled' : ''}>立即模拟购买</button>
            </div>
          </div>
        </div>
        ${specRows ? `<div class="table-wrap mt-3"><table class="data-table"><tbody>${specRows}</tbody></table></div>` : ''}
        `,
        true
      );
      let qty = 1;
      document.getElementById('detailMinus').addEventListener('click', () => {
        qty = Math.max(1, qty - 1);
        document.getElementById('detailQty').textContent = qty;
      });
      document.getElementById('detailPlus').addEventListener('click', () => {
        qty = Math.min(Math.max(1, p.stock), qty + 1);
        document.getElementById('detailQty').textContent = qty;
      });
      document.getElementById('detailAddBtn').addEventListener('click', async () => {
        await addToCart(p.id, qty);
        closeModal();
      });
      document.getElementById('detailBuyNowBtn').addEventListener('click', async () => {
        if (!state.user) {
          closeModal();
          openAuthModal('login');
          toast('请先登录再体验购买支付', 'info');
          return;
        }
        try {
          const data = await api('/api/orders/demo', { method: 'POST', body: { product_id: p.id, quantity: qty } });
          window.location.href = `/pay.html?order=${encodeURIComponent(data.order.order_no)}`;
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // 搜索与排序
  const searchInput = document.getElementById('searchInput');
  document.getElementById('searchBtn').addEventListener('click', () => {
    state.keyword = searchInput.value;
    loadProducts();
  });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      state.keyword = searchInput.value;
      loadProducts();
    }
  });
  document.getElementById('sortSelect').addEventListener('change', (e) => {
    state.sort = e.target.value;
    loadProducts();
  });

  // ---------- 购物车 ----------
  function renderCartBadge() {
    document.getElementById('cartBadge').textContent = state.cart.totalCount || 0;
  }

  async function loadCart() {
    if (!state.user) return;
    try {
      const data = await api('/api/cart');
      state.cart = data.cart;
      renderCartBadge();
      renderCartDrawer();
    } catch {
      // ignore if session expired
    }
  }

  async function addToCart(productId, quantity = 1) {
    if (!state.user) {
      openAuthModal('login');
      toast('请先登录再加入购物车', 'info');
      return;
    }
    try {
      const data = await api('/api/cart', {
        method: 'POST',
        body: { product_id: productId, quantity },
      });
      state.cart = data.cart;
      renderCartBadge();
      renderCartDrawer();
      toast('已加入购物车', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function renderCartDrawer() {
    const wrap = document.getElementById('cartItemsWrap');
    const footer = document.getElementById('cartFooter');
    if (!state.cart.items.length) {
      wrap.innerHTML = `<div class="empty-state">购物车还是空的，去挑选心仪的好物吧。</div>`;
      footer.innerHTML = `<button type="button" class="btn btn-outline btn-block" id="emptyContinueBtn">继续逛逛</button>`;
      document.getElementById('emptyContinueBtn').addEventListener('click', closeCartDrawer);
      return;
    }

    wrap.innerHTML = state.cart.items
      .map(
        (it) => `
      <div class="cart-item">
        <img src="${escapeHtml(it.image_url)}" alt="${escapeHtml(it.name)}">
        <div>
          <div style="font-weight:600;font-size:14px;">${escapeHtml(it.name)}</div>
          <div class="text-accent" style="font-weight:700;font-size:13.5px;margin:2px 0;">${formatPrice(it.price)}</div>
          <div class="qty-control mt-1">
            <button type="button" data-cminus="${it.id}" data-qty="${it.quantity}">−</button>
            <span>${it.quantity}</span>
            <button type="button" data-cplus="${it.id}" data-qty="${it.quantity}">+</button>
          </div>
        </div>
        <div style="text-align:right;">
          <div style="font-weight:700;">${formatPrice(it.subtotal)}</div>
          <button type="button" class="btn btn-ghost btn-sm" style="color:var(--danger);padding:4px 6px;" data-cdel="${it.id}">移除</button>
        </div>
      </div>
    `
      )
      .join('');

    wrap.querySelectorAll('[data-cminus]').forEach((b) =>
      b.addEventListener('click', () => updateCartQty(b.dataset.cminus, Number(b.dataset.qty) - 1))
    );
    wrap.querySelectorAll('[data-cplus]').forEach((b) =>
      b.addEventListener('click', () => updateCartQty(b.dataset.cplus, Number(b.dataset.qty) + 1))
    );
    wrap.querySelectorAll('[data-cdel]').forEach((b) =>
      b.addEventListener('click', async () => {
        const data = await api(`/api/cart/${b.dataset.cdel}`, { method: 'DELETE' });
        state.cart = data.cart;
        renderCartBadge();
        renderCartDrawer();
      })
    );

    const freeHint =
      state.cart.shippingFee === 0
        ? '<span class="text-primary">已满 ¥199，享免运费</span>'
        : `<span class="text-muted">再凑 ${formatPrice(199 - state.cart.totalAmount)} 免运费（当前运费 ¥12.00）</span>`;

    footer.innerHTML = `
      <div class="flex-between mb-1" style="font-size:13px;">
        <span>商品总额（${state.cart.totalCount} 件）</span>
        <strong>${formatPrice(state.cart.totalAmount)}</strong>
      </div>
      <div class="flex-between mb-1" style="font-size:13px;">
        <span>运费</span>
        <span>${state.cart.shippingFee === 0 ? '免运费' : formatPrice(state.cart.shippingFee)}</span>
      </div>
      <div class="mb-2" style="font-size:12px;">${freeHint}</div>
      <div class="flex-between mb-2">
        <span style="font-weight:700;">应付总额</span>
        <span class="price" style="font-size:22px;">${formatPrice(state.cart.payAmount)}</span>
      </div>
      <button type="button" class="btn btn-accent btn-block btn-lg" id="checkoutBtn">去结算并进入模拟支付</button>
    `;
    document.getElementById('checkoutBtn').addEventListener('click', openCheckoutModal);
  }

  async function updateCartQty(itemId, qty) {
    try {
      const data = await api(`/api/cart/${itemId}`, { method: 'PUT', body: { quantity: qty } });
      state.cart = data.cart;
      renderCartBadge();
      renderCartDrawer();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function openCheckoutModal() {
    closeCartDrawer();
    openModal(
      '确认收货信息并提交订单',
      `
      <div class="notice-bar">提交订单后将为您跳转至<strong>独立模拟支付收银台（pay.html）</strong>完成付款。</div>
      <form id="checkoutForm">
        <div class="form-row">
          <div class="field">
            <label>收货人姓名 *</label>
            <input class="input" name="receiver_name" required value="${escapeHtml(state.user.full_name || state.user.username)}">
          </div>
          <div class="field">
            <label>联系电话 *</label>
            <input class="input" name="receiver_phone" required value="${escapeHtml(state.user.phone || '13922228888')}">
          </div>
        </div>
        <div class="field">
          <label>收货地址 *</label>
          <input class="input" name="receiver_address" required value="${escapeHtml(state.user.address || '广州市番禺区大学城外环东路 382 号')}">
        </div>
        <div class="field">
          <label>订单备注</label>
          <input class="input" name="note" placeholder="选填，如：放快递柜 / 工作日配送">
        </div>
        <div class="card" style="background:var(--bg);margin:14px 0;">
          <div class="card-body" style="padding:14px 16px;">
            <div class="flex-between" style="font-size:13.5px;"><span>商品件数</span><span>${state.cart.totalCount} 件</span></div>
            <div class="flex-between mt-1" style="font-size:13.5px;"><span>商品总额</span><span>${formatPrice(state.cart.totalAmount)}</span></div>
            <div class="flex-between mt-1" style="font-size:13.5px;"><span>运费</span><span>${state.cart.shippingFee === 0 ? '免运费' : formatPrice(state.cart.shippingFee)}</span></div>
            <div class="flex-between mt-2" style="border-top:1px solid var(--border);padding-top:10px;">
              <strong>实付金额</strong><span class="price" style="font-size:20px;">${formatPrice(state.cart.payAmount)}</span>
            </div>
          </div>
        </div>
        <button type="submit" class="btn btn-accent btn-block btn-lg">提交订单并前往模拟支付</button>
      </form>
      `
    );

    document.getElementById('checkoutForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const body = Object.fromEntries(new FormData(e.target).entries());
        const data = await api('/api/orders', { method: 'POST', body });
        toast('订单已创建，正在前往收银台…', 'success');
        setTimeout(() => {
          window.location.href = data.payUrl;
        }, 350);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  // ---------- 订单历史 ----------
  document.querySelectorAll('#orderStatusTabs .cat-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.orderStatus = btn.dataset.ostatus;
      document.querySelectorAll('#orderStatusTabs .cat-tab').forEach((b) => b.classList.toggle('active', b === btn));
      loadOrders();
    });
  });

  async function loadOrders() {
    const wrap = document.getElementById('ordersList');
    if (!state.user) {
      wrap.innerHTML = `<div class="card"><div class="empty-state"><p>请先登录后查看您的订单状态和历史记录。</p><button class="btn btn-primary" id="ordersLoginBtn">立即登录</button></div></div>`;
      document.getElementById('ordersLoginBtn').addEventListener('click', () => openAuthModal('login'));
      return;
    }
    const { orders } = await api(`/api/orders?status=${state.orderStatus}`);
    if (!orders.length) {
      wrap.innerHTML = `<div class="card"><div class="empty-state">当前筛选下暂无订单记录。</div></div>`;
      return;
    }
    wrap.innerHTML = orders
      .map(
        (o) => `
      <div class="order-card">
        <div class="order-head">
          <div class="flex-gap">
            <span>订单号：<strong class="mono">${escapeHtml(o.order_no)}</strong></span>
            <span class="text-muted">${escapeHtml(o.created_at)}</span>
            ${o.payment_no ? `<span class="text-muted mono">流水：${escapeHtml(o.payment_no)}</span>` : ''}
          </div>
          ${statusPill(o.status)}
        </div>
        <div class="order-body">
          ${o.items
            .map(
              (it) => `
            <div class="order-item-row">
              <img src="${escapeHtml(it.product_image)}" alt="${escapeHtml(it.product_name)}">
              <div>
                <div style="font-weight:600;">${escapeHtml(it.product_name)}</div>
                <div class="text-muted" style="font-size:12px;">单价 ${formatPrice(it.unit_price)}</div>
              </div>
              <div class="text-secondary">×${it.quantity}</div>
              <div style="font-weight:700;">${formatPrice(it.subtotal)}</div>
            </div>
          `
            )
            .join('')}
          <div class="text-muted mt-1" style="font-size:12.5px;">
            收货人：${escapeHtml(o.receiver_name)} ${escapeHtml(o.receiver_phone)} · ${escapeHtml(o.receiver_address)}
            ${o.tracking_no ? ` &nbsp;|&nbsp; <strong class="text-primary">物流单号：${escapeHtml(o.tracking_no)}</strong>` : ''}
            ${o.payment_method ? ` &nbsp;|&nbsp; 支付方式：${escapeHtml(payMethodLabel(o.payment_method))}` : ''}
          </div>
        </div>
        <div class="order-foot">
          <div>
            实付总额：<span class="price">${formatPrice(o.pay_amount)}</span>
            <span class="text-muted" style="font-size:12px;">（含运费 ${formatPrice(o.shipping_fee)}）</span>
          </div>
          <div class="flex-gap">
            ${
              o.status === 'pending'
                ? `<a class="btn btn-accent btn-sm" href="/pay.html?order=${encodeURIComponent(o.order_no)}">去支付</a>
                   <button class="btn btn-danger btn-sm" data-cancel="${escapeHtml(o.order_no)}">取消订单</button>`
                : ''
            }
            ${
              o.status === 'paid'
                ? `<button class="btn btn-danger btn-sm" data-cancel="${escapeHtml(o.order_no)}">取消并退款</button>`
                : ''
            }
            ${
              o.status === 'shipped'
                ? `<button class="btn btn-primary btn-sm" data-confirm="${escapeHtml(o.order_no)}">确认收货</button>`
                : ''
            }
          </div>
        </div>
      </div>
    `
      )
      .join('');

    wrap.querySelectorAll('[data-cancel]').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          const data = await api(`/api/orders/${b.dataset.cancel}/cancel`, { method: 'POST' });
          if (data.user) state.user = data.user;
          toast(data.message, 'success');
          loadOrders();
          loadProducts();
        } catch (err) {
          toast(err.message, 'error');
        }
      })
    );
    wrap.querySelectorAll('[data-confirm]').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          const data = await api(`/api/orders/${b.dataset.confirm}/confirm`, { method: 'POST' });
          toast(data.message, 'success');
          loadOrders();
        } catch (err) {
          toast(err.message, 'error');
        }
      })
    );
  }

  // ---------- 邮件通知（模拟收件箱） ----------
  async function loadEmails() {
    const wrap = document.getElementById('emailsList');
    if (!state.user) {
      wrap.innerHTML = `<div class="card"><div class="empty-state"><p>请先登录后查看您的支付与发货确认邮件。</p><button class="btn btn-primary" id="emailLoginBtn">立即登录</button></div></div>`;
      document.getElementById('emailLoginBtn').addEventListener('click', () => openAuthModal('login'));
      return;
    }
    const { emails } = await api('/api/emails');
    if (!emails.length) {
      wrap.innerHTML = `<div class="card"><div class="empty-state">暂无邮件通知记录。完成一笔模拟支付或等待管理员发货后即可在此查收确认邮件。</div></div>`;
      return;
    }
    wrap.innerHTML = `
      <div class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>发送时间</th><th>邮件主题</th><th>收件人</th><th>关联订单</th><th>模式</th><th>操作</th></tr>
            </thead>
            <tbody>
              ${emails
                .map(
                  (m, i) => `
                <tr>
                  <td class="mono">${escapeHtml(m.created_at)}</td>
                  <td><strong>${escapeHtml(m.subject)}</strong></td>
                  <td class="mono">${escapeHtml(m.to_email)}</td>
                  <td class="mono">${escapeHtml(m.order_no || '-')}</td>
                  <td><span class="pill ${m.send_mode === 'smtp' ? 'pill-shipped' : 'pill-pending'}">${m.send_mode === 'smtp' ? 'SMTP' : '模拟投递'}</span></td>
                  <td><button class="btn btn-outline btn-sm" data-mailidx="${i}">预览正文</button></td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
    wrap.querySelectorAll('[data-mailidx]').forEach((b) =>
      b.addEventListener('click', () => {
        const m = emails[Number(b.dataset.mailidx)];
        openModal(m.subject, `<div style="font-size:13px;color:var(--ink-muted);margin-bottom:10px;">收件人：${escapeHtml(m.to_email)} · 时间：${escapeHtml(m.created_at)}</div><div>${m.body_html}</div>`, true);
      })
    );
  }

  // ---------- 个人中心 ----------
  function renderProfile() {
    const wrap = document.getElementById('profileContent');
    if (!state.user) {
      wrap.innerHTML = `<div class="card"><div class="empty-state"><p>请先登录后管理个人信息与模拟钱包余额。</p><button class="btn btn-primary" id="profLoginBtn">立即登录</button></div></div>`;
      document.getElementById('profLoginBtn').addEventListener('click', () => openAuthModal('login'));
      return;
    }
    wrap.innerHTML = `
      <div style="display:grid;grid-template-columns:1fr 1.35fr;gap:20px;align-items:start;">
        <div class="card">
          <div class="card-body">
            <div class="text-muted" style="font-size:13px;">模拟支付账户余额</div>
            <div class="price" style="font-size:32px;margin:8px 0;">${formatPrice(state.user.balance)}</div>
            <p class="text-muted" style="font-size:13px;margin-top:0;">本余额仅用于课程实验模拟支付与退款演示，不涉及真实资金。</p>
            <div class="flex-gap mt-2">
              <button class="btn btn-primary btn-sm" id="topup500">+ 模拟充值 ¥500</button>
              <button class="btn btn-outline btn-sm" id="topup1000">+ 模拟充值 ¥1000</button>
            </div>
            <hr style="border:none;border-top:1px solid var(--border);margin:18px 0;">
            <div style="font-size:13.5px;line-height:2;">
              <div><strong>用户名：</strong><span class="mono">${escapeHtml(state.user.username)}</span></div>
              <div><strong>注册邮箱：</strong><span class="mono">${escapeHtml(state.user.email)}</span></div>
              <div><strong>账户角色：</strong>${state.user.role === 'admin' ? '销售管理员' : '注册顾客'}</div>
              <div><strong>注册时间：</strong>${escapeHtml(state.user.created_at)}</div>
            </div>
          </div>
        </div>
        <div class="card">
          <div class="card-body">
            <h3 style="margin-top:0;">编辑收货资料</h3>
            <form id="profileForm">
              <div class="field">
                <label>姓名</label>
                <input class="input" name="full_name" value="${escapeHtml(state.user.full_name)}">
              </div>
              <div class="field">
                <label>联系电话</label>
                <input class="input" name="phone" value="${escapeHtml(state.user.phone)}">
              </div>
              <div class="field">
                <label>默认收货地址</label>
                <input class="input" name="address" value="${escapeHtml(state.user.address)}">
              </div>
              <button type="submit" class="btn btn-primary">保存修改</button>
            </form>
          </div>
        </div>
      </div>
    `;
    const doTopup = async (amount) => {
      try {
        const data = await api('/api/auth/topup', { method: 'POST', body: { amount } });
        state.user = data.user;
        renderProfile();
        toast(data.message, 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    };
    document.getElementById('topup500').addEventListener('click', () => doTopup(500));
    document.getElementById('topup1000').addEventListener('click', () => doTopup(1000));
    document.getElementById('profileForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const data = await api('/api/auth/profile', {
          method: 'PUT',
          body: Object.fromEntries(new FormData(e.target).entries()),
        });
        state.user = data.user;
        renderAuthArea();
        toast(data.message, 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  // ---------- 初始化 ----------
  async function init() {
    try {
      const me = await api('/api/auth/me');
      state.user = me.user;
    } catch {
      state.user = null;
    }
    renderAuthArea();
    await loadProducts();
    if (state.user) await loadCart();
  }
  init();
})();
