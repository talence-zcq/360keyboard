import { randomUUID } from 'node:crypto';
import { ApiError } from './uploads.mjs';

const CONCURRENCY = 2;
const MAX_WAITING = 4;
const MAX_RECORDS = 24;
const RESULT_TTL_MS = 15 * 60_000;

export function createJobs({ provider, generate }) {
  const jobs = new Map();
  const waiting = [];
  let running = 0;

  function startWaitingJobs() {
    while (running < CONCURRENCY && waiting.length) {
      const { job, input } = waiting.shift();
      running += 1;
      job.status = 'running';

      Promise.resolve().then(() => generate(input)).then((image) => {
        job.image = image;
        job.status = 'succeeded';
      }).catch((error) => {
        job.status = 'failed';
        if (error instanceof ApiError) {
          job.error = { code: error.code, message: error.message };
        } else {
          console.error('Image job failed', { jobId: job.jobId, code: error?.code });
          job.error = { code: 'generation_failed', message: '图片生成失败，请重试。' };
        }
      }).finally(() => {
        job.expiration = setTimeout(() => jobs.delete(job.jobId), RESULT_TTL_MS);
        job.expiration.unref();
        running -= 1;
        startWaitingJobs();
      });
    }
  }

  function submit(input) {
    if (waiting.length >= MAX_WAITING) {
      throw new ApiError(503, 'queue_full', '当前生成任务较多，请稍后重试。');
    }
    if (jobs.size >= MAX_RECORDS) {
      // Only remove completed jobs. The record limit exceeds the active plus waiting limits.
      const oldest = [...jobs.values()].find((job) => job.expiration);
      clearTimeout(oldest.expiration);
      jobs.delete(oldest.jobId);
    }

    const job = { jobId: randomUUID(), status: 'queued', mode: input.mode, provider };
    jobs.set(job.jobId, job);
    waiting.push({ job, input });
    const accepted = describe(job);
    startWaitingJobs();
    return accepted;
  }

  return { submit, get: (jobId) => jobs.get(jobId) };
}

export function describe({ jobId, status, mode, provider, error }) {
  const data = { jobId, status, mode, provider };
  if (status === 'succeeded') data.result = { imageUrl: `/api/jobs/${jobId}/image` };
  if (status === 'failed') data.error = error;
  return data;
}
