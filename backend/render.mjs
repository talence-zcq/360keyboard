import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { ApiError, imageMimeType } from './uploads.mjs';

const SWITCH_REFERENCE = '{{SWITCH_REFERENCE}}';
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const OPENAI_BASE_URL = 'https://api.openai.com/v1';
const ARK_IMAGE_URL = 'https://ark.cn-beijing.volces.com/api/v3/images/generations';

function readPrompt(mode) {
  const path = new URL(`../skills/keyboard-compositor/references/${mode}.txt`, import.meta.url);
  return readFileSync(path, 'utf8').trim();
}

function validateOutput(bytes) {
  if (!bytes || bytes.length > MAX_OUTPUT_BYTES || imageMimeType(bytes) !== 'image/jpeg') {
    throw new ApiError(502, 'invalid_output', '图片服务返回的图片无法预览，请重试。');
  }
  return { bytes, mimeType: 'image/jpeg' };
}

function providerError(status) {
  if (status === 400 || status === 422) {
    return new ApiError(502, 'provider_rejected', '图片服务未接受此次生成，请检查参考图后重试。');
  }
  if (status === 429) {
    return new ApiError(503, 'provider_busy', '图片服务繁忙或额度已用完，请稍后重试。');
  }
  return new ApiError(502, 'provider_unavailable', '图片服务暂时不可用，请稍后重试。');
}

function openAIRequest(env) {
  const model = env.OPENAI_IMAGE_MODEL?.trim() || 'gpt-image-2';
  const baseUrl = (env.OPENAI_BASE_URL?.trim() || OPENAI_BASE_URL).replace(/\/+$/, '');
  const url = new URL(`${baseUrl}/images/edits`);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('OPENAI_BASE_URL must be an HTTP(S) API base URL without credentials, a query, or a fragment.');
  }
  return (prompt, images) => {
    const form = new FormData();
    form.set('model', model);
    form.set('prompt', prompt);
    form.set('size', '1536x1024');
    form.set('quality', 'medium');
    form.set('output_format', 'jpeg');
    form.set('output_compression', '88');
    for (const { bytes, mimeType, filename } of images) {
      form.append('image[]', new Blob([bytes], { type: mimeType }), filename);
    }
    return { url: url.href, body: form };
  };
}

function arkRequest(env) {
  const model = env.ARK_IMAGE_MODEL?.trim() || 'doubao-seedream-5-5-261028';
  return (prompt, images) => ({
    url: ARK_IMAGE_URL,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      prompt,
      image: images.map(({ bytes, mimeType }) => `data:${mimeType};base64,${bytes.toString('base64')}`),
      size: '1536x1024',
      output_format: 'jpeg',
      response_format: 'b64_json',
      watermark: true,
    }),
  });
}

export function createRenderer(env = process.env, fetchImage = fetch) {
  const arkKey = env.ARK_API_KEY?.trim();
  const apiKey = arkKey || env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    return {
      provider: 'demo',
      async generate({ mode }) {
        const fixture = new URL(`./fixtures/sample-${mode}.jpg`, import.meta.url);
        return validateOutput(await readFile(fixture));
      },
    };
  }

  const provider = arkKey ? 'ark' : 'openai';
  const buildRequest = arkKey ? arkRequest(env) : openAIRequest(env);
  const keycapsPrompt = readPrompt('keycaps');
  const switchesPrompt = readPrompt('switches');
  if (!keycapsPrompt.includes(SWITCH_REFERENCE) || !switchesPrompt) {
    throw new Error('The keyboard-compositor Skill has invalid reference prompts.');
  }

  return {
    provider,
    async generate({ mode, images }) {
      const switchReference = images.length === 3
        ? 'Image 3 is the switch reference. Use it only for the internal assembly. Installed keycaps should naturally hide the switches.'
        : 'No separate switch reference is supplied. Show the assembled case and keycaps.';
      const prompt = mode === 'switches' ? switchesPrompt : keycapsPrompt.replace(SWITCH_REFERENCE, switchReference);
      const { url, headers, body } = buildRequest(prompt, images);

      const signal = AbortSignal.timeout(240_000);
      let output;
      try {
        const response = await fetchImage(url, {
          method: 'POST',
          headers: { ...headers, authorization: `Bearer ${apiKey}` },
          body,
          signal,
          redirect: 'error',
        });
        if (!response.ok) {
          console.warn('Image generation failed', provider, response.status, response.headers.get('x-request-id') || '');
          await response.body?.cancel().catch(() => {});
          throw providerError(response.status);
        }
        output = await response.json();
      } catch (error) {
        if (error instanceof ApiError) throw error;
        if (signal.aborted) {
          throw new ApiError(504, 'provider_timeout', '图片生成超时，请重新提交。');
        }
        throw providerError();
      }

      const encoded = output?.data?.[0]?.b64_json;
      return validateOutput(typeof encoded === 'string' ? Buffer.from(encoded, 'base64') : undefined);
    },
  };
}
