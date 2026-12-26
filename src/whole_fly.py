"""The whole fly brain of Shiu et al. (Nature 2024) on the GPU, for several flies at once.

Same equations and constants as https://github.com/philshiu/Drosophila_brain_model: every cell leaks,
fires at a threshold and passes its synapse counts on. Nothing in it is trained.
"""

import math
from pathlib import Path

import numpy as np
import torch

STEP_MS = 0.1
MEMBRANE_MS = 20.0
SYNAPSE_MS = 5.0
# 2.2 ms of rest: this loop counts the step after the spike as the first one.
REFRACTORY_STEPS = 21
DELAY_STEPS = 18
THRESHOLD_MV = 7.0  # above rest
SYNAPSE_MV = 0.275
# The authors' outside kick: one synapse scaled by 250, enough to make a cell fire.
KICK_MV = SYNAPSE_MV * 250
SECOND_MS = 1000.0


class WholeFly:
    """Cells are counted from rest, so the resting and reset voltage is 0."""

    def __init__(self, wiring: Path, flies: int, seed: int = 0) -> None:
        saved = np.load(wiring)
        self.ids = saved["ids"]
        self.flies = flies
        self.cells = len(self.ids)
        order = np.argsort(saved["source"], kind="stable")
        counts = np.bincount(saved["source"], minlength=self.cells)
        self.first = torch.tensor(np.concatenate([[0], np.cumsum(counts)[:-1]])).cuda()
        self.count = torch.tensor(counts).cuda()
        self.target = torch.tensor(saved["target"][order].astype(np.int64)).cuda()
        self.weight = torch.tensor(saved["weight"][order].astype(np.float32) * SYNAPSE_MV).cuda()
        self.random = torch.Generator("cuda").manual_seed(seed)
        size = flies * self.cells
        self.voltage = torch.zeros(size, device="cuda")
        self.current = torch.zeros(size, device="cuda")
        self.resting = torch.zeros(size, dtype=torch.int32, device="cuda")
        self.waiting = [torch.empty(0, dtype=torch.int64, device="cuda")] * DELAY_STEPS
        self.step = 0

    def run(self, milliseconds: float, drive: torch.Tensor) -> torch.Tensor:
        """Run on. drive is every cell's outside firing rate in Hz, flies by cells.

        Returns how often each cell fired.
        """
        keep_voltage = math.exp(-STEP_MS / MEMBRANE_MS)
        keep_current = math.exp(-STEP_MS / SYNAPSE_MS)
        share = SYNAPSE_MS / (SYNAPSE_MS - MEMBRANE_MS) * (keep_current - keep_voltage)
        driven = drive.flatten().nonzero()[:, 0]
        chance = drive.flatten()[driven] * STEP_MS / SECOND_MS
        # A cell driven from outside has no rest after firing, as in the original.
        rest = torch.full_like(self.resting, REFRACTORY_STEPS)
        rest[driven] = 0
        fired = torch.zeros_like(self.voltage)
        for _ in range(round(milliseconds / STEP_MS)):
            awake = self.resting <= 0
            voltage = self.voltage * keep_voltage + self.current * share
            self.voltage = torch.where(awake, voltage, self.voltage)
            self.current = torch.where(awake, self.current * keep_current, self.current)
            self.resting -= 1
            spikes = ((self.voltage > THRESHOLD_MV) & awake).nonzero()[:, 0]
            # Input reaching a resting cell is lost, as in the original.
            before = self.current.clone()
            self.deliver(self.waiting[self.step % DELAY_STEPS])
            self.current = torch.where(awake, self.current, before)
            self.waiting[self.step % DELAY_STEPS] = spikes
            # The outside kick lands before the reset, as in the original.
            hit = torch.rand(len(driven), generator=self.random, device="cuda") < chance
            self.voltage[driven[hit]] += KICK_MV
            self.voltage[spikes] = 0
            self.current[spikes] = 0
            self.resting[spikes] = rest[spikes]
            fired[spikes] += 1
            self.step += 1
        return fired.view(self.flies, self.cells)

    def deliver(self, spikes: torch.Tensor) -> None:
        if not len(spikes):
            return
        source = spikes % self.cells
        counts = self.count[source]
        total = int(counts.sum())
        starts = torch.repeat_interleave(self.first[source] - counts.cumsum(0) + counts, counts)
        links = starts + torch.arange(total, device="cuda")
        flies = torch.repeat_interleave(spikes - source, counts)
        self.current.index_add_(0, flies + self.target[links], self.weight[links])
