// Every table and column of the first file must be the same in the second; only new ones may appear. node compare-data.mjs <live> <staged>
import { open } from "./lib/db.mjs";
const [, , a, b] = process.argv;
const db=await open(b,{access_mode:"READ_ONLY",memory_limit:"3GB",threads:"4"});await db.run(`ATTACH '${a}' AS old (READ_ONLY)`);
const cols=async(c)=>{const m=new Map();for(const r of await db.rows(`SELECT table_name t,column_name c FROM duckdb_columns() WHERE database_name=${c} AND NOT internal ORDER BY 1,column_index`))(m.get(r.t)??m.set(r.t,[]).get(r.t)).push(r.c);return m};
const O=await cols("'old'"),N=await cols("current_database()");let bad=0,n=0;const added=[];
for(const [t,c] of O){const now=N.get(t);if(!now||c.some(x=>!now.includes(x))){bad++;console.log("LOST",t);continue}
 const l=c.map(x=>`"${x}"`).join(",");const q=(s)=>`SELECT count(*)::BIGINT n, sum(hash(${l})::HUGEINT)::VARCHAR h FROM ${s}"${t}"`;const x=(await db.rows(q("old.")))[0],y=(await db.rows(q("")))[0];n++;if(x.n!==y.n||x.h!==y.h){bad++;console.log("MOVED",t,x.n,y.n)}
 const plus=now.filter(z=>!c.includes(z));if(plus.length)added.push(`${t}: ${plus.join(", ")}`)}
for(const t of N.keys())if(!O.has(t))added.push("new table "+t);console.log(`${n} tables compared, ${bad} moved\nadded: ${added.join(" | ")}`);db.close();process.exit(bad?1:0);
