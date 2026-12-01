import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fail, ids } from './input.js';

export const maxCommentImageBytes = 8 * 1024 * 1024;
export const maxCommentImages = 6;

const imageFormats = [
  {mime: 'image/png', ext: 'png', match: bytes => bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a},
  {mime: 'image/jpeg', ext: 'jpg', match: bytes => bytes.length >= 3 &&
    bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff},
  {mime: 'image/gif', ext: 'gif', match: bytes => bytes.length >= 6 &&
    (bytes.subarray(0, 6).toString('ascii') === 'GIF87a' || bytes.subarray(0, 6).toString('ascii') === 'GIF89a')},
  {mime: 'image/webp', ext: 'webp', match: bytes => bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'},
];

export function detectImageFormat(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) return null;
  return imageFormats.find(format => format.match(bytes)) ?? null;
}

function sanitizeImageName(raw, ext) {
  const cleaned = typeof raw === 'string'
    ? raw.replace(/[\x00-\x1f/\\<>:"|?*]+/g, ' ').trim().slice(0, 120)
    : '';
  return cleaned || `图片.${ext}`;
}

export function createCommentImages(store, dataDir) {
  const dir = join(dataDir, 'comment-images');
  mkdirSync(dir, {recursive: true, mode: 0o700});
  const imageUrl = (taskId, id) => `/api/tasks/${taskId}/comment-images/${id}`;
  const publicMeta = record => ({
    id: record.id,
    name: record.name,
    mime: record.mime,
    ext: record.ext,
    size: record.size,
    url: imageUrl(record.taskId, record.id),
  });

  async function upload(taskId, name, bytes, actor) {
    if (!store.get('task', taskId)) fail('任务不存在', 404);
    if (!Buffer.isBuffer(bytes) || !bytes.length) fail('图片内容不能为空');
    if (bytes.length > maxCommentImageBytes) fail('单张图片不能超过 8 MB', 413);
    const format = detectImageFormat(bytes);
    if (!format) fail('仅支持 PNG、JPG、GIF 或 WebP 图片', 415);
    const id = randomUUID();
    const record = {
      id,
      taskId,
      name: sanitizeImageName(name, format.ext),
      mime: format.mime,
      ext: format.ext,
      size: bytes.length,
      commentId: null,
      uploadedBy: actor ? 'user:' + actor.id : 'operator:local',
      createdAt: new Date().toISOString(),
    };
    await writeFile(join(dir, `${id}.${format.ext}`), bytes, {mode: 0o600});
    store.tx(() => store.put('comment-image', record));
    return publicMeta(record);
  }

  function resolveForComment(taskId, imageIds) {
    const list = ids(imageIds ?? [], '评论图片', maxCommentImages);
    const unique = [...new Set(list)];
    return unique.map(id => {
      const record = store.get('comment-image', id);
      if (!record || record.taskId !== taskId) fail('评论图片不存在或不属于当前任务', 404);
      if (record.commentId) fail('评论图片已关联到其他评论', 409);
      return publicMeta(record);
    });
  }

  function attachToComment(taskId, commentId, imageIds) {
    for (const id of new Set(imageIds ?? [])) {
      const record = store.get('comment-image', id);
      if (!record || record.taskId !== taskId) continue;
      store.put('comment-image', {...record, commentId});
    }
  }

  async function read(taskId, imageId) {
    const record = store.get('comment-image', imageId);
    if (!record || record.taskId !== taskId) fail('评论图片不存在', 404);
    try {
      const bytes = await readFile(join(dir, `${record.id}.${record.ext}`));
      return {...publicMeta(record), bytes};
    } catch (error) {
      if (error.code === 'ENOENT') fail('评论图片文件已丢失', 404);
      throw error;
    }
  }

  async function stageForRun(taskId, cwd) {
    if (!taskId || !cwd) return [];
    const comments = store.list('comment').filter(comment => comment.taskId === taskId && comment.images?.length);
    const images = comments.flatMap(comment => comment.images);
    if (!images.length) return [];
    const targetDir = join(cwd, '.office-inputs', 'comment-images');
    await mkdir(targetDir, {recursive: true, mode: 0o700});
    const staged = [];
    for (const image of images) {
      const record = store.get('comment-image', image.id);
      if (!record) continue;
      const filename = `${record.id}.${record.ext}`;
      try {
        await copyFile(join(dir, filename), join(targetDir, filename));
        staged.push(`.office-inputs/comment-images/${filename}`);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    return staged;
  }

  return {upload, resolveForComment, attachToComment, read, stageForRun};
}
