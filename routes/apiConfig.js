const express = require('express');
const pool = require('../config/database');
const crypto = require('crypto');
const https = require('https');
const jwt = require('jsonwebtoken');

const router = express.Router();

// JWT鉴权中间件
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ message: '请先登录' });
  jwt.verify(token, process.env.JWT_SECRET || 'fallback_secret', (err, user) => {
    if (err) return res.status(403).json({ message: '登录已过期' });
    req.user = user;
    next();
  });
};

// 获取所有接口配置
router.get('/configs', async (req, res) => {
  try {
    const [configs] = await pool.execute('SELECT * FROM api_configs ORDER BY api_category, api_code');
    res.json(configs);
  } catch (error) {
    console.error('获取接口配置失败:', error);
    res.status(500).json({ message: '获取接口配置失败' });
  }
});

// 获取单个接口配置
router.get('/configs/:id', async (req, res) => {
  try {
    const [configs] = await pool.execute('SELECT * FROM api_configs WHERE id = ?', [req.params.id]);
    if (configs.length === 0) {
      return res.status(404).json({ message: '接口配置不存在' });
    }
    res.json(configs[0]);
  } catch (error) {
    console.error('获取接口配置失败:', error);
    res.status(500).json({ message: '获取接口配置失败' });
  }
});

