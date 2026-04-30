const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/database');

const router = express.Router();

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

// 记录日志辅助函数
async function logOp(connection, operatorId, operatorName, opType, targetType, targetId, targetName, detail) {
  await connection.execute(
    'INSERT INTO operation_logs (operator_id, operator_name, op_type, target_type, target_id, target_name, op_detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [operatorId, operatorName, opType, targetType, targetId, targetName, detail]
  );
}

// 注册
router.post('/register', async (req, res) => {
  try {
    const { username, phone, password, email, fullName } = req.body;
    const hashedPassword = await bcrypt.hash(password, 10);
    await pool.execute(
      'INSERT INTO users (username, phone, password, email, full_name) VALUES (?, ?, ?, ?, ?)',
      [username, phone, hashedPassword, email || null, fullName || null]
    );
    res.status(201).json({ message: '注册成功' });
  } catch (error) { res.status(500).json({ message: '服务器错误' }); }
});

// 登录
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const [users] = await pool.execute('SELECT * FROM users WHERE username = ? OR phone = ?', [username, username]);
    if (users.length === 0) return res.status(401).json({ message: '用户名或密码错误' });
    const user = users[0];
    if (!user.is_active) return res.status(401).json({ message: '账户已被禁用' });
    
    const isValid = await bcrypt.compare(password, user.password);
    if (!isValid) return res.status(401).json({ message: '用户名或密码错误' });

    // 获取用户的所有角色ID
    const [roles] = await pool.execute('SELECT role_id FROM user_roles WHERE user_id = ?', [user.id]);
    const roleIds = roles.map(r => r.role_id);

    const token = jwt.sign(
      { userId: user.id, username: user.username, roleIds },
      process.env.JWT_SECRET || 'fallback_secret',
      { expiresIn: '24h' }
    );
    res.json({ token, user: { id: user.id, username: user.username, fullName: user.full_name } });
  } catch (error) { res.status(500).json({ message: '登录失败' }); }
});

// 获取用户权限 (聚合所有角色)
router.get('/user-permissions', authenticateToken, async (req, res) => {
  try {
    const { username, roleIds } = req.user;
    if (username === 'admin') {
      const [all] = await pool.execute('SELECT *, 0 as is_readonly FROM permissions');
      return res.json({ menus: all.filter(p=>p.type==='menu'), buttons: all.filter(p=>p.type==='button') });
    }
    if (!roleIds || roleIds.length === 0) return res.json({ menus: [], buttons: [] });

    const [perms] = await pool.execute(`
      SELECT DISTINCT p.id, p.name, p.code, p.type, p.parent_id, MIN(rp.is_readonly) as is_readonly
      FROM permissions p
      JOIN role_permissions rp ON p.id = rp.permission_id
      WHERE rp.role_id IN (${roleIds.join(',')})
      GROUP BY p.id
    `);
    res.json({ menus: perms.filter(p=>p.type==='menu'), buttons: perms.filter(p=>p.type==='button') });
  } catch (error) { res.status(500).json({ message: '获取权限失败' }); }
});

// 用户列表
router.get('/users', authenticateToken, async (req, res) => {
  const [users] = await pool.execute(`
    SELECT u.*, GROUP_CONCAT(r.name) as role_names, GROUP_CONCAT(r.id) as role_ids
    FROM users u
    LEFT JOIN user_roles ur ON u.id = ur.user_id
    LEFT JOIN roles r ON ur.role_id = r.id
    GROUP BY u.id
  `);
  res.json(users);
});

// 新增/更新用户 (支持多角色和必填项)
router.post('/users', authenticateToken, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { username, phone, password, fullName, email, expiryDate, roleIds, verificationCode } = req.body;
    if (!username || !phone || !password || !expiryDate || !roleIds || roleIds.length === 0 || !verificationCode) {
      return res.status(400).json({ message: '缺少必填项 (包含失效日期、角色、验证码)' });
    }
    await conn.beginTransaction();
    const hashedPassword = await bcrypt.hash(password, 10);
    const [result] = await conn.execute(
      'INSERT INTO users (username, phone, password, full_name, email, expiry_date, verification_code, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [username, phone, hashedPassword, fullName, email, expiryDate, verificationCode, req.user.userId]
    );
    const userId = result.insertId;
    for (let rid of roleIds) {
      await conn.execute('INSERT INTO user_roles (user_id, role_id, created_by) VALUES (?, ?, ?)', [userId, rid, req.user.userId]);
      await logOp(conn, req.user.userId, req.user.username, 'BIND', 'USER_ROLE', userId, username, `绑定角色ID: ${rid}`);
    }
    await conn.commit();
    res.json({ message: '创建用户成功' });
  } catch (e) { await conn.rollback(); res.status(500).json({ message: '创建失败' }); } finally { conn.release(); }
});

