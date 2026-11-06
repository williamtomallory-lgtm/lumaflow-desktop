import fs from 'node:fs/promises';
import path from 'node:path';
// Runtime events have their own bounded file: a phase update never rewrites the knowledge store.
export function createRuntimeJournal(dataDirectory){
  const file=path.join(dataDirectory,'runtime-events.jsonl');let rows=[],writes=0,tail=Promise.resolve();
  const ready=(async()=>{try{const handle=await fs.open(file,'r');try{const {size}=await handle.stat(),start=Math.max(0,size-512*1024),bytes=Buffer.alloc(size-start);await handle.read(bytes,0,bytes.length,start);const lines=bytes.toString('utf8').split('\n');if(start)lines.shift();rows=lines.filter(Boolean).flatMap(line=>{try{const row=JSON.parse(line);return typeof row.id==='string'&&Number.isFinite(row.time)?[row]:[];}catch{return [];}}).slice(-300);writes=rows.length;}finally{await handle.close();}}catch(error){if(error.code!=='ENOENT')throw error;}})();
  return {async read(){await ready;return rows.map(row=>({...row}));},append(entry){
    const job=tail.then(async()=>{await ready;await fs.mkdir(dataDirectory,{recursive:true});const next=[...rows,entry].slice(-300);
      if(++writes>=150){const temp=file+'.tmp';await fs.writeFile(temp,next.map(row=>JSON.stringify(row)).join('\n')+'\n',{mode:0o600});await fs.rename(temp,file);writes=0;}else await fs.appendFile(file,JSON.stringify(entry)+'\n',{mode:0o600});rows=next;return entry;
    });tail=job.catch(()=>{});return job;
  }};
}
