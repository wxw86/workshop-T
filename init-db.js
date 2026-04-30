const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
require('dotenv').config();

async function initDatabase() {
  try {
    console.log('开始初始化数据库...');
    
    // 创建数据库连接（不指定数据库）
    const connection = await mysql.createConnection({
      host: process.env.DB_HOST || 'localhost',
      port: process.env.DB_PORT || 3306,
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '!QAZ2wsx',
    });

    console.log('数据库连接成功！');

    // 创建数据库
    const dbName = process.env.DB_NAME || 'user_management_system';
    await connection.query(`
      CREATE DATABASE IF NOT EXISTS \`${dbName}\` 
      CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
    console.log(`数据库 ${dbName} 创建成功！`);

    // 使用数据库
    await connection.query(`USE \`${dbName}\``);

    // 创建用户表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(50) UNIQUE NOT NULL COMMENT '登录账号',
        phone VARCHAR(11) UNIQUE NOT NULL COMMENT '手机号',
        password VARCHAR(255) NOT NULL COMMENT '加密后的密码',
        email VARCHAR(100) COMMENT '邮箱',
        full_name VARCHAR(100) COMMENT '真实姓名',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
        is_active TINYINT(1) DEFAULT 1 COMMENT '是否激活',
        expiry_date DATE COMMENT '账号失效日期',
        verification_code VARCHAR(20) COMMENT '验证码',
        created_by INT COMMENT '创建者ID',
        updated_by INT COMMENT '更新者ID'
      )
    `);
    console.log('用户表创建成功！');

    // 创建角色表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS roles (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(50) NOT NULL COMMENT '角色名称',
        description VARCHAR(255) COMMENT '角色描述',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);
    console.log('角色表创建成功！');

    // 创建权限表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS permissions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(50) NOT NULL COMMENT '权限名称',
        code VARCHAR(50) NOT NULL COMMENT '权限代码',
        type ENUM('menu', 'button') NOT NULL COMMENT '权限类型',
        parent_id INT DEFAULT NULL COMMENT '父权限ID',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('权限表创建成功！');

    // 创建角色权限关联表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS role_permissions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        role_id INT NOT NULL COMMENT '角色ID',
        permission_id INT NOT NULL COMMENT '权限ID',
        is_readonly TINYINT(1) DEFAULT 0 COMMENT '是否只读',
        created_by INT COMMENT '创建者ID',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uk_role_perm (role_id, permission_id)
      )
    `);
    console.log('角色权限关联表创建成功！');

    // 创建用户角色关联表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS user_roles (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL COMMENT '用户ID',
        role_id INT NOT NULL COMMENT '角色ID',
        created_by INT COMMENT '创建者ID',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uk_user_role (user_id, role_id)
      )
    `);
    console.log('用户角色关联表创建成功！');

    // 创建操作日志表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS operation_logs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        operator_id INT COMMENT '操作者ID',
        operator_name VARCHAR(50) COMMENT '操作者名称',
        op_type VARCHAR(20) COMMENT '操作类型',
        target_type VARCHAR(20) COMMENT '目标类型',
        target_id INT COMMENT '目标ID',
        target_name VARCHAR(100) COMMENT '目标名称',
        op_detail TEXT COMMENT '操作详情',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('操作日志表创建成功！');

    // 创建验证码表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS verification_codes (
        id INT AUTO_INCREMENT PRIMARY KEY,
        phone VARCHAR(11) NOT NULL COMMENT '手机号',
        code VARCHAR(6) NOT NULL COMMENT '6位验证码',
        used TINYINT(1) DEFAULT 0 COMMENT '是否已使用',
        expires_at TIMESTAMP NOT NULL COMMENT '过期时间',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间'
      )
    `);
    console.log('验证码表创建成功！');

    // 插入默认角色
    await connection.query(`
      INSERT IGNORE INTO roles (id, name, description) VALUES 
      (1, '系统管理员', '拥有全部权限'),
      (2, '普通用户', '基础权限')
    `);
    console.log('默认角色创建成功！');

    // 清空并重新插入默认权限
    await connection.query('DELETE FROM role_permissions WHERE role_id = 1');
    await connection.query('DELETE FROM permissions');
    await connection.query(`
      INSERT INTO permissions (id, name, code, type, parent_id) VALUES 
      (1, '系统管理', 'sys', 'menu', NULL),
      (2, '用户管理控制台', 'sys:user', 'menu', 1),
      (3, '角色管理', 'sys:role', 'menu', 1),
      (4, '菜单与按钮权限管理', 'sys:perm', 'menu', 1),
      (5, '数据权限', 'sys:data', 'menu', 1),
      (6, '运维方案管理', 'ops:plan', 'menu', NULL),
      (7, '运维任务单', 'ops:task', 'menu', NULL),
      (8, '运维系统配置', 'ops:config', 'menu', NULL),
      (9, '运维转开发跟进', 'ops:followup', 'menu', NULL),
      (10, '运维分析报表', 'ops:report', 'menu', NULL),
      (11, '交互系统管理', 'int:mgmt', 'menu', NULL),
      (12, '接口管理', 'int:api', 'menu', NULL),
      (13, '交互日志', 'int:log', 'menu', NULL),
      (14, '失败重推', 'int:retry', 'menu', NULL),
      (15, '新增用户', 'sys:user:add', 'button', 2),
      (16, '编辑用户', 'sys:user:edit', 'button', 2),
      (17, '删除用户', 'sys:user:del', 'button', 2),
      (18, '新增角色', 'sys:role:add', 'button', 3),
      (19, '编辑角色', 'sys:role:edit', 'button', 3),
      (20, '删除角色', 'sys:role:del', 'button', 3),
      (21, '权限赋权', 'sys:perm:assign', 'button', 4),
      (22, '权限解绑', 'sys:perm:unassign', 'button', 4),
      (23, '企业认证评估', 'cert', 'menu', NULL),
      (24, '企业原始信息', 'cert:info', 'menu', 23),
      (25, '企业尽调报告', 'cert:report', 'menu', 23),
      (26, '新增企业', 'cert:info:add', 'button', 24),
      (27, '编辑企业', 'cert:info:edit', 'button', 24),
      (28, '删除企业', 'cert:info:del', 'button', 24),
      (29, '生成报告', 'cert:report:gen', 'button', 25),
      (30, '导出报告', 'cert:report:export', 'button', 25)
    `);
    console.log('默认权限创建成功！');

    // 给系统管理员角色绑定所有权限
    await connection.query(`
      INSERT INTO role_permissions (role_id, permission_id, is_readonly, created_by)
      SELECT 1, id, 0, 1 FROM permissions
    `);
    console.log('系统管理员权限绑定成功！');

    // 创建接口配置表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS api_configs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        api_code VARCHAR(50) NOT NULL COMMENT '接口代码',
        api_name VARCHAR(100) NOT NULL COMMENT '接口名称',
        api_category VARCHAR(50) COMMENT '接口分类',
        base_url VARCHAR(255) NOT NULL COMMENT '基础URL',
        endpoint VARCHAR(255) NOT NULL COMMENT '接口路径',
        method VARCHAR(10) DEFAULT 'GET' COMMENT '请求方法',
        auth_version VARCHAR(10) DEFAULT '2.0' COMMENT '认证版本',
        app_key VARCHAR(100) COMMENT 'AppKey',
        app_secret VARCHAR(255) COMMENT 'AppSecret',
        headers TEXT COMMENT '请求头配置(JSON)',
        query_params TEXT COMMENT '默认查询参数(JSON)',
        timeout INT DEFAULT 30000 COMMENT '超时时间(毫秒)',
        retry_count INT DEFAULT 3 COMMENT '重试次数',
        is_active TINYINT(1) DEFAULT 1 COMMENT '是否启用',
        description TEXT COMMENT '接口描述',
        created_by INT COMMENT '创建者ID',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uk_api_code (api_code)
      )
    `);
    console.log('接口配置表创建成功！');

    // 创建企业原始信息表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS enterprise_info (
        id INT AUTO_INCREMENT PRIMARY KEY,
        eid VARCHAR(36) COMMENT '企业eid',
        ename VARCHAR(255) COMMENT '企业通用名称',
        ename_local VARCHAR(255) COMMENT '企业本地名称',
        ename_en VARCHAR(255) COMMENT '企业英文名称',
        ename_pv TEXT COMMENT '企业历史名称(JSON数组)',
        reg_no VARCHAR(100) COMMENT '本地注册号码',
        tin VARCHAR(100) COMMENT '税号',
        lei VARCHAR(100) COMMENT 'LEI码',
        start_year VARCHAR(10) COMMENT '成立年份',
        start_date DATE COMMENT '成立日期',
        reg_country_code VARCHAR(10) COMMENT '注册国家代码',
        reg_city VARCHAR(255) COMMENT '注册城市',
        status_code VARCHAR(10) COMMENT '企业运营状态代码',
        hq_country_code VARCHAR(10) COMMENT '总部所在国家代码',
        hq_city VARCHAR(255) COMMENT '总部所在城市',
        hq_postal_code VARCHAR(50) COMMENT '总部邮编',
        address TEXT COMMENT '地址',
        employees_num VARCHAR(50) COMMENT '员工人数',
        oper_name VARCHAR(255) COMMENT '公司代表人',
        oper_type VARCHAR(50) COMMENT '代表人类型',
        entity_type VARCHAR(10) COMMENT '主体类型',
        legal_form VARCHAR(50) COMMENT '法律组织形式',
        econ_kind VARCHAR(10) COMMENT '机构经济类型',
        reg_capi VARCHAR(255) COMMENT '注册资本',
        reg_capi_currency VARCHAR(10) COMMENT '注册资本币种',
        actual_capi VARCHAR(255) COMMENT '实收资金',
        revoke_date DATE COMMENT '吊销日期',
        end_date DATE COMMENT '注销日期',
        check_date DATE COMMENT '核准日期',
        source_api VARCHAR(50) COMMENT '数据来源接口',
        source_request_id VARCHAR(100) COMMENT '来源请求ID',
        is_active TINYINT(1) DEFAULT 1 COMMENT '是否有效',
        created_by INT COMMENT '创建者ID',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (eid)
      )
    `);
    console.log('企业原始信息表创建成功！');

    // 创建股东信息明细表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS enterprise_shareholder (
        id INT AUTO_INCREMENT PRIMARY KEY,
        eid VARCHAR(36) NOT NULL COMMENT '企业eid',
        sh_eid VARCHAR(36) COMMENT '股东eid',
        sh_name VARCHAR(255) COMMENT '股东名称',
        sh_identifier VARCHAR(255) COMMENT '股东企业识别码',
        sh_identifier_type VARCHAR(255) COMMENT '股东企业识别码类型',
        sh_country_code VARCHAR(16) COMMENT '股东所在国家代码',
        sh_entity_type VARCHAR(16) COMMENT '股东实体类型',
        should_capi_conv VARCHAR(50) COMMENT '股东认缴额(万人民币)',
        direct_pct VARCHAR(50) COMMENT '股东直接持股比例(%)',
        total_pct VARCHAR(50) COMMENT '股东总持股比例(%)',
        should_capi_date VARCHAR(64) COMMENT '认缴出资日期',
        real_capi_amount VARCHAR(64) COMMENT '股东实缴额(万)',
        real_capi_date VARCHAR(64) COMMENT '实缴出资日期',
        should_capi_amount VARCHAR(64) COMMENT '股东认缴额(万)',
        capi_currency_code VARCHAR(20) COMMENT '币种编码',
        share_held VARCHAR(255) COMMENT '持股数',
        share_held_value VARCHAR(255) COMMENT '持股市值',
        share_type VARCHAR(255) COMMENT '股份类型',
        share_holdings_date VARCHAR(64) COMMENT '持股日期',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_eid (eid)
      )
    `);
    console.log('股东信息明细表创建成功！');

    // 创建实控人明细表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS enterprise_controller (
        id INT AUTO_INCREMENT PRIMARY KEY,
        eid VARCHAR(36) NOT NULL COMMENT '企业eid',
        entity_eid VARCHAR(36) COMMENT '实控人id',
        entity_name VARCHAR(255) COMMENT '实控人名称',
        entity_type VARCHAR(32) COMMENT '实控人类型',
        entity_country_code VARCHAR(32) COMMENT '实控人国家代码',
        entity_direct_pct VARCHAR(32) COMMENT '实控人直接持股比例(%)',
        entity_total_pct VARCHAR(32) COMMENT '实控人总持股比例(%)',
        path TEXT COMMENT '实控人关系路径(JSON)',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_eid (eid)
      )
    `);
    console.log('实控人明细表创建成功！');

    // 创建受益人明细表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS enterprise_beneficial (
        id INT AUTO_INCREMENT PRIMARY KEY,
        eid VARCHAR(36) NOT NULL COMMENT '企业eid',
        bo_eid VARCHAR(36) COMMENT '受益人id',
        bo_name VARCHAR(255) COMMENT '受益人名称',
        bo_gender VARCHAR(16) COMMENT '受益人性别',
        bo_birthdate VARCHAR(16) COMMENT '受益人出生日期',
        bo_country_code VARCHAR(16) COMMENT '受益人所在国家代码',
        bo_type VARCHAR(16) COMMENT '受益所有人类型',
        bo_manager VARCHAR(16) COMMENT '受益人是否管理层',
        bo_controller VARCHAR(16) COMMENT '是否具有重大控制权',
        total_percent VARCHAR(255) COMMENT '总持股比例',
        direct_percent VARCHAR(255) COMMENT '直接持股比例',
        indirect_percent VARCHAR(255) COMMENT '间接持股比例',
        stock_reveal VARCHAR(16) COMMENT '所有权是否披露',
        level VARCHAR(16) COMMENT '受益人与查询主体之间的层级',
        path TEXT COMMENT '受益人关系路径(JSON)',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_eid (eid)
      )
    `);
    console.log('受益人明细表创建成功！');

    // 创建对外投资明细表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS enterprise_investment (
        id INT AUTO_INCREMENT PRIMARY KEY,
        eid VARCHAR(36) NOT NULL COMMENT '企业eid',
        invested_eid VARCHAR(36) COMMENT '被投资公司id',
        invested_name VARCHAR(255) COMMENT '被投资公司名称',
        invested_identifier VARCHAR(255) COMMENT '被投资企业证件号码',
        invested_identifier_type VARCHAR(255) COMMENT '被投资企业证件类型',
        stock_num VARCHAR(255) COMMENT '在被投资公司的持股数',
        direct_pct VARCHAR(255) COMMENT '直接持股比例(%)',
        total_pct VARCHAR(255) COMMENT '总持股比例(%)',
        should_capi VARCHAR(255) COMMENT '应缴额',
        real_capi VARCHAR(255) COMMENT '实缴额',
        should_capi_conv VARCHAR(255) COMMENT '应缴额(万人民币)',
        currency_code VARCHAR(20) COMMENT '货币代码',
        invested_country_code VARCHAR(255) COMMENT '被投资公司国家代码',
        should_con_date VARCHAR(255) COMMENT '应缴出资日期',
        update_time VARCHAR(255) COMMENT '对外投资信息更新时间',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_eid (eid)
      )
    `);
    console.log('对外投资明细表创建成功！');

    // 创建行业信息明细表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS enterprise_industry (
        id INT AUTO_INCREMENT PRIMARY KEY,
        eid VARCHAR(36) NOT NULL COMMENT '企业eid',
        industry_type VARCHAR(255) COMMENT '行业分类标准',
        industry_code VARCHAR(255) COMMENT '行业代码',
        industry_label_cn VARCHAR(255) COMMENT '行业中文描述',
        industry_label_en VARCHAR(255) COMMENT '行业英文描述',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_eid (eid)
      )
    `);
    console.log('行业信息明细表创建成功！');

    // 创建联系信息明细表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS enterprise_contact (
        id INT AUTO_INCREMENT PRIMARY KEY,
        eid VARCHAR(36) NOT NULL COMMENT '企业eid',
        contact_value VARCHAR(500) COMMENT '联系方式',
        contact_type VARCHAR(16) COMMENT '联系类型(phone/email/website/fax)',
        reporting_year VARCHAR(16) COMMENT '最近来源年报年份',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_eid (eid)
      )
    `);
    console.log('联系信息明细表创建成功！');

    // 创建识别码明细表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS enterprise_identifier (
        id INT AUTO_INCREMENT PRIMARY KEY,
        eid VARCHAR(36) NOT NULL COMMENT '企业eid',
        identifier_code VARCHAR(10) COMMENT '识别码ID',
        identifier_name VARCHAR(255) COMMENT '识别码英文名称',
        identifier_name_zh VARCHAR(255) COMMENT '识别码中文名称',
        identifier_value VARCHAR(255) COMMENT '识别码值',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_eid (eid)
      )
    `);
    console.log('识别码明细表创建成功！');

    // 创建接口调用日志表
    await connection.query(`
      CREATE TABLE IF NOT EXISTS api_call_logs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        api_config_id INT COMMENT '接口配置ID',
        api_code VARCHAR(50) COMMENT '接口代码',
        request_params TEXT COMMENT '请求参数',
        response_data LONGTEXT COMMENT '响应数据',
        status_code VARCHAR(10) COMMENT '状态码',
        status_message VARCHAR(255) COMMENT '状态消息',
        error_message TEXT COMMENT '错误信息',
        execution_time INT COMMENT '执行时间(毫秒)',
        created_by INT COMMENT '调用者ID',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('接口调用日志表创建成功！');

    // 插入默认启信API接口配置
    await connection.query(`
      INSERT IGNORE INTO api_configs (api_code, api_name, api_category, base_url, endpoint, method, description) VALUES 
      ('qixin_basic', '全球企业基本信息', '启信API', 'https://api.qixin.com', '/APIService/globalEnterprise/enterprise/basic', 'GET', '通过eid查询全球企业基本信息'),
      ('qixin_identifier', '全球企业识别码', '启信API', 'https://api.qixin.com', '/APIService/globalEnterprise/enterprise/identifierinfo', 'GET', '查询全球企业的识别码'),
      ('qixin_contact', '全球企业联系信息', '启信API', 'https://api.qixin.com', '/APIService/globalEnterprise/enterprise/contact', 'GET', '查询企业的联系方式'),
      ('qixin_search', '全球企业模糊搜索', '启信API', 'https://api.qixin.com', '/APIService/globalEnterprise/enterprise/search', 'GET', '根据关键词模糊搜索企业'),
      ('qixin_controller', '全球企业实控人', '启信API', 'https://api.qixin.com', '/APIService/globalEnterprise/enterprise/controller', 'GET', '查询企业的实控人信息'),
      ('qixin_shareholder', '全球企业股东信息', '启信API', 'https://api.qixin.com', '/APIService/globalEnterprise/ownership/shareholderInfo', 'GET', '查询企业的股东信息'),
      ('qixin_investment', '全球企业对外投资', '启信API', 'https://api.qixin.com', '/APIService/globalEnterprise/enterprise/invest', 'GET', '查询企业的对外投资'),
      ('qixin_industry', '全球企业行业信息', '启信API', 'https://api.qixin.com', '/APIService/globalEnterprise/enterprise/industry', 'GET', '查询企业的行业信息'),
      ('qixin_beneficial', '全球企业受益人', '启信API', 'https://api.qixin.com', '/APIService/globalEnterprise/enterprise/beneficiary', 'GET', '查询企业的受益人信息')
    `);
    console.log('默认API接口配置插入成功！');

    // 创建管理员账号（如果不存在）
    const hashedPassword = await bcrypt.hash('Admin123!', 10); // 默认密码 Admin123!
    
    // 检查管理员是否已存在
    const [existingAdmin] = await connection.query(
      'SELECT id FROM users WHERE username = ?',
      ['admin']
    );

    if (existingAdmin.length === 0) {
      const [result] = await connection.query(`
        INSERT INTO users (username, phone, password, full_name, email, is_active) 
        VALUES ('admin', '13800138000', ?, '系统管理员', 'admin@example.com', 1)
      `, [hashedPassword]);
      const userId = result.insertId;
      
      // 给 admin 绑定系统管理员角色
      await connection.query(`
        INSERT INTO user_roles (user_id, role_id, created_by) VALUES (?, 1, ?)
      `, [userId, userId]);
      console.log('管理员账号创建成功！');
    } else {
      console.log('管理员账号已存在，跳过创建。');
    }

    console.log('\n==================================');
    console.log('数据库初始化完成！');
    console.log('==================================');
    console.log('管理员账号信息：');
    console.log('  用户名：admin');
    console.log('  密码：Admin123!');
    console.log('  手机号：13800138000');
    console.log('==================================\n');

    await connection.end();
  } catch (error) {
    console.error('数据库初始化失败:', error);
    process.exit(1);
  }
}

initDatabase();
