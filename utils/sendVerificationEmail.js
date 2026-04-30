// 模拟发送验证邮件的功能
// 在实际部署中，这里应该使用真实的邮件服务如 Nodemailer 或其他邮件API

async function sendVerificationEmail(email, code) {
  console.log(`模拟发送验证邮件到 ${email}，验证码为: ${code}`);
  // 实际邮件发送逻辑会在这里
  return true;
}

module.exports = { sendVerificationEmail };
