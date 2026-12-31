"""Turn the published fly wiring into the files the whole brain runs on.

Usage: prepare_wiring.py <authors' repository> <annotations.tsv> <target directory>.

Writes, all indexed by the cell order of FlyWire 783:
- old.npz: the authors' older wiring (FlyWire 630) with their sugar cells and their own saved
  firing, which check_whole_fly.py compares against.
- new.npz: FlyWire 783 as the authors released it.
- calmed.npz: new.npz with four sets of links cut, so that one smell no longer sets the whole
  brain firing.
- classes.npz: each cell's class from the FlyWire annotations.
- groups.npz: the cells that senses drive and the cells whose firing the body reads, per side.
"""

import json
import re
import sys
from pathlib import Path

import numpy as np
import pandas as pd

OLD_COMPLETENESS = "2023_03_23_completeness_630_final.csv"
OLD_CONNECTIVITY = "2023_03_23_connectivity_630_final.parquet"
NEW_COMPLETENESS = "Completeness_783.csv"
NEW_CONNECTIVITY = "Connectivity_783.parquet"
EXAMPLE_NOTEBOOK = "example.ipynb"
SUGAR_RESULTS = "results/example/sugarR.parquet"
# FlyWire root ids start with this.
ROOT_ID = r"7205759\d+"
# The motor cell MN9, whose firing the authors' sugar example reports.
MN9 = 720575940660219265
SIDES = {"left": "L", "right": "R"}
COMMANDS = "descending"
UNNAMED = "unnamed"
NAME_WIDTH = "U40"
STEERING = ["DNa02", "DNa01", "DNp09", "DNb01", "MDN", "DNp01"]
LOOMING = ["LPLC4", "LPLC2", "DNp07", "DNp10"]


def wiring(completeness: Path, connectivity: Path) -> dict[str, np.ndarray]:
    cells = pd.read_csv(completeness, index_col=0)
    links = pd.read_parquet(connectivity)
    weight = links["Excitatory x Connectivity"]
    if weight.abs().max() >= np.iinfo(np.int16).max:
        raise ValueError(f"synapse counts in {connectivity} do not fit 16 bits")
    return {
        "ids": cells.index.values,
        "source": links["Presynaptic_Index"].values.astype(np.int32),
        "target": links["Postsynaptic_Index"].values.astype(np.int32),
        "weight": weight.values.astype(np.int16),
    }


def save_old(repository: Path, target: Path) -> None:
    old = wiring(repository / OLD_COMPLETENESS, repository / OLD_CONNECTIVITY)
    at = {root: place for place, root in enumerate(old["ids"])}
    notebook = json.loads((repository / EXAMPLE_NOTEBOOK).read_text())
    code = "".join("".join(cell["source"]) + "\n" for cell in notebook["cells"])
    listed = code[code.index("neu_sugar = [") :]
    sugar = [at[int(root)] for root in re.findall(ROOT_ID, listed[: listed.index("]")])]
    runs = pd.read_parquet(repository / SUGAR_RESULTS)
    spikes = runs.groupby("flywire_id").size() / runs.trial.nunique()
    rates = np.zeros(len(old["ids"]))
    rates[[at[root] for root in spikes.index]] = spikes.values
    np.savez(target / "old.npz", **old, sugar=sugar, rates=rates, mouth=at[MN9])
    print(f"old: {len(sugar)} sugar cells, {runs.trial.nunique()} trials")


def names(values: pd.Series) -> np.ndarray:
    return np.array([str(value) for value in values], dtype=NAME_WIDTH)


def calmed(new: dict[str, np.ndarray], classes: np.ndarray) -> dict[str, np.ndarray]:
    source, target = classes[new["source"]], classes[new["target"]]
    exciting = new["weight"] > 0
    into_nose = exciting & (target == "olfactory")
    between_projection = exciting & (source == "ALPN") & (target == "ALPN")
    from_local = exciting & (source == "ALLN")
    between_kenyon = (source == "Kenyon_Cell") & (target == "Kenyon_Cell")
    cut = into_nose | between_projection | from_local | between_kenyon
    print(f"calmed: {cut.sum()} of {len(cut)} links cut")
    return {"ids": new["ids"], **{part: new[part][~cut] for part in ("source", "target", "weight")}}


def groups(
    new: dict[str, np.ndarray],
    annotations: pd.DataFrame,
    classes: np.ndarray,
) -> dict[str, np.ndarray]:
    at = {root: place for place, root in enumerate(new["ids"])}
    found = annotations[annotations.root_id.isin(at)]
    chosen = {}

    def add(name: str, wanted: pd.Series) -> None:
        cells = found[wanted]
        for side, letter in SIDES.items():
            places = [at[root] for root in cells[cells.side == side].root_id]
            if places:
                chosen[f"{name}_{letter}"] = np.array(places)

    for kind in found.cell_type.dropna().unique():
        if kind.startswith("ORN_"):
            add(kind, found.cell_type == kind)
    add("sugar", found.cell_sub_class.isin(["sugar", "sugar/low_salt"]))
    add("bitter", found.cell_sub_class == "bitter")
    add("MN9", found.root_id == MN9)
    add("mouth", found.cell_sub_class == "proboscis_motor_neuron")
    add("gulp", found.cell_sub_class == "ingestion_motor_neuron")
    for kind in STEERING:
        add(kind, found.cell_type == kind)

    # These were added later, from one row per cell in the brain's own order.
    ordered = annotations.drop_duplicates("root_id").set_index("root_id").reindex(new["ids"])

    def add_ordered(name: str, wanted: pd.Series) -> None:
        for side, letter in SIDES.items():
            chosen[f"{name}_{letter}"] = np.flatnonzero((wanted & (ordered.side == side)).values)

    for kind in LOOMING:
        add_ordered(kind, ordered.cell_type == kind)
    add_ordered("wind", ordered.cell_sub_class == "wind_gravity")
    chosen["commands"] = np.flatnonzero(classes == COMMANDS)
    print(f"groups: {len(chosen)}, {len(chosen['commands'])} command cells")
    return chosen


def main(repository: Path, annotations_path: Path, target: Path) -> None:
    target.mkdir(parents=True, exist_ok=True)
    save_old(repository, target)
    new = wiring(repository / NEW_COMPLETENESS, repository / NEW_CONNECTIVITY)
    np.savez(target / "new.npz", **new)
    annotations = pd.read_csv(annotations_path, sep="\t", low_memory=False)
    ordered = annotations.drop_duplicates("root_id").set_index("root_id").reindex(new["ids"])
    classes = names(ordered.cell_class.fillna(ordered.super_class).fillna(UNNAMED))
    np.savez(target / "classes.npz", classes=classes)
    np.savez(target / "calmed.npz", **calmed(new, classes))
    np.savez(target / "groups.npz", **groups(new, annotations, classes))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
