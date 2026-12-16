import json
import os
import shutil
import sys
import time
import urllib.request

import duckdb

BASE = "https://data.deadlock-api.com"
BUCKETS = 32
COLUMNS = """match_id, epoch(start_time)::BIGINT AS t, epoch(created_at)::BIGINT AS made, match_mode::VARCHAR AS mode,
  team::VARCHAR AS team, hero_id AS hero, account_id AS account, abandon_match_time_s AS left_s,
  "street_brawl_rounds.winning_team"::VARCHAR[] AS won, "street_brawl_rounds.round_duration_s" AS secs,
  "items.game_time_s" AS it, "items.item_id" AS ii, "items.sold_time_s" AS isold, "items.upgrade_info" AS iu"""


def manifest():
    req = urllib.request.Request(f"{BASE}/v1/manifest.json", headers={"User-Agent": "sb-helper rounds fetch"})
    return json.load(urllib.request.urlopen(req, timeout=120))


def attaches(con, catalog):
    try:
        con.sql("INSTALL ducklake; LOAD ducklake;")
        con.sql(f"ATTACH 'ducklake:{BASE}/{catalog}' AS lake (READ_ONLY)")
        con.sql("DESCRIBE lake.main.match_player").fetchall()
        return True
    except Exception as e:
        print(f"catalog: not attached ({type(e).__name__}: {str(e)[:200]})", flush=True)
        return False


def wanted(files, patch, with_delta):
    base = [f for f in files if f["kind"] == "base" and f["max_start_time"] >= patch]
    if not with_delta:
        return base
    first = min(f["partition"] for f in base)
    folded = {}
    for f in files:
        if f["kind"] == "base":
            folded[f["partition"]] = max(folded.get(f["partition"], 0), f["hi"])
    later = [
        f
        for f in files
        if f["kind"] != "base" and any(int(p) >= first and f["lo"] >= folded.get(int(p), 0) for p in f["rows_by_partition"])
    ]
    return base + later


def pull(con, f, patch, raw):
    name = f["key"].split("/")[-1]
    out = os.path.join(raw, f"{f['kind']}-{name}")
    if os.path.exists(out):
        return None
    tmp = out + ".part"
    sql = f"""COPY (SELECT {COLUMNS} FROM read_parquet('{BASE}/{f['key']}')
      WHERE game_mode = 'StreetBrawl' AND start_time >= to_timestamp({patch})) TO '{tmp}' (FORMAT PARQUET, COMPRESSION ZSTD)"""
    for attempt in range(4):
        try:
            con.sql(sql)
            break
        except Exception as e:
            if attempt == 3:
                raise
            print(f"retry {name}: {type(e).__name__}: {str(e)[:160]}", flush=True)
            time.sleep(20 * (attempt + 1))
    os.replace(tmp, out)
    return con.sql(f"SELECT count(*) FROM read_parquet('{out}')").fetchall()[0][0]


def group(con, raw, out):
    tmp = out + ".part"
    with open(tmp, "wb") as whole:
        for b in range(BUCKETS):
            part = f"{tmp}.{b}"
            con.sql(f"""COPY (
              WITH rows AS (
                SELECT * FROM read_parquet('{raw}/*.parquet') WHERE match_id % {BUCKETS} = {b}
                QUALIFY row_number() OVER (PARTITION BY match_id, account ORDER BY made DESC) = 1)
              SELECT match_id AS m, min(t) AS t, any_value(mode) AS mode, any_value(won) AS won, any_value(secs) AS secs,
                list({{'team': team, 'hero': hero, 'account': account, 'left': left_s, 'it': it, 'ii': ii, 'isold': isold, 'iu': iu}} ORDER BY account) AS players
              FROM rows GROUP BY match_id) TO '{part}' (FORMAT JSON, COMPRESSION GZIP)""")
            with open(part, "rb") as f:
                shutil.copyfileobj(f, whole)
            os.remove(part)
            print(f"grouped {b + 1}/{BUCKETS}", flush=True)
    os.replace(tmp, out)
    return con.sql(f"SELECT count(DISTINCT match_id), count(*) FROM read_parquet('{raw}/*.parquet')").fetchall()[0]


def main():
    out_dir, patch = sys.argv[1], int(sys.argv[2])
    raw = os.path.join(out_dir, "raw")
    os.makedirs(raw, exist_ok=True)
    con = duckdb.connect()
    con.sql(f"INSTALL httpfs; LOAD httpfs; SET memory_limit='3GB'; SET threads=2; SET temp_directory='{out_dir}/tmp'; SET preserve_insertion_order=false;")
    m = manifest()
    table = m["tables"]["match_player"]
    attached = attaches(con, m["catalog"])
    files = wanted(table["files"], patch, attached)
    kinds = sorted({f["kind"] for f in files})
    print(f"catalog: {'attached, base plus delta files' if attached else 'base files only'}; lake version {m['version']}; {len(files)} files ({', '.join(kinds)})", flush=True)
    rows = 0
    for k, f in enumerate(files):
        t = time.time()
        got = pull(con, f, patch, raw)
        if got is not None:
            rows += got
            print(f"{k + 1}/{len(files)} {f['key'].split('/')[-1]}: {got} rows, {time.time() - t:.0f} s", flush=True)
    matches, total = group(con, raw, os.path.join(out_dir, "lake-matches.jsonl.gz"))
    print(f"lake: {total} Street Brawl rows in {matches} matches ({rows} rows fetched this run)", flush=True)


main()
