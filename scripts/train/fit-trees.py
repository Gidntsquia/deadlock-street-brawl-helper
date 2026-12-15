"""LightGBM lambdarank on the drafts' sets (plans/PLAN.md R5, R6), one query per set. Offline.
uv run --with lightgbm --with scipy --with numpy python scripts/train/trees.py <in.json> <out.json>
Features: the logit's inputs, the hero and the card (categorical) and its pair terms. The round count (to 500) is the one
with the highest Y1 on the `hold` sets of a model trained on `old`; the model that scores `test` and `fresh` is then
trained on `fit`. Only `old` and `fit` carry labels into a model.
"""
import json
import sys

import lightgbm as lgb
import numpy as np
from scipy.sparse import csr_matrix

PARAMS = dict(objective="lambdarank", num_leaves=15, learning_rate=0.05, verbosity=-1, deterministic=True,
              force_row_wise=True, seed=1, num_threads=4, metric="None")
MAX_ROUNDS = 500


def matrix(sets, inputs, pairs):
    data, cols, ptr, y, group = [], [], [0], [], []
    for s in sets:
        group.append(len(s["c"]))
        for i, (card, ps, x) in enumerate(s["c"]):
            for j, v in enumerate(x):
                if v:
                    data.append(v)
                    cols.append(j)
            data += [s["h"], card]
            cols += [inputs, inputs + 1]
            for p in ps:
                data.append(1)
                cols.append(inputs + 2 + p)
            ptr.append(len(data))
            y.append(1 if i == s["y"] else 0)
    m = csr_matrix((np.array(data, np.float64), np.array(cols, np.int32), np.array(ptr, np.int64)),
                   shape=(len(ptr) - 1, inputs + 2 + pairs))
    return m, np.array(y), np.array(group)


def train(sets, inputs, pairs, rounds):
    x, y, group = matrix(sets, inputs, pairs)
    d = lgb.Dataset(x, y, group=group, categorical_feature=[inputs, inputs + 1],
                    feature_name=[str(i) for i in range(x.shape[1])], free_raw_data=False)
    return lgb.train(PARAMS, d, num_boost_round=rounds)


def packed_bytes(booster, rounds):
    """The smallest JSON the mod could carry the trees in (R12's cap): per tree one flat list in preorder, a leaf as its
    value in ten-thousandths, a split as feature, then a threshold at 6 digits or its categories (the shorter of an id
    list and a hex bitset). Generous to the trees: a real table also needs the pair names and exact thresholds."""
    def node(n):
        if "leaf_value" in n:
            return [str(round(n["leaf_value"] * 1e4))]
        t = n["threshold"]
        if n["decision_type"] == "==":
            ids = [int(v) for v in str(t).split("||")]
            bits = 0
            for v in ids:
                bits |= 1 << v
            t = min(json.dumps(ids, separators=(",", ":")), '"%x"' % bits, key=len)
        else:
            t = "%.6g" % t
        return ["-%d" % (n["split_feature"] + 1), t] + node(n["left_child"]) + node(n["right_child"])
    trees = booster.dump_model(num_iteration=rounds)["tree_info"]
    return len("[" + ",".join("[" + ",".join(node(t["tree_structure"])) + "]" for t in trees) + "]")


def y1(scores, sets):
    hit, at = 0, 0
    for s in sets:
        u = np.round(scores[at:at + len(s["c"])] * 100)
        at += len(s["c"])
        hit += int(u[s["y"]] == u.max())
    return 100 * hit / len(sets)


def main(src, out):
    with open(src) as f:
        d = json.load(f)
    inputs, pairs, parts = d["inputs"], d["pairs"], d["parts"]
    booster = train(parts["old"], inputs, pairs, MAX_ROUNDS)
    hx = matrix(parts["hold"], inputs, pairs)[0]
    total = np.zeros(hx.shape[0])
    curve = []
    for i in range(MAX_ROUNDS):
        total += booster.predict(hx, start_iteration=i, num_iteration=1, raw_score=True)
        curve.append(y1(total, parts["hold"]))
    rounds = int(np.argmax(curve)) + 1
    print(f"trees: {rounds} rounds, Y1 {curve[rounds - 1]:.2f} on the newest {len(parts['hold'])} Fit sets")
    final = train(parts["fit"], inputs, pairs, rounds)
    scores = {}
    for name in ("test", "fresh"):
        if not parts[name]:
            continue
        pred = final.predict(matrix(parts[name], inputs, pairs)[0], num_iteration=rounds, raw_score=True)
        at = 0
        for s in parts[name]:
            scores[s["k"]] = [round(float(v), 6) for v in pred[at:at + len(s["c"])]]
            at += len(s["c"])
    with open(out, "w") as f:
        json.dump(dict(rounds=rounds, holdY1=curve[rounds - 1], pairs=pairs,
                       bytes=len(final.model_to_string()), packed=packed_bytes(final, rounds),
                       scores=scores), f)


main(sys.argv[1], sys.argv[2])
