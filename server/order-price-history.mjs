import { readFileSync } from 'node:fs';
import path from 'node:path';

export function createOrderPriceLookup(directory) {
  let index;
  return function orderPrices(product) {
    if (!index) {
      try { index = JSON.parse(readFileSync(path.join(directory, 'order-prices.json'), 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; index = {}; }
    }
    const rows = index[product.code];
    if (!Array.isArray(rows)) return [];
    return rows.filter(row => row.model === product.model).map(({ id, choices, date, price, row, spec, color, source }) => ({
      id, choices, date, price, row, spec, color,
      reference: path.basename(source).match(/[A-Z]{1,8}[- ]?20\d{6}/i)?.[0] || '',
    }))
      .sort((a, b) => b.date.localeCompare(a.date) || b.row - a.row);
  };
}
