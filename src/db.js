'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');
const { hashPassword, formatDateTime } = require('./utils');

let dbInstance = null;

function getDb() {
  if (!dbInstance) {
    initDb();
  }
  return dbInstance;
}

function initDb() {
  if (dbInstance) return dbInstance;

  const dir = path.dirname(config.dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  // 1. 用户表
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer', 'admin')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'disabled')),
      balance REAL NOT NULL DEFAULT 5000.00,
      created_at TEXT NOT NULL
    );
  `);

  // 2. 会话表
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // 3. 商品表
  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      price REAL NOT NULL CHECK(price >= 0),
      original_price REAL DEFAULT NULL,
      stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
      image_url TEXT NOT NULL,
      summary TEXT NOT NULL,
      description TEXT NOT NULL,
      specs TEXT NOT NULL DEFAULT '{}',
      sales_count INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_featured INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // 4. 购物车表
  db.exec(`
    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, product_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );
  `);

  // 5. 订单表
  // status: pending(待付款) | paid(已付款/待发货) | shipped(已发货/待收货) | completed(已完成) | cancelled(已取消)
  db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      total_amount REAL NOT NULL,
      shipping_fee REAL NOT NULL DEFAULT 0,
      pay_amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'paid', 'shipped', 'completed', 'cancelled')),
      payment_method TEXT DEFAULT NULL,
      payment_no TEXT DEFAULT NULL,
      payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK(payment_status IN ('unpaid', 'paid', 'failed', 'refunded')),
      paid_at TEXT DEFAULT NULL,
      receiver_name TEXT NOT NULL,
      receiver_phone TEXT NOT NULL,
      receiver_address TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      tracking_no TEXT DEFAULT NULL,
      shipped_at TEXT DEFAULT NULL,
      completed_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
  `);

  // 6. 订单明细表（记录下单时价格与名称快照）
  db.exec(`
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      product_image TEXT NOT NULL,
      unit_price REAL NOT NULL,
      quantity INTEGER NOT NULL,
      subtotal REAL NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );
  `);

  // 7. 模拟支付交易流水表
  db.exec(`
    CREATE TABLE IF NOT EXISTS payment_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      order_no TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      payment_no TEXT NOT NULL UNIQUE,
      method TEXT NOT NULL,
      amount REAL NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('success', 'failed', 'refunded')),
      channel_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );
  `);

  // 8. 客户浏览/购买行为日志表
  db.exec(`
    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER DEFAULT NULL,
      username TEXT NOT NULL DEFAULT 'guest',
      action TEXT NOT NULL,
      target_type TEXT NOT NULL DEFAULT '',
      target_id TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT '127.0.0.1',
      created_at TEXT NOT NULL
    );
  `);

  // 9. 电子邮件发送日志表（模拟邮件收件箱 + SMTP 记录）
  db.exec(`
    CREATE TABLE IF NOT EXISTS email_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER DEFAULT NULL,
      to_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_html TEXT NOT NULL,
      body_text TEXT NOT NULL,
      email_type TEXT NOT NULL,
      order_no TEXT DEFAULT NULL,
      send_mode TEXT NOT NULL DEFAULT 'simulate',
      status TEXT NOT NULL DEFAULT 'sent',
      error_msg TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);

  // 创建常用查询索引
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
    CREATE INDEX IF NOT EXISTS idx_logs_action ON activity_logs(action);
    CREATE INDEX IF NOT EXISTS idx_logs_created ON activity_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_email_user ON email_logs(user_id);
  `);

  dbInstance = db;
  seedIfEmpty(db);
  return db;
}

function daysAgo(days, hour = 10, minute = 20) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, minute, 0, 0);
  return formatDateTime(d);
}

