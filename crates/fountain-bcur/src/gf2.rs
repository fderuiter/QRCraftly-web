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

use alloc::vec::Vec;

const UNMAPPED_COLUMN: u32 = u32::MAX;
const MAX_DIRECT_COLUMN: usize = 1 << 17;

enum ColumnMap<'a> {
    Direct(Vec<u32>),
    SortedSlice(&'a [usize]),
    Sparse(Vec<(usize, usize)>),
}

impl<'a> ColumnMap<'a> {
    fn new(unknowns: &'a [usize]) -> Self {
        let width = unknowns.len();
        let max_col = unknowns.iter().copied().max().unwrap_or(0);
        if max_col < MAX_DIRECT_COLUMN && max_col <= width.saturating_mul(8).max(256) {
            let mut pos = alloc::vec![UNMAPPED_COLUMN; max_col + 1];
            for (i, &col) in unknowns.iter().enumerate() {
                pos[col] = i as u32;
            }
            Self::Direct(pos)
        } else if unknowns.windows(2).all(|w| w[0] < w[1]) {
            Self::SortedSlice(unknowns)
        } else {
            let mut map: Vec<(usize, usize)> = Vec::with_capacity(width);
            for (i, &col) in unknowns.iter().enumerate() {
                match map.binary_search_by_key(&col, |&(k, _)| k) {
                    Ok(pos) => map[pos].1 = i,
                    Err(pos) => map.insert(pos, (col, i)),
                }
            }
            Self::Sparse(map)
        }
    }

    fn get(&self, col: usize) -> Option<usize> {
        match self {
            Self::Direct(pos) => pos
                .get(col)
                .copied()
                .filter(|&p| p != UNMAPPED_COLUMN)
                .map(|p| p as usize),
            Self::SortedSlice(slice) => slice.binary_search(&col).ok(),
            Self::Sparse(map) => map
                .binary_search_by_key(&col, |&(k, _)| k)
                .ok()
                .map(|pos| map[pos].1),
        }
    }
}

pub struct GF2Equation {
    pub columns: Vec<usize>,
    pub data: Vec<u8>,
}

pub struct GF2Solution {
    pub solved: Vec<(usize, Vec<u8>)>,
    pub residual: Vec<GF2Equation>,
    pub rank: usize,
}

pub(crate) fn xor_slice(dst: &mut [u8], src: &[u8]) {
    let len = dst.len().min(src.len());
    let dst = &mut dst[..len];
    let src = &src[..len];

    let mut dst_chunks = dst.chunks_exact_mut(8);
    let mut src_chunks = src.chunks_exact(8);
    for (d, s) in dst_chunks.by_ref().zip(src_chunks.by_ref()) {
        let dv = u64::from_ne_bytes(d.try_into().unwrap());
        let sv = u64::from_ne_bytes(s.try_into().unwrap());
        d.copy_from_slice(&(dv ^ sv).to_ne_bytes());
    }
    for (d, s) in dst_chunks
        .into_remainder()
        .iter_mut()
        .zip(src_chunks.remainder())
    {
        *d ^= *s;
    }
}

