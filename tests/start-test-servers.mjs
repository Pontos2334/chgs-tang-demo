import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = mkdtempSync(join(tmpdir(), 'chgs-ux-e2e-'));
const database = join(root, 'app.db');
const uploads = join(root, 'uploads');
mkdirSync(uploads);
const db = new DatabaseSync(database);
db.exec(readFileSync(new URL('../backend/data/schema.sql', import.meta.url), 'utf8'));
db.prepare('INSERT INTO figures (id,cbdb_pid,name,pinyin,birth_year,death_year,index_year,dynasty,intro) VALUES (?,?,?,?,?,?,?,?,?)').run(1,1001,'李白','Li Bai',701,762,730,'唐','测试人物：李白');
db.prepare('INSERT INTO figures (id,cbdb_pid,name,pinyin,birth_year,death_year,index_year,dynasty,intro) VALUES (?,?,?,?,?,?,?,?,?)').run(2,1002,'杜甫','Du Fu',712,770,745,'唐','测试人物：杜甫');
db.prepare('INSERT INTO figures (id,cbdb_pid,name,pinyin,birth_year,death_year,index_year,dynasty,intro) VALUES (?,?,?,?,?,?,?,?,?)').run(3,1003,'蘇軾','Su Shi',1037,1101,1070,'北宋','测试人物：苏轼');
db.prepare('INSERT INTO figures (id,cbdb_pid,name,pinyin,index_year,dynasty) VALUES (?,?,?,?,?,?)').run(4,1004,'白居易','Bai Juyi',820,'唐');
for (const [id, name, lat, lng, year, type] of [[1,'長安',34.26,108.94,742,'任職'],[1,'江陵',30.35,112.2,null,'活動'],[2,'成都',30.67,104.06,760,'任職'],[3,'杭州',30.25,120.16,1071,'任職']]) {
  db.prepare('INSERT INTO figure_addresses (figure_id,addr_name,lat,lng,year,addr_type) VALUES (?,?,?,?,?,?)').run(id,name,lat,lng,year,type);
}
for (const [from,to,type] of [[1,2,'交游'],[2,4,'赠诗'],[3,1,'仰慕']]) {
  db.prepare('INSERT INTO figure_relations (from_id,to_id,relation_type) VALUES (?,?,?)').run(from,to,type);
}
db.close();
const environment = { ...process.env, CHGS_DB_PATH: database, CHGS_UPLOADS_DIR: uploads, PORT: '4197', CHGS_FRONTEND_PORT: '4177', CHGS_API_TARGET: 'http://127.0.0.1:4197' };
const processes = [
  spawn(process.execPath, ['backend/server.js'], { stdio: 'inherit', env: environment }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--strictPort'], { stdio: 'inherit', env: environment }),
];
let closing = false;
function close(code = 0) {
  if (closing) return;
  closing = true;
  for (const child of processes) child.kill('SIGTERM');
  setTimeout(() => { rmSync(root, { recursive: true, force: true }); process.exit(code); }, 400).unref();
}
for (const child of processes) child.on('exit', code => { if (!closing) close(code || 1); });
process.on('SIGINT', () => close());
process.on('SIGTERM', () => close());
console.log('Isolated UX test data:', root);
