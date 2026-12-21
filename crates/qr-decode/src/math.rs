/*
    QRCraftly
    Copyright (C) 2025-2026 fderuiter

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

//! Float operations `core` lacks without `std`. On `wasm32`, LLVM lowers the
//! C libm `f32` intrinsics directly to native WebAssembly `f32.sqrt`,
//! `f32.floor`, `f32.trunc`, and `f32.abs` instructions with no JS imports.
//! Host tests use `std`'s `f32` methods with identical IEEE-754 semantics.

#[cfg(target_arch = "wasm32")]
extern "C" {
    fn fabsf(x: f32) -> f32;
    fn truncf(x: f32) -> f32;
    fn floorf(x: f32) -> f32;
    fn sqrtf(x: f32) -> f32;
}

#[inline]
pub fn abs(x: f32) -> f32 {
    #[cfg(target_arch = "wasm32")]
    {
        // SAFETY: `fabsf` is lowered by LLVM to the pure `f32.abs` WASM instruction.
        unsafe { fabsf(x) }
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        x.abs()
    }
}

#[inline]
fn trunc(x: f32) -> f32 {
    #[cfg(target_arch = "wasm32")]
    {
        // SAFETY: `truncf` is lowered by LLVM to the pure `f32.trunc` WASM instruction.
        unsafe { truncf(x) }
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        x.trunc()
    }
}

#[inline]
pub fn floor(x: f32) -> f32 {
    #[cfg(target_arch = "wasm32")]
    {
        // SAFETY: `floorf` is lowered by LLVM to the pure `f32.floor` WASM instruction.
        unsafe { floorf(x) }
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        x.floor()
    }
}

/// Halves away from zero, as `f32::round` does.
#[inline]
pub fn round(x: f32) -> f32 {
    let t = trunc(x);
    if abs(x - t) >= 0.5 {
        t + if x < 0.0 { -1.0 } else { 1.0 }
    } else {
        t
    }
}

#[inline]
pub fn sqrt(x: f32) -> f32 {
    #[cfg(target_arch = "wasm32")]
    {
        // SAFETY: `sqrtf` is lowered by LLVM to the pure `f32.sqrt` WASM instruction.
        unsafe { sqrtf(x) }
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        x.sqrt()
    }
}

pub fn distance(ax: f32, ay: f32, bx: f32, by: f32) -> f32 {
    let (dx, dy) = (ax - bx, ay - by);
    sqrt(dx * dx + dy * dy)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounds_halves_away_from_zero() {
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -3.0);
        assert_eq!(round(2.49), 2.0);
        assert_eq!(floor(-0.5), -1.0);
        assert_eq!(distance(0.0, 0.0, 3.0, 4.0), 5.0);
    }

    #[test]
    fn matches_std() {
        let mut x = 1.0e-6f32;
        while x < 1.0e7 {
            assert_eq!(sqrt(x), x.sqrt(), "sqrt {x}");
            assert_eq!(floor(x), x.floor());
            assert_eq!(floor(-x), (-x).floor());
            assert_eq!(round(x), x.round());
            assert_eq!(round(-x), (-x).round());
            x *= 1.37;
        }
        assert!(sqrt(-1.0).is_nan());
        assert_eq!(abs(-2.5), 2.5);
    }
}
