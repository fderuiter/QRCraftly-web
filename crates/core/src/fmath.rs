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

//! Deterministic `no_std` floating-point primitives shared across QRCraftly
//! WebAssembly crates (`modem`, `fountain-bcur`, `optical-sim`, `qr-decode`).
//!
//! `floor_f64`, `floor_f32`, `sqrt_f64`, and `sqrt_f32` follow exact IEEE-754
//! round-to-nearest-even semantics. `uint8_clamp` matches JavaScript's
//! `Uint8ClampedArray` clamping and ties-to-even rounding.

/// 2^52: every `f64` at least this large is already a whole number.
const WHOLE_F64: f64 = 4_503_599_627_370_496.0;

/// 2^23: every `f32` at least this large is already a whole number.
#[cfg(not(target_arch = "wasm32"))]
const WHOLE_F32: f32 = 8_388_608.0;

#[cfg(target_arch = "wasm32")]
unsafe extern "C" {
    fn floorf(x: f32) -> f32;
    fn sqrtf(x: f32) -> f32;
}

#[inline]
fn abs_f64(x: f64) -> f64 {
    f64::from_bits(x.to_bits() & 0x7fff_ffff_ffff_ffff)
}

#[cfg(not(target_arch = "wasm32"))]
#[inline]
fn abs_f32(x: f32) -> f32 {
    f32::from_bits(x.to_bits() & 0x7fff_ffff)
}

/// Rounds `x` towards negative infinity (exact IEEE-754 `floor` for `f64`).
#[inline]
pub fn floor_f64(x: f64) -> f64 {
    if x.is_nan() || abs_f64(x) >= WHOLE_F64 {
        return x;
    }
    let t = x as i64 as f64;
    if t == x {
        x
    } else if t > x {
        t - 1.0
    } else {
        t
    }
}

/// Rounds `x` towards negative infinity (exact IEEE-754 `floor` for `f32`).
///
/// On `wasm32`, LLVM lowers `floorf` directly to the native `f32.floor` instruction.
#[inline]
pub fn floor_f32(x: f32) -> f32 {
    #[cfg(target_arch = "wasm32")]
    {
        // SAFETY: `floorf` is lowered by LLVM to the pure `f32.floor` WASM instruction.
        unsafe { floorf(x) }
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        if x.is_nan() || abs_f32(x) >= WHOLE_F32 {
            return x;
        }
        let t = x as i32 as f32;
        if t == x {
            x
        } else if t > x {
            t - 1.0
        } else {
            t
        }
    }
}

/// The integer square root of `n`, from an estimate within a few units.
fn settle_isqrt(n: u128, estimate: u64) -> (u64, u128) {
    let mut q = estimate as u128;
    while q * q > n {
        q -= 1;
    }
    while (q + 1) * (q + 1) <= n {
        q += 1;
    }
    (q as u64, n - q * q)
}

/// Square root of `x`, correctly rounded (IEEE-754 round-half-to-even), matching `Math.sqrt`.
pub fn sqrt_f64(x: f64) -> f64 {
    if x.is_nan() || x < 0.0 {
        return f64::NAN;
    }
    if x == 0.0 || x == f64::INFINITY {
        return x;
    }
    let bits = x.to_bits();
    let mut exponent = ((bits >> 52) & 0x7ff) as i32;
    let mut mantissa = bits & ((1 << 52) - 1);
    if exponent == 0 {
        let shift = mantissa.leading_zeros() - 11;
        mantissa <<= shift;
        exponent = 1 - shift as i32;
    } else {
        mantissa |= 1 << 52;
    }
    // x = mantissa * 2^e with an even e and mantissa in [2^52, 2^54).
    let mut e = exponent - 1075;
    if e & 1 != 0 {
        mantissa <<= 1;
        e -= 1;
    }
    // sqrt(mantissa * 2^56) is in [2^54, 2^55): 53 bits, a round bit and one more.
    let n = (mantissa as u128) << 56;
    let m = mantissa as f64;
    let mut g = f64::from_bits((m.to_bits() >> 1) + (1023u64 << 51));
    for _ in 0..6 {
        g = 0.5 * (g + m / g);
    }
    let (q, rem) = settle_isqrt(n, (g * 268_435_456.0) as u64);
    let dropped = q & 3;
    let mut significand = q >> 2;
    let round_up = dropped > 2 || (dropped == 2 && (rem != 0 || significand & 1 == 1));
    if round_up {
        significand += 1;
    }
    let mut scale = e / 2 - 26;
    if significand == 1 << 53 {
        significand >>= 1;
        scale += 1;
    }
    // significand * 2^scale, with significand in [2^52, 2^53): always a normal number.
    let biased = (scale + 52 + 1023) as u64;
    f64::from_bits((biased << 52) | (significand & ((1 << 52) - 1)))
}

