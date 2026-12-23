# 星屿严选（Xingyu Select）电子商务网站与简单模拟支付系统

> 华南理工大学《网络应用架构设计与开发》课程实验项目  
> 学号：202430691361  
> 姓名：詹宇航  
> 班级：24金融计算机双学位班  

## 一、项目简介

本项目是一个采用经典 **MVC 分层架构** 的全栈电子商务网站，核心实现 **完整购物流程** 与 **独立简单模拟支付收银台（`/pay.html`）**，支持顾客端与销售管理后台双端协作。项目基于 **Node.js（>= 22.13.0，内置 `node:sqlite`）** 实现零外部依赖开箱即用，同时附带等价的 `database/schema.mysql.sql` 供切换至 MySQL 8.0 部署。

### 主要功能

- **顾客端（`/`）**：
  - 注册、登录、注销、个人资料编辑与模拟账户余额充值
  - 商品目录浏览、分类筛选、关键词检索、价格/销量排序、商品详情与规格查看
  - 购物车增删改数量、满 ¥199 免运费计算、提交订单事务预扣库存
  - 查看订单状态与历史、取消订单（已支付自动模拟退款）、确认收货
  - 站内「邮件通知」中心预览支付成功与发货确认电子邮件副本
- **简单模拟支付收银台（`/pay.html`）**：
  - 支持直接从订单结算页跳转，或独立打开一键创建演示订单体验
  - 支持 **模拟支付宝、模拟微信支付、模拟银联卡、账户模拟余额** 4 种支付方式
  - 内置伪二维码扫码演示、6 位数字模拟支付密码校验、支付倒计时
  - 支持切换 **模拟支付成功 / 模拟支付失败** 分支以验证异常处理与重试机制
  - 服务端数据库事务原子性写入 `payment_records` 流水、更新订单状态、扣减余额与触发邮件通知
- **销售管理后台（`/admin.html`）**：
  - 销售统计报表：KPI 汇总卡片、近 7 日销售额趋势柱状图、品类销售额占比图、热销商品 Top 6、支付渠道分布、CSV 导出
  - 商品目录管理：新增、编辑、删除、上下架与精选推荐
  - 订单管理：状态/关键词筛选、发货填写物流单号并自动触发确认邮件、取消与模拟退款
  - 客户档案管理：查看订单数、累计消费、启停账号
  - 日志审计：客户浏览 / 搜索 / 加购 / 下单 / 支付 / 发货行为日志与邮件发送日志

## 二、测试账号与口令

| 角色 | 登录账号（邮箱） | 密码 | 说明 |
| --- | --- | --- | --- |
| 顾客测试账号 | `customer@xingyu.test` | `Customer123!` | 含历史订单、邮件通知与模拟余额 |
| 管理员测试账号 | `admin@xingyu.test` | `Admin123!` | 可访问 `/admin.html` 管理商品/订单/报表 |

## 三、源代码文件说明

```text
ecommerce-mall/
├── server.js                      # HTTP 服务器入口、路由分发与安全静态资源服务
├── package.json                   # 项目元数据与启动脚本（零外部依赖）
├── Dockerfile                     # Docker 容器化部署文件
├── nginx.conf.example             # Nginx 反向代理配置示例
├── .env.example                   # 环境变量配置模板（端口、数据库、SMTP 邮件）
├── database/
│   └── schema.mysql.sql           # 等价 MySQL 8.0 建表脚本
├── src/
│   ├── config.js                  # 全局配置加载（支持 .env）
│   ├── db.js                      # SQLite 数据库初始化、表结构与演示种子数据
│   ├── utils.js                   # scrypt 密码哈希、令牌、CSV/JSON、MIME 等工具
│   ├── services/
│   │   └── emailService.js        # 邮件通知服务（默认模拟写库，支持切换真实 SMTP）
│   ├── models/                    # Model 数据访问层（MVC - M）
│   │   ├── userModel.js           # 用户、会话与客户消费统计
│   │   ├── productModel.js        # 商品检索、筛选、CRUD
│   │   ├── cartModel.js           # 购物车计算与库存校验
│   │   ├── orderModel.js          # 订单事务、模拟支付、退款与销售报表聚合
│   │   └── logModel.js            # 浏览/购买行为日志与邮件日志
│   └── controllers/               # Controller 业务控制层（MVC - C）
│       ├── authController.js      # 注册/登录/注销/个人资料/模拟充值
│       ├── shopController.js      # 商品目录/详情/购物车与浏览日志埋点
│       ├── orderController.js     # 下单/模拟支付/取消/确认收货/站内邮件
│       └── adminController.js     # 后台商品/订单发货/客户/日志/报表导出
└── public/                        # View 视图与静态资源层（MVC - V）
    ├── index.html                 # 商城前台页面
    ├── pay.html                   # 独立简单模拟支付收银台页面
    ├── admin.html                 # 销售管理后台页面
    ├── css/styles.css             # 统一响应式设计系统样式表
    ├── js/
    │   ├── api.js                 # 请求封装、XSS 转义、Toast 与状态字典
    │   ├── store.js               # 前台商城交互逻辑
    │   ├── pay.js                 # 模拟支付收银台交互逻辑
    │   └── admin.js               # 后台管理与 Canvas 图表渲染逻辑
    └── assets/products/*.svg      # 12 张离线高清矢量商品插画
```

## 四、本地运行与重置数据

```bash
# 环境要求：Node.js >= 22.13.0（无需 npm install）
cd ecommerce-mall
node server.js
```

启动后访问：
- 商城前台：`http://localhost:3000/`
- 简单模拟支付收银台：`http://localhost:3000/pay.html`
- 销售管理后台：`http://localhost:3000/admin.html`

如需重置数据库为初始演示数据：
```bash
npm run reset-db
```

## 五、在线部署方式

### 方式 A：Linux 云服务器 + PM2 + Nginx
1. 安装 Node.js 22 LTS、PM2 与 Nginx。
2. 上传 `ecommerce-mall` 目录至 `/opt/xingyu-mall`。
3. 复制 `.env.example` 为 `.env`（如需真实发信，将 `MAIL_MODE=smtp` 并填写 SMTP 授权码）。
4. 使用 PM2 守护进程启动：`pm2 start server.js --name xingyu-mall && pm2 save && pm2 startup`。
5. 参考 `nginx.conf.example` 配置 80/443 端口反向代理至 `127.0.0.1:3000`，并重载 Nginx。

### 方式 B：Docker 容器部署
```bash
docker build -t xingyu-mall .
docker run -d --name xingyu-mall -p 3000:3000 -v xingyu-data:/app/data --restart unless-stopped xingyu-mall
```