pub fn solve_gf2(
    equations: Vec<GF2Equation>,
    unknowns: &[usize],
    block_size: usize,
) -> GF2Solution {
    let width = unknowns.len();
    if width == 0 || equations.is_empty() {
        return GF2Solution {
            solved: Vec::new(),
            residual: Vec::new(),
            rank: 0,
        };
    }

    let words = width.div_ceil(64);
    let position = ColumnMap::new(unknowns);

    let mut rows: Vec<u64> = Vec::with_capacity(equations.len().saturating_mul(words));
    let mut payloads: Vec<Vec<u8>> = Vec::with_capacity(equations.len());

    for mut eq in equations {
        let row_start = rows.len();
        rows.resize(row_start + words, 0u64);
        let mut non_zero = false;
        for &col in &eq.columns {
            if let Some(p) = position.get(col) {
                rows[row_start + p / 64] ^= 1u64 << (p % 64);
                non_zero = true;
            }
        }
        if !non_zero {
            rows.truncate(row_start);
            continue;
        }
        if eq.data.len() != block_size {
            eq.data.resize(block_size, 0u8);
        }
        payloads.push(eq.data);
    }

    let mut pivot_columns = Vec::new();
    let mut rank = 0;
    let num_rows = payloads.len();

    for c in 0..width {
        if rank >= num_rows {
            break;
        }
        let word = c / 64;
        let mask = 1u64 << (c % 64);
        let mut pivot = None;

        for r in rank..num_rows {
            if (rows[r * words + word] & mask) != 0 {
                pivot = Some(r);
                break;
            }
        }

        let pivot_idx = match pivot {
            Some(p) => p,
            None => continue,
        };

        if pivot_idx != rank {
            let (head, tail) = rows.split_at_mut(pivot_idx * words);
            head[rank * words..(rank + 1) * words].swap_with_slice(&mut tail[..words]);
            payloads.swap(pivot_idx, rank);
        }

        let (upper_rows, lower_rows) = rows.split_at_mut((rank + 1) * words);
        let pivot_row = &upper_rows[rank * words..(rank + 1) * words];
        let (upper_payloads, lower_payloads) = payloads.split_at_mut(rank + 1);
        let pivot_data = &upper_payloads[rank];

        for (row, data) in lower_rows
            .chunks_exact_mut(words)
            .zip(lower_payloads.iter_mut())
        {
            if (row[word] & mask) == 0 {
                continue;
            }
            for w in word..words {
                row[w] ^= pivot_row[w];
            }
            xor_slice(data, pivot_data);
        }

        pivot_columns.push(c);
        rank += 1;
    }

    let full_rank = rank == width;
    for r in (1..rank).rev() {
        let c = pivot_columns[r];
        let word = c / 64;
        let mask = 1u64 << (c % 64);
        let (upper_rows, pivot_and_below_rows) = rows.split_at_mut(r * words);
        let pivot_row = &pivot_and_below_rows[..words];
        let (upper_payloads, pivot_and_below_payloads) = payloads.split_at_mut(r);
        let pivot_data = &pivot_and_below_payloads[0];

        for (row, data) in upper_rows
            .chunks_exact_mut(words)
            .zip(upper_payloads.iter_mut())
        {
            if (row[word] & mask) == 0 {
                continue;
            }
            if full_rank {
                row[word] ^= mask;
            } else {
                for w in word..words {
                    row[w] ^= pivot_row[w];
                }
            }
            xor_slice(data, pivot_data);
        }
    }

    let mut solved: Vec<(usize, Vec<u8>)> = Vec::new();
    let mut residual = Vec::new();

    for (r, row) in rows.chunks_exact(words).enumerate().take(rank) {
        let mut columns = Vec::new();
        for (w, &word_val) in row.iter().enumerate() {
            let mut bits = word_val;
            while bits != 0 {
                let bit_idx = bits.trailing_zeros() as usize;
                let u_idx = w * 64 + bit_idx;
                if u_idx < unknowns.len() {
                    columns.push(unknowns[u_idx]);
                }
                bits &= bits - 1;
            }
        }

        if columns.len() == 1 {
            let col = unknowns[pivot_columns[r]];
            let data = core::mem::take(&mut payloads[r]);
            if solved.last().is_none_or(|&(last, _)| last < col) {
                solved.push((col, data));
            } else {
                match solved.binary_search_by_key(&col, |&(k, _)| k) {
                    Ok(pos) => solved[pos].1 = data,
                    Err(pos) => solved.insert(pos, (col, data)),
                }
            }
        } else if !columns.is_empty() {
            residual.push(GF2Equation {
                columns,
                data: core::mem::take(&mut payloads[r]),
            });
        }
    }

    GF2Solution {
        solved,
        residual,
        rank,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fountain_decoder::FountainDecoder;

    fn find_solved(solved: &[(usize, Vec<u8>)], col: usize) -> Option<&[u8]> {
        solved
            .binary_search_by_key(&col, |&(k, _)| k)
            .ok()
            .map(|pos| solved[pos].1.as_slice())
    }

    #[test]
    fn test_solve_gf2_simple() {
        let eq1 = GF2Equation {
            columns: alloc::vec![0, 1],
            data: alloc::vec![0x03],
        };
        let eq2 = GF2Equation {
            columns: alloc::vec![1],
            data: alloc::vec![0x01],
        };

        let unknowns = alloc::vec![0, 1];
        let sol = solve_gf2(alloc::vec![eq1, eq2], &unknowns, 1);

        assert_eq!(sol.rank, 2);
        assert_eq!(find_solved(&sol.solved, 1).unwrap(), &[0x01]);
        assert_eq!(find_solved(&sol.solved, 0).unwrap(), &[0x02]);
    }

    #[test]
    fn test_solve_gf2_sparse_and_unsorted_unknowns() {
        let eq1 = GF2Equation {
            columns: alloc::vec![500_000, 1_000_000],
            data: alloc::vec![0x06],
        };
        let eq2 = GF2Equation {
            columns: alloc::vec![1_000_000],
            data: alloc::vec![0x02],
        };

        let sol_sorted = solve_gf2(alloc::vec![eq1, eq2], &[500_000, 1_000_000], 1);
        assert_eq!(sol_sorted.rank, 2);
        assert_eq!(
            sol_sorted.solved,
            alloc::vec![(500_000, alloc::vec![0x04]), (1_000_000, alloc::vec![0x02])]
        );

        let eq3 = GF2Equation {
            columns: alloc::vec![500_000, 1_000_000],
            data: alloc::vec![0x06],
        };
        let eq4 = GF2Equation {
            columns: alloc::vec![1_000_000],
            data: alloc::vec![0x02],
        };
        let sol_unsorted = solve_gf2(alloc::vec![eq3, eq4], &[1_000_000, 500_000], 1);
        assert_eq!(sol_unsorted.rank, 2);
        assert_eq!(
            sol_unsorted.solved,
            alloc::vec![(500_000, alloc::vec![0x04]), (1_000_000, alloc::vec![0x02])]
        );
    }

    #[test]
    fn test_solve_gf2_odd_block_sizes_and_multi_word() {
        for block_size in [1usize, 3, 31] {
            let n = 75;
            let blocks: Vec<Vec<u8>> = (0..n)
                .map(|i| {
                    (0..block_size)
                        .map(|b| ((i * 37 + b * 13 + 7) & 0xff) as u8)
                        .collect()
                })
                .collect();

            let mut equations = Vec::with_capacity(n);
            for i in 0..n - 1 {
                let mut data = blocks[i].clone();
                xor_slice(&mut data, &blocks[i + 1]);
                equations.push(GF2Equation {
                    columns: alloc::vec![i, i + 1],
                    data,
                });
            }
            // Stopping-set closing equation mixing 3 blocks (no degree-1 row)
            let mut close_data = blocks[0].clone();
            xor_slice(&mut close_data, &blocks[n / 2]);
            xor_slice(&mut close_data, &blocks[n - 1]);
            equations.push(GF2Equation {
                columns: alloc::vec![0, n / 2, n - 1],
                data: close_data,
            });

            let unknowns: Vec<usize> = (0..n).collect();
            let sol = solve_gf2(equations, &unknowns, block_size);
            assert_eq!(sol.rank, n);
            assert!(sol.residual.is_empty());
            for (i, expected) in blocks.iter().enumerate() {
                assert_eq!(find_solved(&sol.solved, i).unwrap(), expected.as_slice());
            }
        }
    }

    #[test]
    fn test_solve_gf2_empty_rank_deficient_and_duplicates() {
        let empty = solve_gf2(Vec::new(), &[], 8);
        assert_eq!(empty.rank, 0);
        assert!(empty.solved.is_empty());
        assert!(empty.residual.is_empty());

        let eqs = alloc::vec![
            GF2Equation {
                columns: alloc::vec![0, 1, 2, 2], // duplicate col 2 cancels out
                data: alloc::vec![0xaa, 0xbb, 0xcc],
            },
            GF2Equation {
                columns: alloc::vec![0, 1],
                data: alloc::vec![0xaa, 0xbb, 0xcc],
            },
        ];
        let sol = solve_gf2(eqs, &[0, 1, 2], 3);
        assert_eq!(sol.rank, 1);
        assert!(sol.solved.is_empty());
        assert_eq!(sol.residual.len(), 1);
        assert_eq!(sol.residual[0].columns, alloc::vec![0, 1]);
        assert_eq!(sol.residual[0].data, alloc::vec![0xaa, 0xbb, 0xcc]);
    }

    #[test]
    fn test_solve_gf2_resizes_short_and_long_payloads_and_skips_unmapped_rows() {
        let eqs = alloc::vec![
            // Unmapped row must be dropped without misaligning the flat bit matrix.
            GF2Equation {
                columns: alloc::vec![99],
                data: alloc::vec![0xff; 4],
            },
            // Short payload (2 bytes) gets zero-padded to block_size = 4.
            GF2Equation {
                columns: alloc::vec![0, 1],
                data: alloc::vec![0x03, 0x05],
            },
            // Oversized payload (6 bytes) gets truncated to block_size = 4.
            GF2Equation {
                columns: alloc::vec![1],
                data: alloc::vec![0x01, 0x04, 0xaa, 0xbb, 0xcc, 0xdd],
            },
        ];
        let sol = solve_gf2(eqs, &[0, 1], 4);
        assert_eq!(sol.rank, 2);
        assert_eq!(
            find_solved(&sol.solved, 0).unwrap(),
            &[0x02, 0x01, 0xaa, 0xbb]
        );
        assert_eq!(
            find_solved(&sol.solved, 1).unwrap(),
            &[0x01, 0x04, 0xaa, 0xbb]
        );
    }

    #[test]
    fn test_fountain_decoder_stopping_set_and_reset() {
        let k = 4;
        let block_size = 31;
        let blocks: Vec<Vec<u8>> = (0..k)
            .map(|i| {
                (0..block_size)
                    .map(|b| ((i * 29 + b * 17 + 3) & 0xff) as u8)
                    .collect()
            })
            .collect();
        let mut message = Vec::with_capacity(k * block_size);
        for b in &blocks {
            message.extend_from_slice(b);
        }
        let checksum = qrcraftly_core::crc32::checksum(&message);
        let xor_cols = |cols: &[usize]| -> Vec<u8> {
            let mut out = alloc::vec![0u8; block_size];
            for &c in cols {
                xor_slice(&mut out, &blocks[c]);
            }
            out
        };

        let mut decoder = FountainDecoder::new(k, message.len(), checksum, block_size);
        for cols in [&[0, 1][..], &[1, 2][..], &[2, 3][..], &[0, 2][..]] {
            decoder.ingest_equation(cols, &xor_cols(cols));
        }
        decoder.ingest_equation(&[0, 1, 3], &xor_cols(&[0, 1, 3]));
        assert!(decoder.is_complete());
        assert!(decoder.elimination_runs >= 1);
        assert_eq!(decoder.finalize().unwrap(), message);

        // Reset and reuse with a fresh session (ensuring adjacency lists were cleared).
        decoder.reset();
        assert!(!decoder.is_complete());
        assert_eq!(decoder.rank(), 0);
        assert_eq!(decoder.elimination_runs, 0);
        for (i, block) in blocks.iter().enumerate() {
            decoder.ingest_droplet(i + 1, block);
        }
        assert!(decoder.is_complete());
        assert_eq!(decoder.finalize().unwrap(), message);
    }
}