/// Square root of `x`, correctly rounded (IEEE-754 round-half-to-even) for `f32`.
///
/// On `wasm32`, LLVM lowers `sqrtf` directly to the native `f32.sqrt` instruction.
/// On host `no_std`, widening to `f64`, computing exact `sqrt_f64`, and narrowing back
/// to `f32` is bit-identical to IEEE-754 `f32` square root without double-rounding.
#[inline]
pub fn sqrt_f32(x: f32) -> f32 {
    #[cfg(target_arch = "wasm32")]
    {
        // SAFETY: `sqrtf` is lowered by LLVM to the pure `f32.sqrt` WASM instruction.
        unsafe { sqrtf(x) }
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        sqrt_f64(x as f64) as f32
    }
}

/// What storing `x` in a `Uint8ClampedArray` keeps: NaN is 0, the range is
/// clamped to `0..=255`, and halves round to even.
#[inline]
pub fn uint8_clamp(x: f64) -> u8 {
    if x.is_nan() || x <= 0.0 {
        return 0;
    }
    if x >= 255.0 {
        return 255;
    }
    let f = floor_f64(x);
    let half = f + 0.5;
    let up = half < x || (x == half && !(f as u32).is_multiple_of(2));
    let rounded = if up { f + 1.0 } else { f };
    rounded as u8
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn floor_f64_edge_cases() {
        assert!(floor_f64(f64::NAN).is_nan());
        assert_eq!(floor_f64(-0.0).to_bits(), (-0.0f64).to_bits());
        assert_eq!(floor_f64(0.0).to_bits(), 0.0f64.to_bits());
        assert_eq!(floor_f64(f64::INFINITY), f64::INFINITY);
        assert_eq!(floor_f64(f64::NEG_INFINITY), f64::NEG_INFINITY);
        assert_eq!(floor_f64(f64::from_bits(1)), 0.0); // smallest positive subnormal
        assert_eq!(floor_f64(-f64::from_bits(1)), -1.0); // smallest negative subnormal
        assert_eq!(floor_f64(-0.5), -1.0);
        assert_eq!(floor_f64(2.9), 2.0);
        assert_eq!(floor_f64(-2.0), -2.0);
        assert_eq!(floor_f64(WHOLE_F64), WHOLE_F64);
        assert_eq!(floor_f64(-WHOLE_F64), -WHOLE_F64);
    }

    #[test]
    fn floor_f32_edge_cases() {
        assert!(floor_f32(f32::NAN).is_nan());
        assert_eq!(floor_f32(-0.0).to_bits(), (-0.0f32).to_bits());
        assert_eq!(floor_f32(0.0).to_bits(), 0.0f32.to_bits());
        assert_eq!(floor_f32(f32::INFINITY), f32::INFINITY);
        assert_eq!(floor_f32(f32::NEG_INFINITY), f32::NEG_INFINITY);
        assert_eq!(floor_f32(f32::from_bits(1)), 0.0); // smallest positive subnormal
        assert_eq!(floor_f32(-f32::from_bits(1)), -1.0); // smallest negative subnormal
        assert_eq!(floor_f32(-0.5), -1.0);
        assert_eq!(floor_f32(3.75), 3.0);
        assert_eq!(floor_f32(-3.0), -3.0);
        assert_eq!(floor_f32(8_388_608.0), 8_388_608.0);
    }

    #[test]
    fn sqrt_f64_edge_cases() {
        assert!(sqrt_f64(f64::NAN).is_nan());
        assert!(sqrt_f64(-1.0).is_nan());
        assert!(sqrt_f64(-f64::from_bits(1)).is_nan());
        assert_eq!(sqrt_f64(-0.0).to_bits(), (-0.0f64).to_bits());
        assert_eq!(sqrt_f64(0.0).to_bits(), 0.0f64.to_bits());
        assert_eq!(sqrt_f64(f64::INFINITY), f64::INFINITY);
        assert_eq!(sqrt_f64(1.0), 1.0);
        assert_eq!(sqrt_f64(4.0), 2.0);
        assert_eq!(sqrt_f64(0.25), 0.5);
        assert_eq!(sqrt_f64(2.0).to_bits(), core::f64::consts::SQRT_2.to_bits());
        // Subnormal input: sqrt(2^-1074) = 2^-537
        assert_eq!(sqrt_f64(f64::from_bits(1)).to_bits(), (486u64 << 52));
        // Subnormal 1e-320 produces a normal positive finite root whose square is within 1 ULP.
        let r = sqrt_f64(1e-320);
        assert!(r.is_finite() && r > 0.0);
        assert_eq!(sqrt_f64(f64::MAX).to_bits(), 0x5fef_ffff_ffff_ffff);
    }

    #[test]
    fn sqrt_f32_edge_cases() {
        assert!(sqrt_f32(f32::NAN).is_nan());
        assert!(sqrt_f32(-1.0).is_nan());
        assert!(sqrt_f32(-f32::from_bits(1)).is_nan());
        assert_eq!(sqrt_f32(-0.0).to_bits(), (-0.0f32).to_bits());
        assert_eq!(sqrt_f32(0.0).to_bits(), 0.0f32.to_bits());
        assert_eq!(sqrt_f32(f32::INFINITY), f32::INFINITY);
        assert_eq!(sqrt_f32(4.0), 2.0);
        assert_eq!(sqrt_f32(0.25), 0.5);
        assert_eq!(sqrt_f32(2.0).to_bits(), core::f32::consts::SQRT_2.to_bits());
        // Subnormal f32: sqrt(2^-149) = sqrt(2) * 2^-75
        let sub = f32::from_bits(1);
        let root = sqrt_f32(sub);
        assert!(root.is_finite() && root > 0.0);
        assert_eq!(root.to_bits(), 0x1a35_04f3);
    }

    #[test]
    fn uint8_clamp_edge_cases_and_half_to_even() {
        assert_eq!(uint8_clamp(f64::NAN), 0);
        assert_eq!(uint8_clamp(f64::NEG_INFINITY), 0);
        assert_eq!(uint8_clamp(-0.0), 0);
        assert_eq!(uint8_clamp(-1.0), 0);
        assert_eq!(uint8_clamp(0.0), 0);
        assert_eq!(uint8_clamp(f64::from_bits(1)), 0);
        assert_eq!(uint8_clamp(0.5), 0); // tie to even (0)
        assert_eq!(uint8_clamp(1.5), 2); // tie to even (2)
        assert_eq!(uint8_clamp(2.5), 2); // tie to even (2)
        assert_eq!(uint8_clamp(3.5), 4); // tie to even (4)
        assert_eq!(uint8_clamp(254.5), 254); // tie to even (254)
        assert_eq!(uint8_clamp(254.500_000_1), 255);
        assert_eq!(uint8_clamp(255.0), 255);
        assert_eq!(uint8_clamp(300.0), 255);
        assert_eq!(uint8_clamp(f64::INFINITY), 255);
    }
}
