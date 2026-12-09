import path from 'node:path';
import { readFile, stat } from 'node:fs/promises';

const mimeTypes = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };
const unavailable = () => Object.assign(new Error('此商品的图片文件暂不可用。'), { statusCode: 404 });

export function createKnowledgeMedia(dataDirectory) {
  const directory = path.join(dataDirectory, 'knowledge-media');
  let pending;
  async function find(document, chunk) {
    if (!Number.isSafeInteger(chunk?.product_index)) return [];
    pending ??= readFile(path.join(directory, 'index.json'), 'utf8').then(text => {
      const manifest = JSON.parse(text);
      if (manifest.version !== 1) throw new Error('商品图片索引版本无效。');
      return manifest.documents;
    }).catch(error => {
      pending = undefined;
      if (error.code === 'ENOENT') return {};
      throw error;
    });
    const documents = await pending;
    const product = documents[document.sha256]?.[chunk.product_index];
    if (!product || product.model !== chunk.product_model || product.code !== chunk.product_code) return [];
    return product.images;
  }

  async function locate(image) {
    const match = /^([a-f0-9]{64})\.(jpg|png|gif|webp|avif)$/.exec(image?.file || '');
    if (!match) throw unavailable();
    const file = path.join(directory, 'images', match[1].slice(0, 2), match[0]);
    try {
      const info = await stat(file);
      if (!info.isFile() || !info.size || info.size > 30 * 1024 * 1024) throw unavailable();
      return file;
    } catch (error) {
      if (error.code === 'ENOENT') throw unavailable();
      throw error;
    }
  }
  async function read(image) {
    const file = await locate(image);
    return { bytes: await readFile(file), contentType: mimeTypes[path.extname(file).slice(1)], fileName: path.basename(file) };
  }
  return { find, read, locate };
}
