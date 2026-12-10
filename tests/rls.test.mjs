// Tests the schema, hybrid search and Row Level Security isolation between two users.
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { readFileSync } from "node:fs";

const db = new PGlite({ extensions: { vector } });
const A = "11111111-1111-1111-1111-111111111111", B = "22222222-2222-2222-2222-222222222222";

// --- Minimal stand-in for Supabase's auth schema and roles ---
await db.exec(`
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema auth to authenticated;
  grant execute on function auth.uid() to authenticated;
  insert into auth.users values ('${A}'), ('${B}');
`);
// No extra grants here: schema.sql must give the "authenticated" role its own permissions,
// like a new Supabase project where tables are not exposed automatically.
await db.exec(readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8"));
console.log("schema applied ✓ (twice-safe check next)");
await db.exec(readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8"));
console.log("schema re-applied without errors ✓");

// deterministic 768-d unit vectors: one-hot-ish
const vec = (k) => { const v = new Array(768).fill(0); v[k % 768] = 1; v[(k*7+3) % 768] = 0.5; const n=Math.hypot(...v); return `[${v.map(x=>x/n).join(",")}]`; };

await db.query(`insert into law_sections (act, section_no, title, content, embedding) values
  ('PPC','379','Punishment for theft','Whoever commits theft shall be punished with imprisonment up to three years', $1),
  ('PPC','380','Theft in dwelling house','Theft in any building used as human dwelling', $2),
  ('QSO','38','Confession to police officer not to be proved','No confession made to a police officer shall be proved', $3)`,
  [vec(1), vec(2), vec(3)]);

// --- act as user A ---
const as = async (uid) => { await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`); };
await as(A);
const caseA = (await db.query(`insert into cases (title, raw_text, status) values ('A case','text','ready') returning id, user_id`)).rows[0];
console.log("A inserted case, user_id defaulted to auth.uid():", caseA.user_id === A ? "✓" : "✗ " + caseA.user_id);
await db.query(`insert into case_chunks (case_id, chunk_index, content, embedding) values ($1, 0, 'The recovery memo is witnessed by police constables only', $2)`, [caseA.id, vec(10)]);
const trialA = (await db.query(`insert into trials (case_id, user_side) values ($1,'defense') returning id`, [caseA.id])).rows[0];
await db.query(`insert into messages (trial_id, role, phase, content) values ($1,'user','opening','hello')`, [trialA.id]);
const obj = (await db.query(`insert into objections (trial_id, raised_by, ground, reason) values ($1,'opposing','misstates_facts','because') returning id`, [trialA.id])).rows[0];
console.log("objection id is integer:", typeof obj.id === "number" ? "✓" : obj.id);

// law readable, hybrid search works
const law = await db.query(`select act, section_no, round(similarity::numeric,3) sim, round(score::numeric,4) score from match_law_sections($1, 'theft or dwelling', 3, null)`, [vec(2)]);
console.log("match_law_sections:", JSON.stringify(law.rows));
const lawQso = await db.query(`select act, section_no from match_law_sections($1, 'confession or police', 3, 'QSO')`, [vec(1)]);
console.log("act filter QSO:", JSON.stringify(lawQso.rows));
const empty = await db.query(`select count(*)::int n from match_law_sections($1, '', 3, null)`, [vec(1)]);
console.log("empty keyword query still returns vector hits:", empty.rows[0].n);
const chunksA = await db.query(`select chunk_index, round(similarity::numeric,3) sim from match_case_chunks($1, 'recovery or witnessed', $2, 3)`, [vec(10), caseA.id]);
console.log("A searches own case:", JSON.stringify(chunksA.rows));
let denied = false;
try { await db.query(`insert into law_sections (act, section_no, title, content) values ('PPC','999','x','y')`); } catch { denied = true; }
console.log("user cannot write law library:", denied ? "✓" : "✗");

// --- act as user B ---
await as(B);
const seenCases = (await db.query(`select count(*)::int n from cases`)).rows[0].n;
const seenTrials = (await db.query(`select count(*)::int n from trials`)).rows[0].n;
const seenMsgs = (await db.query(`select count(*)::int n from messages`)).rows[0].n;
const leak = await db.query(`select count(*)::int n from match_case_chunks($1, 'recovery', $2, 3)`, [vec(10), caseA.id]);
console.log(`B sees A's data → cases:${seenCases} trials:${seenTrials} messages:${seenMsgs} chunks via search:${leak.rows[0].n}`, (seenCases+seenTrials+seenMsgs+leak.rows[0].n)===0 ? "✓ isolated" : "✗ LEAK");
let blocked = false;
try { await db.query(`insert into cases (user_id, title, raw_text) values ($1, 'spoof', 'x')`, [A]); } catch { blocked = true; }
console.log("B cannot insert rows as A:", blocked ? "✓" : "✗");
const upd = await db.query(`update objections set ruling='sustained' where id=$1 returning id`, [obj.id]);
console.log("B cannot rule on A's objection:", upd.rows.length === 0 ? "✓" : "✗");
console.log("B can read law library:", (await db.query(`select count(*)::int n from law_sections`)).rows[0].n === 3 ? "✓" : "✗");
