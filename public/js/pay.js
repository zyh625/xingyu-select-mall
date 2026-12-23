// 星屿严选 —— 独立简单模拟支付收银台逻辑
(function () {
  const { escapeHtml, formatPrice, toast, api, statusPill, payMethodLabel } = window.XY;
  const app = document.getElementById('payApp');
  const params = new URLSearchParams(window.location.search);
  let orderNo = params.get('order') || '';

  const state = {
    user: null,
    order: null,
    balance: 0,
    method: 'alipay',
    simulateOutcome: 'success',
    countdownSec: 1800,
    timer: null,
    processing: false,
  };

  function generatePseudoQrSvg(seedText) {
    // 使用订单号哈希生成确定性伪二维码图案（仅用于模拟扫码演示）
    let h = 2166136261;
    for (let i = 0; i < seedText.length; i++) {
      h ^= seedText.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const size = 21;
    const cell = 6;
    const rects = [];
    const inFinder = (r, c) =>
      (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

    const drawFinder = (ox, oy) => {
      rects.push(`<rect x="${ox * cell}" y="${oy * cell}" width="${7 * cell}" height="${7 * cell}" fill="#1F2421" rx="2"/>`);
      rects.push(`<rect x="${(ox + 1) * cell}" y="${(oy + 1) * cell}" width="${5 * cell}" height="${5 * cell}" fill="#FFFFFF" rx="1"/>`);
      rects.push(`<rect x="${(ox + 2) * cell}" y="${(oy + 2) * cell}" width="${3 * cell}" height="${3 * cell}" fill="#2D6A4F" rx="1"/>`);
    };
    drawFinder(0, 0);
    drawFinder(size - 7, 0);
    drawFinder(0, size - 7);

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (inFinder(r, c)) continue;
        h ^= (r * 31 + c * 17) & 0xff;
        h = Math.imul(h, 16777619);
        if ((h >>> 0) % 2 === 0) {
          rects.push(`<rect x="${c * cell}" y="${r * cell}" width="${cell}" height="${cell}" fill="#1F2421"/>`);
        }
      }
    }
    return `<svg viewBox="0 0 ${size * cell} ${size * cell}" width="104" height="104" xmlns="http://www.w3.org/2000/svg">${rects.join('')}</svg>`;
  }

  function startCountdown() {
    if (state.timer) clearInterval(state.timer);
    state.timer = setInterval(() => {
      state.countdownSec = Math.max(0, state.countdownSec - 1);
      const el = document.getElementById('payCountdown');
      if (el) {
        const m = String(Math.floor(state.countdownSec / 60)).padStart(2, '0');
        const s = String(state.countdownSec % 60).padStart(2, '0');
        el.textContent = `${m}:${s}`;
      }
    }, 1000);
  }

  function renderNeedLogin() {
    app.innerHTML = `
      <div class="card" style="max-width:520px;margin:40px auto;">
        <div class="card-body">
          <h2 style="margin-top:0;">登录以体验模拟支付收银台</h2>
          <p class="text-secondary" style="font-size:14px;">您可以使用演示顾客账号一键体验「创建待支付订单 → 选择支付方式 → 模拟成功/失败 → 生成流水与确认邮件」完整流程。</p>
          <div class="notice-bar">测试账号：<span class="mono">customer@xingyu.test</span> / <span class="mono">Customer123!</span></div>
          <form id="payLoginForm">
            <div class="field">
              <label>账号</label>
              <input class="input" name="account" value="customer@xingyu.test" required>
            </div>
            <div class="field">
              <label>密码</label>
              <input class="input" name="password" type="password" value="Customer123!" required>
            </div>
            <button class="btn btn-primary btn-block btn-lg" type="submit">登录并继续</button>
          </form>
        </div>
      </div>
    `;
    document.getElementById('payLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const data = await api('/api/auth/login', {
          method: 'POST',
          body: { account: e.target.account.value, password: e.target.password.value },
        });
        state.user = data.user;
        await loadTargetOrder();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  function renderOrderPicker(pendingOrders) {
    app.innerHTML = `
      <div class="card">
        <div class="card-body">
          <h2 style="margin-top:0;">简单模拟支付收银台</h2>
          <p class="text-secondary">当前未指定待支付订单。您可以选择下方已有的待付款订单，或一键生成一笔演示订单直接体验支付流程：</p>
          <div class="flex-gap mb-2">
            <button class="btn btn-accent" id="createDemoOrderBtn">一键创建演示订单（静澜耳机 ¥699）</button>
            <a class="btn btn-outline" href="/">返回商城选购</a>
          </div>
          ${
            pendingOrders.length
              ? `<div class="table-wrap mt-2">
                  <table class="data-table">
                    <thead><tr><th>订单编号</th><th>商品摘要</th><th>应付金额</th><th>下单时间</th><th>操作</th></tr></thead>
                    <tbody>
                      ${pendingOrders
                        .map(
                          (o) => `
                        <tr>
                          <td class="mono">${escapeHtml(o.order_no)}</td>
                          <td>${escapeHtml(o.items.map((i) => `${i.product_name}×${i.quantity}`).join('、'))}</td>
                          <td class="text-accent"><strong>${formatPrice(o.pay_amount)}</strong></td>
                          <td class="mono">${escapeHtml(o.created_at)}</td>
                          <td><a class="btn btn-primary btn-sm" href="/pay.html?order=${encodeURIComponent(o.order_no)}">立即支付</a></td>
                        </tr>`
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
              : `<div class="notice-bar mt-2">暂无待付款订单，点击上方按钮即可快速创建并体验模拟支付。</div>`
          }
        </div>
      </div>
    `;
    document.getElementById('createDemoOrderBtn').addEventListener('click', async () => {
      try {
        const data = await api('/api/orders/demo', { method: 'POST', body: { product_id: 1, quantity: 1 } });
        window.location.href = `/pay.html?order=${encodeURIComponent(data.order.order_no)}`;
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  function renderPaidResult(order, emailRes = null, paymentNo = '') {
    if (state.timer) clearInterval(state.timer);
    const tc = document.querySelector('.toast-container');
    if (tc) tc.innerHTML = '';
    app.innerHTML = `
      <div class="card" style="max-width:680px;margin:24px auto;">
        <div class="card-body" style="text-align:center;padding:36px 28px;">
          <div style="width:68px;height:68px;border-radius:50%;background:var(--primary-soft);color:var(--primary);display:grid;place-items:center;margin:0 auto 14px;font-size:32px;font-weight:800;">✓</div>
          <h2 style="margin:0 0 8px;">模拟支付成功</h2>
          <p class="text-secondary" style="margin-top:0;">订单已完成付款并进入待发货状态，确认邮件已记录至站内通知中心。</p>
          <div class="price" style="font-size:34px;margin:10px 0 20px;">${formatPrice(order.pay_amount)}</div>

          <div style="text-align:left;background:var(--bg);border:1px solid var(--border);border-radius:12px;padding:16px 20px;font-size:14px;line-height:1.95;">
            <div><strong>订单编号：</strong><span class="mono">${escapeHtml(order.order_no)}</span></div>
            <div><strong>支付方式：</strong>${escapeHtml(payMethodLabel(order.payment_method))}</div>
            <div><strong>交易流水号：</strong><span class="mono">${escapeHtml(paymentNo || order.payment_no || '-')}</span></div>
            <div><strong>支付时间：</strong><span class="mono">${escapeHtml(order.paid_at || '-')}</span></div>
            <div><strong>订单状态：</strong>${statusPill(order.status)}</div>
            <div><strong>邮件通知：</strong>${emailRes ? (emailRes.mode === 'smtp' ? '已通过 SMTP 真实发送' : '已写入站内模拟邮箱（email_logs）') : '可在商城「邮件通知」页面查看回执'}</div>
          </div>

          <div class="flex-gap mt-3" style="justify-content:center;">
            <a class="btn btn-primary btn-lg" href="/">返回商城继续浏览</a>
            <a class="btn btn-outline btn-lg" href="/pay.html">再体验一笔模拟支付</a>
          </div>
        </div>
      </div>
    `;
  }

  function renderCheckout() {
    const o = state.order;
    if (o.status !== 'pending') {
      if (['paid', 'shipped', 'completed'].includes(o.status)) {
        return renderPaidResult(o);
      }
      app.innerHTML = `
        <div class="card" style="max-width:560px;margin:40px auto;text-align:center;">
          <div class="card-body">
            <h3>该订单当前无法支付</h3>
            <p>订单 <span class="mono">${escapeHtml(o.order_no)}</span> 状态为 ${statusPill(o.status)}。</p>
            <a class="btn btn-primary" href="/pay.html">返回收银台</a>
          </div>
        </div>
      `;
      return;
    }

    const needPin = state.method === 'balance' || state.method === 'bank';
    const isQr = state.method === 'alipay' || state.method === 'wechat';

    app.innerHTML = `
      <div class="pay-banner">
        <div>
          <div style="font-size:13px;opacity:0.85;">订单编号：<span class="mono">${escapeHtml(o.order_no)}</span></div>
          <div style="font-size:16px;font-weight:600;margin-top:4px;">星屿严选 · ${escapeHtml(o.items[0]?.product_name || '商品订单')}${o.items.length > 1 ? ` 等 ${o.items.length} 件商品` : ''}</div>
          <div style="font-size:12.5px;opacity:0.85;margin-top:6px;">请在 <strong id="payCountdown" class="mono">30:00</strong> 内完成支付（逾期自动释放库存）</div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:12px;opacity:0.85;">应付金额</div>
          <div class="pay-amount-big">${formatPrice(o.pay_amount)}</div>
        </div>
      </div>

      <div class="pay-grid">
        <div class="card">
          <div class="card-body">
            <h3 style="margin-top:0;">1. 选择模拟支付方式</h3>
            <div class="method-list">
              <div class="method-card ${state.method === 'alipay' ? 'selected' : ''}" data-method="alipay">
                <div class="method-icon icon-alipay">支</div>
                <div><strong>模拟支付宝</strong><div class="text-muted" style="font-size:12px;">扫码 / 快捷确认</div></div>
              </div>
              <div class="method-card ${state.method === 'wechat' ? 'selected' : ''}" data-method="wechat">
                <div class="method-icon icon-wechat">微</div>
                <div><strong>模拟微信支付</strong><div class="text-muted" style="font-size:12px;">扫码 / 即时到账</div></div>
              </div>
              <div class="method-card ${state.method === 'bank' ? 'selected' : ''}" data-method="bank">
                <div class="method-icon icon-bank">银</div>
                <div><strong>模拟银联卡</strong><div class="text-muted" style="font-size:12px;">尾号 6218 储蓄卡</div></div>
              </div>
              <div class="method-card ${state.method === 'balance' ? 'selected' : ''}" data-method="balance">
                <div class="method-icon icon-balance">余</div>
                <div><strong>账户模拟余额</strong><div class="text-muted" style="font-size:12px;">可用 ${formatPrice(state.balance)}</div></div>
              </div>
            </div>

            ${
              isQr
                ? `
              <div class="qr-panel">
                <div class="qr-box">${generatePseudoQrSvg(`${o.order_no}:${state.method}`)}</div>
                <div style="font-weight:600;font-size:14px;">请使用 ${state.method === 'alipay' ? '模拟支付宝' : '模拟微信'} 扫描二维码（演示无需真扫）</div>
                <div class="text-muted" style="font-size:12px;margin-top:3px;">点击下方「立即确认支付」按钮即可模拟扫码回调成功</div>
              </div>
            `
                : `
              <div class="field">
                <label>2. 输入 6 位模拟支付密码（演示可填 <span class="mono">123456</span>）</label>
                <input class="input mono" id="payCodeInput" type="password" maxlength="6" placeholder="请输入 6 位数字密码" value="123456">
              </div>
            `
            }

            <div class="field mt-2">
              <label>演示场景切换（便于测试成功/失败分支）</label>
              <div class="flex-gap">
                <label style="display:inline-flex;align-items:center;gap:6px;font-weight:500;cursor:pointer;">
                  <input type="radio" name="outcome" value="success" ${state.simulateOutcome === 'success' ? 'checked' : ''}> 模拟支付成功
                </label>
                <label style="display:inline-flex;align-items:center;gap:6px;font-weight:500;cursor:pointer;">
                  <input type="radio" name="outcome" value="fail" ${state.simulateOutcome === 'fail' ? 'checked' : ''}> 模拟支付失败（验证异常处理与重试）
                </label>
              </div>
            </div>

            <div class="flex-gap mt-3">
              <button class="btn btn-accent btn-lg" id="confirmPayBtn" style="flex:1;" ${state.processing ? 'disabled' : ''}>
                ${state.processing ? '正在与模拟网关交互…' : `立即确认支付 ${formatPrice(o.pay_amount)}`}
              </button>
              <button class="btn btn-outline btn-lg" id="cancelPayBtn" type="button">取消订单</button>
            </div>
            <div id="payFeedback" class="mt-2"></div>
          </div>
        </div>

        <div class="card">
          <div class="card-body">
            <h3 style="margin-top:0;">订单商品与收货摘要</h3>
            ${o.items
              .map(
                (it) => `
              <div class="flex-between" style="padding:10px 0;border-bottom:1px solid var(--border);gap:10px;">
                <div class="flex-gap" style="flex-wrap:nowrap;">
                  <img src="${escapeHtml(it.product_image)}" alt="" style="width:52px;height:42px;object-fit:cover;border-radius:6px;border:1px solid var(--border);">
                  <div>
                    <div style="font-size:13.5px;font-weight:600;">${escapeHtml(it.product_name)}</div>
                    <div class="text-muted" style="font-size:12px;">${formatPrice(it.unit_price)} × ${it.quantity}</div>
                  </div>
                </div>
                <strong>${formatPrice(it.subtotal)}</strong>
              </div>
            `
              )
              .join('')}
            <div style="margin-top:12px;font-size:13.5px;line-height:1.9;">
              <div class="flex-between"><span>商品小计</span><span>${formatPrice(o.total_amount)}</span></div>
              <div class="flex-between"><span>运费</span><span>${o.shipping_fee === 0 ? '免运费' : formatPrice(o.shipping_fee)}</span></div>
              <div class="flex-between" style="border-top:1px solid var(--border);padding-top:8px;margin-top:6px;">
                <strong>应付总额</strong><span class="price">${formatPrice(o.pay_amount)}</span>
              </div>
            </div>
            <div style="margin-top:14px;padding:12px;background:var(--bg);border-radius:8px;font-size:12.5px;color:var(--ink-secondary);line-height:1.7;">
              <div><strong>收货人：</strong>${escapeHtml(o.receiver_name)} (${escapeHtml(o.receiver_phone)})</div>
              <div><strong>地址：</strong>${escapeHtml(o.receiver_address)}</div>
              ${o.note ? `<div><strong>备注：</strong>${escapeHtml(o.note)}</div>` : ''}
            </div>
            <div class="notice-bar warn mt-2" style="margin-bottom:0;font-size:12px;">
              安全说明：服务端会重新校验订单归属、状态与余额，并使用数据库事务原子性写入支付流水与扣减余额。
            </div>
          </div>
        </div>
      </div>
    `;

    app.querySelectorAll('.method-card').forEach((card) => {
      card.addEventListener('click', () => {
        state.method = card.dataset.method;
        renderCheckout();
      });
    });
    app.querySelectorAll('input[name="outcome"]').forEach((r) => {
      r.addEventListener('change', () => {
        state.simulateOutcome = r.value;
      });
    });

    document.getElementById('cancelPayBtn').addEventListener('click', async () => {
      try {
        await api(`/api/orders/${o.order_no}/cancel`, { method: 'POST' });
        toast('订单已取消，库存已释放', 'success');
        window.location.href = '/pay.html';
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    document.getElementById('confirmPayBtn').addEventListener('click', async () => {
      const codeEl = document.getElementById('payCodeInput');
      const payCode = codeEl ? codeEl.value.trim() : '';
      state.processing = true;
      const btn = document.getElementById('confirmPayBtn');
      btn.disabled = true;
      btn.textContent = '模拟网关处理中…';

      // 短暂模拟网络延迟（350ms），让交互更贴近真实收银台
      await new Promise((r) => setTimeout(r, 350));

      try {
        const data = await api(`/api/orders/${o.order_no}/pay`, {
          method: 'POST',
          body: {
            method: state.method,
            simulate_outcome: state.simulateOutcome,
            pay_code: payCode,
          },
        });
        state.processing = false;
        state.order = data.order;
        toast('模拟支付成功！已生成确认邮件', 'success');
        renderPaidResult(data.order, data.email, data.paymentNo);
      } catch (err) {
        state.processing = false;
        btn.disabled = false;
        btn.textContent = `立即确认支付 ${formatPrice(o.pay_amount)}`;
        const fb = document.getElementById('payFeedback');
        fb.innerHTML = `<div class="notice-bar warn" style="background:var(--danger-soft);color:var(--danger);border-color:#f8c9c9;">${escapeHtml(err.message)}</div>`;
        toast(err.message, 'error');
      }
    });
  }

  async function loadTargetOrder() {
    if (!orderNo) {
      const data = await api('/api/orders?status=pending');
      renderOrderPicker(data.orders || []);
      return;
    }
    try {
      const data = await api(`/api/orders/${encodeURIComponent(orderNo)}`);
      state.order = data.order;
      state.balance = data.balance;
      renderCheckout();
      startCountdown();
    } catch (err) {
      toast(err.message, 'error');
      const list = await api('/api/orders?status=pending');
      renderOrderPicker(list.orders || []);
    }
  }

  async function init() {
    try {
      const me = await api('/api/auth/me');
      state.user = me.user;
    } catch {
      state.user = null;
    }
    if (!state.user) return renderNeedLogin();
    await loadTargetOrder();
  }

  init();
})();
