const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_BODY_BYTES = 4 * MAX_IMAGE_BYTES + 16 * 1024;
const IMAGE_ROLES = ['kit', 'keycaps', 'switches'];
const LABELS = { kit: '套件', keycaps: '键帽', switches: '轴体' };
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function imageMimeType(bytes) {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(PNG_SIGNATURE) && bytes.toString('ascii', 12, 16) === 'IHDR') {
    return 'image/png';
  }
  if (bytes.length >= 16 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 16 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
}

function readBody(request) {
  const tooLarge = () => new ApiError(413, 'body_too_large', '上传内容超出大小限制，请压缩图片后重试。');
  if (Number(request.headers['content-length']) > MAX_BODY_BYTES) {
    throw tooLarge();
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0;
        reject(tooLarge());
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function parseJson(body) {
  let data;
  try {
    data = JSON.parse(body.toString('utf8'));
  } catch {
    throw new ApiError(400, 'invalid_body', '无法读取上传内容。');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ApiError(400, 'invalid_body', '上传内容需要包含图片和搭配类型。');
  }
  return (key) => data[key];
}

async function parseMultipart(body, contentType) {
  let form;
  try {
    form = await new Response(body, { headers: { 'content-type': contentType } }).formData();
  } catch {
    throw new ApiError(400, 'invalid_body', '无法读取上传内容，请重新选择图片。');
  }
  return (key) => {
    const matches = form.getAll(key);
    if (matches.length > 1) {
      throw new ApiError(400, 'duplicate_field', `同一项只能上传一次（${LABELS[key] || '搭配类型'}）。`);
    }
    return matches[0];
  };
}

async function readImage(value, role) {
  const label = LABELS[role];
  const invalid = () => new ApiError(400, 'invalid_image', `${label}图片需要使用 JPG、PNG 或 WebP 格式。`);
  const tooLarge = () => new ApiError(413, 'image_too_large', `${label}图片需小于或等于 4 MB。`);
  let bytes;

  if (value && typeof value.arrayBuffer === 'function') {
    if (value.size > MAX_IMAGE_BYTES) throw tooLarge();
    bytes = Buffer.from(await value.arrayBuffer());
  } else if (typeof value?.base64 === 'string') {
    if (value.base64.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) throw tooLarge();
    bytes = Buffer.from(value.base64, 'base64');
    if (bytes.length > MAX_IMAGE_BYTES) throw tooLarge();
    if (bytes.toString('base64') !== value.base64) throw invalid();
  } else {
    throw invalid();
  }

  const mimeType = imageMimeType(bytes);
  if (!mimeType) throw invalid();
  return { bytes, mimeType, filename: `${role}.${EXTENSIONS[mimeType]}` };
}

export async function parseRenderRequest(request) {
  const contentType = request.headers['content-type'] || '';
  const mediaType = contentType.split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json' && mediaType !== 'multipart/form-data') {
    throw new ApiError(415, 'unsupported_content_type', '请使用图片上传或 JSON 接口。');
  }

  const body = await readBody(request);
  const get = mediaType === 'application/json' ? parseJson(body) : await parseMultipart(body, contentType);
  const mode = get('mode') ?? 'keycaps';
  if (mode !== 'keycaps' && mode !== 'switches') {
    throw new ApiError(400, 'invalid_mode', '请选择键帽搭配或轴体搭配。');
  }

  const images = {};
  for (const role of IMAGE_ROLES) {
    const value = get(role);
    if (value == null) {
      if (role === 'kit' || role === mode) {
        throw new ApiError(400, 'missing_image', `请上传${LABELS[role]}图片。`);
      }
      continue;
    }
    images[role] = await readImage(value, role);
  }

  if (mode === 'switches') return { mode, images: [images.kit, images.switches] };
  return { mode, images: [images.kit, images.keycaps, images.switches].filter(Boolean) };
}
