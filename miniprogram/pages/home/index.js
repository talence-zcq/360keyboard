const { checkPhoto, createRender, waitForRender } = require('../../utils/render');

const PHOTO_SLOTS = [
  { key: 'kit', label: '套件' },
  { key: 'keycaps', label: '键帽' },
  { key: 'switches', label: '轴体' }
];
const EMPTY_PHOTOS = { kit: '', keycaps: '', switches: '' };
const EMPTY_RESULTS = { keycaps: null, switches: null };
const STAGE_TEXT = {
  queued: '生成任务已提交，正在排队',
  running: '正在生成效果图',
  reconnecting: '正在重新连接生成服务',
  succeeded: '正在下载效果图'
};

Page({
  data: {
    slots: PHOTO_SLOTS,
    mode: 'keycaps',
    photos: { ...EMPTY_PHOTOS },
    results: { ...EMPTY_RESULTS },
    choosing: false,
    busy: false,
    statusText: '',
    error: ''
  },

  onUnload() {
    this.unloaded = true;
  },

  selectMode({ currentTarget: { dataset: { mode } } }) {
    if (this.data.busy || this.data.choosing || this.data.mode === mode) return;
    this.setData({ mode, error: '' });
  },

  choosePhoto({ currentTarget: { dataset: { slot } } }) {
    if (this.data.busy || this.data.choosing) return;
    this.setData({ choosing: true, error: '' });
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: async ({ tempFiles }) => {
        try {
          if (!tempFiles || tempFiles.length === 0) return;
          const file = tempFiles[0];
          await checkPhoto(file);
          if (!this.unloaded) this.updatePhoto(slot, file.tempFilePath);
        } catch (error) {
          if (!this.unloaded) this.setData({ error: error.message });
        } finally {
          if (!this.unloaded) this.setData({ choosing: false });
        }
      },
      fail: ({ errMsg }) => {
        if (this.unloaded) return;
        const error = (errMsg || '').includes('cancel') ? '' : '无法选择图片，请检查微信的相册或相机授权。';
        this.setData({ choosing: false, error });
      }
    });
  },

  updatePhoto(slot, filePath) {
    this.setData({
      [`photos.${slot}`]: filePath,
      results: { ...EMPTY_RESULTS },
      error: ''
    });
  },

  removePhoto({ currentTarget: { dataset: { slot } } }) {
    if (!this.data.busy && !this.data.choosing) this.updatePhoto(slot, '');
  },

  reset() {
    if (this.data.busy || this.data.choosing) return;
    this.setData({ photos: { ...EMPTY_PHOTOS }, results: { ...EMPTY_RESULTS }, error: '' });
  },

  async generate() {
    const { busy, choosing, mode, photos } = this.data;
    if (busy || choosing || !photos.kit || !photos[mode]) return;
    this.setData({ busy: true, statusText: '正在上传参考图', error: '' });
    try {
      const job = await createRender(mode, photos);
      if (this.unloaded) return;
      this.setData({ statusText: STAGE_TEXT.queued });
      const filePath = await waitForRender(job.jobId, {
        isActive: () => !this.unloaded,
        onStatus: (status) => {
          if (STAGE_TEXT[status]) this.setData({ statusText: STAGE_TEXT[status] });
        }
      });
      if (this.unloaded || !filePath) return;
      this.setData({
        [`results.${mode}`]: { filePath, demo: job.provider === 'demo' }
      }, () => {
        wx.pageScrollTo({ selector: '#render-result', duration: 220 });
      });
    } catch (error) {
      if (!this.unloaded) this.setData({ error: error.message || '生成失败，请重试。' });
    } finally {
      if (!this.unloaded) this.setData({ busy: false, statusText: '' });
    }
  },

  preview() {
    const result = this.data.results[this.data.mode];
    if (result) wx.previewImage({ current: result.filePath, urls: [result.filePath] });
  },

  resultImageError() {
    this.setData({ error: '效果图打开失败，请重新生成。' });
  }
});
