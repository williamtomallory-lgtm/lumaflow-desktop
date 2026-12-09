import { createOrderPriceLookup } from './order-price-history.mjs';
import { orderTerms } from '../client/order-terms.mjs';
import path from 'node:path';
import { createOrderRegister } from './sales-order-register.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { createSalesOrderFiles } from './chat-office.mjs';
import { createKnowledgeMedia } from './knowledge-media.mjs';
import { productDetails } from './chat-product-search.mjs';

const fail = message => Object.assign(new Error(message), { statusCode: 400 });
const headerFields = ['customer', 'phone', 'project', 'location', 'seller', 'contact', 'complaint', 'address',
  'number', 'date', 'delivery', 'summaryNote', 'receiptNote', 'shipping', 'shippingNote', 'freightTerms', 'paymentTerms', 'warrantyTerms', 'deliveryTerms', 'terms'];
const clean = (value, limit = 180) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

export function createSalesOrderService(store) {
  const orderPrices = createOrderPriceLookup(store.dataDirectory);
  const media = createKnowledgeMedia(store.dataDirectory);
  const register = createOrderRegister(store.dataDirectory);
  function lookup(id) {
    const order = register.read(id);
    if (!order) throw Object.assign(Error('未找到订单。'), { statusCode: 404 });
    const { lines, ...publicOrder } = order;
    return publicOrder;
  }
  async function exportOrder(body) {
    if (!Array.isArray(body?.items) || !body.items.length || body.items.length > 50) {
      throw fail('请在订单中加入 1 至 50 条商品。');
    }
    const header = Object.fromEntries(headerFields.map(key => [key, clean(body.header?.[key] ?? orderTerms[key], key === 'terms' ? 800 : 180)]));
    header.date ||= new Intl.DateTimeFormat('sv-SE').format(new Date());
    delete header.number;
    for (const key of ['customer', 'seller']) {
      header[key] = header[key].normalize('NFKC').trim();
      if (!header[key] || header[key].length > 32 || /[<>:"/\\|?*\u0000-\u001f]/u.test(header[key])) throw fail('请填写客户名和业务员标识，各限32字且不能包含文件名特殊字符。');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(header.date) || !Number.isFinite(Date.parse(header.date)) || new Date(header.date).toISOString().slice(0,10) !== header.date) throw fail('订单日期无效。');
    const id = body.id ?? randomUUID(), version = body.version ?? 0;
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id) || !Number.isSafeInteger(version) || version < 0) throw fail('订单标识或版本无效。');
    const old = register.read(id);
    if (!old && version) throw fail('该订单不存在，请重新查询。');
    const fingerprint = createHash('sha256').update(JSON.stringify([header, body.items])).digest('hex');
    const render = async order => ({ id, number: order.number, version: order.version, files: await createSalesOrderFiles({
      header: order.header, items: order.lines, paymentDirectory: path.join(store.dataDirectory, 'order-payment')
    }) });
    const agentId = store.selectedAgent('wechat')?.id;
    const items = [];
    const documents = store.state.knowledge.filter(doc => doc.agent_id === agentId && !doc.customer_scope);
    for (const [index, item] of body.items.entries()) {
      const row = index + 1;
      const route = /^\/local\/knowledge\/(\d+)\/products\/(\d+)\/images\/(\d+)$/.exec(item?.imageRoute);
      const document = route && documents.find(doc => doc.id === Number(route[1]));
      const chunk = document?.chunks?.find(c => c.product_index === Number(route[2]));

      const qty = Number(item.quantity);
      const price = String(item.price ?? '').trim();
      if (!Number.isInteger(qty) || qty < 1 || qty > 99999 || !/^\d{1,7}(?:\.\d{1,2})?$/.test(price)) {
        throw fail('请核对第 ' + row + ' 条商品的数量和单价。');
      }
      const savedIndex = old?.items.findIndex(i => i.imageRoute === item.imageRoute && i.code === item.code && i.spec === item.spec && i.color === item.color);
      const prior = savedIndex >= 0 ? old.items[savedIndex] : null;
      const fields = { quantity: qty, price, location: clean(item.location), material: clean(item.material), power: clean(item.power), light: clean(item.light), note: clean(item.note) };
      if (prior && (!item.confirmedSaleId || (prior.confirmedSaleId === item.confirmedSaleId && Number(prior.price) === Number(price)))) {
        const line = old.lines[savedIndex];
        items.push({ ...line, ...fields, note: [fields.note, line.referencePhoto ? '图片为同型号参考' : ''].filter(Boolean).join('\n') });
        continue;
      }
      if (!chunk) throw fail('第 ' + row + ' 条商品已不可用，请重新选择。');
      const details = productDetails(document, chunk.product_index, documents);
      if (item.confirmedSaleId) {
        const sale = orderPrices({ code: chunk.product_code, model: chunk.product_model }).find(s => s.id === item.confirmedSaleId);
        const axes = details.options || [];
        const colorAxis = axes.findIndex(a => /^(?:灯体)?颜色$/u.test(a.name));
        const spec = sale && axes.flatMap((a,i) => i === colorAxis ? [] : [a.name + '：' + sale.choices[i]]).join(' / ');
        if (!sale || sale.choices.length !== axes.length || spec !== item.spec ||
            (colorAxis >= 0 && sale.choices[colorAxis] !== item.color) || sale.price !== Number(price)) {
          throw fail('第 ' + row + ' 条历史价格与所选配置不一致，请重新核对。');
        }
      }
      const candidateCode = clean(item.code, 60);
      const code = candidateCode && (candidateCode === chunk.product_code || details?.quotes.some(q => q.code === candidateCode)) ? candidateCode : '';
      let photo = (await media.find(document, chunk))[Number(route[3])];
      let referencePhoto = !code;
      if (code && code !== chunk.product_code) {
        referencePhoto = true;
        for (const source of documents) {
          const variant = source.chunks?.find(c => c.product_code === code && c.product_model === chunk.product_model);
          if (!variant) continue;
          const photos = await media.find(source, variant);
          if (!photos.length) continue;
          photo = photos.find(entry => entry.role === 'gallery') || photos[0];
          referencePhoto = false;
          break;
        }
      }
      const image = await media.locate(photo).catch(() => {
        throw fail('第 ' + row + ' 条商品的图片已不可用，请重新搜索后加入订单。');
      });
      const spec = clean(item.spec);
      items.push({
        model: clean(chunk.product_model) || clean(chunk.product_code),
        code,
        image: register.keepImage(image), referencePhoto, spec, color: clean(item.color), quantity: qty, price,
        location: clean(item.location), material: clean(item.material), power: clean(item.power),
        light: clean(item.light), note: [clean(item.note), referencePhoto ? '图片为同型号参考' : ''].filter(Boolean).join('\n'),
      });
    }
    return render(register.save(id, version, fingerprint, { header, items: body.items, lines: items }));
  }
  return { exportOrder, lookup, list: register.list, close: register.close };
}
