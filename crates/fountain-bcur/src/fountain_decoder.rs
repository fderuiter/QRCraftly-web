/*
    QRCraftly
    Copyright (C) 2026 fderuiter

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

use crate::gf2::{solve_gf2, xor_slice, GF2Equation};
use crate::soliton::{build_robust_soliton_cdf, get_neighbors_for_seq};
use alloc::collections::{BTreeSet, VecDeque};
use alloc::vec::Vec;
use qrcraftly_core::crc32;

const MAX_ELIMINATION_UNKNOWNS: usize = 4096;

pub struct PendingEquation {
    pub neighbors: BTreeSet<usize>,
    pub data: Vec<u8>,
    pub independent: bool,
}

pub struct FountainDecoder {
    pub k: usize,
    pub message_length: usize,
    pub checksum: u32,
    pub block_size: usize,

    pub cdf: Vec<f64>,
    pub solved_blocks: Vec<Option<Vec<u8>>>,
    pub solved_count: usize,
    pub pending: Vec<Option<PendingEquation>>,
    pub pending_count: usize,
    pub independent_count: usize,
    pub block_to_equations: Vec<Vec<usize>>,
    pub received_seq_numbers: BTreeSet<usize>,
    pub droplets: usize,
    pub equations_since_elimination: usize,
    pub elimination_runs: usize,
}

impl FountainDecoder {
    pub fn new(k: usize, message_length: usize, checksum: u32, block_size: usize) -> Self {
        let cdf = build_robust_soliton_cdf(k, 0.1, 0.05);
        Self {
            k,
            message_length,
            checksum,
            block_size,
            cdf,
            solved_blocks: alloc::vec![None; k],
            solved_count: 0,
            pending: Vec::new(),
            pending_count: 0,
            independent_count: 0,
            block_to_equations: alloc::vec![Vec::new(); k],
            received_seq_numbers: BTreeSet::new(),
            droplets: 0,
            equations_since_elimination: 0,
            elimination_runs: 0,
        }
    }

    pub fn is_complete(&self) -> bool {
        self.solved_count >= self.k
    }

    pub fn progress(&self) -> u32 {
        (self.solved_count * 100).checked_div(self.k).unwrap_or(0) as u32
    }

    pub fn rank(&self) -> usize {
        (self.solved_count + self.independent_count).min(self.k)
    }

    fn add_pending_equation(
        &mut self,
        neighbors: BTreeSet<usize>,
        data: Vec<u8>,
        independent: bool,
    ) {
        let id = self.pending.len();
        for &idx in &neighbors {
            self.block_to_equations[idx].push(id);
        }
        self.pending.push(Some(PendingEquation {
            neighbors,
            data,
            independent,
        }));
        self.pending_count += 1;
        if independent {
            self.independent_count += 1;
        }
    }

    fn remove_pending_equation(&mut self, id: usize) -> Option<PendingEquation> {
        let eq = self.pending[id].take()?;
        self.pending_count -= 1;
        if eq.independent {
            self.independent_count -= 1;
        }
        Some(eq)
    }

    pub fn ingest_droplet(&mut self, seq: usize, data: &[u8]) -> bool {
        if self.is_complete() || self.received_seq_numbers.contains(&seq) {
            return false;
        }
        self.received_seq_numbers.insert(seq);
        self.droplets += 1;

        let (_deg, indices) = get_neighbors_for_seq(seq, self.k, Some(&self.cdf));
        self.ingest_equation(&indices, data)
    }

    pub fn ingest_equation(&mut self, indices: &[usize], data: &[u8]) -> bool {
        if self.is_complete() {
            return false;
        }

        let mut payload = alloc::vec![0u8; self.block_size];
        let copy_len = data.len().min(self.block_size);
        payload[..copy_len].copy_from_slice(&data[..copy_len]);

        let mut remaining = BTreeSet::new();
        for &idx in indices {
            if idx >= self.k {
                return false;
            }
            if let Some(ref solved) = self.solved_blocks[idx] {
                xor_slice(&mut payload, solved);
            } else if remaining.contains(&idx) {
                remaining.remove(&idx);
            } else {
                remaining.insert(idx);
            }
        }

        if remaining.is_empty() {
            return false;
        }

        let before = self.solved_count;
        if remaining.len() == 1 {
            let first = *remaining.iter().next().unwrap();
            let mut queue = VecDeque::with_capacity(1);
            queue.push_back((first, payload));
            self.ripple(queue);
        } else {
            self.add_pending_equation(remaining, payload, false);
            self.equations_since_elimination += 1;
        }

        if !self.is_complete() {
            self.maybe_eliminate();
        }

        self.solved_count > before
    }

    fn ripple(&mut self, mut queue: VecDeque<(usize, Vec<u8>)>) {
        while let Some((index, block_data)) = queue.pop_front() {
            if self.solved_blocks[index].is_some() {
                continue;
            }

            let eq_ids = core::mem::take(&mut self.block_to_equations[index]);
            for id in eq_ids {
                let Some(eq) = self.pending[id].as_mut() else {
                    continue;
                };
                xor_slice(&mut eq.data, &block_data);
                eq.neighbors.remove(&index);
                let deg = eq.neighbors.len();
                if deg <= 1 {
                    if let Some(eq) = self.remove_pending_equation(id) {
                        if deg == 1 {
                            let first = *eq.neighbors.iter().next().unwrap();
                            queue.push_back((first, eq.data));
                        }
                    }
                }
            }

            self.solved_blocks[index] = Some(block_data);
            self.solved_count += 1;
        }
    }

    fn maybe_eliminate(&mut self) {
        let unknown_count = self.k - self.solved_count;
        if unknown_count > MAX_ELIMINATION_UNKNOWNS || self.pending_count < unknown_count {
            return;
        }

        let threshold = 1.max(unknown_count.div_ceil(16));
        if self.equations_since_elimination < threshold {
            return;
        }

        self.equations_since_elimination = 0;
        self.elimination_runs += 1;

        let mut unknowns = Vec::with_capacity(unknown_count);
        for i in 0..self.k {
            if self.solved_blocks[i].is_none() {
                unknowns.push(i);
            }
        }

        let pending_eqs = core::mem::take(&mut self.pending);
        self.pending_count = 0;
        self.independent_count = 0;
        for list in &mut self.block_to_equations {
            list.clear();
        }

        let gf2_equations: Vec<GF2Equation> = pending_eqs
            .into_iter()
            .flatten()
            .map(|eq| GF2Equation {
                columns: eq.neighbors.into_iter().collect(),
                data: eq.data,
            })
            .collect();

        let sol = solve_gf2(&gf2_equations, &unknowns, self.block_size);

        for eq in sol.residual {
            self.add_pending_equation(eq.columns.into_iter().collect(), eq.data, true);
        }

        let mut queue = VecDeque::with_capacity(sol.solved.len());
        for (idx, data) in sol.solved {
            queue.push_back((idx, data));
        }

        self.ripple(queue);
    }

    pub fn finalize(&self) -> Option<Vec<u8>> {
        if !self.is_complete() {
            return None;
        }

        let mut full = alloc::vec![0u8; self.k * self.block_size];
        for i in 0..self.k {
            let block = self.solved_blocks[i].as_ref()?;
            full[i * self.block_size..(i + 1) * self.block_size].copy_from_slice(block);
        }

        if self.message_length > full.len() {
            return None;
        }

        let result = full[..self.message_length].to_vec();
        if crc32::checksum(&result) != self.checksum {
            return None;
        }

        Some(result)
    }

    pub fn reset(&mut self) {
        self.solved_blocks.fill(None);
        self.solved_count = 0;
        self.pending.clear();
        self.pending_count = 0;
        self.independent_count = 0;
        for list in &mut self.block_to_equations {
            list.clear();
        }
        self.received_seq_numbers.clear();
        self.droplets = 0;
        self.equations_since_elimination = 0;
        self.elimination_runs = 0;
    }
}
