# Trains the build-fit model: per hero, a one-layer GRU next-pick model on winning players' ordered Street Brawl
# picks (items and ability points) from build/train/picks.jsonl.gz (npm run train:fetch). The newest 20,000 winning
# player-matches per hero before the last 3 days train it; the last 3 days are held out and scored (top-1, top-3).
# Writes data/model.json (int8 weights, shipped in the vpk), data/model-eval.json (held-out agreement, read by the
# report), data/model-check.json (one forward pass the TypeScript runtime must reproduce) and data/winner-picks.json
# (per hero, each item's pick count among winners and among winners in the top quarter by badge, for the report).
#   uv run --with torch --with numpy python scripts/train/train.py
import base64, gzip, json, math, os, random, sys, time
from collections import defaultdict

import numpy as np
import torch
import torch.nn as nn

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
APP = os.path.join(ROOT, "vendor", "app", "public", "data")
PICKS = os.path.join(ROOT, "build", "train", "picks.jsonl.gz")
DATA = os.path.join(ROOT, "data")
MAX_TRAIN = 20000
HOLDOUT_S = 3 * 86400
EMBED = 16
HIDDEN = 32
EPOCHS = 6
MAX_LEN = 40
SEED = 7
torch.manual_seed(SEED)
random.seed(SEED)
torch.set_num_threads(max(1, (os.cpu_count() or 2) // 2))


def load(name):
    with open(os.path.join(APP, name)) as f:
        return json.load(f)


items = load("items.json")
heroes = load("heroes.json")
abilities = load("abilities.json")
draftable = [i for i in items if not i.get("disabled") and i.get("item_tier", 0) >= 1 and i.get("shopable") is not False and not i["name"].startswith("upgrade_") and "Disabled" not in i["name"]]
item_ids = sorted({i["id"] for i in draftable})
item_tier = {i["id"]: i["item_tier"] for i in draftable}
TOKENS = item_ids + [-(k + 1) for k in range(12)]
INDEX = {t: k for k, t in enumerate(TOKENS)}
V = len(TOKENS)
BOS = V
ability_id = {a["class_name"]: a["id"] for a in abilities}
hero_bar = {h["id"]: {ability_id.get(c, -1): k for k, c in enumerate(h["abilities"])} for h in heroes}


def tokens_of(hero, picks):
    bar = hero_bar.get(hero, {})
    out = []
    for _, iid, bits in picks:
        if iid in bar and bar[iid] >= 0:
            tier = bin(bits).count("1") - 1
            if 1 <= tier <= 3:
                out.append(-(bar[iid] * 3 + tier))
        elif iid in INDEX and bits <= 1:
            out.append(iid)
    return out


def read_rows():
    per = defaultdict(list)
    counts = defaultdict(lambda: defaultdict(lambda: [0, 0]))
    badges = []
    with gzip.open(PICKS, "rt") as f:
        for line in f:
            r = json.loads(line)
            if not r["w"]:
                continue
            seq = tokens_of(r["h"], r["p"])
            if not seq:
                continue
            per[r["h"]].append((r["t"], r["b"], seq))
            if r["b"] is not None:
                badges.append(r["b"])
    return per, badges


class Net(nn.Module):
    def __init__(self):
        super().__init__()
        self.emb = nn.Embedding(V + 1, EMBED)
        self.gru = nn.GRU(EMBED, HIDDEN, batch_first=True)
        self.out = nn.Linear(HIDDEN, V)

    def forward(self, x):
        h, _ = self.gru(self.emb(x))
        return self.out(h)


def batches(seqs, size):
    order = list(range(len(seqs)))
    random.shuffle(order)
    for k in range(0, len(order), size):
        chunk = [seqs[i][:MAX_LEN] for i in order[k : k + size]]
        n = max(len(s) for s in chunk)
        x = torch.full((len(chunk), n), BOS, dtype=torch.long)
        y = torch.full((len(chunk), n), -100, dtype=torch.long)
        for b, s in enumerate(chunk):
            ids = [INDEX[t] for t in s]
            x[b, 1 : len(ids)] = torch.tensor(ids[:-1])
            y[b, : len(ids)] = torch.tensor(ids)
        yield x, y


def quantize(net):
    tensors = [
        net.emb.weight.detach().numpy(),
        net.gru.weight_ih_l0.detach().numpy(),
        net.gru.weight_hh_l0.detach().numpy(),
        net.gru.bias_ih_l0.detach().numpy(),
        net.gru.bias_hh_l0.detach().numpy(),
        net.out.weight.detach().numpy(),
        net.out.bias.detach().numpy(),
    ]
    scales, blobs, back = [], [], []
    for t in tensors:
        s = float(np.abs(t).max()) / 127 or 1e-8
        q = np.clip(np.round(t / s), -127, 127).astype(np.int8)
        scales.append(s)
        blobs.append(q.reshape(-1).tobytes())
        back.append(torch.tensor(q.astype(np.float32) * s).reshape(t.shape))
    with torch.no_grad():
        net.emb.weight.copy_(back[0])
        net.gru.weight_ih_l0.copy_(back[1])
        net.gru.weight_hh_l0.copy_(back[2])
        net.gru.bias_ih_l0.copy_(back[3])
        net.gru.bias_hh_l0.copy_(back[4])
        net.out.weight.copy_(back[5])
        net.out.bias.copy_(back[6])
    return base64.b64encode(b"".join(blobs)).decode(), [round(s, 9) for s in scales]


def evaluate(net, seqs):
    """Top-1 and top-3 agreement on every next pick, among tokens not yet picked this match."""
    hits = {"all": [0, 0, 0], "items": [0, 0, 0], "abilities": [0, 0, 0]}
    net.eval()
    with torch.no_grad():
        for k in range(0, len(seqs), 512):
            chunk = [s[:MAX_LEN] for s in seqs[k : k + 512]]
            n = max(len(s) for s in chunk)
            x = torch.full((len(chunk), n), BOS, dtype=torch.long)
            for b, s in enumerate(chunk):
                x[b, 1 : len(s)] = torch.tensor([INDEX[t] for t in s[:-1]])
            logits = net(x)
            for b, s in enumerate(chunk):
                seen = set()
                for p, t in enumerate(s):
                    row = logits[b, p].clone()
                    for u in seen:
                        row[INDEX[u]] = -1e9
                    top = torch.topk(row, 3).indices.tolist()
                    want = INDEX[t]
                    for key in ("all", "abilities" if t < 0 else "items"):
                        hits[key][0] += 1
                        hits[key][1] += int(top[0] == want)
                        hits[key][2] += int(want in top)
                    seen.add(t)
    return {k: {"n": v[0], "top1": round(v[1] / v[0], 4) if v[0] else None, "top3": round(v[2] / v[0], 4) if v[0] else None} for k, v in hits.items()}


def main():
    t0 = time.time()
    per, badges = read_rows()
    newest = max(t for rows in per.values() for t, _, _ in rows)
    cutoff = newest - HOLDOUT_S
    q75 = float(np.percentile(badges, 75)) if len(badges) > 1000 else None
    out = {"version": "0.5.0", "tokens": TOKENS, "embed": EMBED, "hidden": HIDDEN, "heroes": {}}
    evals = {"cutoff": cutoff, "newest": newest, "since": 1795651200, "heroes": {}}
    winners = {"rank": "average_badge top quarter" if q75 is not None else None, "q75": q75, "heroes": {}}
    check = None
    for hero in sorted(per):
        rows = per[hero]
        rows.sort(key=lambda r: r[0])
        train = [r[2] for r in rows if r[0] < cutoff][-MAX_TRAIN:]
        held = [r[2] for r in rows if r[0] >= cutoff][-2000:]
        cnt = defaultdict(int)
        top = defaultdict(int)
        for _, b, seq in rows:
            for t in set(seq):
                if t > 0:
                    cnt[t] += 1
                    if q75 is not None and b is not None and b >= q75:
                        top[t] += 1
        winners["heroes"][str(hero)] = {"rows": len(rows), "picks": {str(k): v for k, v in cnt.items()}, "top": {str(k): v for k, v in top.items()}}
        if len(train) < 300:
            print(f"hero {hero}: {len(train)} rows, no model", flush=True)
            continue
        net = Net()
        opt = torch.optim.Adam(net.parameters(), lr=0.01)
        loss_fn = nn.CrossEntropyLoss(ignore_index=-100)
        for epoch in range(EPOCHS):
            net.train()
            for x, y in batches(train, 256):
                opt.zero_grad()
                loss = loss_fn(net(x).reshape(-1, V), y.reshape(-1))
                loss.backward()
                opt.step()
        q, s = quantize(net)
        has_ab = any(t < 0 for seq in train for t in seq)
        out["heroes"][str(hero)] = {"q": q, "s": s, "abilities": has_ab}
        ev = evaluate(net, held) if held else None
        evals["heroes"][str(hero)] = {"train": len(train), "held": len(held), **({} if ev is None else ev)}
        print(f"hero {hero}: train {len(train)}, held {len(held)}, {ev and ev['all']}, {time.time() - t0:.0f} s", flush=True)
        if check is None and held:
            seq = held[0][:6]
            with torch.no_grad():
                x = torch.tensor([[BOS] + [INDEX[t] for t in seq]])
                logits = net(x)[0, -1]
            check = {"hero": hero, "seq": seq, "logits": [round(float(v), 4) for v in logits[:40]]}
    tot = defaultdict(lambda: [0, 0.0, 0.0])
    for ev in evals["heroes"].values():
        for k in ("all", "items", "abilities"):
            if k in ev and ev[k]["n"]:
                tot[k][0] += ev[k]["n"]
                tot[k][1] += ev[k]["top1"] * ev[k]["n"]
                tot[k][2] += ev[k]["top3"] * ev[k]["n"]
    evals["total"] = {k: {"n": v[0], "top1": round(v[1] / v[0], 4), "top3": round(v[2] / v[0], 4)} for k, v in tot.items()}
    os.makedirs(DATA, exist_ok=True)
    for name, obj in (("model.json", out), ("model-eval.json", evals), ("model-check.json", check), ("winner-picks.json", winners)):
        with open(os.path.join(DATA, name), "w") as f:
            json.dump(obj, f, separators=(",", ":"))
            f.write("\n")
    print("total", evals["total"], f"{time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
