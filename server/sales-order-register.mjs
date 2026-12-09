import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, linkSync, unlinkSync, existsSync } from 'node:fs';
import path from 'node:path';

const conflict = () => Object.assign(Error('订单已在其他窗口修改，请从已开订单重新打开。'), { statusCode: 409 });

export function createOrderRegister(directory) {
  const db = new DatabaseSync(path.join(directory, 'sales-orders.sqlite'));
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS sales_orders (
      id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, customer_key TEXT NOT NULL, issue_date TEXT NOT NULL,
      sequence INTEGER NOT NULL, version INTEGER NOT NULL, updated INTEGER NOT NULL,
      fingerprint TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(customer_key,issue_date,sequence)
    );`);
  const find = db.prepare('SELECT * FROM sales_orders WHERE id=?');
  const next = db.prepare('SELECT coalesce(max(sequence),0)+1 AS seq FROM sales_orders WHERE customer_key=? AND issue_date=?');
  const photos = path.join(directory, 'sales-order-images');
  function keepImage(source) {
    mkdirSync(photos, { recursive: true });
    const bytes = readFileSync(source);
    const dest = path.join(photos, createHash('sha256').update(bytes).digest('hex') + '.img');
    if (!existsSync(dest)) {
      const temp = path.join(photos, randomUUID() + '.tmp');
      writeFileSync(temp, bytes);
      try { linkSync(temp, dest); } catch (err) { if (err.code !== 'EEXIST') throw err; }
      finally { unlinkSync(temp); }
    }
    return dest;
  }
  function read(id) {
    const row = find.get(id);
    if (!row) return null;
    return { id, number: row.number, version: row.version, ...JSON.parse(row.payload) };
  }
  function save(id, version, fingerprint, order) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const old = find.get(id);
      if (old?.fingerprint !== fingerprint) {
        if ((old?.version || 0) !== version) throw conflict();
        const header = order.header;
        const key = header.customer.normalize('NFKC').toLowerCase();
        let seq = old?.sequence ?? next.get(key, header.date).seq;
        let number = old?.number;
        if (!number) {
          const prefix = [header.customer, header.seller, header.date.replaceAll('-', '')].join('-');
          const exists = db.prepare('SELECT 1 FROM sales_orders WHERE number=?');
          do { number = prefix + (seq > 1 ? '-' + String(seq).padStart(2, '0') : ''); if (!exists.get(number)) break; seq++; } while (true);
        }
        const payload = JSON.stringify({ ...order, header: { ...header, number } });
        if (old) db.prepare('UPDATE sales_orders SET version=version+1,updated=?,fingerprint=?,payload=? WHERE id=?')
          .run(Date.now(), fingerprint, payload, id);
        else db.prepare('INSERT INTO sales_orders VALUES (?,?,?,?,?,?,?,?,?)')
          .run(id, number, key, header.date, seq, 1, Date.now(), fingerprint, payload);
      }
      const result = read(id);
      db.exec('COMMIT');
      return result;
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  function list(query) {
    return db.prepare('SELECT id,number,version,json_extract(payload,\'$.header.customer\') AS customer FROM sales_orders WHERE instr(lower(number),lower(?))>0 ORDER BY (number=? COLLATE NOCASE) DESC,updated DESC,rowid DESC LIMIT 100').all(query.trim(), query.trim());
  }
  return { read, save, list, keepImage, close: () => db.close() };
}
