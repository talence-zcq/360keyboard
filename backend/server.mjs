import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createJobs, describe } from './jobs.mjs';
import { createRenderer } from './render.mjs';
import { ApiError, parseRenderRequest } from './uploads.mjs';

const JOB_PATH = /^\/api\/jobs\/([\da-f-]{36})(\/image)?$/;
const COMMON_HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

function sendJson(response, status, data, headers = {}) {
  const encoded = Buffer.from(JSON.stringify(data));
  response.writeHead(status, {
    ...COMMON_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'content-length': encoded.length,
    ...headers,
  });
  response.end(encoded);
}

function sendImage(response, image) {
  response.writeHead(200, {
    ...COMMON_HEADERS,
    'content-type': image.mimeType,
    'content-length': image.bytes.length,
  });
  response.end(image.bytes);
}

export function createKeyboardServer(renderer = createRenderer()) {
  const jobs = createJobs(renderer);
  return createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, async (request, response) => {
    try {
      const path = request.url.split('?')[0];
      const { method } = request;

      if (method === 'GET' && path === '/api/health') {
        return sendJson(response, 200, { status: 'ok', provider: renderer.provider });
      }
      if (method === 'POST' && path === '/api/render') {
        const input = await parseRenderRequest(request);
        return sendJson(response, 202, jobs.submit(input));
      }

      const match = method === 'GET' && JOB_PATH.exec(path);
      if (match) {
        const [, jobId, imagePath] = match;
        const job = jobs.get(jobId);
        if (!job) throw new ApiError(404, 'job_not_found', '生成任务已过期或不存在，请重新提交。');
        if (!imagePath) return sendJson(response, 200, describe(job));
        if (!job.image) throw new ApiError(409, 'image_unavailable', '此任务暂无可预览的图片。');
        return sendImage(response, job.image);
      }

      throw new ApiError(404, 'not_found', '找不到此接口。');
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof ApiError) {
        const headers = error.status === 413 ? { connection: 'close' } : {};
        return sendJson(response, error.status, { error: { code: error.code, message: error.message } }, headers);
      }
      console.error('Keyboard API request failed', { code: error?.code });
      return sendJson(response, 500, { error: { code: 'server_error', message: '服务器处理失败，请重试。' } });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 8787);
  const renderer = createRenderer();
  createKeyboardServer(renderer).listen(port, host, () => {
    console.log(`Keyboard API listening on http://${host}:${port} (${renderer.provider})`);
  });
}
