import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createRenderer } from '../render.mjs';
import { createKeyboardServer } from '../server.mjs';

const samplePng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGd8AAAAASUVORK5CYII=';
const sampleImage = new Blob([Buffer.from(samplePng, 'base64')], { type: 'image/png' });

async function serve(t, renderer) {
  const server = createKeyboardServer(renderer).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

async function waitForJob(origin, jobId) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await fetch(`${origin}/api/jobs/${jobId}`);
    assert.equal(response.status, 200);
    const job = await response.json();
    if (job.status === 'succeeded' || job.status === 'failed') return job;
    await delay(20);
  }
  assert.fail('Render job did not complete');
}

function multipart(mode, roles) {
  const form = new FormData();
  form.set('mode', mode);
  for (const role of roles) form.set(role, sampleImage, 'photo.png');
  return form;
}

test('demo jobs return the appropriate JPEG sample and identify themselves as demo', async (t) => {
  const origin = await serve(t, createRenderer({}));
  assert.deepEqual(await (await fetch(`${origin}/api/health`)).json(), { status: 'ok', provider: 'demo' });

  for (const mode of ['keycaps', 'switches']) {
    const submission = await fetch(`${origin}/api/render`, { method: 'POST', body: multipart(mode, ['kit', mode]) });
    assert.equal(submission.status, 202);
    const { jobId, provider, status } = await submission.json();
    assert.equal(status, 'queued');
    assert.equal(provider, 'demo');
    const job = await waitForJob(origin, jobId);
    assert.equal(job.status, 'succeeded');
    assert.equal(job.mode, mode);

    const image = await fetch(`${origin}${job.result.imageUrl}`);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/jpeg');
    const fixture = await readFile(new URL(`../fixtures/sample-${mode}.jpg`, import.meta.url));
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), fixture);
  }
});

test('live jobs submit ordered images and use the shared Skill prompts', async (t) => {
  const fixture = await readFile(new URL('../fixtures/sample-keycaps.jpg', import.meta.url));
  const calls = [];
  const renderer = createRenderer({ OPENAI_API_KEY: 'test-key', OPENAI_BASE_URL: 'https://image.example/v1/' }, async (url, options) => {
    calls.push({ url, options });
    return Response.json({ data: [{ b64_json: fixture.toString('base64') }] });
  });
  const origin = await serve(t, renderer);
  const jobs = [
    { mode: 'keycaps', roles: ['switches', 'kit', 'keycaps'], expected: ['kit', 'keycaps', 'switches'] },
    { mode: 'keycaps', roles: ['keycaps', 'kit'], expected: ['kit', 'keycaps'] },
    { mode: 'switches', roles: ['keycaps', 'switches', 'kit'], expected: ['kit', 'switches'] },
  ];

  for (const { mode, roles, expected } of jobs) {
    const upload = await fetch(`${origin}/api/render`, { method: 'POST', body: multipart(mode, roles) });
    assert.equal(upload.status, 202);
    const { jobId, provider } = await upload.json();
    assert.equal(provider, 'openai');
    assert.equal((await waitForJob(origin, jobId)).status, 'succeeded');

    const { url, options } = calls.shift();
    assert.equal(url, 'https://image.example/v1/images/edits');
    assert.equal(options.headers.authorization, 'Bearer test-key');
    assert.equal(options.body.get('model'), 'gpt-image-2');
    assert.equal(options.body.has('input_fidelity'), false);
    assert.deepEqual(options.body.getAll('image[]').map(({ name }) => name), expected.map((role) => `${role}.png`));

    const reference = await readFile(new URL(`../../skills/keyboard-compositor/references/${mode}.txt`, import.meta.url), 'utf8');
    const prompt = options.body.get('prompt');
    assert.ok(prompt.startsWith(reference.split('\n')[0].trim()));
    assert.ok(!prompt.includes('{{SWITCH_REFERENCE}}'));
    assert.equal(prompt.includes('Image 3 is the switch reference'), expected.length === 3);
  }
});

test('Ark jobs send ordered data URLs and keep the AI watermark enabled', async (t) => {
  const keycaps = await readFile(new URL('../fixtures/sample-keycaps.jpg', import.meta.url));
  const switches = await readFile(new URL('../fixtures/sample-switches.jpg', import.meta.url));
  let request;
  const renderer = createRenderer({ ARK_API_KEY: 'ark-key', OPENAI_API_KEY: 'unused-key' }, async (url, options) => {
    request = { url, options };
    return Response.json({ data: [{ b64_json: keycaps.toString('base64') }] });
  });
  const origin = await serve(t, renderer);
  const form = multipart('keycaps', ['kit']);
  form.set('switches', new Blob([switches], { type: 'image/jpeg' }), 'switches.jpg');
  form.set('keycaps', new Blob([keycaps], { type: 'image/jpeg' }), 'keycaps.jpg');

  const response = await fetch(`${origin}/api/render`, { method: 'POST', body: form });
  assert.equal(response.status, 202);
  const { jobId, provider } = await response.json();
  assert.equal(provider, 'ark');
  assert.equal((await waitForJob(origin, jobId)).status, 'succeeded');

  const { url, options } = request;
  const body = JSON.parse(options.body);
  assert.equal(url, 'https://ark.cn-beijing.volces.com/api/v3/images/generations');
  assert.equal(options.headers.authorization, 'Bearer ark-key');
  assert.equal(options.headers['content-type'], 'application/json');
  assert.equal(body.model, 'doubao-seedream-5-5-261028');
  assert.equal(body.response_format, 'b64_json');
  assert.equal(body.output_format, 'jpeg');
  assert.equal(body.watermark, true);
  assert.ok(body.prompt.includes('Image 3 is the switch reference'));
  assert.deepEqual(body.image, [
    `data:image/png;base64,${samplePng}`,
    `data:image/jpeg;base64,${keycaps.toString('base64')}`,
    `data:image/jpeg;base64,${switches.toString('base64')}`,
  ]);
});

test('invalid upload fields do not start a generation job', async (t) => {
  const origin = await serve(t, { provider: 'demo', generate: () => assert.fail('Invalid upload queued') });
  const invalid = await fetch(`${origin}/api/render`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'switches', kit: { base64: samplePng }, switches: { base64: 'bm90IGFuIGltYWdl' } }),
  });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, 'invalid_image');

  const missing = await fetch(`${origin}/api/render`, { method: 'POST', body: multipart('switches', ['kit', 'keycaps']) });
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).error.code, 'missing_image');

  const form = multipart('keycaps', ['kit', 'keycaps']);
  form.append('kit', sampleImage, 'second.png');
  const duplicate = await fetch(`${origin}/api/render`, { method: 'POST', body: form });
  assert.equal(duplicate.status, 400);
  assert.equal((await duplicate.json()).error.code, 'duplicate_field');
});
