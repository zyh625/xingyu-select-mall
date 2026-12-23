// 统一前端 API 请求封装与公共工具
window.XY = (function () {
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatPrice(val) {
    return '¥' + Number(val || 0).toFixed(2);
  }

  function ensureToastContainer() {
    let el = document.querySelector('.toast-container');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast-container';
      document.body.appendChild(el);
    }
    return el;
  }

  function toast(message, type = 'info') {
    const container = ensureToastContainer();
    const div = document.createElement('div');
    div.className = `toast ${type}`;
    div.textContent = message;
    container.appendChild(div);
    setTimeout(() => {
      div.style.opacity = '0';
      div.style.transition = 'opacity 0.25s ease';
      setTimeout(() => div.remove(), 260);
    }, 3200);
  }

  async function api(url, options = {}) {
    const cfg = {
      method: options.method || 'GET',
      headers: { ...(options.headers || {}) },
      credentials: 'same-origin',
    };
    if (options.body !== undefined) {
      cfg.headers['Content-Type'] = 'application/json';
      cfg.body = JSON.stringify(options.body);
    }
    const res = await fetch(url, cfg);
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = { ok: false, message: `请求失败 (${res.status})` };
    }
    if (!res.ok) {
      const err = new Error(data.message || `请求失败 (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  const ORDER_STATUS = {
    pending: { label: '待付款', cls: 'pill-pending' },
    paid: { label: '已付款 · 待发货', cls: 'pill-paid' },
    shipped: { label: '已发货 · 待收货', cls: 'pill-shipped' },
    completed: { label: '已完成', cls: 'pill-completed' },
    cancelled: { label: '已取消', cls: 'pill-cancelled' },
  };

  const PAY_METHOD = {
    alipay: '模拟支付宝',
    wechat: '模拟微信支付',
    bank: '模拟银联卡',
    balance: '账户模拟余额',
  };

  function statusPill(status) {
    const info = ORDER_STATUS[status] || { label: status, cls: 'pill-completed' };
    return `<span class="pill ${info.cls}">${escapeHtml(info.label)}</span>`;
  }

  function payMethodLabel(method) {
    return PAY_METHOD[method] || method || '-';
  }

  return { escapeHtml, formatPrice, toast, api, statusPill, payMethodLabel, ORDER_STATUS };
})();
