/**
 * PDF 解析脚本 - 使用 pdftotext 命令行工具
 * 需要先安装 poppler-utils (Linux) 或 pdftotext (Windows)
 * 
 * Windows 安装方式：
 * 1. 下载：https://github.com/oschwartz10612/poppler-windows/releases
 * 2. 解压并添加到系统 PATH
 * 
 * 或使用在线转换服务
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

function parsePDF(pdfPath) {
    try {
        // 检查文件是否存在
        if (!fs.existsSync(pdfPath)) {
            console.error('文件不存在:', pdfPath);
            return null;
        }

        // 尝试使用 pdftotext 命令
        const outputPath = pdfPath + '.txt';
        const pdftotextPath = 'e:\\工作台应用-T\\poppler\\poppler-24.08.0\\Library\\bin\\pdftotext.exe';
        execSync(`"${pdftotextPath}" "${pdfPath}" "${outputPath}"`, { stdio: 'ignore' });
        
        if (fs.existsSync(outputPath)) {
            const text = fs.readFileSync(outputPath, 'utf-8');
            fs.unlinkSync(outputPath); // 删除临时文件
            return text;
        }
    } catch (e) {
        console.error('解析失败:', e.message);
    }
    return null;
}

// 主函数
const pdfFile = process.argv[2];
if (!pdfFile) {
    console.log('用法: node parse-pdf.js <pdf文件路径>');
    process.exit(1);
}

const text = parsePDF(pdfFile);
if (text) {
    console.log('=== PDF 内容 ===');
    console.log(text);
    console.log('=== 结束 ===');
} else {
    console.log('无法解析 PDF，请安装 pdftotext 工具');
    console.log('Windows 下载: https://github.com/oschwartz10612/poppler-windows/releases');
}
