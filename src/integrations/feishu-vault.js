import {createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

// The key is stored separately from SQLite; neither it nor decrypted secrets are
// exposed in snapshots, audit events, prompts or runner environment variables.
export function createFeishuVault(directory) {
  const file=join(directory,'secrets','feishu.key');
  function key(create=false) {
    try { const value=readFileSync(file);if(value.length!==32)throw new Error('Invalid key');return value; }
    catch(error) {
      if(error.code!=='ENOENT'||!create)throw new Error('飞书凭据密钥不可用，请恢复 secrets/feishu.key');
      mkdirSync(join(directory,'secrets'),{recursive:true,mode:0o700});
      try {writeFileSync(file,randomBytes(32),{flag:'wx',mode:0o600});}catch(failure){if(failure.code!=='EEXIST')throw failure;}
      return key();
    }
  }
  return {
    seal(secret,id) {
      const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(true),iv);
      cipher.setAAD(Buffer.from(id));
      const value=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);
      return {iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),value:value.toString('base64')};
    },
    open(record,id) {
      try {
        const cipher=createDecipheriv('aes-256-gcm',key(),Buffer.from(record.iv,'base64'));
        cipher.setAAD(Buffer.from(id));cipher.setAuthTag(Buffer.from(record.tag,'base64'));
        return Buffer.concat([cipher.update(Buffer.from(record.value,'base64')),cipher.final()]).toString('utf8');
      }catch{throw new Error('飞书凭据无法解密，请检查密钥备份或重新填写 App Secret');}
    },
  };
}
