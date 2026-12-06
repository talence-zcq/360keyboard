const { API_BASE_URL } = require('../config');

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const POLL_INTERVAL_MS = 2000;
const JOB_WAIT_MS = 13 * 60 * 1000;
const NETWORK_ERROR = 'NETWORK_ERROR';
const origin = API_BASE_URL.replace(/\/+$/, '');

function renderError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function readFile(filePath, length) {
  return new Promise((resolve, reject) => {
    const options = {
      filePath,
      success: ({ data }) => resolve(data),
      fail: () => reject(new Error('读取图片失败，请重新选择。'))
    };
    if (length) options.length = length;
    wx.getFileSystemManager().readFile(options);
  });
}

function identifyImage(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { extension: 'jpg', mime: 'image/jpeg' };
  }
  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (pngSignature.every((byte, index) => byte === bytes[index])) {
    return { extension: 'png', mime: 'image/png' };
  }
  if (bytes.length >= 12 &&
      String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') {
    return { extension: 'webp', mime: 'image/webp' };
  }
  throw new Error('请选择 JPG、PNG 或 WebP 格式的图片。');
}

async function checkPhoto(file) {
  if (!(file.size > 0)) throw new Error('图片内容为空，请重新选择。');
  if (file.size > MAX_IMAGE_BYTES) throw new Error('单张图片最多 4 MB，请选择较小的图片。');
  identifyImage(await readFile(file.tempFilePath, Math.min(12, file.size)));
}

function asciiBytes(value) {
  const bytes = new Uint8Array(value.length);
  for (let index = 0; index < value.length; index += 1) {
    bytes[index] = value.charCodeAt(index);
  }
  return bytes;
}

async function makeMultipart(mode, photos) {
  const boundary = `keyboard-upload-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const parts = [asciiBytes(`--${boundary}\r\nContent-Disposition: form-data; name="mode"\r\n\r\n${mode}\r\n`)];
  const fields = mode === 'switches' ? ['kit', 'switches'] : ['kit', 'keycaps', 'switches'];

  for (const field of fields) {
    if (!photos[field]) continue;
    const buffer = await readFile(photos[field]);
    if (buffer.byteLength > MAX_IMAGE_BYTES) throw new Error('单张图片最多 4 MB。');
    const { extension, mime } = identifyImage(buffer);
    parts.push(asciiBytes(
      `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${field}.${extension}"\r\n` +
      `Content-Type: ${mime}\r\n\r\n`
    ), new Uint8Array(buffer), asciiBytes('\r\n'));
  }

  parts.push(asciiBytes(`--${boundary}--\r\n`));
  const data = new Uint8Array(parts.reduce((length, part) => length + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    data.set(part, offset);
    offset += part.byteLength;
  }
  return { contentType: `multipart/form-data; boundary=${boundary}`, data: data.buffer };
}

function request(path, options) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${origin}${path}`,
      timeout: 15000,
      ...options,
      success: ({ statusCode, data }) => {
        if (statusCode >= 200 && statusCode < 300 && data && typeof data === 'object') {
          resolve(data);
          return;
        }
        const error = data && data.error;
        reject(renderError(error && error.message || `服务请求失败（${statusCode}）。`, error && error.code));
      },
      fail: () => reject(renderError('无法连接生成服务，请检查网络或服务地址。', NETWORK_ERROR))
    });
  });
}

async function createRender(mode, photos) {
  const { contentType, data } = await makeMultipart(mode, photos);
  const job = await request('/api/render', {
    method: 'POST',
    timeout: 55000,
    header: { 'content-type': contentType },
    data
  });
  if (!job.jobId || typeof job.jobId !== 'string') throw new Error('生成服务未返回任务编号。');
  return job;
}

function downloadResult(path) {
  if (typeof path !== 'string' || !/^\/api\/jobs\/[\w-]+\/image$/.test(path)) {
    return Promise.reject(new Error('生成服务未返回有效的结果地址。'));
  }
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: `${origin}${path}`,
      success: ({ statusCode, tempFilePath }) => {
        if (statusCode === 200 && tempFilePath) {
          resolve(tempFilePath);
        } else {
          reject(new Error(`下载效果图失败（${statusCode}）。`));
        }
      },
      fail: () => reject(new Error('下载效果图失败，请检查网络后重试。'))
    });
  });
}

async function waitForRender(jobId, { isActive, onStatus }) {
  const deadline = Date.now() + JOB_WAIT_MS;
  let connectionFailures = 0;
  while (isActive() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    if (!isActive()) return null;

    let job;
    try {
      job = await request(`/api/jobs/${encodeURIComponent(jobId)}`);
      connectionFailures = 0;
    } catch (error) {
      if (error.code !== NETWORK_ERROR || ++connectionFailures > 3) throw error;
      onStatus('reconnecting');
      continue;
    }
    if (!isActive()) return null;
    onStatus(job.status);
    if (job.status === 'succeeded') return downloadResult(job.result && job.result.imageUrl);
    if (job.status === 'failed') throw new Error(job.error && job.error.message || '生成失败，请重试。');
    if (job.status !== 'queued' && job.status !== 'running') {
      throw new Error('生成服务返回了未知任务状态。');
    }
  }
  if (isActive()) throw new Error('等待生成超时，请稍后再试。');
  return null;
}

module.exports = { checkPhoto, createRender, waitForRender };
