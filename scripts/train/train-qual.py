import json, os, random, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import train as T
import torch
import torch.nn as nn


def main(src, dst):
    with open(src) as f:
        data = json.load(f)
    out = {"version": "0.5.9", "tokens": T.TOKENS, "embed": T.EMBED, "hidden": T.HIDDEN, "heroes": {}}
    for hero in sorted(data["heroes"], key=int):
        seqs = [[t for t in s if t in T.INDEX] for s in data["heroes"][hero]]
        seqs = [s for s in seqs if s]
        if len(seqs) < data["min"]:
            print(f"hero {hero}: {len(seqs)} rows, no model", flush=True)
            continue
        torch.manual_seed(T.SEED)
        random.seed(T.SEED)
        net = T.Net()
        opt = torch.optim.Adam(net.parameters(), lr=0.01)
        loss_fn = nn.CrossEntropyLoss(ignore_index=-100)
        last = None
        for _ in range(T.EPOCHS):
            net.train()
            for x, y in T.batches(seqs, 256):
                opt.zero_grad()
                loss = loss_fn(net(x).reshape(-1, T.V), y.reshape(-1))
                loss.backward()
                opt.step()
                last = loss.item()
        q, s = T.quantize(net)
        out["heroes"][hero] = {"q": q, "s": s, "abilities": any(t < 0 for seq in seqs for t in seq)}
        print(f"hero {hero}: {len(seqs)} rows, last loss {last:.3f}", flush=True)
    with open(dst, "w") as f:
        json.dump(out, f, separators=(",", ":"))
        f.write("\n")
    print(f"{dst}: {len(out['heroes'])} heroes", flush=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
