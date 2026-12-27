/** Runs the real migration on a real Postgres (PGlite) with small stand-ins for Supabase's auth and storage schemas. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { fromPrinted, fromRecording, LENGTH, QUARTER } from "../lib/ecg.ts";
import { pack, unpack } from "../lib/pack.ts";
import { safePath } from "../lib/paths.ts";
import { PREVIEW, previewOf } from "../lib/preview.ts";

const ANA = "11111111-1111-4111-8111-111111111111", BEN = "22222222-2222-4222-8222-222222222222";
const FOLDER = new URL("../../supabase/migrations/", import.meta.url);
const PREVIEW_SQL = "array_fill(0::smallint, array[500])";
const db = new PGlite();

/** Runs SQL as a signed-in person, or as a visitor when user is null. */
async function as(user: string | null, sql: string) {
  return db.transaction(async (t) => {
    await t.exec(`set local role ${user ? "authenticated" : "anon"}; set local request.jwt.claim.sub = '${user ?? ""}';`);
    return (await t.query<Record<string, unknown>>(sql));
  });
}
const refused = (user: string | null, sql: string) => assert.rejects(as(user, sql), /row-level security|permission denied/);
const count = async (user: string | null, table: string) => (await as(user, `select * from ${table}`)).rows.length;

before(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth; create schema storage;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets, name text);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:cardinality(string_to_array(name, '/')) - 1] $$;
    grant usage on schema auth, storage, public to anon, authenticated;
    grant all on storage.objects to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    insert into auth.users values ('${ANA}'), ('${BEN}');`);
  for (const f of readdirSync(FOLDER).filter((n) => n.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(f, FOLDER), "utf8"));
  for (const [user, name] of [[ANA, "Ana's ECG"], [BEN, "Ben's ECG"]]) {
    await as(user, `insert into ecgs (title, kind, preview) values ('${name.replace("'", "''")}', 'import', ${PREVIEW_SQL})`);
    await as(user, `insert into practice_answers (record, answer) values (7, 1)`);
    await as(user, `insert into storage.objects (bucket_id, name) values ('ecgs', '${user}/a.bin')`);
  }
});

test("every public table has row level security", async () => {
  const { rows } = await db.query<{ relname: string; relrowsecurity: boolean }>("select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'");
  assert.equal(rows.length, 2);
  for (const r of rows) assert.ok(r.relrowsecurity, r.relname);
});

test("a person sees only their own ECGs, answers and files", async () => {
  for (const [user, title] of [[ANA, "Ana's ECG"], [BEN, "Ben's ECG"]]) {
    assert.deepEqual((await as(user, "select title from ecgs")).rows, [{ title }]);
    assert.equal(await count(user, "practice_answers"), 1);
    assert.deepEqual((await as(user, "select name from storage.objects")).rows, [{ name: `${user}/a.bin` }]);
  }
});

test("a visitor can neither read nor write", async () => {
  await refused(null, "select * from ecgs");
  await refused(null, "select * from practice_answers");
  await refused(null, `insert into ecgs (user_id, title, kind, preview) values ('${ANA}', 'x', 'import', ${PREVIEW_SQL})`);
  await refused(null, "select public.delete_my_account()");
  await refused(null, `insert into storage.objects (bucket_id, name) values ('ecgs', '${ANA}/b.bin')`);
  assert.equal(await count(null, "storage.objects"), 0);
});

test("nobody can write into another account", async () => {
  await refused(ANA, `insert into ecgs (user_id, title, kind, preview) values ('${BEN}', 'x', 'import', ${PREVIEW_SQL})`);
  await refused(ANA, `insert into practice_answers (user_id, record, answer) values ('${BEN}', 8, 1)`);
  await refused(ANA, `insert into storage.objects (bucket_id, name) values ('ecgs', '${BEN}/b.bin')`);
  await refused(ANA, `insert into storage.objects (bucket_id, name) values ('ecgs', 'loose.bin')`);
  await refused(ANA, `update ecgs set user_id = '${BEN}'`);
  await refused(ANA, "update ecgs set has_photo = true");
});

test("changing or deleting everything reaches only your own rows", async () => {
  assert.equal((await as(ANA, "update ecgs set title = 'Renamed'")).affectedRows, 1);
  assert.equal((await as(ANA, "delete from storage.objects")).affectedRows, 1);
  assert.equal((await as(ANA, "delete from practice_answers")).affectedRows, 1);
  assert.deepEqual((await as(BEN, "select title from ecgs")).rows, [{ title: "Ben's ECG" }]);
  assert.equal(await count(BEN, "storage.objects"), 1);
  assert.equal(await count(BEN, "practice_answers"), 1);
});

test("the database rejects malformed rows", async () => {
  const bad = (columns: string, values: string) => assert.rejects(as(ANA, `insert into ecgs (${columns}) values (${values})`), /violates check/);
  await bad("title, kind, preview", `'', 'import', ${PREVIEW_SQL}`);
  await bad("title, kind, preview", `'x', 'other', ${PREVIEW_SQL}`);
  await bad("title, kind, preview", "'x', 'import', array[1]::smallint[]");
  await bad("title, kind, preview, marks", `'x', 'import', ${PREVIEW_SQL}, '[1]'`);
  await assert.rejects(as(ANA, "insert into practice_answers (record, answer) values (9, 5)"), /violates check/);
});

test("the file bucket is private", async () => {
  assert.deepEqual((await db.query("select public from storage.buckets")).rows, [{ public: false }]);
});

test("deleting an account removes that account and nothing else", async () => {
  await as(ANA, "select public.delete_my_account()");
  assert.deepEqual((await db.query("select id from auth.users")).rows, [{ id: BEN }]);
  assert.deepEqual((await db.query("select user_id from ecgs")).rows, [{ user_id: BEN }]);
});

const wave = (n: number, k: number) => Float32Array.from({ length: n }, (_, i) => Math.round(Math.sin(i / 40 + k) * 1500) / 1000);
const close = (a: Float32Array, b: Float32Array) => { assert.equal(a.length, b.length); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.00051, `${i}: ${v} ${b[i]}`)); };

test("a stored ECG comes back unchanged", () => {
  const full = fromRecording(Array.from({ length: 12 }, (_, k) => wave(LENGTH, k))), again = unpack(pack(full).buffer as ArrayBuffer);
  full.full!.forEach((lead, i) => close(lead, again.full![i]));
  const printed = fromPrinted(Array.from({ length: 12 }, (_, k) => wave(QUARTER, k)), wave(LENGTH, 1)), back = unpack(pack(printed).buffer as ArrayBuffer);
  assert.equal(back.full, null);
  printed.raw.printed.forEach((lead, i) => close(lead, back.raw.printed[i]));
  close(printed.raw.strip, back.raw.strip);
  assert.throws(() => unpack(new ArrayBuffer(10)), /damaged/);
});

test("a preview keeps the height of narrow spikes", () => {
  const strip = new Float32Array(LENGTH); strip[1234] = 1.8;
  const p = previewOf(strip);
  assert.equal(p.length, PREVIEW); assert.equal(Math.max(...p), 1800);
});

test("sign-in only returns to pages of this site", () => {
  assert.equal(safePath("/ecg/photo/why?x=1"), "/ecg/photo/why?x=1");
  for (const bad of [null, "", "https://evil.test", "//evil.test", "/\\evil.test", "/\t/evil.test", "javascript:alert(1)"]) assert.equal(safePath(bad), "/library", String(bad));
});