router.put('/users/:id', authenticateToken, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { fullName, email, expiryDate, isActive, roleIds, verificationCode } = req.body;
    if (!expiryDate || !roleIds || roleIds.length === 0 || !verificationCode) {
      return res.status(400).json({ message: '失效日期、角色、验证码为必填项' });
    }
    await conn.beginTransaction();
    await conn.execute(
      'UPDATE users SET full_name=?, email=?, expiry_date=?, is_active=?, verification_code=?, updated_by=? WHERE id=?',
      [fullName, email, expiryDate, isActive, verificationCode, req.user.userId, req.params.id]
    );
    // 更新角色：先删后加
    await conn.execute('DELETE FROM user_roles WHERE user_id = ?', [req.params.id]);
    for (let rid of roleIds) {
      await conn.execute('INSERT INTO user_roles (user_id, role_id, created_by) VALUES (?, ?, ?)', [req.params.id, rid, req.user.userId]);
    }
    await logOp(conn, req.user.userId, req.user.username, 'UPDATE_ROLES', 'USER_ROLE', req.params.id, '', `重置并绑定新角色列表: ${roleIds.join(',')}`);
    await conn.commit();
    res.json({ message: '更新成功' });
  } catch (e) { await conn.rollback(); res.status(500).json({ message: '更新失败' }); } finally { conn.release(); }
});

// 角色管理
router.get('/roles', authenticateToken, async (req, res) => {
  const [roles] = await pool.execute('SELECT * FROM roles');
  res.json(roles);
});

// 矩阵赋权 (绑定)
router.post('/permissions/matrix-assign', authenticateToken, async (req, res) => {
  const connection = await pool.getConnection();
  try {
    const { assignments } = req.body;
    await connection.beginTransaction();
    for (let item of assignments) {
      const [exists] = await connection.execute('SELECT id FROM role_permissions WHERE role_id=? AND permission_id=?', [item.roleId, item.permId]);
      if (exists.length === 0) {
        await connection.execute('INSERT INTO role_permissions (role_id, permission_id, is_readonly, created_by) VALUES (?, ?, ?, ?)', [item.roleId, item.permId, item.isReadonly?1:0, req.user.userId]);
        await logOp(connection, req.user.userId, req.user.username, 'BIND', 'ROLE_PERM', item.roleId, '', `关联权限ID: ${item.permId}`);
      }
    }
    await connection.commit();
    res.json({ message: '赋权成功' });
  } catch (e) { await connection.rollback(); res.status(500).json({ message: '失败' }); } finally { connection.release(); }
});

// 矩阵取消赋权 (解绑)
router.post('/permissions/matrix-unassign', authenticateToken, async (req, res) => {
  const connection = await pool.getConnection();
  try {
    const { assignments } = req.body;
    await connection.beginTransaction();
    for (let item of assignments) {
      await connection.execute('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [item.roleId, item.permId]);
      await logOp(connection, req.user.userId, req.user.username, 'UNBIND', 'ROLE_PERM', item.roleId, '', `取消关联权限ID: ${item.permId}`);
    }
    await connection.commit();
    res.json({ message: '取消关联成功' });
  } catch (e) { await connection.rollback(); res.status(500).json({ message: '失败' }); } finally { connection.release(); }
});

// 权限树/关联详情
router.get('/permissions', authenticateToken, async (req, res) => {
  const [perms] = await pool.execute('SELECT * FROM permissions ORDER BY parent_id, id');
  res.json(perms);
});

router.get('/permissions/:id/roles', authenticateToken, async (req, res) => {
  const [roles] = await pool.execute(`
    SELECT r.id, r.name, rp.is_readonly FROM roles r 
    JOIN role_permissions rp ON r.id = rp.role_id 
    WHERE rp.permission_id = ?`, [req.params.id]);
  for (let role of roles) {
    const [users] = await pool.execute('SELECT u.id, u.username, u.full_name FROM users u JOIN user_roles ur ON u.id=ur.user_id WHERE ur.role_id=?', [role.id]);
    role.users = users;
  }
  res.json(roles);
});

router.post('/permissions/role-mapping', authenticateToken, async (req, res) => {
  const { roleIds } = req.body;
  if (!roleIds || roleIds.length===0) return res.json({});
  const [rows] = await pool.execute(`SELECT role_id, permission_id FROM role_permissions WHERE role_id IN (${roleIds.join(',')})`);
  const mapping = {};
  rows.forEach(r => { if(!mapping[r.role_id]) mapping[r.role_id]=[]; mapping[r.role_id].push(r.permission_id); });
  res.json(mapping);
});

module.exports = router;