function seedIfEmpty(db) {
  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount > 0) return;

  const insertUser = db.prepare(`
    INSERT INTO users (username, email, password_hash, full_name, phone, address, role, status, balance, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
  `);

  const adminId = insertUser.run(
    'admin',
    'admin@xingyu.test',
    hashPassword('Admin123!'),
    '陈明远（店长）',
    '13800001000',
    '广州市天河区五山路 381 号实验中心 A 座',
    'admin',
    99999.00,
    daysAgo(45, 9, 0)
  ).lastInsertRowid;

  const c1Id = insertUser.run(
    'linzhiyuan',
    'customer@xingyu.test',
    hashPassword('Customer123!'),
    '林致远',
    '13922228888',
    '广州市番禺区大学城外环东路 382 号',
    'customer',
    8600.00,
    daysAgo(38, 14, 15)
  ).lastInsertRowid;

  const c2Id = insertUser.run(
    'shenwanqing',
    'wanqing@xingyu.test',
    hashPassword('Customer123!'),
    '沈晚晴',
    '13766665432',
    '深圳市南山区粤海街道科技园南路 18 号',
    'customer',
    6200.00,
    daysAgo(28, 11, 30)
  ).lastInsertRowid;

  const c3Id = insertUser.run(
    'zhouyifan',
    'yifan@xingyu.test',
    hashPassword('Customer123!'),
    '周亦凡',
    '13611112233',
    '广州市海珠区新港西路 135 号',
    'customer',
    4500.00,
    daysAgo(16, 16, 40)
  ).lastInsertRowid;

  // 12 款精选生活与数码好物
  const products = [
    {
      sku: 'XY-AUD-001',
      name: '静澜无线降噪耳机 AirPro',
      category: '数码影音',
      price: 699.00,
      original_price: 899.00,
      stock: 46,
      image_url: '/assets/products/headphones.svg',
      summary: '45dB 深度自适应降噪，40 小时超长续航，云感记忆棉耳罩。',
      description: '静澜 AirPro 采用双馈混合主动降噪芯片与 40mm 镀钛动圈单元，兼顾通透人声与克制低频。铝合金伸缩支臂配合蛋白皮记忆棉耳罩，久戴不夹耳，支持蓝牙 5.4 双设备无缝切换与 USB-C 有线低延迟模式。',
      specs: { 颜色: '雾灰绿 / 暖砂白', 续航: '约 40 小时（降噪关）', 降噪深度: '45 dB', 接口: 'USB-C / 3.5mm' },
      sales_count: 68,
      is_featured: 1,
    },
    {
      sku: 'XY-KEY-002',
      name: '松木 75% 矮轴机械键盘',
      category: '数码影音',
      price: 429.00,
      original_price: 499.00,
      stock: 32,
      image_url: '/assets/products/keyboard.svg',
      summary: '三模无线连接，CNC 阳极氧化铝框，PBT 双色温润键帽。',
      description: '紧凑 84 键配列释放桌面空间，内置 Gasket 柔性消音结构与厂润定制茶轴，敲击轻盈不扰邻。兼容 macOS / Windows 一键切换，2.4G / 蓝牙 / 有线三模畅连，配备 4000mAh 大容量电池。',
      specs: { 配列: '75%（84键）', 轴体: '轻羽矮茶轴', 连接: '蓝牙/2.4G/Type-C', 机身: 'CNC 铝合金' },
      sales_count: 54,
      is_featured: 1,
    },
    {
      sku: 'XY-COF-003',
      name: '晨雾细口手冲咖啡壶 600ml',
      category: '餐厨茶饮',
      price: 238.00,
      original_price: 288.00,
      stock: 58,
      image_url: '/assets/products/kettle.svg',
      summary: '90° 垂直细水流设计，304 不锈钢哑光机身，胡桃木防烫手柄。',
      description: '专为家庭与工位手冲爱好者打磨的 6mm 鹅颈细口壶嘴，起水稳、收水干脆，新手也能轻松控制闷蒸与萃取节奏。搭配黑胡桃实木手柄与精密排气壶盖，适配电磁炉与燃气灶。',
      specs: { 容量: '600 ml', 材质: '304 不锈钢 + 黑胡桃木', 壶嘴: '6mm 鹅颈细口', 重量: '460 g' },
      sales_count: 42,
      is_featured: 1,
    },
    {
      sku: 'XY-MUG-004',
      name: '窑变粗陶挂耳咖啡杯',
      category: '餐厨茶饮',
      price: 68.00,
      original_price: null,
      stock: 115,
      image_url: '/assets/products/mug.svg',
      summary: '景德镇高温窑变釉，手工拉坯厚壁锁温，自然原矿肌理。',
      description: '每一只杯体都经 1300℃ 高温还原烧制，釉面自然流淌呈现独一无二的温润斑纹。杯口微微外撇贴合唇感，320ml 恰当容量适合拿铁、手冲与午后花茶，支持洗碗机清洁。',
      specs: { 容量: '320 ml', 工艺: '手工拉坯窑变釉', 口径: '8.5 cm', 耐温: '-10℃ ~ 150℃' },
      sales_count: 91,
      is_featured: 0,
    },
    {
      sku: 'XY-LMP-005',
      name: '折光护眼桌面阅读台灯',
      category: '家居照明',
      price: 319.00,
      original_price: 379.00,
      stock: 41,
      image_url: '/assets/products/lamp.svg',
      summary: 'Ra97 高显色全光谱灯珠，AA 级国标照度，无极旋钮调光调色。',
      description: '采用偏光导光板技术将光线均匀铺满 1.2 米书桌，有效减少屏幕反光与暗区眩光。阻尼双轴铝臂可单手悬停调整高度与角度，内置 2700K–5000K 四档情景光与 45 分钟番茄休息提醒。',
      specs: { 显色指数: 'Ra97', 色温: '2700K-5000K', 功率: '14W', 照度等级: '国AA级' },
      sales_count: 37,
      is_featured: 1,
    },
    {
      sku: 'XY-TMB-006',
      name: '轻行真空陶瓷内胆保温杯',
      category: '餐厨茶饮',
      price: 118.00,
      original_price: 149.00,
      stock: 86,
      image_url: '/assets/products/tumbler.svg',
      summary: '食品级陶瓷覆层不留茶垢咖啡味，12 小时保冷 6 小时保温。',
      description: '整杯仅重 230g，纤细磨砂漆面单手轻松握持并适配多数车载杯架。内壁覆以顺滑陶瓷层，盛放拿铁、柠檬水与乌龙茶均不串味，旋转防漏硅胶密封盖可放进通勤包。',
      specs: { 容量: '480 ml', 内胆: '316L 不锈钢 + 陶瓷覆层', 保温: '6h ≥ 65℃', 重量: '230 g' },
      sales_count: 79,
      is_featured: 0,
    },
    {
      sku: 'XY-BAG-007',
      name: '山野厚磅亚麻帆布托特包',
      category: '随身出行',
      price: 149.00,
      original_price: null,
      stock: 64,
      image_url: '/assets/products/tote.svg',
      summary: '16 安水洗亚麻混纺帆布，可容纳 15 寸笔记本与水杯独立仓。',
      description: '告别松垮变形的普通帆布袋，包底双层加厚定型并内置磁吸暗扣与拉链内袋。两侧隐藏式水杯/雨伞插槽让物品井然有序，加宽棉质肩带减少单肩勒压感，日常通勤或周末出游都百搭。',
      specs: { 面料: '16安亚麻棉混纺', 尺寸: '42 × 34 × 13 cm', 承重: '约 10 kg', 口袋: '主仓 + 3 分格' },
      sales_count: 63,
      is_featured: 0,
    },
    {
      sku: 'XY-STD-008',
      name: '极简铝合金笔记本散热支架',
      category: '办公文具',
      price: 129.00,
      original_price: 169.00,
      stock: 73,
      image_url: '/assets/products/stand.svg',
      summary: '6 档人体工学俯仰调节，开放式镂空散热，折叠仅厚 1.5cm。',
      description: '一体成型的喷砂铝合金板面与 macOS 设备质感相得益彰，关键接触位均贴有柔软硅胶防滑垫。有效抬高屏幕 15cm 缓解颈椎前倾，镂空底盘大幅改善轻薄本高负载散热。',
      specs: { 材质: '航空铝合金 + 硅胶', 承重: '≤ 8 kg', 适用尺寸: '11–17 英寸', 重量: '295 g' },
      sales_count: 49,
      is_featured: 0,
    },
    {
      sku: 'XY-SPK-009',
      name: '原声布艺便携蓝牙音箱',
      category: '数码影音',
      price: 359.00,
      original_price: 429.00,
      stock: 29,
      image_url: '/assets/products/speaker.svg',
      summary: '丹麦风格织物网面，360° 环绕声场，IPX5 生活防水。',
      description: '搭载定制全频扬声器与双被动低音辐射盆，小体积也能营造温润饱满的近场声像。支持两台 TWS 无线串联立体声，顶部极简物理按键盲操顺手，满电可持续播放 18 小时。',
      specs: { 功率: '20W', 防护: 'IPX5', 续航: '18 小时', 尺寸: '165 × 78 × 78 mm' },
      sales_count: 35,
      is_featured: 0,
    },
    {
      sku: 'XY-DIF-010',
      name: '雪松静谧超声波香薰机',
      category: '家居照明',
      price: 189.00,
      original_price: 219.00,
      stock: 52,
      image_url: '/assets/products/diffuser.svg',
      summary: '22dB 图书馆级静音出雾，缺水自动断电，自带微光呼吸小夜灯。',
      description: '磨砂陶瓷质感外壳将雾气化作柔和云烟，搭配植物精油为卧室或书房带来持久森林木质调香气。支持 1h/3h/6h 三档定时与两段暖光亮度调节，夜间伴眠安心无扰。',
      specs: { 水箱容量: '220 ml', 噪音: '≤ 22 dB', 定时: '1h / 3h / 6h', 材质: '磨砂陶瓷 + PP' },
      sales_count: 28,
      is_featured: 0,
    },
    {
      sku: 'XY-PEN-011',
      name: '黄铜平衡重心书写钢笔',
      category: '办公文具',
      price: 159.00,
      original_price: null,
      stock: 94,
      image_url: '/assets/products/pen.svg',
      summary: '德国 F 尖铱金笔尖，低重心拉丝黄铜笔杆，随时间养成温润包浆。',
      description: '实心黄铜切削笔身带来恰到好处的书写阻尼感与坠手感，长时间记录笔记手腕依然轻松。内置双用上墨器并附赠 3 支黑墨囊，礼盒包装适合自用与赠予师友。',
      specs: { 笔尖: '0.5mm F尖', 材质: '拉丝黄铜', 长度: '138 mm', 配件: '上墨器 + 墨囊×3' },
      sales_count: 44,
      is_featured: 0,
    },
    {
      sku: 'XY-BPK-012',
      name: '云途防泼水通勤双肩包',
      category: '随身出行',
      price: 289.00,
      original_price: 349.00,
      stock: 38,
      image_url: '/assets/products/backpack.svg',
      summary: '18L 干湿分离立体剪裁，独立减震电脑仓，行李箱固定插带。',
      description: '外层采用高密度环保再生防泼水尼龙，遇阵雨水珠自然滑落。180° 大开口主仓取物一目了然，背部透气蜂窝网垫与 S 型肩带贴合肩背曲线，差旅通勤一包搞定。',
      specs: { 容量: '18 L', 电脑仓: '最大 16 英寸', 面料: '再生防泼水尼龙', 重量: '780 g' },
      sales_count: 51,
      is_featured: 1,
    },
  ];

  const insertProd = db.prepare(`
    INSERT INTO products (sku, name, category, price, original_price, stock, image_url, summary, description, specs, sales_count, is_active, is_featured, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `);

  const prodIds = {};
  for (const p of products) {
    const res = insertProd.run(
      p.sku, p.name, p.category, p.price, p.original_price, p.stock,
      p.image_url, p.summary, p.description, JSON.stringify(p.specs),
      p.sales_count, p.is_featured, daysAgo(40, 10, 0), daysAgo(2, 10, 0)
    );
    prodIds[p.sku] = { id: res.lastInsertRowid, ...p };
  }

  // 演示历史订单（近 7 天分布，让后台销售统计图表立即生动起来）
  const seedOrders = [
    {
      no: 'XY20261217A102', userId: c1Id, userName: '林致远', email: 'customer@xingyu.test',
      phone: '13922228888', addr: '广州市番禺区大学城外环东路 382 号',
      status: 'completed', method: 'alipay', payNo: 'ALI1765952000102',
      createdAt: daysAgo(6, 10, 12), paidAt: daysAgo(6, 10, 13), shippedAt: daysAgo(5, 14, 0), completedAt: daysAgo(3, 18, 30),
      trackingNo: 'SF14209876541',
      items: [{ sku: 'XY-AUD-001', qty: 1 }],
    },
    {
      no: 'XY20261218B205', userId: c2Id, userName: '沈晚晴', email: 'wanqing@xingyu.test',
      phone: '13766665432', addr: '深圳市南山区粤海街道科技园南路 18 号',
      status: 'completed', method: 'wechat', payNo: 'WXP1766041000205',
      createdAt: daysAgo(5, 15, 22), paidAt: daysAgo(5, 15, 24), shippedAt: daysAgo(4, 11, 20), completedAt: daysAgo(2, 19, 10),
      trackingNo: 'JD00918273645',
      items: [{ sku: 'XY-COF-003', qty: 1 }, { sku: 'XY-MUG-004', qty: 2 }],
    },
    {
      no: 'XY20261219C318', userId: c3Id, userName: '周亦凡', email: 'yifan@xingyu.test',
      phone: '13611112233', addr: '广州市海珠区新港西路 135 号',
      status: 'shipped', method: 'bank', payNo: 'CUP1766127000318',
      createdAt: daysAgo(4, 19, 5), paidAt: daysAgo(4, 19, 7), shippedAt: daysAgo(3, 9, 45), completedAt: null,
      trackingNo: 'SF14209876882',
      items: [{ sku: 'XY-KEY-002', qty: 1 }, { sku: 'XY-STD-008', qty: 1 }],
    },
    {
      no: 'XY20261220D412', userId: c1Id, userName: '林致远', email: 'customer@xingyu.test',
      phone: '13922228888', addr: '广州市番禺区大学城外环东路 382 号',
      status: 'shipped', method: 'balance', payNo: 'BAL1766213000412',
      createdAt: daysAgo(3, 13, 18), paidAt: daysAgo(3, 13, 19), shippedAt: daysAgo(2, 15, 10), completedAt: null,
      trackingNo: 'YTO8832019472',
      items: [{ sku: 'XY-BPK-012', qty: 1 }, { sku: 'XY-TMB-006', qty: 1 }],
    },
    {
      no: 'XY20261221E509', userId: c2Id, userName: '沈晚晴', email: 'wanqing@xingyu.test',
      phone: '13766665432', addr: '深圳市南山区粤海街道科技园南路 18 号',
      status: 'paid', method: 'alipay', payNo: 'ALI1766299000509',
      createdAt: daysAgo(2, 20, 40), paidAt: daysAgo(2, 20, 42), shippedAt: null, completedAt: null,
      trackingNo: null,
      items: [{ sku: 'XY-LMP-005', qty: 1 }, { sku: 'XY-DIF-010', qty: 1 }],
    },
    {
      no: 'XY20261222F611', userId: c3Id, userName: '周亦凡', email: 'yifan@xingyu.test',
      phone: '13611112233', addr: '广州市海珠区新港西路 135 号',
      status: 'paid', method: 'wechat', payNo: 'WXP1766385000611',
      createdAt: daysAgo(1, 11, 35), paidAt: daysAgo(1, 11, 36), shippedAt: null, completedAt: null,
      trackingNo: null,
      items: [{ sku: 'XY-SPK-009', qty: 1 }, { sku: 'XY-PEN-011', qty: 1 }],
    },
    {
      no: 'XY20261223G701', userId: c1Id, userName: '林致远', email: 'customer@xingyu.test',
      phone: '13922228888', addr: '广州市番禺区大学城外环东路 382 号',
      status: 'pending', method: null, payNo: null,
      createdAt: daysAgo(0, 14, 10), paidAt: null, shippedAt: null, completedAt: null,
      trackingNo: null,
      items: [{ sku: 'XY-BAG-007', qty: 1 }, { sku: 'XY-MUG-004', qty: 1 }],
    },
  ];

  const insertOrder = db.prepare(`
    INSERT INTO orders (
      order_no, user_id, total_amount, shipping_fee, pay_amount, status,
      payment_method, payment_no, payment_status, paid_at,
      receiver_name, receiver_phone, receiver_address, note,
      tracking_no, shipped_at, completed_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertItem = db.prepare(`
    INSERT INTO order_items (order_id, product_id, product_name, product_image, unit_price, quantity, subtotal)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertPay = db.prepare(`
    INSERT INTO payment_records (order_id, order_no, user_id, payment_no, method, amount, status, channel_note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'success', ?, ?)
  `);
  const insertEmail = db.prepare(`
    INSERT INTO email_logs (user_id, to_email, subject, body_html, body_text, email_type, order_no, send_mode, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'simulate', 'sent', ?)
  `);

  for (const o of seedOrders) {
    let total = 0;
    const resolvedItems = o.items.map((it) => {
      const p = prodIds[it.sku];
      const sub = p.price * it.qty;
      total += sub;
      return { p, qty: it.qty, sub };
    });
    const shipFee = total >= 199 ? 0 : 12;
    const payAmount = total + shipFee;
    const payStatus = o.status === 'pending' ? 'unpaid' : 'paid';

    const oid = insertOrder.run(
      o.no, o.userId, total, shipFee, payAmount, o.status,
      o.method, o.payNo, payStatus, o.paidAt,
      o.userName, o.phone, o.addr, '请放菜鸟驿站或电话联系',
      o.trackingNo, o.shippedAt, o.completedAt, o.createdAt, o.completedAt || o.shippedAt || o.paidAt || o.createdAt
    ).lastInsertRowid;

    for (const ri of resolvedItems) {
      insertItem.run(oid, ri.p.id, ri.p.name, ri.p.image_url, ri.p.price, ri.qty, ri.sub);
    }
    if (o.payNo) {
      insertPay.run(oid, o.no, o.userId, o.payNo, o.method, payAmount, '课程演示历史支付记录', o.paidAt);
    }
    if (o.shippedAt) {
      insertEmail.run(
        o.userId,
        o.email,
        `【星屿严选】订单 ${o.no} 已发货，请注意查收`,
        `<div style="font-family:sans-serif;line-height:1.6"><h3>尊敬的 ${o.userName}，您的订单已发货！</h3><p>订单编号：<b>${o.no}</b></p><p>物流单号：<b>${o.trackingNo}</b></p><p>实付金额：¥${payAmount.toFixed(2)}</p><p>感谢您选择星屿严选，祝您生活愉快！</p></div>`,
        `尊敬的 ${o.userName}，您的订单 ${o.no} 已发货，物流单号：${o.trackingNo}，实付金额：¥${payAmount.toFixed(2)}。`,
        'order_shipped',
        o.no,
        o.shippedAt
      );
    }
  }

  // 演示浏览/购买行为日志
  const insertLog = db.prepare(`
    INSERT INTO activity_logs (user_id, username, action, target_type, target_id, detail, ip, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const logs = [
    [c1Id, 'linzhiyuan', 'register', 'user', String(c1Id), '新用户注册成功', '10.12.34.56', daysAgo(38, 14, 15)],
    [c1Id, 'linzhiyuan', 'view_product', 'product', String(prodIds['XY-AUD-001'].id), '浏览商品：静澜无线降噪耳机 AirPro', '10.12.34.56', daysAgo(6, 10, 8)],
    [c1Id, 'linzhiyuan', 'add_to_cart', 'product', String(prodIds['XY-AUD-001'].id), '加入购物车：静澜无线降噪耳机 AirPro ×1', '10.12.34.56', daysAgo(6, 10, 10)],
    [c1Id, 'linzhiyuan', 'create_order', 'order', 'XY20261217A102', '创建订单 XY20261217A102，金额 ¥699.00', '10.12.34.56', daysAgo(6, 10, 12)],
    [c1Id, 'linzhiyuan', 'pay_order', 'order', 'XY20261217A102', '模拟支付成功（alipay），金额 ¥699.00', '10.12.34.56', daysAgo(6, 10, 13)],
    [c2Id, 'shenwanqing', 'view_product', 'product', String(prodIds['XY-COF-003'].id), '浏览商品：晨雾细口手冲咖啡壶 600ml', '10.18.21.9', daysAgo(5, 15, 18)],
    [c2Id, 'shenwanqing', 'pay_order', 'order', 'XY20261218B205', '模拟支付成功（wechat），金额 ¥374.00', '10.18.21.9', daysAgo(5, 15, 24)],
    [c3Id, 'zhouyifan', 'view_product', 'product', String(prodIds['XY-KEY-002'].id), '浏览商品：松木 75% 矮轴机械键盘', '10.22.5.14', daysAgo(4, 19, 1)],
    [c3Id, 'zhouyifan', 'pay_order', 'order', 'XY20261219C318', '模拟支付成功（bank），金额 ¥558.00', '10.22.5.14', daysAgo(4, 19, 7)],
    [c1Id, 'linzhiyuan', 'pay_order', 'order', 'XY20261220D412', '模拟支付成功（balance），金额 ¥407.00', '10.12.34.56', daysAgo(3, 13, 19)],
    [c2Id, 'shenwanqing', 'pay_order', 'order', 'XY20261221E509', '模拟支付成功（alipay），金额 ¥508.00', '10.18.21.9', daysAgo(2, 20, 42)],
    [c3Id, 'zhouyifan', 'pay_order', 'order', 'XY20261222F611', '模拟支付成功（wechat），金额 ¥518.00', '10.22.5.14', daysAgo(1, 11, 36)],
    [c1Id, 'linzhiyuan', 'create_order', 'order', 'XY20261223G701', '创建待支付订单 XY20261223G701，金额 ¥217.00', '10.12.34.56', daysAgo(0, 14, 10)],
    [adminId, 'admin', 'login', 'user', String(adminId), '管理员登录后台管理系统', '127.0.0.1', daysAgo(0, 9, 30)],
  ];
  for (const row of logs) {
    insertLog.run(...row);
  }
}

module.exports = { getDb, initDb };
