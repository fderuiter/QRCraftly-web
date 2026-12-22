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

//! Deterministic Mulberry32 pseudo-random number generator shared across
//! QRCraftly WebAssembly crates (`modem`, `fountain-bcur`, `optical-sim`),
//! matching the TypeScript `createMulberry32` implementation bit-for-bit.

/// Seeded 32-bit Mulberry32 PRNG.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Mulberry32(u32);

impl Mulberry32 {
    /// Creates a new generator seeded with `seed`.
    #[inline]
    pub const fn new(seed: u32) -> Self {
        Self(seed)
    }

    /// Advances the generator and returns the next uniformly distributed `u32`.
    #[inline]
    pub fn next_u32(&mut self) -> u32 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let s = self.0;
        let mut t = (s ^ (s >> 15)).wrapping_mul(1 | s);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        t ^ (t >> 14)
    }

    /// Advances the generator and returns the next value in `[0.0, 1.0)`.
    #[inline]
    pub fn next_f64(&mut self) -> f64 {
        self.next_u32() as f64 / 4_294_967_296.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deterministic_known_vectors() {
        let mut a = Mulberry32::new(0);
        let mut b = Mulberry32::new(0);
        for _ in 0..32 {
            assert_eq!(a.next_u32(), b.next_u32());
        }

        // Known Mulberry32 outputs for seed 1 (matches TS createMulberry32(1)).
        let mut seeded = Mulberry32::new(1);
        assert_eq!(seeded.next_u32(), 0xa087_eaf3);
        assert_eq!(seeded.next_u32(), 0x00b3_49c9);
        assert_eq!(seeded.next_u32(), 0x8706_c4eb);
    }

    #[test]
    fn handles_boundary_seeds_and_unit_interval() {
        for seed in [0u32, 1, 0x1161, 0x6d2b_79f5, u32::MAX] {
            let mut rng = Mulberry32::new(seed);
            let mut rng_u32 = Mulberry32::new(seed);
            for _ in 0..128 {
                let u = rng_u32.next_u32();
                let f = rng.next_f64();
                assert!((0.0..1.0).contains(&f));
                assert_eq!(f.to_bits(), (u as f64 / 4_294_967_296.0).to_bits());
            }
        }
    }
}
