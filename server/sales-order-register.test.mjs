import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOrderRegister } from './sales-order-register.mjs';

test('开单编号按客户和日期分配；重试、修改及重启保留原号', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lf-order-register-'));
  let register = createOrderRegister(dir);
  const draft = { header: { customer:'测试', seller:'A', date:'2026-12-09' }, items:[], lines:[] };
  try {
    const first = register.save('one', 0, 'first', draft);
    assert.equal(first.number, '测试-A-20261209');
    assert.equal(register.save('one', 0, 'first', draft).version, 1);
    const second = register.save('two', 0, 'second', { ...draft, header:{...draft.header,seller:'B'} });
    assert.equal(second.number, '测试-B-20261209-02');
    const edit = register.save('one', 1, 'edit', {...draft,header:{...draft.header,project:'修改'}});
    assert.equal(edit.number, first.number);
    assert.equal(edit.version, 2);
    assert.throws(() => register.save('one', 1, 'stale', draft), {statusCode:409});
    register.close(); register = createOrderRegister(dir);
    assert.equal(register.list(first.number)[0].id, 'one');
    assert.equal(register.read('one').header.project, '修改');
    assert.equal(register.save('three',0,'tomorrow',{...draft,header:{...draft.header,date:'2026-12-10'}}).number,'测试-A-20261210');
  } finally { register.close(); rmSync(dir,{recursive:true,force:true}); }
});
