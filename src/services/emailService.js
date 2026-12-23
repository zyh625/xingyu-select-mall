'use strict';

const net = require('node:net');
const tls = require('node:tls');
const config = require('../config');
const { getDb } = require('../db');
const { formatDateTime, escapeHtml } = require('../utils');

// 极简零依赖 SMTP 发送器（支持 TLS 465 与 STARTTLS/PLAIN 587/25），仅在 MAIL_MODE=smtp 时启用
function sendSmtpRaw({ host, port, secure, user, pass, from, to, subject, text, html }) {
  return new Promise((resolve, reject) => {
    const boundary = `----xingyu_${Date.now()}`;
    const subjectB64 = Buffer.from(subject, 'utf8').toString('base64');
    const message = [
      `From: 星屿严选 <${from}>`,
      `To: <${to}>`,
      `Subject: =?UTF-8?B?${subjectB64}?=`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(text, 'utf8').toString('base64'),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(html, 'utf8').toString('base64'),
      `--${boundary}--`,
      '.',
    ].join('\r\n');

    const socket = secure
      ? tls.connect({ host, port, servername: host, timeout: 10000 })
      : net.connect({ host, port, timeout: 10000 });

    let step = 0;
    let buffer = '';
    const commands = [
      () => `EHLO xingyu.local\r\n`,
      () => `AUTH LOGIN\r\n`,
      () => `${Buffer.from(user).toString('base64')}\r\n`,
      () => `${Buffer.from(pass).toString('base64')}\r\n`,
      () => `MAIL FROM:<${from}>\r\n`,
      () => `RCPT TO:<${to}>\r\n`,
      () => `DATA\r\n`,
      () => `${message}\r\n`,
      () => `QUIT\r\n`,
    ];

    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('SMTP 连接超时'));
    });
    socket.on('error', reject);
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line) continue;
        // 多行响应以 "250-" 开头，最后一行以 "250 " 开头
        if (/^\d{3}-/.test(line)) continue;
        const code = Number(line.slice(0, 3));
        if (code >= 400) {
          socket.destroy();
          return reject(new Error(`SMTP 错误: ${line}`));
        }
        if (step < commands.length) {
          socket.write(commands[step++]());
        } else {
          socket.end();
          return resolve();
        }
      }
    });
  });
}

// 统一发信入口：写入 email_logs（模拟收件箱可随时查阅），若开启 smtp 则同步尝试真实投递
async function sendEmail({ userId = null, toEmail, subject, html, text, type = 'system', orderNo = null }) {
  const db = getDb();
  const mode = config.mail.mode === 'smtp' && config.mail.smtpHost ? 'smtp' : 'simulate';
  let status = 'sent';
  let errorMsg = '';

  if (mode === 'smtp') {
    try {
      await sendSmtpRaw({
        host: config.mail.smtpHost,
        port: config.mail.smtpPort,
        secure: config.mail.smtpSecure,
        user: config.mail.smtpUser,
        pass: config.mail.smtpPass,
        from: config.mail.from,
        to: toEmail,
        subject,
        text,
        html,
      });
    } catch (err) {
      status = 'failed';
      errorMsg = err.message || 'SMTP 发送失败';
    }
  }

  const now = formatDateTime();
  const res = db.prepare(`
    INSERT INTO email_logs (user_id, to_email, subject, body_html, body_text, email_type, order_no, send_mode, status, error_msg, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(userId, toEmail, subject, html, text, type, orderNo, mode, status, errorMsg, now);

  return { id: res.lastInsertRowid, mode, status, errorMsg, createdAt: now };
}

// 生成美观的订单确认/支付成功/发货通知邮件 HTML
function buildOrderEmailHtml({ title, intro, order, items = [], extraRows = [] }) {
  const itemRows = items
    .map(
      (it) => `
      <tr>
        <td style="padding:8px 10px;border-bottom:1px solid #eceae4;">${escapeHtml(it.product_name)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #eceae4;text-align:center;">×${it.quantity}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #eceae4;text-align:right;">¥${Number(it.subtotal).toFixed(2)}</td>
      </tr>`
    )
    .join('');

  const extras = extraRows
    .map(
      ([k, v]) => `<p style="margin:6px 0;color:#3d4440;"><strong>${escapeHtml(k)}：</strong>${escapeHtml(v)}</p>`
    )
    .join('');

  return `
  <div style="font-family:'PingFang SC','Microsoft YaHei',sans-serif;max-width:600px;margin:0 auto;border:1px solid #e6e2d8;border-radius:10px;overflow:hidden;background:#ffffff;">
    <div style="background:#2d6a4f;color:#fff;padding:20px 24px;">
      <div style="font-size:13px;opacity:0.85;">星屿严选 · Xingyu Select</div>
      <h2 style="margin:6px 0 0;font-size:20px;">${escapeHtml(title)}</h2>
    </div>
    <div style="padding:22px 24px;color:#1f2421;line-height:1.65;">
      <p style="margin-top:0;">${escapeHtml(intro)}</p>
      <div style="background:#faf9f6;border-radius:8px;padding:14px 16px;margin:16px 0;">
        <p style="margin:6px 0;"><strong>订单编号：</strong>${escapeHtml(order.order_no)}</p>
        <p style="margin:6px 0;"><strong>实付金额：</strong>¥${Number(order.pay_amount).toFixed(2)}</p>
        <p style="margin:6px 0;"><strong>收货信息：</strong>${escapeHtml(order.receiver_name)} ${escapeHtml(order.receiver_phone)} / ${escapeHtml(order.receiver_address)}</p>
        ${extras}
      </div>
      ${
        items.length
          ? `<table style="width:100%;border-collapse:collapse;font-size:14px;margin:14px 0;">
              <thead>
                <tr style="background:#f3f1ec;color:#525954;">
                  <th style="padding:8px 10px;text-align:left;">商品</th>
                  <th style="padding:8px 10px;text-align:center;">数量</th>
                  <th style="padding:8px 10px;text-align:right;">小计</th>
                </tr>
              </thead>
              <tbody>${itemRows}</tbody>
            </table>`
          : ''
      }
      <p style="font-size:12px;color:#78807b;margin-top:20px;border-top:1px dashed #e2ded5;padding-top:12px;">
        本邮件由「星屿严选」电子商务系统自动发送，当前为课程实验演示环境（默认模拟邮件已留存至站内消息中心）。
      </p>
    </div>
  </div>`;
}

module.exports = { sendEmail, buildOrderEmailHtml };
