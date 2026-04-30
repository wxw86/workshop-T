console.log('=== 测试开始 ===');
try {
  const express = require('express');
  console.log('express 加载成功');
} catch(e) {
  console.error('express 错误:', e.message);
}
console.log('=== 测试结束 ===');