// 新增接口配置
router.post('/configs', async (req, res) => {
  try {
    const {
      api_code, api_name, api_category, base_url, endpoint,
      method, auth_version, app_key, app_secret, headers,
      query_params, timeout, retry_count, description
    } = req.body;

    const [result] = await pool.execute(
      `INSERT INTO api_configs 
       (api_code, api_name, api_category, base_url, endpoint, method, 
        auth_version, app_key, app_secret, headers, query_params, 
        timeout, retry_count, description, created_by) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [api_code, api_name, api_category, base_url, endpoint, method,
       auth_version, app_key, app_secret, JSON.stringify(headers || {}),
       JSON.stringify(query_params || {}), timeout || 30000, retry_count || 3,
       description, req.user.userId]
    );

    res.json({ id: result.insertId, message: '接口配置创建成功' });
  } catch (error) {
    console.error('创建接口配置失败:', error);
    res.status(500).json({ message: '创建接口配置失败' });
  }
});

// 更新接口配置
router.put('/configs/:id', async (req, res) => {
  try {
    const {
      api_code, api_name, api_category, base_url, endpoint,
      method, auth_version, app_key, app_secret, headers,
      query_params, timeout, retry_count, is_active, description
    } = req.body;

    // 处理可能的undefined值，设置默认值
    const headersVal = (headers && typeof headers === 'string') ? headers : JSON.stringify(headers || {});
    const queryParamsVal = (query_params && typeof query_params === 'string') ? query_params : JSON.stringify(query_params || {});

    await pool.execute(
      `UPDATE api_configs SET 
       api_code = ?, api_name = ?, api_category = ?, base_url = ?, 
       endpoint = ?, method = ?, auth_version = ?, app_key = ?, 
       app_secret = ?, headers = ?, query_params = ?, timeout = ?, 
       retry_count = ?, is_active = ?, description = ? 
       WHERE id = ?`,
      [
        api_code || '', 
        api_name || '', 
        api_category || '', 
        base_url || '', 
        endpoint || '', 
        method || 'GET',
        auth_version || '2.0', 
        app_key || '', 
        app_secret || '', 
        headersVal,
        queryParamsVal, 
        timeout || 30000, 
        retry_count || 3, 
        is_active !== undefined ? (is_active ? 1 : 0) : 1, 
        description || '', 
        req.params.id
      ]
    );

    res.json({ message: '接口配置更新成功' });
  } catch (error) {
    console.error('更新接口配置失败:', error);
    res.status(500).json({ message: '更新接口配置失败' });
  }
});

// 删除接口配置
router.delete('/configs/:id', async (req, res) => {
  try {
    await pool.execute('DELETE FROM api_configs WHERE id = ?', [req.params.id]);
    res.json({ message: '接口配置删除成功' });
  } catch (error) {
    console.error('删除接口配置失败:', error);
    res.status(500).json({ message: '删除接口配置失败' });
  }
});

// 生成启信API签名
function generateQixinSign(appKey, timestamp, secretKey) {
  const signStr = appKey + timestamp + secretKey;
  return crypto.createHash('md5').update(signStr).digest('hex').toLowerCase();
}

// 调用启信API
router.post('/call', authenticateToken, async (req, res) => {
  const startTime = Date.now();
  let logId = null;
  
  try {
    const { api_code, params } = req.body;
    
    // 获取接口配置
    const [configs] = await pool.execute(
      'SELECT * FROM api_configs WHERE api_code = ? AND is_active = 1',
      [api_code]
    );
    
    if (configs.length === 0) {
      return res.status(404).json({ message: '接口配置不存在或已禁用' });
    }
    
    const config = configs[0];
    
    // 生成认证参数
    const timestamp = Date.now().toString();
    const sign = generateQixinSign(config.app_key, timestamp, config.app_secret);
    
    // 构建请求头
    const headers = {
      'Auth-Version': config.auth_version || '2.0',
      'appkey': config.app_key,
      'timestamp': timestamp,
      'sign': sign,
      'Content-Type': 'application/json'
    };
    
    // 构建URL
    const url = config.base_url + config.endpoint;
    
    // 记录请求日志
    const [logResult] = await pool.execute(
      `INSERT INTO api_call_logs 
       (api_config_id, api_code, request_params, created_by) 
       VALUES (?, ?, ?, ?)`,
      [config.id, api_code, JSON.stringify(params), req.user.userId]
    );
    logId = logResult.insertId;
    
    // 发送请求
    const response = await new Promise((resolve, reject) => {
      // 过滤掉 null/undefined 值，避免处又传入 "null"/"undefined" 字符串
      const cleanParams = {};
      if (params && typeof params === 'object') {
        Object.keys(params).forEach(k => {
          if (params[k] !== null && params[k] !== undefined && params[k] !== '') {
            cleanParams[k] = params[k];
          }
        });
      }
      const queryString = new URLSearchParams(cleanParams).toString();
      const fullUrl = queryString ? `${url}?${queryString}` : url;
      
      const options = {
        method: config.method,
        headers: headers,
        timeout: config.timeout || 30000
      };
      
      const req = https.request(fullUrl, options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            resolve({ data: JSON.parse(data), status: res.statusCode });
          } catch (e) {
            resolve({ data: data, status: res.statusCode });
          }
        });
      });
      
      req.on('error', reject);
      req.on('timeout', () => reject(new Error('请求超时')));
      req.end();
    });
    
    const executionTime = Date.now() - startTime;
    
    // 更新日志
    await pool.execute(
      `UPDATE api_call_logs SET 
       response_data = ?, status_code = ?, status_message = ?, execution_time = ? 
       WHERE id = ?`,
      [JSON.stringify(response.data), response.data.status, response.data.message,
       executionTime, logId]
    );
    
    // 判断是否为成功响应（仅 200 视为成功，201 为查询无结果不写库）
    const isSuccess = String(response.data.status) === '200';
    console.log(`[写库诊断] api_code=${api_code}, status=${response.data.status}, isSuccess=${isSuccess}, data结构:`, JSON.stringify(response.data).substring(0, 300));

    // 如果调用的是基本信息接口，自动保存到企业信息表
    if (api_code === 'qixin_basic' && isSuccess && response.data.data) {
      console.log('[写库诊断] 进入 qixin_basic 写库, eid=', response.data.data.eid);
      await saveEnterpriseInfo(response.data.data, config.id, logId, req.user.userId);
    }
    
    // 搜索接口不再自动写库，由前端用户确认后再写
    // if (api_code === 'qixin_search' && isSuccess && response.data.data && response.data.data.items) {
    //   console.log('[写库诊断] 进入 qixin_search 写库, items数量=', response.data.data.items.length);
    //   for (const item of response.data.data.items) {
    //     await saveEnterpriseInfo(item, config.id, logId, req.user.userId);
    //   }
    // }
    
    // 保存明细表数据
    const eid = response.data.data?.eid || params.eid;
    console.log(`[写库诊断] 明细表 eid=${eid}, 检查是否进入分支...`);
    if (eid && isSuccess && response.data.data) {
      const data = response.data.data;
      console.log(`[写库诊断] 明细data.items=`, data.items ? data.items.length + '条' : '无items字段, keys=' + Object.keys(data).join(','));
      // 股东信息
      if (api_code === 'qixin_shareholder' && data.items) {
        await saveShareholderInfo(eid, data.items);
      }
      // 实控人信息
      if (api_code === 'qixin_controller' && data.items) {
        await saveControllerInfo(eid, data.items);
      }
      // 受益人信息（api_code 为 qixin_beneficial）
      if (api_code === 'qixin_beneficial' && data.items) {
        await saveBeneficialInfo(eid, data.items);
      }
      // 对外投资信息（api_code 为 qixin_investment）
      if (api_code === 'qixin_investment' && data.items) {
        await saveInvestmentInfo(eid, data.items);
      }
      // 行业信息
      if (api_code === 'qixin_industry' && data.items) {
        await saveIndustryInfo(eid, data.items);
      }
      // 联系信息
      if (api_code === 'qixin_contact' && data.items) {
        await saveContactInfo(eid, data.items);
      }
      // 识别码信息
      if (api_code === 'qixin_identifier' && data.items) {
        await saveIdentifierInfo(eid, data.items);
      }
    }
    
    res.json(response.data);
  } catch (error) {
    const executionTime = Date.now() - startTime;
    
    // 更新错误日志
    if (logId) {
      await pool.execute(
        `UPDATE api_call_logs SET 
         status_code = ?, error_message = ?, execution_time = ? 
         WHERE id = ?`,
        ['ERROR', error.message, executionTime, logId]
      );
    }
    
    console.error('API调用失败:', error);
    res.status(500).json({ message: 'API调用失败', error: error.message });
  }
});

// 保存企业信息到数据库（使用eid主键，插入或更新）
async function saveEnterpriseInfo(data, apiConfigId, requestId, userId) {
  try {
    // 使用 INSERT ... ON DUPLICATE KEY UPDATE
    await pool.execute(
      `INSERT INTO enterprise_info 
       (eid, ename, ename_local, ename_en, ename_pv, reg_no, tin, lei,
        start_year, start_date, reg_country_code, reg_city, status_code,
        hq_country_code, hq_city, hq_postal_code, address, employees_num,
        oper_name, oper_type, entity_type, legal_form, econ_kind, reg_capi,
        reg_capi_currency, actual_capi, revoke_date, end_date, check_date,
        source_api, source_request_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
       ename = VALUES(ename), ename_local = VALUES(ename_local), ename_en = VALUES(ename_en),
       ename_pv = VALUES(ename_pv), reg_no = VALUES(reg_no), tin = VALUES(tin), lei = VALUES(lei),
       start_year = VALUES(start_year), start_date = VALUES(start_date), reg_country_code = VALUES(reg_country_code),
       reg_city = VALUES(reg_city), status_code = VALUES(status_code), hq_country_code = VALUES(hq_country_code),
       hq_city = VALUES(hq_city), hq_postal_code = VALUES(hq_postal_code), address = VALUES(address),
       employees_num = VALUES(employees_num), oper_name = VALUES(oper_name), oper_type = VALUES(oper_type),
       entity_type = VALUES(entity_type), legal_form = VALUES(legal_form), econ_kind = VALUES(econ_kind),
       reg_capi = VALUES(reg_capi), reg_capi_currency = VALUES(reg_capi_currency), actual_capi = VALUES(actual_capi),
       revoke_date = VALUES(revoke_date), end_date = VALUES(end_date), check_date = VALUES(check_date),
       source_api = VALUES(source_api), source_request_id = VALUES(source_request_id), updated_at = CURRENT_TIMESTAMP`,
      [data.eid, data.ename || null, data.ename_local || null, data.ename_en || null,
       (typeof data.ename_pv === 'string' ? data.ename_pv : JSON.stringify(data.ename_pv || [])),
       data.reg_no || null, data.tin || null, data.lei || null,
       data.start_year || null, data.start_date || null, data.reg_country_code || null,
       data.reg_city || null, data.status_code || null, data.hq_country_code || null,
       data.hq_city || null, data.hq_postal_code || null, data.address || null,
       data.employees_num || null, data.oper_name || null, data.oper_type || null,
       data.entity_type || null, data.legal_form || null, data.econ_kind || null,
       data.reg_capi || null, data.reg_capi_currency || null, data.actual_capi || null,
       data.revoke_date || null, data.end_date || null, data.check_date || null,
       'qixin_basic', requestId || null, userId || null]
    );
  } catch (error) {
    console.error('保存企业信息失败:', error);
  }
}

// 保存股东信息明细
async function saveShareholderInfo(eid, items) {
  if (!items || items.length === 0) return;
  try {
    await pool.execute('DELETE FROM enterprise_shareholder WHERE eid = ?', [eid]);
    for (const item of items) {
      await pool.execute(
        `INSERT INTO enterprise_shareholder (eid, sh_eid, sh_name, sh_identifier, sh_identifier_type, sh_country_code, sh_entity_type, should_capi_conv, direct_pct, total_pct, should_capi_date, real_capi_amount, real_capi_date, should_capi_amount, capi_currency_code, share_held, share_held_value, share_type, share_holdings_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [eid, item.sh_eid, item.sh_name, item.sh_identifier, item.sh_identifier_type, item.sh_country_code, item.sh_entity_type, item.should_capi_conv, item.direct_pct, item.total_pct, item.should_capi_date, item.real_capi_amount, item.real_capi_date, item.should_capi_amount, item.capi_currency_code, item.share_held, item.share_held_value, item.share_type, item.share_holdings_date]
      );
    }
  } catch (error) { console.error('保存股东信息失败:', error); }
}

// 保存实控人信息
async function saveControllerInfo(eid, items) {
  if (!items || items.length === 0) return;
  try {
    await pool.execute('DELETE FROM enterprise_controller WHERE eid = ?', [eid]);
    for (const item of items) {
      await pool.execute(
        `INSERT INTO enterprise_controller (eid, entity_eid, entity_name, entity_type, entity_country_code, entity_direct_pct, entity_total_pct, path) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [eid, item.entity_eid||null, item.entity_name||null, item.entity_type||null, item.entity_country_code||null, item.entity_direct_pct||null, item.entity_total_pct||null, JSON.stringify(item.path && typeof item.path === 'object' ? item.path : [])]
      );
    }
  } catch (error) { console.error('保存实控人信息失败:', error); }
}

// 保存受益人信息
async function saveBeneficialInfo(eid, items) {
  if (!items || items.length === 0) return;
  try {
    await pool.execute('DELETE FROM enterprise_beneficial WHERE eid = ?', [eid]);
    for (const item of items) {
      await pool.execute(
        `INSERT INTO enterprise_beneficial (eid, bo_eid, bo_name, bo_gender, bo_birthdate, bo_country_code, bo_type, bo_manager, bo_controller, total_percent, direct_percent, indirect_percent, stock_reveal, level, path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                // path 字段：API 返回的 path 可能是对象或数组，统一序列化
        [eid, item.bo_eid||null, item.bo_name||null, item.bo_gender||null, item.bo_birthdate||null, item.bo_country_code||null, item.bo_type||null, item.bo_manager||null, item.bo_controller||null, item.total_percent||null, item.direct_percent||null, item.indirect_percent||null, item.stock_reveal||null, item.level||null, JSON.stringify(item.path || [])]
      );
    }
  } catch (error) { console.error('保存受益人信息失败:', error); }
}

// 保存对外投资信息
async function saveInvestmentInfo(eid, items) {
  if (!items || items.length === 0) return;
  try {
    await pool.execute('DELETE FROM enterprise_investment WHERE eid = ?', [eid]);
    for (const item of items) {
      await pool.execute(
        `INSERT INTO enterprise_investment (eid, invested_eid, invested_name, invested_identifier, invested_identifier_type, stock_num, direct_pct, total_pct, should_capi, real_capi, should_capi_conv, currency_code, invested_country_code, should_con_date, update_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [eid, item.invested_eid, item.invested_name, item.invested_identifier, item.invested_identifier_type, item.stock_num, item.direct_pct, item.total_pct, item.should_capi, item.real_capi, item.should_capi_conv, item.currency_code, item.invested_country_code, item.should_con_date, item.update_time]
      );
    }
  } catch (error) { console.error('保存对外投资信息失败:', error); }
}

// 保存行业信息
async function saveIndustryInfo(eid, items) {
  if (!items || items.length === 0) return;
  try {
    await pool.execute('DELETE FROM enterprise_industry WHERE eid = ?', [eid]);
    for (const item of items) {
      await pool.execute(
        `INSERT INTO enterprise_industry (eid, industry_type, industry_code, industry_label_cn, industry_label_en) VALUES (?, ?, ?, ?, ?)`,
        [eid, item.industry_type, item.industry_code, item.industry_label_cn, item.industry_label_en]
      );
    }
  } catch (error) { console.error('保存行业信息失败:', error); }
}

// 保存联系信息
async function saveContactInfo(eid, items) {
  if (!items || items.length === 0) return;
  try {
    await pool.execute('DELETE FROM enterprise_contact WHERE eid = ?', [eid]);
    for (const item of items) {
      await pool.execute(
        `INSERT INTO enterprise_contact (eid, contact_value, contact_type, reporting_year) VALUES (?, ?, ?, ?)`,
        [eid, item.value || item.contact_value || null, item.contact_type || null, item.reporting_year || null]
      );
    }
  } catch (error) { console.error('保存联系信息失败:', error); }
}

// 保存识别码信息
async function saveIdentifierInfo(eid, items) {
  if (!items || items.length === 0) return;
  try {
    await pool.execute('DELETE FROM enterprise_identifier WHERE eid = ?', [eid]);
    for (const item of items) {
      await pool.execute(
        `INSERT INTO enterprise_identifier (eid, identifier_code, identifier_name, identifier_name_zh, identifier_value) VALUES (?, ?, ?, ?, ?)`,
        [eid, item.identifier_code, item.identifier_name, item.identifier_name_zh, item.identifier_value]
      );
    }
  } catch (error) { console.error('保存识别码信息失败:', error); }
}

// 获取企业信息列表
router.get('/enterprises', async (req, res) => {
  try {
    const [enterprises] = await pool.execute(
      'SELECT * FROM enterprise_info ORDER BY created_at DESC'
    );
    res.json(enterprises);
  } catch (error) {
    console.error('获取企业信息失败:', error);
    res.status(500).json({ message: '获取企业信息失败' });
  }
});

// 获取单个企业信息
router.get('/enterprises/:id', async (req, res) => {
  try {
    const [enterprises] = await pool.execute(
      'SELECT * FROM enterprise_info WHERE id = ?',
      [req.params.id]
    );
    if (enterprises.length === 0) {
      return res.status(404).json({ message: '企业信息不存在' });
    }
    res.json(enterprises[0]);
  } catch (error) {
    console.error('获取企业信息失败:', error);
    res.status(500).json({ message: '获取企业信息失败' });
  }
});

// 获取企业完整详情（包括明细表）
router.get('/enterprise-detail/:eid', async (req, res) => {
  try {
    const eid = req.params.eid;
    // 获取主表信息
    const [enterprises] = await pool.execute(
      'SELECT * FROM enterprise_info WHERE eid = ?',
      [eid]
    );
    if (enterprises.length === 0) {
      return res.status(404).json({ message: '企业信息不存在' });
    }
    const mainInfo = enterprises[0];
    
    // 获取各明细表数据
    const [shareholders] = await pool.execute('SELECT * FROM enterprise_shareholder WHERE eid = ?', [eid]);
    const [controllers] = await pool.execute('SELECT * FROM enterprise_controller WHERE eid = ?', [eid]);
    const [beneficials] = await pool.execute('SELECT * FROM enterprise_beneficial WHERE eid = ?', [eid]);
    const [investments] = await pool.execute('SELECT * FROM enterprise_investment WHERE eid = ?', [eid]);
    const [industries] = await pool.execute('SELECT * FROM enterprise_industry WHERE eid = ?', [eid]);
    const [contacts] = await pool.execute('SELECT * FROM enterprise_contact WHERE eid = ?', [eid]);
    const [identifiers] = await pool.execute('SELECT * FROM enterprise_identifier WHERE eid = ?', [eid]);
    
    res.json({
      main: mainInfo,
      detail: {
        shareholders,
        controllers,
        beneficials,
        investments,
        industries,
        contacts,
        identifiers
      }
    });
  } catch (error) {
    console.error('获取企业详情失败:', error);
    res.status(500).json({ message: '获取企业详情失败' });
  }
});

// 删除企业信息
router.delete('/enterprises/:id', async (req, res) => {
  try {
    await pool.execute('DELETE FROM enterprise_info WHERE id = ?', [req.params.id]);
    res.json({ message: '企业信息删除成功' });
  } catch (error) {
    console.error('删除企业信息失败:', error);
    res.status(500).json({ message: '删除企业信息失败' });
  }
});

// 获取接口调用日志（支持筛选）
router.get('/logs', authenticateToken, async (req, res) => {
  try {
    const { api_code, status_code, date_start, date_end, keyword, limit = 100 } = req.query;
    let where = [];
    let params = [];

    if (api_code) { where.push('l.api_code = ?'); params.push(api_code); }
    if (status_code) { where.push('l.status_code = ?'); params.push(status_code); }
    if (date_start) { where.push('l.created_at >= ?'); params.push(date_start + ' 00:00:00'); }
    if (date_end) { where.push('l.created_at <= ?'); params.push(date_end + ' 23:59:59'); }
    if (keyword) { where.push('(l.api_code LIKE ? OR c.api_name LIKE ?)'); params.push('%'+keyword+'%', '%'+keyword+'%'); }

    const whereClause = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const [logs] = await pool.execute(
      `SELECT l.id, l.api_code, l.status_code, l.status_message, l.execution_time, 
              l.error_message, l.created_at, c.api_name
       FROM api_call_logs l 
       LEFT JOIN api_configs c ON l.api_config_id = c.id 
       ${whereClause}
       ORDER BY l.created_at DESC 
       LIMIT ${parseInt(limit)}`,
      params
    );
    res.json(logs);
  } catch (error) {
    console.error('获取接口日志失败:', error);
    res.status(500).json({ message: '获取接口日志失败' });
  }
});

// 获取单条日志详情（含请求报文和响应报文）
router.get('/logs/:id', authenticateToken, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `SELECT l.*, c.api_name, c.base_url, c.endpoint
       FROM api_call_logs l
       LEFT JOIN api_configs c ON l.api_config_id = c.id
       WHERE l.id = ?`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ message: '日志不存在' });
    res.json(rows[0]);
  } catch (error) {
    console.error('获取日志详情失败:', error);
    res.status(500).json({ message: '获取日志详情失败' });
  }
});

// 删除单条日志
router.delete('/logs/:id', authenticateToken, async (req, res) => {
  try {
    const [result] = await pool.execute('DELETE FROM api_call_logs WHERE id = ?', [req.params.id]);
    if (result.affectedRows === 0) return res.status(404).json({ message: '日志不存在' });
    res.json({ message: '删除成功' });
  } catch (error) {
    console.error('删除日志失败:', error);
    res.status(500).json({ message: '删除日志失败' });
  }
});

// 批量删除日志
router.delete('/logs', authenticateToken, async (req, res) => {
  try {
    const { ids } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ message: '请提供要删除的日志ID列表' });
    }
    const placeholders = ids.map(() => '?').join(',');
    const [result] = await pool.execute(`DELETE FROM api_call_logs WHERE id IN (${placeholders})`, ids);
    res.json({ message: `已删除 ${result.affectedRows} 条日志` });
  } catch (error) {
    console.error('批量删除日志失败:', error);
    res.status(500).json({ message: '批量删除失败' });
  }
});

module.exports = router;
